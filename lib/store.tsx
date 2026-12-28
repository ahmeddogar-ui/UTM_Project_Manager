'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { createClient } from '@/lib/supabase/client';

const supabase = createClient();

export type Status = 'Not started' | 'In progress' | 'Done' | 'Blocked' | 'N/A';
export type Priority = 'High' | 'Medium' | 'Low';
/** Four tiers, ordered by reach. `editor` is the old `team_lead` renamed;
 *  `associate` was promoted to "an editor who cannot delete"; `volunteer` is
 *  the floor the old associate occupied, widened so an assignment exposes the
 *  whole event or project it sits in. See
 *  20260811000001_roles_editor_associate_volunteer.sql. */
export type UserRole = 'admin' | 'editor' | 'associate' | 'volunteer';

const ROLE_VALUES: UserRole[] = ['admin', 'editor', 'associate', 'volunteer'];

/** Reads a role off a database row. Rows written before the rename still say
 *  `team_lead`; anything unrecognised resolves to the least privileged tier
 *  rather than to a middling one, so a bad value can never widen access. */
export function parseRole(raw: unknown): UserRole {
  if (raw === 'team_lead') return 'editor';
  return ROLE_VALUES.includes(raw as UserRole) ? (raw as UserRole) : 'volunteer';
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  editor: 'Editor',
  associate: 'Associate',
  volunteer: 'Volunteer',
};

export const ROLE_DESCRIPTIONS: Record<UserRole, string> = {
  admin: 'Everything, plus the member roster and the notification kill switch.',
  editor: 'Sees and edits everything. Creates and deletes events, projects and groups.',
  associate: 'Same as an editor, except they cannot delete anything but their own tasks.',
  volunteer: 'Sees only what they are assigned — but all of it. Creates nothing; works on their own tasks.',
};

/** Mirrors is_editor(): the only tier that may destroy things. */
export const isEditorRole = (role: UserRole) => role === 'admin' || role === 'editor';
/** Mirrors is_org_member(): org-wide sight, creation and editing. */
export const isOrgMemberRole = (role: UserRole) =>
  role === 'admin' || role === 'editor' || role === 'associate';

export interface Person {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  memberStatus: 'pending' | 'active' | 'revoked';
}

export interface Task {
  id: string;
  eventId: string | null;
  projectId: string | null;
  parentProjectItemId: string | null;
  task: string;
  owner: string | null;
  ownerGroup: string | null;
  /** people.id / groups.id of the assignee. The name columns above are display
   *  text and are NOT identity -- renaming a person leaves `owner` stale. Match
   *  on these, never on the names. */
  ownerId: string | null;
  ownerGroupId: string | null;
  dueDate: string | null;
  status: Status;
  notes: string;
  createdAt: string | null;
  /** people.id of whoever created this, or null for rows predating
   *  20260716000003 (unrecoverable) or created without a session. */
  createdBy: string | null;
}

/** A task with no event, no project and no subproject: private to one person,
 *  invisible to everyone else including admins. This is the shape My Work
 *  creates from a bare title, and it stops being personal the moment it is
 *  attached to something. Mirrors is_personal_task() in the database. */
export function isPersonalTask(t: Pick<Task, 'eventId' | 'projectId' | 'parentProjectItemId'>): boolean {
  return t.eventId === null && t.projectId === null && t.parentProjectItemId === null;
}

export interface ComponentTask {
  id: string;
  bigEventId: string;
  name: string;
  owner: string | null;
  ownerGroup: string | null;
  due: string | null;
  status: Status;
  location: string;
  roomBooking: Status;
  graphics: Status;
  newsletter: Status;
  food: Status;
  bussing: Status;
}

export interface Resource {
  id: string;
  eventId: string;
  eventType: 'big' | 'small';
  label: string;
  url: string;
  resourceType: 'link' | 'drive_file';
  driveFileName: string | null;
  driveIconUrl: string | null;
  driveWebViewLink: string | null;
}

export interface BigEvent {
  id: string;
  name: string;
  priority: Priority;
  owners: string[];
  /** Index-aligned with `owners`. Carried so access edits can identify a
   *  person by id: two people can share a display name, and matching on the
   *  name was BUG-004. Optional because most consumers only display names. */
  ownerIds?: (string | null)[];
  status: Status;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  planningDoc: string;
  budget: string;
  createdAt: string | null;
  /** people.id of whoever created this, or null for rows predating
   *  20260716000003 (unrecoverable) or created without a session. */
  createdBy: string | null;
}

export interface SmallEvent {
  id: string;
  name: string;
  priority: Priority;
  owners: string[];
  /** Index-aligned with `owners`. Carried so access edits can identify a
   *  person by id: two people can share a display name, and matching on the
   *  name was BUG-004. Optional because most consumers only display names. */
  ownerIds?: (string | null)[];
  status: Status;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  planningDoc: string;
  budget: string;
  createdAt: string | null;
  /** people.id of whoever created this, or null for rows predating
   *  20260716000003 (unrecoverable) or created without a session. */
  createdBy: string | null;
}

export interface Group {
  id: string;
  name: string;
  /** Display names, index-aligned with memberIds. */
  members: string[];
  /** people.id per member. Non-nullable: a membership row that cannot be
   *  resolved to a real person grants nothing (every group mechanism -- RLS,
   *  notifications, calendar, reminders -- joins on person_id), so such a row
   *  is a ghost that renders in the UI while doing nothing. They are rejected
   *  at write time and filtered at read time rather than carried as null. */
  memberIds: string[];
}

/** A member being written to a group. `id` is required -- callers pick people
 *  from the roster, so a real people.id is always available, and accepting a
 *  bare name is what allowed ghost rows to be created in the first place. */
export interface GroupMemberInput {
  name: string;
  id: string;
}

/** What a group is attached to. Used by the delete dialog so the consequences
 *  are shown before the group goes, never discovered afterwards. */
export interface GroupImpact {
  ownedTasks: { id: string; name: string }[];
  /** Entities the group OWNS. Losing these is the bigger deal -- if the group is
   *  the only owner, deleting it leaves the entity with nobody able to edit it. */
  ownedEvents: { id: string; name: string }[];
  ownedProjects: { id: string; name: string }[];
  collaboratorEvents: { id: string; name: string }[];
  collaboratorProjects: { id: string; name: string }[];
}

/** How a group is attached to an entity.
 *  'none'         — no access (stored as can_see = false)
 *  'collaborator' — sees everything, edits only rows assigned to it
 *  'owner'        — edits the entity and everything under it
 *  Resolved to members live on every read; never copied per-person. */
export type GroupAccess = 'none' | 'collaborator' | 'owner';

/** A person holding access, carried as id + name rather than name alone.
 *
 *  This used to be a bare display name, and that was BUG-004: two people can
 *  share a name (production has two "Alex Example"), so a name does not
 *  identify anyone. Every consequence followed from that single choice --
 *  the second same-named person could not be granted access at all, and
 *  removing one of them removed both.
 *
 *  `id` is nullable only for legacy rows written before person_id was
 *  populated; every row in production currently has one. Prefer `id` for any
 *  comparison, and use `name` for display only. */
export interface AccessPerson {
  id: string | null;
  name: string;
}

export interface EventVisibility {
  eventId: string;
  eventType: 'big' | 'small';
  groups: { [groupId: string]: GroupAccess };
  /** Collaborators only. Owners live on the event's `owners` field — both come
   *  from event_individual_access, split by relationship. */
  individuals: AccessPerson[];
}

export interface Project {
  id: string;
  name: string;
  owners: string[];
  /** Index-aligned with `owners`. Carried so access edits can identify a
   *  person by id: two people can share a display name, and matching on the
   *  name was BUG-004. Optional because most consumers only display names. */
  ownerIds?: (string | null)[];
  currentMilestone: string;
  description: string;
  status: Status;
  createdAt: string | null;
  /** people.id of whoever created this, or null for rows predating
   *  20260716000003 (unrecoverable) or created without a session. */
  createdBy: string | null;
}

export interface ProjectItem {
  id: string;
  rootProjectId: string;
  parentItemId: string | null;
  itemType: 'task' | 'subproject';
  name: string;
  description: string;
  /** Individually-named owners. */
  owners: string[];
  /** Index-aligned with `owners`. Carried so access edits can identify a
   *  person by id: two people can share a display name, and matching on the
   *  name was BUG-004. Optional because most consumers only display names. */
  ownerIds?: (string | null)[];
  /** groups.id per owning group. A subproject may be owned by people, groups,
   *  or both -- project_item_owners rows carry either a person_id or a
   *  group_id, never both (20260716000013). */
  ownerGroupIds: string[];
  /** Individually-named collaborators, and their index-aligned ids.
   *  New in 20260805000001: project_item_owners gained a `relationship`
   *  column, so a subproject has the same two roles a project has. Everyone
   *  who can see the parent project still sees every subproject in it -- a
   *  collaborator here is an ADDITIONAL grant, never a restriction. */
  collaborators: string[];
  collaboratorIds?: (string | null)[];
  /** groups.id per collaborating group. */
  collaboratorGroupIds: string[];
  /** Free-text "where is this up to", same as a project's. */
  currentMilestone: string;
  dueDate: string | null;
  status: Status;
  priority: Priority;
  createdAt: string | null;
  /** people.id of whoever created this, or null for rows predating
   *  20260716000003 (unrecoverable) or created without a session. */
  createdBy: string | null;
}

export interface ProjectResource {
  id: string;
  /** The project or subproject this hangs off. `entityType` says which, because
   *  a subproject's id is a uuid and a project's is `P-NNN` -- similar enough
   *  in a string field to be worth disambiguating explicitly. */
  projectId: string;
  entityType: 'project' | 'subproject';
  label: string;
  url: string;
  resourceType: 'link' | 'drive_file';
  driveFileName: string | null;
  driveIconUrl: string | null;
  driveWebViewLink: string | null;
}

export interface ProjectVisibility {
  projectId: string;
  groups: { [groupId: string]: GroupAccess };
  /** Collaborators only — see the note on EventVisibility.individuals. */
  individuals: AccessPerson[];
}

/** A single reversible action, surfaced by the undo toast.
 *  Deletes undo by restoring their batch; quick edits undo by re-applying the
 *  value the field held a moment ago. One slot -- a newer action replaces the
 *  previous one, matching how Gmail and Linear behave. */
/** How many undo toasts can be on screen at once. Beyond this the oldest is
 *  dropped: a column tall enough to cover the list it describes stops being a
 *  safety net and becomes an obstruction. */
export const MAX_PENDING_UNDOS = 4;

export interface PendingUndo {
  id: string;
  label: string;
  undo: () => Promise<void>;
}

/** One entry in the recently-deleted page. `childCount` is what makes a deleted
 *  event read as one recoverable thing rather than the event plus nine tasks. */
export interface DeletedItem {
  batch: string;
  entityType: 'big_event' | 'small_event' | 'project' | 'subproject' | 'task';
  entityId: string;
  name: string;
  deletedAt: string;
  childCount: number;
}

interface AppState {
  loading: boolean;
  error: string | null;
  currentUserRole: UserRole;
  currentUserName: string;
  currentPersonId: string;
  openEventTabs: { id: string; name: string; type: 'big' | 'small' }[];
  people: Person[];
  groups: Group[];
  bigEvents: BigEvent[];
  smallEvents: SmallEvent[];
  tasks: Task[];
  components: ComponentTask[];
  eventVisibility: EventVisibility[];
  resources: Resource[];
  projects: Project[];
  projectItems: ProjectItem[];
  projectResources: ProjectResource[];
  projectVisibility: ProjectVisibility[];
  /** Newest last. Several rapid edits each get their own toast rather than
   *  overwriting one another. */
  pendingUndos: PendingUndo[];
  /** Set when a write was refused, so the UI can say so instead of pretending
   *  it worked. See the note on `settleWrite`. */
  writeError: string | null;
  /** task id -> this person's own position for it in My Work. Absent means
   *  "never dragged"; those fall back to a date sort. */
  myTaskOrder: Record<string, number>;
}

interface AppContextType extends AppState {
  /** Dismiss one toast by id, or all of them when called with nothing. */
  dismissUndo: (id?: string) => void;
  dismissWriteError: () => void;
  restoreDeletedBatch: (batch: string) => Promise<{ error?: string }>;
  purgeDeletedBatch: (batch: string) => Promise<{ error?: string }>;
  getRecentlyDeleted: () => Promise<DeletedItem[]>;
  addEventTab: (id: string, name: string, type: 'big' | 'small') => void;
  removeEventTab: (id: string) => void;
  updateTaskStatus: (taskId: string, status: Status) => void;
  updateTaskOwner: (taskId: string, owner: string | null, ownerId?: string | null) => void;
  updateTaskOwnerGroup: (taskId: string, ownerGroup: string | null, ownerGroupId?: string | null) => void;
  updateTaskName: (taskId: string, name: string) => void;
  updateTaskDueDate: (taskId: string, dueDate: string | null) => void;
  updateTaskNotes: (taskId: string, notes: string) => void;
  addTask: (eventId: string | null, projectId?: string | null, parentProjectItemId?: string | null) => void;
  /** Zero-friction capture: a title is the whole form. Creates a parentless
   *  task owned by the caller, private to them. Resolves to the new id, or
   *  null if the write was refused. */
  createPersonalTask: (title: string) => Promise<string | null>;
  /** Attach a task to an event, project or subproject -- or pass null to make
   *  it personal again. */
  setTaskParent: (
    taskId: string,
    parent: { eventId?: string | null; projectId?: string | null; parentProjectItemId?: string | null } | null,
  ) => Promise<{ error?: string }>;
  /** Persist this person's own ordering for the given ids, first to last. */
  reorderMyTasks: (orderedTaskIds: string[]) => Promise<void>;
  createTask: (data: { eventId?: string | null; projectId?: string | null; parentProjectItemId?: string | null; task: string; owner: string | null; ownerId?: string | null; ownerGroup: string | null; ownerGroupId?: string | null; status: Status; dueDate: string | null }) => Promise<void>;
  deleteTask: (taskId: string) => Promise<{ error?: string }>;
  createSmallEvent: (data: { name: string; priority: Priority; owners: string[]; ownerIds?: string[]; status: Status; startDate: string | null; endDate: string | null; startTime?: string | null; endTime?: string | null; visibilityGroups?: string[]; visibilityIndividuals?: { name: string; relationship: 'owner' | 'collaborator' }[] }) => Promise<string>;
  createBigEvent: (data: { name: string; priority: Priority; owners: string[]; ownerIds?: string[]; status: Status; startDate: string | null; endDate: string | null; startTime?: string | null; endTime?: string | null; visibilityGroups?: string[]; visibilityIndividuals?: { name: string; relationship: 'owner' | 'collaborator' }[] }) => Promise<string>;
  updateSmallEvent: (id: string, updates: Partial<SmallEvent> & { ownerIds?: string[] }) => void;
  deleteSmallEvent: (id: string) => Promise<{ error?: string }>;
  updateBigEvent: (id: string, updates: Partial<BigEvent> & { ownerIds?: string[] }) => void;
  deleteBigEvent: (id: string) => Promise<{ error?: string }>;
  updateComponentStatus: (componentId: string, field: string, value: Status | string | null) => void;
  addComponent: (bigEventId: string) => void;
  createComponent: (data: { bigEventId: string; name: string; owner: string | null; ownerGroup: string | null; due: string | null; status: Status }) => Promise<void>;
  deleteComponent: (componentId: string) => Promise<void>;
  updateEventIndividuals: (eventId: string, individuals: AccessPerson[]) => Promise<void>;
  getVisibleEventIds: () => string[];
  getPersonByName: (name: string) => Person | undefined;
  canEditEntity: (kind: 'big' | 'small' | 'project' | 'subproject', id: string) => boolean;
  canDeleteTask: (taskId: string) => boolean;
  canDeleteProjectItem: (itemId: string) => boolean;
  /** Deleting an entity is admin/editor only after 20260811000001. Takes no
   *  argument because ownership no longer enters into it. */
  canDeleteEntity: () => boolean;
  /** False only for volunteers: may this person originate anything shared? */
  canCreate: () => boolean;
  /** May this person create top-level events, projects and groups? */
  canCreateTopLevel: () => boolean;
  setEventGroupAccess: (eventId: string, groupId: string, access: GroupAccess) => Promise<{ error?: string }>;
  setProjectGroupAccess: (projectId: string, groupId: string, access: GroupAccess) => Promise<{ error?: string }>;
  addGroup: (name: string, members: GroupMemberInput[]) => Promise<{ error?: string }>;
  updateGroup: (id: string, name: string, members: GroupMemberInput[]) => Promise<{ error?: string }>;
  deleteGroup: (id: string) => Promise<{ error?: string }>;
  getGroupImpact: (id: string) => GroupImpact;
  addPerson: (data: { name: string; email: string; role: UserRole }) => Promise<{ error?: string }>;
  updatePerson: (id: string, updates: { role?: UserRole; memberStatus?: 'pending' | 'active' | 'revoked' }) => Promise<void>;
  deletePerson: (id: string) => Promise<{ error?: string }>;
  addResource: (eventId: string, eventType: 'big' | 'small', label: string, url: string) => Promise<boolean>;
  deleteResource: (resourceId: string) => Promise<void>;
  refreshResources: () => Promise<void>;
  // Projects
  createProject: (data: { name: string; owners: string[]; ownerIds?: string[]; currentMilestone: string; description: string; status: Status; visibilityGroups?: string[]; visibilityIndividuals?: { name: string; relationship: 'owner' | 'collaborator' }[] }) => Promise<string>;
  updateProject: (id: string, updates: Partial<Project> & { ownerIds?: string[] }) => void;
  deleteProject: (id: string) => Promise<{ error?: string }>;
  createProjectItem: (data: { rootProjectId: string; parentItemId: string | null; itemType: 'task' | 'subproject'; name: string; owners: string[]; ownerIds?: string[]; ownerGroupIds?: string[]; collaborators?: AccessPerson[]; collaboratorGroupIds?: string[]; dueDate: string | null; status: Status; description: string; currentMilestone?: string; priority?: Priority }) => Promise<string>;
  updateProjectItem: (id: string, updates: Partial<ProjectItem> & { ownerIds?: string[] }) => void;
  deleteProjectItem: (id: string) => Promise<{ error?: string }>;
  /** Re-parent a subproject. `newParentItemId` null puts it at the top level of
   *  `newRootProjectId` (or of the project it is already in). Moves the whole
   *  subtree with it. */
  moveProjectItem: (
    itemId: string,
    newParentItemId: string | null,
    newRootProjectId?: string | null,
  ) => Promise<{ error?: string }>;
  /** A subproject's collaborators — the twin of updateProjectIndividuals. */
  updateProjectItemIndividuals: (itemId: string, individuals: AccessPerson[]) => Promise<{ error?: string }>;
  /** Attach, re-role or detach one group on a subproject. */
  setProjectItemGroupAccess: (itemId: string, groupId: string, access: GroupAccess) => Promise<{ error?: string }>;
  /** `entityType` defaults to 'project'; pass 'subproject' and `projectId` is
   *  the item's uuid (unified_resources gained that type in 20260805000001). */
  addProjectResource: (projectId: string, label: string, url: string, entityType?: 'project' | 'subproject') => Promise<boolean>;
  deleteProjectResource: (id: string) => Promise<void>;
  updateProjectIndividuals: (projectId: string, individuals: AccessPerson[]) => void;
  getVisibleProjectIds: () => string[];
  /** Re-read everything through RLS, now. The 2-minute poll is the general
   *  freshness mechanism; this is for the moments where staleness is visible
   *  and costly — a picker listing things that have since been deleted. */
  refreshAll: () => Promise<void>;
}

const AppContext = createContext<AppContextType | null>(null);

// Fire-and-forget notify-created call. No Server Actions in this app (see
// WEBPUSH.md) -- every creation function calls this, unawaited, right after
// its own Supabase insert succeeds. A failed notification must never block
// or roll back the creation the user is waiting on, hence the swallowed
// .catch instead of awaiting or surfacing the error.
function createdByBody(name: string, creatorName: string): string {
  return creatorName ? `${name} created by ${creatorName}` : name;
}

function assignedByBody(name: string, assignerName: string): string {
  const label = name || 'Untitled task';
  return assignerName ? `${label} — assigned by ${assignerName}` : label;
}

function notifyCreated(params: { entityType: string; entityId: string; title: string; body: string; url: string }) {
  fetch('/api/push/notify-created', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entity_type: params.entityType,
      entity_id: params.entityId,
      title: params.title,
      body: params.body,
      url: params.url,
    }),
  }).catch(() => {});
}

// Fired when people are added to something -- a task's owner, or an
// owner/collaborator on an event or project. personIds are the NEWLY added
// people only: the server cannot compute that diff (the write has already
// happened by then), so the caller supplies it and the route verifies each id
// really has access before sending. Passing everyone would re-notify people who
// were already there.
//
// Same fire-and-forget contract as notifyCreated: a failed notification must
// never roll back or block the change the user is waiting on, hence the
// swallowed .catch.
function notifyAssigned(params: {
  entityType: 'task' | 'big_event' | 'small_event' | 'project' | 'subproject';
  entityId: string;
  personIds: string[];
  title: string;
  body: string;
  url: string;
}) {
  if (params.personIds.length === 0) return;
  fetch('/api/push/notify-assigned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entity_type: params.entityType,
      entity_id: params.entityId,
      person_ids: params.personIds,
      title: params.title,
      body: params.body,
      url: params.url,
    }),
  }).catch(() => {});
}

/** "Frosh — added by Ahmed", the shared body for every assignment ping. */
function addedByBody(name: string, actorName: string): string {
  const label = name || 'Untitled';
  return actorName ? `${label} — added by ${actorName}` : label;
}

function collapseVisibility(
  visRows: { event_id: string; event_type: string; group_id: string; can_see: boolean; relationship?: string | null }[],
  indivRows: { event_id: string; event_type: string; person_name: string; person_id?: string | null; relationship?: string | null }[]
): EventVisibility[] {
  const map: Record<string, EventVisibility> = {};
  for (const row of visRows) {
    if (!map[row.event_id]) {
      map[row.event_id] = { eventId: row.event_id, eventType: row.event_type as 'big' | 'small', groups: {}, individuals: [] };
    }
    map[row.event_id].groups[row.group_id] = groupAccessOf(row.can_see, row.relationship);
  }
  for (const row of indivRows) {
    // Collaborators only. Previously every access row landed here regardless of
    // relationship, so owners appeared in the collaborator list as well as the
    // owner list -- the same person shown twice, in two different roles.
    if (row.relationship === 'owner') continue;
    if (!map[row.event_id]) {
      map[row.event_id] = { eventId: row.event_id, eventType: row.event_type as 'big' | 'small', groups: {}, individuals: [] };
    }
    map[row.event_id].individuals.push({ id: row.person_id ?? null, name: row.person_name });
  }
  return Object.values(map);
}

/** can_see = false wins over any stored relationship: unchecking a group is a
 *  revocation, and 20260716000010 made RLS honour it. */
function groupAccessOf(canSee: boolean, relationship?: string | null): GroupAccess {
  if (!canSee) return 'none';
  return relationship === 'owner' ? 'owner' : 'collaborator';
}

/** One row of *_individual_access, minus the entity columns the caller adds. */
interface AccessRow {
  person_id: string;
  person_name: string;
  relationship: 'owner' | 'collaborator';
}

/**
 * Every access row a newly created entity needs, deduplicated, in one list.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 *
 * createBigEvent and createSmallEvent used to write the drawer's **Owners**
 * picker to big_event_owners / small_event_owners and nowhere else, while
 * writing only the creator and the *Collaborators* picker to
 * event_individual_access.
 *
 * But event_individual_access is the ONLY place ownership is read from — by
 * loadData (which rebuilds `owners` from `relationship = 'owner'` rows) and,
 * more importantly, by every RLS policy since 20260716000014. The legacy owner
 * tables are read by exactly one surviving policy branch (small_events_select)
 * and by nothing else at all.
 *
 * So picking two owners in the drawer produced: both shown optimistically, and
 * then — on the first refetch, a second or two later — everyone but the creator
 * silently dropping out of the Owners list. That was not a display glitch. The
 * dropped person genuinely had no access:
 *
 *   * on a **big event**, no visibility and no edit rights — big_events_select
 *     has no big_event_owners branch at all, so they could not open it;
 *   * on a **small event**, visibility only, through the one legacy branch in
 *     small_events_select — but small_events_update never consulted it, so they
 *     could see the event and not edit it.
 *
 * createProject never had the bug: it writes its owners picker to
 * project_individual_access. This helper is now what both paths share, so they
 * cannot drift apart again.
 *
 * ── The rules ───────────────────────────────────────────────────────────────
 *
 * Deduplicated on person_id, first writer winning, in precedence order:
 * creator, then the Owners picker, then the Collaborators picker. So somebody
 * named in both pickers lands as an **owner** — the stronger grant, and the one
 * the two lists being mutually exclusive already implies.
 *
 * Keyed on id throughout, never on display name. The old code filtered the
 * collaborator list with `i.name !== creatorName`, which silently dropped a
 * genuine collaborator who happened to share the creator's display name — the
 * BUG-004 pattern, and production has two people named "Alex Example".
 *
 * Anyone with no resolvable person_id is dropped here rather than sent: the
 * column is NOT NULL as of 20260720000006, so the insert would fail — and these
 * inserts used to discard their errors, which is part of why this stayed hidden.
 */
function buildAccessRows(
  creator: { id?: string | null; name: string } | null,
  owners: { id?: string | null; name: string }[],
  individuals: { id?: string | null; name: string; relationship: 'owner' | 'collaborator' }[]
): AccessRow[] {
  const rows = new Map<string, AccessRow>();

  const add = (id: string | null | undefined, name: string, relationship: 'owner' | 'collaborator') => {
    if (!id) {
      console.error(`[buildAccessRows] dropping "${name}" — no person id could be resolved`);
      return;
    }
    if (rows.has(id)) return; // first writer wins: see the precedence note above
    rows.set(id, { person_id: id, person_name: name, relationship });
  };

  if (creator) add(creator.id, creator.name, 'owner');
  for (const o of owners) add(o.id, o.name, 'owner');
  for (const i of individuals) add(i.id, i.name, i.relationship);

  return [...rows.values()];
}

function collapseProjectVisibility(
  visRows: { project_id: string; group_id: string; can_see: boolean; relationship?: string | null }[],
  indivRows: { project_id: string; person_name: string; person_id?: string | null; relationship?: string | null }[]
): ProjectVisibility[] {
  const map: Record<string, ProjectVisibility> = {};
  for (const row of visRows) {
    if (!map[row.project_id]) map[row.project_id] = { projectId: row.project_id, groups: {}, individuals: [] };
    map[row.project_id].groups[row.group_id] = groupAccessOf(row.can_see, row.relationship);
  }
  for (const row of indivRows) {
    if (row.relationship === 'owner') continue;
    if (!map[row.project_id]) map[row.project_id] = { projectId: row.project_id, groups: {}, individuals: [] };
    map[row.project_id].individuals.push({ id: row.person_id ?? null, name: row.person_name });
  }
  return Object.values(map);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>({
    loading: true,
    error: null,
    // Least privilege until the real role arrives, so nothing role-gated
    // flashes on screen during the first load.
    currentUserRole: 'volunteer',
    currentUserName: '',
    currentPersonId: '',
    openEventTabs: [],
    people: [],
    groups: [],
    bigEvents: [],
    smallEvents: [],
    tasks: [],
    components: [],
    eventVisibility: [],
    resources: [],
    projects: [],
    projectItems: [],
    projectResources: [],
    projectVisibility: [],
    pendingUndos: [],
    writeError: null,
    myTaskOrder: {},
  });

  const loadData = useCallback(async () => {
    async function queryAll() {
      const { data: sessionData } = await supabase.auth.getSession();
      console.log('[DEBUG] session:', sessionData.session);

      const { data: bigEventsData, error: bigEventsError } = await supabase.from('big_events').select('*');
      console.log('[DEBUG] big_events:', { data: bigEventsData, error: bigEventsError });

      const [
        { data: peopleRows },
        { data: groupRows },
        { data: groupMemberRows },
        { data: bigEventRows },
        { data: bigOwnerRows },
        { data: smallEventRows },
        { data: smallOwnerRows },
        { data: taskRows },
        { data: componentRows },
        { data: visibilityRows },
        { data: indivRows },
        { data: unifiedResourceRows },
        { data: projectRows },
        { data: projectItemRows },
        { data: projectItemOwnerRows },
        { data: projectVisRows },
        { data: projectIndivRows },
        { data: myOrderRows },
      ] = await Promise.all([
        supabase.from('people').select('*').order('id'),
        supabase.from('groups').select('*').order('name'),
        supabase.from('group_members').select('*'),
        supabase.from('big_events').select('*').order('id'),
        supabase.from('big_event_owners').select('*'),
        supabase.from('small_events').select('*').order('id'),
        supabase.from('small_event_owners').select('*'),
        supabase.from('tasks').select('*').order('id'),
        supabase.from('component_tasks').select('*').order('id'),
        supabase.from('event_visibility').select('*'),
        supabase.from('event_individual_access').select('*'),
        supabase.from('unified_resources').select('*').order('created_at'),
        supabase.from('projects').select('*').order('created_at'),
        supabase.from('project_items').select('*').order('created_at'),
        supabase.from('project_item_owners').select('*'),
        supabase.from('project_visibility').select('*'),
        supabase.from('project_individual_access').select('*'),
        supabase.from('my_task_order').select('*'),
      ]);

      // RLS keeps this to the signed-in person's own rows, so no filtering here.
      const myTaskOrder: Record<string, number> = {};
      for (const row of (myOrderRows ?? []) as { task_id: string; position: number }[]) {
        myTaskOrder[row.task_id] = Number(row.position);
      }

      const people: Person[] = (peopleRows ?? []).map(r => ({
        id: r.id,
        name: r.name,
        email: r.email ?? '',
        role: parseRole(r.role),
        memberStatus: (r.status === 'pending' || r.status === 'active' || r.status === 'revoked') ? r.status as 'pending' | 'active' | 'revoked' : 'pending' as 'pending' | 'active' | 'revoked',
      }));

      const groups: Group[] = (groupRows ?? []).map(g => {
        // Rows with no person_id are dropped rather than surfaced. Every group
        // mechanism resolves membership through person_id, so such a row grants
        // nothing -- showing it would render a member who silently receives no
        // access, no notifications and no calendar entries. The DB forbids new
        // ones (20260716000011); this guards rows predating that constraint.
        const memberRows = (groupMemberRows ?? [])
          .filter(m => m.group_id === g.id && m.person_id);
        return {
          id: g.id, name: g.name,
          members: memberRows.map(m => m.person_name),
          memberIds: memberRows.map(m => m.person_id as string),
        };
      });

      // Owners come from event_individual_access, the same table the RLS
      // policies read (20260716000014). They used to come from
      // big_event_owners / small_event_owners, which no policy consulted for
      // big events at all -- so the owners shown here were people who could not
      // open the event, while still being notified about it.
      const ownerRowsFor = (eventId: string, eventType: 'big' | 'small') =>
        (indivRows ?? [])
          .filter(r => r.event_id === eventId && r.event_type === eventType && r.relationship === 'owner');
      const ownerNamesFor = (eventId: string, eventType: 'big' | 'small') =>
        ownerRowsFor(eventId, eventType).map(r => r.person_name);
      // Index-aligned with owners, matching the { owners, ownerIds } convention
      // the update functions already use. Carried so the access UI can identify
      // an owner by id rather than by display name -- two people can share a
      // name, and name-matching was BUG-004.
      const ownerIdsFor = (eventId: string, eventType: 'big' | 'small') =>
        ownerRowsFor(eventId, eventType).map(r => r.person_id ?? null);

      const bigEvents: BigEvent[] = (bigEventRows ?? []).map(e => ({
        id: e.id, name: e.name, priority: e.priority as Priority,
        owners: ownerNamesFor(e.id, 'big'),
        ownerIds: ownerIdsFor(e.id, 'big'),
        status: e.status as Status, startDate: e.start_date, endDate: e.end_date,
        startTime: e.start_time ?? null, endTime: e.end_time ?? null,
        planningDoc: e.planning_doc ?? '', budget: e.budget ?? '',
        createdAt: e.created_at ?? null,
        createdBy: e.created_by ?? null,
      }));

      const smallEvents: SmallEvent[] = (smallEventRows ?? []).map(e => ({
        id: e.id, name: e.name, priority: e.priority as Priority,
        owners: ownerNamesFor(e.id, 'small'),
        ownerIds: ownerIdsFor(e.id, 'small'),
        status: e.status as Status, startDate: e.start_date, endDate: e.end_date,
        startTime: e.start_time ?? null, endTime: e.end_time ?? null,
        planningDoc: e.planning_doc ?? '', budget: e.budget ?? '',
        createdAt: e.created_at ?? null,
        createdBy: e.created_by ?? null,
      }));

      const tasks: Task[] = (taskRows ?? []).map(t => ({
        id: t.id,
        eventId: t.event_id ?? null,
        projectId: t.project_id ?? null,
        parentProjectItemId: t.parent_project_item_id ?? null,
        task: t.task,
        owner: t.owner,
        ownerGroup: t.owner_group ?? null,
        ownerId: t.owner_id ?? null,
        ownerGroupId: t.owner_group_id ?? null,
        dueDate: t.due_date,
        status: t.status as Status,
        notes: t.notes ?? '',
        createdAt: t.created_at ?? null,
        createdBy: t.created_by ?? null,
      }));

      const components: ComponentTask[] = (componentRows ?? []).map(c => ({
        id: c.id, bigEventId: c.big_event_id, name: c.name, owner: c.owner,
        ownerGroup: c.owner_group ?? null,
        due: c.due, status: c.status as Status, location: c.location ?? '',
        roomBooking: c.room_booking as Status, graphics: c.graphics as Status,
        newsletter: c.newsletter as Status, food: c.food as Status, bussing: c.bussing as Status,
      }));

      const eventVisibility = collapseVisibility(visibilityRows ?? [], indivRows ?? []);

      // Ensure every event has a stub entry so PermissionDrawer toggles always find a match.
      const visById = new Set(eventVisibility.map(ev => ev.eventId));
      for (const e of bigEventRows ?? []) {
        if (!visById.has(e.id)) eventVisibility.push({ eventId: e.id, eventType: 'big', groups: {}, individuals: [] });
      }
      for (const e of smallEventRows ?? []) {
        if (!visById.has(e.id)) eventVisibility.push({ eventId: e.id, eventType: 'small', groups: {}, individuals: [] });
      }

      const allUnifiedRows = (unifiedResourceRows ?? []);
      const resources: Resource[] = allUnifiedRows
        .filter((r: { entity_type: string }) => r.entity_type === 'big_event' || r.entity_type === 'small_event')
        .map((r: { id: string; entity_id: string; entity_type: string; label: string; url: string; resource_type?: string; drive_file_name?: string | null; drive_icon_url?: string | null; drive_web_view_link?: string | null }) => ({
          id: r.id,
          eventId: r.entity_id,
          eventType: (r.entity_type === 'big_event' ? 'big' : 'small') as 'big' | 'small',
          label: r.label,
          url: r.url,
          resourceType: (r.resource_type === 'drive_file' ? 'drive_file' : 'link') as 'link' | 'drive_file',
          driveFileName: r.drive_file_name ?? null,
          driveIconUrl: r.drive_icon_url ?? null,
          driveWebViewLink: r.drive_web_view_link ?? null,
        }));

      const projects: Project[] = (projectRows ?? []).map(p => ({
        id: p.id, name: p.name,
        owners: (projectIndivRows ?? []).filter(o => o.project_id === p.id && o.relationship === 'owner').map(o => o.person_name),
        ownerIds: (projectIndivRows ?? []).filter(o => o.project_id === p.id && o.relationship === 'owner').map(o => o.person_id ?? null),
        currentMilestone: p.current_milestone ?? '',
        description: p.description ?? '',
        status: p.status as Status,
        createdAt: p.created_at ?? null,
        createdBy: p.created_by ?? null,
      }));

      // project_item_owners carries BOTH roles as of 20260805000001. Rows
      // written before that migration have no relationship value of their own
      // and default to 'owner', which is what they always meant -- so the
      // coalesce below is what makes this read non-breaking for existing data.
      const itemAccess = (itemId: string, relationship: 'owner' | 'collaborator') =>
        (projectItemOwnerRows ?? []).filter(o =>
          o.item_id === itemId && ((o.relationship ?? 'owner') === relationship)
        );

      const projectItems: ProjectItem[] = (projectItemRows ?? []).map(item => {
        const owners = itemAccess(item.id, 'owner');
        const collaborators = itemAccess(item.id, 'collaborator');
        return {
          id: item.id,
          rootProjectId: item.root_project_id,
          parentItemId: item.parent_item_id ?? null,
          itemType: item.item_type as 'task' | 'subproject',
          name: item.name,
          description: item.description ?? '',
          owners: owners.filter(o => !o.group_id).map(o => o.person_name),
          ownerIds: owners.filter(o => !o.group_id).map(o => o.person_id ?? null),
          ownerGroupIds: owners.filter(o => o.group_id).map(o => o.group_id as string),
          collaborators: collaborators.filter(o => !o.group_id).map(o => o.person_name),
          collaboratorIds: collaborators.filter(o => !o.group_id).map(o => o.person_id ?? null),
          collaboratorGroupIds: collaborators.filter(o => o.group_id).map(o => o.group_id as string),
          currentMilestone: item.current_milestone ?? '',
          dueDate: item.due_date ?? null,
          status: item.status as Status,
          priority: (item.priority as Priority) ?? 'Medium',
          createdAt: item.created_at ?? null,
          createdBy: item.created_by ?? null,
        };
      });

      const projectResources: ProjectResource[] = allUnifiedRows
        .filter((r: { entity_type: string }) => r.entity_type === 'project' || r.entity_type === 'subproject')
        .map((r: { id: string; entity_id: string; entity_type: string; label: string; url: string; resource_type?: string; drive_file_name?: string | null; drive_icon_url?: string | null; drive_web_view_link?: string | null }) => ({
          id: r.id,
          projectId: r.entity_id,
          entityType: r.entity_type as 'project' | 'subproject',
          label: r.label,
          url: r.url,
          resourceType: (r.resource_type === 'drive_file' ? 'drive_file' : 'link') as 'link' | 'drive_file',
          driveFileName: r.drive_file_name ?? null,
          driveIconUrl: r.drive_icon_url ?? null,
          driveWebViewLink: r.drive_web_view_link ?? null,
        }));

      const projectVisibility = collapseProjectVisibility(projectVisRows ?? [], projectIndivRows ?? []);

      const authEmail = sessionData.session?.user?.email ?? null;
      const currentPersonRow = (peopleRows ?? []).find((r: { email: string }) => r.email === authEmail);
      const currentUserName: string = (currentPersonRow as { name?: string } | undefined)?.name ?? '';
      const currentPersonId: string = (currentPersonRow as { id?: string } | undefined)?.id ?? '';
      const currentUserRole: UserRole = parseRole((currentPersonRow as { role?: string } | undefined)?.role);

      setState(prev => ({
        ...prev, loading: false, error: null, currentUserName, currentUserRole, currentPersonId,
        people, groups, bigEvents, smallEvents,
        tasks, components, eventVisibility, resources,
        projects, projectItems, projectResources, projectVisibility,
        myTaskOrder,
      }));
    }

    try {
      await Promise.race([
        queryAll(),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Data load timed out after 15s')), 15000)
        ),
      ]);
    } catch (err) {
      console.error('[loadData] failed:', err);
      setState(prev => ({ ...prev, error: 'Failed to load data. Please refresh the page.' }));
    } finally {
      setState(prev => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { data } = await Promise.race([
          supabase.auth.getSession(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('getSession timed out after 8s')), 8000)
          ),
        ]);
        if (!data.session) {
          window.location.reload();
          return;
        }
        loadData();
      } catch {
        window.location.reload();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [loadData]);

  // Refetch while the tab stays open.
  //
  // Every value in state is a snapshot from page load. The visibilitychange
  // handler above covers tab-away-and-back, but someone who sits on the app
  // without switching tabs never sees anything change -- and, more seriously,
  // never loses access that was revoked. The rows are already in their browser
  // memory: RLS blocks new fetches, but nothing was fetching. So revoking
  // someone's access had no effect on an open session.
  //
  // loadData() reads everything back through RLS, so anything the person can no
  // longer see simply does not come back and drops out of state. That makes
  // this poll the enforcement point, not just a freshness nicety.
  //
  // Deliberately NOT a websocket subscription: this is a ~40-person tool where
  // people mostly work independently, and a 2-minute poll closes the security
  // gap for a fraction of the complexity. Only polls while the tab is visible,
  // so a backgrounded tab costs nothing.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') loadData();
    }, 120_000);
    return () => clearInterval(id);
  }, [loadData]);

  // -- Cross-tab sync ---------------------------------------------------------
  // The 2-minute poll above bounds staleness at ~2 minutes, which is what made
  // BUG-018/019 possible: a second tab kept showing a value -- or a whole row --
  // that another tab had already changed or deleted, and would accept edits
  // against it. Both bugs are described as one person with a couple of tabs
  // open, which is exactly what BroadcastChannel addresses: tabs of the same
  // browser can signal each other directly, with no server, no websocket, and
  // no new credentials.
  //
  // The message carries NO data, only "something changed" -- every tab that
  // hears it refetches through loadData, which reads back through RLS. So this
  // keeps the poll's property of being an enforcement point, not a data
  // channel: a tab can never receive a row it is not allowed to see. It is a
  // faster trigger for the same refetch, not a new trust path.
  //
  // Cross-DEVICE staleness (laptop and phone at once) is still bounded by the
  // 2-minute poll, deliberately: that is rarer and does not warrant a realtime
  // backend for a ~40-person tool.
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('utmsu-pm-sync');
    syncChannelRef.current = channel;

    // Coalesce a burst of edits from another tab into one refetch.
    let pending: ReturnType<typeof setTimeout> | null = null;
    channel.onmessage = (e) => {
      if (e.data !== 'data-changed') return;
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => { pending = null; loadData(); }, 250);
    };

    return () => {
      if (pending) clearTimeout(pending);
      channel.close();
      syncChannelRef.current = null;
    };
  }, [loadData]);

  // Tell other tabs of this browser that they should refetch. Called after a
  // write lands; wrapped so a browser without BroadcastChannel is a no-op.
  const broadcastMutation = () => {
    syncChannelRef.current?.postMessage('data-changed');
  };

  // -- Guarded writes ---------------------------------------------------------
  // A refused write is not an error. PostgREST answers an UPDATE or DELETE that
  // RLS denied -- or that matched a row which no longer exists -- with success
  // and zero rows affected, so `error` comes back null. Every optimistic edit in
  // this store used to read that as a save: the new value stayed on screen,
  // nothing told the user, and it was gone on the next reload (BUG-017),
  // including on rows another tab had already deleted (BUG-018).
  //
  // Appending `.select()` makes the affected rows observable, and an empty array
  // is the refusal signal. Checking `error` alone never catches this.
  //
  // A refusal also triggers a refetch. The client's copy of that row is
  // demonstrably out of step with the database, and loadData reads back through
  // RLS -- so a row the user may no longer see, or that no longer exists, drops
  // out of state instead of lingering as a phantom that accepts further edits.
  const WRITE_REFUSED =
    "Couldn't save — you may no longer have permission to change this, or it was deleted.";

  // Returns the failure message, or undefined on success. Use this where the
  // caller already threads `{ error }` back to a form that displays it
  // (AccessSection, the delete dialogs) so the message lands next to the control
  // the user just used rather than in a detached toast.
  const checkWrite = async (
    context: string,
    op: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  ): Promise<string | undefined> => {
    const { data, error } = await op;
    if (error) {
      console.error(`[${context}] failed:`, error);
      return error.message;
    }
    if (!data || data.length === 0) {
      console.error(`[${context}] refused: zero rows affected (RLS denial, or the row is gone)`);
      void loadData();
      return WRITE_REFUSED;
    }
    // A write landed. Every guarded edit, access change and undo revert funnels
    // through here, so this one call tells other tabs to refetch (BUG-018/019).
    broadcastMutation();
    return undefined;
  };

  // Same check, for the click-driven edits that have no form to report into.
  const settleWrite = async (
    context: string,
    op: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  ): Promise<boolean> => {
    const message = await checkWrite(context, op);
    if (message) setState(s => ({ ...s, writeError: message }));
    return !message;
  };

  const dismissWriteError = () => setState(prev => ({ ...prev, writeError: null }));

  const addEventTab = (id: string, name: string, type: 'big' | 'small') => {
    setState(prev => {
      if (prev.openEventTabs.find(tab => tab.id === id)) return prev;
      return { ...prev, openEventTabs: [...prev.openEventTabs, { id, name, type }] };
    });
  };

  const removeEventTab = (id: string) => setState(prev => ({
    ...prev, openEventTabs: prev.openEventTabs.filter(tab => tab.id !== id),
  }));

  const updateTaskStatus = async (taskId: string, status: Status) => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, status } : t) }));
    const ok = await settleWrite(
      'updateTaskStatus',
      supabase.from('tasks').update({ status }).eq('id', taskId).select('id'),
    );
    if (!ok) {
      if (old) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, status: old.status } : t) }));
      return;
    }
    if (old && old.status !== status) {
      const previous = old.status;
      registerUndo('Status changed to ' + status, async () => {
        setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, status: previous } : t) }));
        // The revert needs the same guard as the edit: without it the toast
        // reports an undo the database refused, which is a worse lie than the
        // original silent failure -- the user believes they put it back.
        const reverted = await settleWrite(
          'updateTaskStatus:undo',
          supabase.from('tasks').update({ status: previous }).eq('id', taskId).select('id'),
        );
        if (!reverted) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, status } : t) }));
      });
    }
  };

  // Deep link for a task, resolved from whichever parent it hangs off. Shared
  // by createTask and both owner setters so the three can't drift.
  const taskUrlFor = (t: { eventId?: string | null; projectId?: string | null } | undefined): string => {
    if (!t) return '/my-work';
    if (t.eventId) {
      return state.bigEvents.some(e => e.id === t.eventId)
        ? `/big-events/${t.eventId}`
        : `/small-events/${t.eventId}`;
    }
    if (t.projectId) return `/projects/${t.projectId}`;
    return '/my-work';
  };

  const updateTaskOwner = async (taskId: string, owner: string | null, ownerId: string | null = null) => {
    const old = state.tasks.find(t => t.id === taskId);
    // The id fields move with the names. my-work and my-tasks filter on
    // ownerId/ownerGroupId, so leaving them stale would drop a task the user
    // just assigned to themselves until the next reload.
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, owner, ownerGroup: null, ownerId, ownerGroupId: null } : t) }));
    const ok = await settleWrite(
      'updateTaskOwner',
      supabase.from('tasks').update({ owner, owner_group: null, owner_id: ownerId, owner_group_id: null }).eq('id', taskId).select('id'),
    );
    if (!ok) {
      if (old) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, owner: old.owner, ownerGroup: old.ownerGroup, ownerId: old.ownerId, ownerGroupId: old.ownerGroupId } : t) }));
      return;
    }
    if (old) {
      const prev = { owner: old.owner, ownerId: old.ownerId, ownerGroup: old.ownerGroup, ownerGroupId: old.ownerGroupId };
      const applied = { owner, ownerId, ownerGroup: null, ownerGroupId: null };
      registerUndo('Assignee changed', async () => {
        setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...prev } : t) }));
        const reverted = await settleWrite(
          'updateTaskOwner:undo',
          supabase.from('tasks').update({
            owner: prev.owner, owner_id: prev.ownerId,
            owner_group: prev.ownerGroup, owner_group_id: prev.ownerGroupId,
          }).eq('id', taskId).select('id'),
        );
        if (!reverted) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...applied } : t) }));
      });
    }
    // Being handed a task is the moment that matters, and it used to be
    // silent -- notifyCreated only ever fired at creation, so the common
    // "add a row, then pick an owner" flow told nobody. Only fire when there
    // is actually an assignee (clearing the owner should not notify).
    if (ownerId) {
      notifyAssigned({
        entityType: 'task',
        entityId: taskId,
        personIds: [ownerId],
        title: 'Assigned to you',
        body: assignedByBody(old?.task ?? '', state.currentUserName),
        url: taskUrlFor(old),
      });
    }
  };

  const updateTaskOwnerGroup = async (taskId: string, ownerGroup: string | null, ownerGroupId: string | null = null) => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, owner: null, ownerGroup, ownerId: null, ownerGroupId } : t) }));
    const ok = await settleWrite(
      'updateTaskOwnerGroup',
      supabase.from('tasks').update({ owner: null, owner_group: ownerGroup, owner_id: null, owner_group_id: ownerGroupId }).eq('id', taskId).select('id'),
    );
    if (!ok) {
      if (old) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, owner: old.owner, ownerGroup: old.ownerGroup, ownerId: old.ownerId, ownerGroupId: old.ownerGroupId } : t) }));
      return;
    }
    if (old) {
      const prev = { owner: old.owner, ownerId: old.ownerId, ownerGroup: old.ownerGroup, ownerGroupId: old.ownerGroupId };
      const applied = { owner: null, ownerId: null, ownerGroup, ownerGroupId };
      registerUndo('Assignee changed', async () => {
        setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...prev } : t) }));
        const reverted = await settleWrite(
          'updateTaskOwnerGroup:undo',
          supabase.from('tasks').update({
            owner: prev.owner, owner_id: prev.ownerId,
            owner_group: prev.ownerGroup, owner_group_id: prev.ownerGroupId,
          }).eq('id', taskId).select('id'),
        );
        if (!reverted) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...applied } : t) }));
      });
    }
    // Group assignment fans out to every member. The route verifies each id
    // against get_creation_recipients, which expands owner_group_id through
    // group_members -- so these are checked, not taken on trust.
    if (ownerGroupId) {
      const memberIds = (state.groups.find(g => g.id === ownerGroupId)?.memberIds ?? [])
        .filter((id): id is string => !!id);
      notifyAssigned({
        entityType: 'task',
        entityId: taskId,
        personIds: memberIds,
        title: 'Assigned to your group',
        body: assignedByBody(old?.task ?? '', state.currentUserName),
        url: taskUrlFor(old),
      });
    }
  };

  const updateTaskName = async (taskId: string, task: string) => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, task } : t) }));
    const ok = await settleWrite(
      'updateTaskName',
      supabase.from('tasks').update({ task }).eq('id', taskId).select('id'),
    );
    if (!ok && old) {
      setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, task: old.task } : t) }));
    }
  };

  const updateTaskDueDate = async (taskId: string, dueDate: string | null) => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, dueDate } : t) }));
    const ok = await settleWrite(
      'updateTaskDueDate',
      supabase.from('tasks').update({ due_date: dueDate }).eq('id', taskId).select('id'),
    );
    if (!ok) {
      if (old) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, dueDate: old.dueDate } : t) }));
      return;
    }
    if (old && old.dueDate !== dueDate) {
      const previous = old.dueDate;
      registerUndo('Due date updated', async () => {
        setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, dueDate: previous } : t) }));
        const reverted = await settleWrite(
          'updateTaskDueDate:undo',
          supabase.from('tasks').update({ due_date: previous }).eq('id', taskId).select('id'),
        );
        if (!reverted) setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, dueDate } : t) }));
      });
    }
  };

  // The "details" field behind the task drawer. Debounced by the caller, not
  // here -- this is a plain guarded write like the other four.
  const updateTaskNotes = async (taskId: string, notes: string) => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, notes } : t) }));
    const ok = await settleWrite(
      'updateTaskNotes',
      supabase.from('tasks').update({ notes }).eq('id', taskId).select('id'),
    );
    if (!ok && old) {
      setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, notes: old.notes } : t) }));
    }
  };

  const addTask = async (eventId: string | null, projectId?: string | null, parentProjectItemId?: string | null) => {
    const tempId = `t${Date.now()}`;
    setState(prev => ({ ...prev, tasks: [...prev.tasks, { id: tempId, eventId: eventId ?? null, projectId: projectId ?? null, parentProjectItemId: parentProjectItemId ?? null, task: '', owner: null, ownerGroup: null, ownerId: null, ownerGroupId: null, dueDate: null, status: 'Not started', notes: '', createdAt: null, createdBy: state.currentPersonId ?? null }] }));
    const insertData: Record<string, unknown> = { task: '', owner: null, owner_group: null, due_date: null, status: 'Not started', notes: '' };
    if (eventId) insertData.event_id = eventId;
    if (projectId) insertData.project_id = projectId;
    if (parentProjectItemId) insertData.parent_project_item_id = parentProjectItemId;
    const { data } = await supabase.from('tasks').insert(insertData).select('id, created_at').single();
    if (data) {
      setState(prev => ({ ...prev, tasks: prev.tasks.map(t => t.id === tempId ? { ...t, id: data.id, createdAt: data.created_at ?? null } : t) }));
      broadcastMutation();
    }
  };

  const createTask = async (data: { eventId?: string | null; projectId?: string | null; parentProjectItemId?: string | null; task: string; owner: string | null; ownerId?: string | null; ownerGroup: string | null; ownerGroupId?: string | null; status: Status; dueDate: string | null }) => {
    const { data: newId, error: idError } = await supabase.rpc('next_task_id');
    if (idError || !newId) { console.error('[createTask] id generation failed:', idError); return; }
    const newTask: Task = { id: newId, eventId: data.eventId ?? null, projectId: data.projectId ?? null, parentProjectItemId: data.parentProjectItemId ?? null, task: data.task, owner: data.owner, ownerGroup: data.ownerGroup, ownerId: data.ownerId ?? null, ownerGroupId: data.ownerGroupId ?? null, dueDate: data.dueDate, status: data.status, notes: '', createdAt: null, createdBy: state.currentPersonId ?? null };
    setState(prev => ({ ...prev, tasks: [...prev.tasks, newTask] }));
    const insertData: Record<string, unknown> = { id: newId, task: data.task, owner: data.owner, owner_id: data.ownerId ?? null, owner_group: data.ownerGroup, owner_group_id: data.ownerGroupId ?? null, due_date: data.dueDate, status: data.status, notes: '' };
    if (data.eventId) insertData.event_id = data.eventId;
    if (data.projectId) insertData.project_id = data.projectId;
    if (data.parentProjectItemId) insertData.parent_project_item_id = data.parentProjectItemId;
    const { data: inserted, error } = await supabase.from('tasks').insert(insertData).select('id, created_at').single();
    if (error) { console.error('[createTask] insert failed:', error); return; }
    if (inserted?.created_at) {
      setState(prev => ({ ...prev, tasks: prev.tasks.map(t => t.id === newId ? { ...t, createdAt: inserted.created_at } : t) }));
    }
    broadcastMutation();
    const taskUrl = taskUrlFor({ eventId: data.eventId, projectId: data.projectId });
    notifyCreated({ entityType: 'task', entityId: newId, title: 'New Task', body: createdByBody(data.task, state.currentUserName), url: taskUrl });
  };

  // -- Personal tasks -----------------------------------------------------
  // The zero-friction path behind My Work: a title is the whole form. No
  // parent, no assignee prompt, no due date. The row is private (tasks_select
  // resolves parentless rows on ownership alone) and can be attached to a real
  // event or project later, at which point it stops being personal.
  //
  // Returns the new id so the caller can focus or open it; null if the insert
  // was refused, in which case the optimistic row is already gone.
  const createPersonalTask = async (title: string): Promise<string | null> => {
    const trimmed = title.trim();
    if (!trimmed) return null;

    const { data: newId, error: idError } = await supabase.rpc('next_task_id');
    if (idError || !newId) {
      console.error('[createPersonalTask] id generation failed:', idError);
      setState(s => ({ ...s, writeError: 'Could not create the task.' }));
      return null;
    }

    const optimistic: Task = {
      id: newId, eventId: null, projectId: null, parentProjectItemId: null,
      task: trimmed, owner: state.currentUserName, ownerGroup: null,
      ownerId: state.currentPersonId || null, ownerGroupId: null,
      dueDate: null, status: 'Not started', notes: '',
      createdAt: new Date().toISOString(), createdBy: state.currentPersonId || null,
    };
    setState(prev => ({ ...prev, tasks: [...prev.tasks, optimistic] }));

    const { data: inserted, error } = await supabase.from('tasks').insert({
      id: newId, task: trimmed,
      owner: state.currentUserName, owner_id: state.currentPersonId || null,
      owner_group: null, owner_group_id: null,
      due_date: null, status: 'Not started', notes: '',
    }).select('id, created_at').single();

    if (error) {
      console.error('[createPersonalTask] insert failed:', error);
      setState(prev => ({
        ...prev,
        tasks: prev.tasks.filter(t => t.id !== newId),
        writeError: 'Could not create the task.',
      }));
      return null;
    }

    if (inserted?.created_at) {
      setState(prev => ({ ...prev, tasks: prev.tasks.map(t => t.id === newId ? { ...t, createdAt: inserted.created_at } : t) }));
    }
    broadcastMutation();
    // Deliberately no notifyCreated: nobody else can see this row, so there is
    // nobody to tell.
    return newId;
  };

  // Attaching a personal task to something real, or detaching it back. The one
  // write that changes which rules govern a task, so it goes through the
  // guarded path -- RLS refuses a parent the person cannot reach, and that
  // refusal has to show up rather than being swallowed.
  const setTaskParent = async (
    taskId: string,
    parent: { eventId?: string | null; projectId?: string | null; parentProjectItemId?: string | null } | null,
  ): Promise<{ error?: string }> => {
    const old = state.tasks.find(t => t.id === taskId);
    if (!old) return { error: 'That task is gone.' };

    const next = {
      eventId: parent?.eventId ?? null,
      projectId: parent?.projectId ?? null,
      parentProjectItemId: parent?.parentProjectItemId ?? null,
    };
    setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...next } : t) }));

    const ok = await settleWrite(
      'setTaskParent',
      supabase.from('tasks').update({
        event_id: next.eventId,
        project_id: next.projectId,
        parent_project_item_id: next.parentProjectItemId,
      }).eq('id', taskId).select('id'),
    );
    if (!ok) {
      setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, eventId: old.eventId, projectId: old.projectId, parentProjectItemId: old.parentProjectItemId } : t) }));
      return { error: 'Could not move that task.' };
    }

    const previous = { eventId: old.eventId, projectId: old.projectId, parentProjectItemId: old.parentProjectItemId };
    registerUndo(next.eventId || next.projectId ? 'Task moved' : 'Task made personal', async () => {
      setState(s => ({ ...s, tasks: s.tasks.map(t => t.id === taskId ? { ...t, ...previous } : t) }));
      await settleWrite(
        'setTaskParent:undo',
        supabase.from('tasks').update({
          event_id: previous.eventId,
          project_id: previous.projectId,
          parent_project_item_id: previous.parentProjectItemId,
        }).eq('id', taskId).select('id'),
      );
    });
    return {};
  };

  // -- Moving a subproject --------------------------------------------------
  // Re-parenting is one RPC rather than a client-side cascade: the item, its
  // root project and every descendant's root project have to move together or
  // not at all, and move_project_item() does that in one transaction with the
  // permission and cycle checks alongside it.
  //
  // The optimistic update mirrors only what the caller can see change -- the
  // dragged item and its subtree -- and is rolled back wholesale on refusal,
  // because a half-applied tree is worse than a stale one.
  const moveProjectItem = async (
    itemId: string,
    newParentItemId: string | null,
    newRootProjectId?: string | null,
  ): Promise<{ error?: string }> => {
    const previous = state.projectItems;
    const item = previous.find(i => i.id === itemId);
    if (!item) return { error: 'That subproject is gone.' };

    const targetRoot = newParentItemId
      ? previous.find(i => i.id === newParentItemId)?.rootProjectId ?? item.rootProjectId
      : (newRootProjectId ?? item.rootProjectId);

    // Refuse locally what the database would refuse anyway, so the obvious
    // mistake produces a sentence rather than a round trip and a toast.
    if (newParentItemId === itemId) return { error: 'A subproject cannot go inside itself.' };
    if (newParentItemId) {
      const ancestors = projectItemLineage(newParentItemId).map(i => i.id);
      if (ancestors.includes(itemId)) {
        return { error: 'A subproject cannot go inside one of its own subprojects.' };
      }
    }

    const descendants = new Set<string>();
    const collect = (parentId: string) => {
      for (const child of previous) {
        if (child.parentItemId === parentId && !descendants.has(child.id)) {
          descendants.add(child.id);
          collect(child.id);
        }
      }
    };
    collect(itemId);

    setState(s => ({
      ...s,
      projectItems: s.projectItems.map(i => {
        if (i.id === itemId) return { ...i, parentItemId: newParentItemId, rootProjectId: targetRoot };
        if (descendants.has(i.id)) return { ...i, rootProjectId: targetRoot };
        return i;
      }),
    }));

    const { error } = await supabase.rpc('move_project_item', {
      p_item_id: itemId,
      p_new_parent_item_id: newParentItemId,
      p_new_root_project_id: newRootProjectId ?? null,
    });

    if (error) {
      setState(s => ({ ...s, projectItems: previous }));
      // The function raises with a sentence written for a person; anything
      // else is a genuine fault and should not be shown raw.
      const message = error.message?.includes('permission') || error.message?.includes('cannot')
        ? error.message
        : 'Could not move that subproject.';
      setState(s => ({ ...s, writeError: message }));
      return { error: message };
    }

    broadcastMutation();
    registerUndo('Subproject moved', async () => {
      const back = await supabase.rpc('move_project_item', {
        p_item_id: itemId,
        p_new_parent_item_id: item.parentItemId,
        p_new_root_project_id: item.rootProjectId,
      });
      if (back.error) setState(s => ({ ...s, writeError: 'Could not move it back.' }));
      else setState(s => ({ ...s, projectItems: previous }));
    });
    return {};
  };

  // -- My Work ordering ---------------------------------------------------
  // Private per person: the same task sits in one person's list and in its
  // event's table, and dragging it here must not reshuffle that table for
  // everyone else. Hence my_task_order rather than a column on tasks.
  //
  // The whole list is renumbered on each drop rather than a midpoint being
  // computed. One round trip either way, no float-exhaustion or tie-breaking
  // edge cases, and these lists are tens of rows.
  const reorderMyTasks = async (orderedTaskIds: string[]): Promise<void> => {
    if (!state.currentPersonId) return;
    const positions: Record<string, number> = {};
    orderedTaskIds.forEach((id, i) => { positions[id] = i * 1024; });

    const previous = state.myTaskOrder;
    setState(s => ({ ...s, myTaskOrder: { ...s.myTaskOrder, ...positions } }));

    const { error } = await supabase.from('my_task_order').upsert(
      orderedTaskIds.map(id => ({ person_id: state.currentPersonId, task_id: id, position: positions[id] })),
      { onConflict: 'person_id,task_id' },
    );
    if (error) {
      console.error('[reorderMyTasks] failed:', error);
      setState(s => ({ ...s, myTaskOrder: previous, writeError: 'Could not save that order.' }));
    }
  };

  const deleteTask = async (taskId: string): Promise<{ error?: string }> => {
    const old = state.tasks.find(t => t.id === taskId);
    setState(prev => ({ ...prev, tasks: prev.tasks.filter(t => t.id !== taskId) }));
    const result = await softDelete('task', taskId, 'Deleted "' + (old?.task || 'task') + '"');
    if (result.error && old) {
      setState(prev => ({ ...prev, tasks: [...prev.tasks, old] }));
    }
    return result;
  };

  const createSmallEvent = async (data: { name: string; priority: Priority; owners: string[]; ownerIds?: string[]; status: Status; startDate: string | null; endDate: string | null; startTime?: string | null; endTime?: string | null; visibilityGroups?: string[]; visibilityIndividuals?: { id?: string; name: string; relationship: 'owner' | 'collaborator' }[] }): Promise<string> => {
    const { data: newId, error: idError } = await supabase.rpc('next_small_event_id');
    if (idError || !newId) throw new Error(`Failed to generate small event ID: ${idError?.message}`);

    const baseIndividuals = data.visibilityIndividuals ?? [];
    const creatorName = state.currentUserName;
    const creatorId = state.currentPersonId || undefined;

    // The one list of who gets access, written below and mirrored into the
    // optimistic state so what appears on screen is exactly what the next
    // refetch will read back. See buildAccessRows.
    const accessRows = buildAccessRows(
      creatorName ? { id: creatorId ?? null, name: creatorName } : null,
      data.owners.map((name, i) => ({
        id: data.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null,
        name,
      })),
      baseIndividuals
    );
    const ownerRows = accessRows.filter(r => r.relationship === 'owner');
    // collapseVisibility keeps only collaborators in `individuals`; owners are
    // carried on the event itself. Mirrored here so the optimistic shape
    // matches the loaded shape.
    const individuals: AccessPerson[] = accessRows
      .filter(r => r.relationship === 'collaborator')
      .map(r => ({ id: r.person_id, name: r.person_name }));

    // Only the groups explicitly selected by the creator get access — no groups by default
    const groupsMap: { [groupId: string]: GroupAccess } = Object.fromEntries((data.visibilityGroups ?? []).map(id => [id, 'collaborator' as GroupAccess]));

    const newEvent: SmallEvent = { id: newId, name: data.name, priority: data.priority, owners: ownerRows.map(r => r.person_name), ownerIds: ownerRows.map(r => r.person_id), status: data.status, startDate: data.startDate, endDate: data.endDate, startTime: data.startTime ?? null, endTime: data.endTime ?? null, planningDoc: '', budget: '', createdAt: null, createdBy: creatorId ?? null };
    const newVis: EventVisibility = { eventId: newId, eventType: 'small', groups: groupsMap, individuals };

    setState(prev => ({ ...prev, smallEvents: [...prev.smallEvents, newEvent], eventVisibility: [...prev.eventVisibility, newVis] }));

    // Guard the main insert. Without this a refused/failed insert left the phantom
    // event on screen, the follow-up owner/access inserts failed silently against
    // a row that never existed, and — worst — the "New Event" push still fired to
    // staff for an event nobody could open. createProject already guards this way.
    const { error: insertError } = await supabase.from('small_events').insert({ id: newId, name: data.name, priority: data.priority, status: data.status, start_date: data.startDate, end_date: data.endDate, start_time: data.startTime ?? null, end_time: data.endTime ?? null, planning_doc: '', budget: '' });
    if (insertError) {
      console.error('[createSmallEvent] insert failed:', insertError);
      setState(prev => ({
        ...prev,
        smallEvents: prev.smallEvents.filter(e => e.id !== newId),
        eventVisibility: prev.eventVisibility.filter(v => v.eventId !== newId),
      }));
      throw new Error(insertError.message);
    }
    // Group access is granted here at creation time. A refusal used to be
    // discarded, leaving an event that looks shared and is not.
    //
    // The emptiness guard is required, not defensive: no groups is the DEFAULT
    // (see groupsMap above), and an insert of [] returns zero rows, which
    // settleWrite would otherwise read as a refusal and report to the user on
    // almost every event creation.
    if (Object.keys(groupsMap).length > 0) {
      await settleWrite(
        'createSmallEvent:visibility',
        supabase.from('event_visibility').insert(Object.entries(groupsMap).map(([gid, canSee]) => ({ event_id: newId, event_type: 'small', group_id: gid, can_see: canSee }))).select('event_id'),
      );
    }

    // Owners AND collaborators, in one insert. This is the table both loadData
    // and every RLS policy read, so an owner missing from here is an owner who
    // does not exist. It was previously three inserts that between them omitted
    // the Owners picker entirely -- see buildAccessRows.
    //
    // settleWrite, not a bare insert: the old calls discarded their errors, so a
    // rejected access row was indistinguishable from a successful one and the
    // only symptom was an owner quietly vanishing on the next refetch.
    if (accessRows.length > 0) {
      await settleWrite(
        'createSmallEvent:access',
        supabase.from('event_individual_access')
          .insert(accessRows.map(r => ({ event_id: newId, event_type: 'small', ...r })))
          .select('event_id'),
      );
    }

    // small_event_owners is legacy: nothing reads it but one surviving branch of
    // small_events_select, and the row above already satisfies that policy by
    // another route. Kept in step anyway rather than dropped here — retiring
    // these tables is its own decision, recorded in testing/CLOSEOUT.md §7c.
    if (ownerRows.length > 0) {
      await supabase.from('small_event_owners')
        .insert(ownerRows.map(r => ({ small_event_id: newId, person_id: r.person_id })));
    }

    notifyCreated({ entityType: 'small_event', entityId: newId, title: 'New Small Event', body: createdByBody(data.name, creatorName), url: `/small-events/${newId}` });

    return newId;
  };

  const createBigEvent = async (data: { name: string; priority: Priority; owners: string[]; ownerIds?: string[]; status: Status; startDate: string | null; endDate: string | null; startTime?: string | null; endTime?: string | null; visibilityGroups?: string[]; visibilityIndividuals?: { id?: string; name: string; relationship: 'owner' | 'collaborator' }[] }): Promise<string> => {
    const { data: newId, error: idError } = await supabase.rpc('next_big_event_id');
    if (idError || !newId) throw new Error(`Failed to generate big event ID: ${idError?.message}`);

    const baseIndividuals = data.visibilityIndividuals ?? [];
    const creatorName = state.currentUserName;
    const creatorId = state.currentPersonId || undefined;

    // Identical to createSmallEvent — see the notes there and on buildAccessRows.
    const accessRows = buildAccessRows(
      creatorName ? { id: creatorId ?? null, name: creatorName } : null,
      data.owners.map((name, i) => ({
        id: data.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null,
        name,
      })),
      baseIndividuals
    );
    const ownerRows = accessRows.filter(r => r.relationship === 'owner');
    const individuals: AccessPerson[] = accessRows
      .filter(r => r.relationship === 'collaborator')
      .map(r => ({ id: r.person_id, name: r.person_name }));

    // Only the groups explicitly selected by the creator get access — no groups by default
    const groupsMap: { [groupId: string]: GroupAccess } = Object.fromEntries((data.visibilityGroups ?? []).map(id => [id, 'collaborator' as GroupAccess]));

    const newEvent: BigEvent = { id: newId, name: data.name, priority: data.priority, owners: ownerRows.map(r => r.person_name), ownerIds: ownerRows.map(r => r.person_id), status: data.status, startDate: data.startDate, endDate: data.endDate, startTime: data.startTime ?? null, endTime: data.endTime ?? null, planningDoc: '', budget: '', createdAt: null, createdBy: creatorId ?? null };
    const newVis: EventVisibility = { eventId: newId, eventType: 'big', groups: groupsMap, individuals };

    setState(prev => ({ ...prev, bigEvents: [...prev.bigEvents, newEvent], eventVisibility: [...prev.eventVisibility, newVis] }));

    // Guarded exactly like createSmallEvent — see the note there.
    const { error: insertError } = await supabase.from('big_events').insert({ id: newId, name: data.name, priority: data.priority, status: data.status, start_date: data.startDate, end_date: data.endDate, start_time: data.startTime ?? null, end_time: data.endTime ?? null, planning_doc: '', budget: '' });
    if (insertError) {
      console.error('[createBigEvent] insert failed:', insertError);
      setState(prev => ({
        ...prev,
        bigEvents: prev.bigEvents.filter(e => e.id !== newId),
        eventVisibility: prev.eventVisibility.filter(v => v.eventId !== newId),
      }));
      throw new Error(insertError.message);
    }
    // big_event_owners is deader than its small sibling: NO big-event policy
    // has ever read it (20260716000014). Kept in step for the same reason —
    // retiring it is CLOSEOUT §7c's decision, not this fix's.
    if (ownerRows.length > 0) {
      await supabase.from('big_event_owners').insert(ownerRows.map(r => ({
        big_event_id: newId,
        person_name: r.person_name,
        person_id: r.person_id,
      })));
    }
    // Skipped when empty — see the note in createSmallEvent.
    if (Object.keys(groupsMap).length > 0) {
      await settleWrite(
        'createBigEvent:visibility',
        supabase.from('event_visibility').insert(Object.entries(groupsMap).map(([gid, canSee]) => ({ event_id: newId, event_type: 'big', group_id: gid, can_see: canSee }))).select('event_id'),
      );
    }

    // The rows that actually grant access — owners included. See createSmallEvent.
    if (accessRows.length > 0) {
      await settleWrite(
        'createBigEvent:access',
        supabase.from('event_individual_access')
          .insert(accessRows.map(r => ({ event_id: newId, event_type: 'big', ...r })))
          .select('event_id'),
      );
    }

    notifyCreated({ entityType: 'big_event', entityId: newId, title: 'New Big Event', body: createdByBody(data.name, creatorName), url: `/big-events/${newId}` });

    return newId;
  };

  const updateSmallEvent = async (id: string, updates: Partial<SmallEvent> & { ownerIds?: string[] }) => {
    const old = state.smallEvents.find(e => e.id === id);
    setState(s => ({ ...s, smallEvents: s.smallEvents.map(e => e.id === id ? { ...e, ...updates } : e) }));
    const db: Record<string, unknown> = {};
    if (updates.name !== undefined) db.name = updates.name;
    if (updates.priority !== undefined) db.priority = updates.priority;
    if (updates.status !== undefined) db.status = updates.status;
    if (updates.startDate !== undefined) db.start_date = updates.startDate;
    if (updates.endDate !== undefined) db.end_date = updates.endDate;
    if (updates.startTime !== undefined) db.start_time = updates.startTime;
    if (updates.endTime !== undefined) db.end_time = updates.endTime;
    if (updates.planningDoc !== undefined) db.planning_doc = updates.planningDoc;
    if (updates.budget !== undefined) db.budget = updates.budget;
    if (Object.keys(db).length > 0) {
      // .select() so an RLS denial is detectable. Without it PostgREST reports
      // no error and no rows for a denied update, the optimistic state above
      // stands, and the UI shows an edit that never reached the database --
      // silently, forever. updateBigEvent already guards this way; this one
      // did not, which made a rejected date edit look like a successful one.
      const { data: updated, error } = await supabase.from('small_events').update(db).eq('id', id).select('id');
      if (error || (updated && updated.length === 0)) {
        console.error('[updateSmallEvent] failed or RLS denied (0 rows):', { error, updated });
        if (old) setState(s => ({ ...s, smallEvents: s.smallEvents.map(e => e.id === id ? old : e) }));
      }
    }
    if (updates.owners !== undefined) {
      const previousOwners = old?.owners ?? [];
      const { error: ownerError } = await syncEventOwners(id, 'small', updates.owners, updates.ownerIds);
      if (ownerError) {
        console.error('[updateSmallEvent] owner sync failed:', ownerError);
        if (old) setState(s => ({ ...s, smallEvents: s.smallEvents.map(e => e.id === id ? old : e) }));
        return;
      }
      // Being added as an owner after creation used to notify nobody -- only
      // creation ever did. Notify the newly added, never the pre-existing.
      const addedIds = updates.owners
        .map((name, i) => (previousOwners.includes(name)
          ? null
          : updates.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null))
        .filter((pid): pid is string => !!pid);
      notifyAssigned({
        entityType: 'small_event',
        entityId: id,
        personIds: addedIds,
        title: 'Added to an event',
        body: addedByBody(updates.name ?? old?.name ?? '', state.currentUserName),
        url: `/small-events/${id}`,
      });
    }
  };

  const deleteSmallEvent = async (id: string): Promise<{ error?: string }> => {
    const old = state.smallEvents.find(e => e.id === id);
    const oldTasks = state.tasks.filter(t => t.eventId === id);
    setState(prev => ({
      ...prev,
      smallEvents: prev.smallEvents.filter(e => e.id !== id),
      tasks: prev.tasks.filter(t => t.eventId !== id),
    }));
    const result = await softDelete('small_event', id, 'Deleted "' + (old?.name || 'event') + '"');
    if (result.error) {
      setState(prev => ({
        ...prev,
        smallEvents: old ? [...prev.smallEvents, old] : prev.smallEvents,
        tasks: [...prev.tasks, ...oldTasks],
      }));
    }
    return result;
  };

  const updateBigEvent = async (id: string, updates: Partial<BigEvent> & { ownerIds?: string[] }) => {
    const old = state.bigEvents.find(e => e.id === id);
    setState(s => ({ ...s, bigEvents: s.bigEvents.map(e => e.id === id ? { ...e, ...updates } : e) }));
    const db: Record<string, unknown> = {};
    if (updates.name !== undefined) db.name = updates.name;
    if (updates.priority !== undefined) db.priority = updates.priority;
    if (updates.status !== undefined) db.status = updates.status;
    if (updates.startDate !== undefined) db.start_date = updates.startDate;
    if (updates.endDate !== undefined) db.end_date = updates.endDate;
    if (updates.startTime !== undefined) db.start_time = updates.startTime;
    if (updates.endTime !== undefined) db.end_time = updates.endTime;
    if (updates.planningDoc !== undefined) db.planning_doc = updates.planningDoc;
    if (updates.budget !== undefined) db.budget = updates.budget;
    if (Object.keys(db).length > 0) {
      const { data: updated, error } = await supabase.from('big_events').update(db).eq('id', id).select('id');
      if (error || (updated && updated.length === 0)) {
        console.error('[updateBigEvent] failed or RLS denied (0 rows):', { error, updated });
        if (old) setState(s => ({ ...s, bigEvents: s.bigEvents.map(e => e.id === id ? old : e) }));
      }
    }
    if (updates.owners !== undefined) {
      const previousOwners = old?.owners ?? [];
      const { error: ownerError } = await syncEventOwners(id, 'big', updates.owners, updates.ownerIds);
      if (ownerError) {
        console.error('[updateBigEvent] owner sync failed:', ownerError);
        if (old) setState(s => ({ ...s, bigEvents: s.bigEvents.map(e => e.id === id ? old : e) }));
        return;
      }
      const addedIds = updates.owners
        .map((name, i) => (previousOwners.includes(name)
          ? null
          : updates.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null))
        .filter((pid): pid is string => !!pid);
      notifyAssigned({
        entityType: 'big_event',
        entityId: id,
        personIds: addedIds,
        title: 'Added to an event',
        body: addedByBody(updates.name ?? old?.name ?? '', state.currentUserName),
        url: `/big-events/${id}`,
      });
    }
  };

  const deleteBigEvent = async (id: string): Promise<{ error?: string }> => {
    const old = state.bigEvents.find(e => e.id === id);
    const oldTasks = state.tasks.filter(t => t.eventId === id);
    // The event's tasks are swept into the same batch server-side, so they
    // leave the UI together and come back together.
    setState(prev => ({
      ...prev,
      bigEvents: prev.bigEvents.filter(e => e.id !== id),
      tasks: prev.tasks.filter(t => t.eventId !== id),
    }));
    const result = await softDelete('big_event', id, 'Deleted "' + (old?.name || 'event') + '"');
    if (result.error) {
      setState(prev => ({
        ...prev,
        bigEvents: old ? [...prev.bigEvents, old] : prev.bigEvents,
        tasks: [...prev.tasks, ...oldTasks],
      }));
    }
    return result;
  };

  const updateComponentStatus = async (componentId: string, field: string, value: Status | string | null) => {
    const old = state.components.find(c => c.id === componentId);
    setState(s => ({ ...s, components: s.components.map(c => c.id === componentId ? { ...c, [field]: value } : c) }));
    const dbField: Record<string, string> = { roomBooking: 'room_booking', bigEventId: 'big_event_id', ownerGroup: 'owner_group' };
    const col = dbField[field] ?? field;
    const ok = await settleWrite(
      'updateComponentStatus',
      supabase.from('component_tasks').update({ [col]: value }).eq('id', componentId).select('id'),
    );
    if (!ok && old) {
      setState(s => ({ ...s, components: s.components.map(c => c.id === componentId ? old : c) }));
    }
  };

  const addComponent = async (bigEventId: string) => {
    const { data: newId, error: idError } = await supabase.rpc('next_component_task_id');
    if (idError || !newId) { console.error('[addComponent] id generation failed:', idError); return; }
    setState(prev => ({ ...prev, components: [...prev.components, { id: newId, bigEventId, name: '', owner: null, ownerGroup: null, due: null, status: 'Not started' as Status, location: '', roomBooking: 'Not started' as Status, graphics: 'Not started' as Status, newsletter: 'Not started' as Status, food: 'Not started' as Status, bussing: 'N/A' as Status }] }));
    const { error: addError } = await supabase.from('component_tasks').insert({ id: newId, big_event_id: bigEventId, name: '', owner: null, owner_group: null, due: null, status: 'Not started', location: '', room_booking: 'Not started', graphics: 'Not started', newsletter: 'Not started', food: 'Not started', bussing: 'N/A' });
    if (addError) { console.error('[addComponent] insert failed:', addError); }
  };

  const createComponent = async (data: { bigEventId: string; name: string; owner: string | null; ownerGroup: string | null; due: string | null; status: Status }) => {
    const { data: newId, error: idError } = await supabase.rpc('next_component_task_id');
    if (idError || !newId) { console.error('[createComponent] id generation failed:', idError); return; }
    const newComp = { id: newId, bigEventId: data.bigEventId, name: data.name, owner: data.owner, ownerGroup: data.ownerGroup, due: data.due, status: data.status, location: '', roomBooking: 'Not started' as Status, graphics: 'Not started' as Status, newsletter: 'Not started' as Status, food: 'Not started' as Status, bussing: 'N/A' as Status };
    setState(prev => ({ ...prev, components: [...prev.components, newComp] }));
    const { error: createError } = await supabase.from('component_tasks').insert({ id: newId, big_event_id: data.bigEventId, name: data.name, owner: data.owner, owner_group: data.ownerGroup, due: data.due, status: data.status, location: '', room_booking: 'Not started', graphics: 'Not started', newsletter: 'Not started', food: 'Not started', bussing: 'N/A' });
    if (createError) { console.error('[createComponent] insert failed:', createError); }
  };

  const deleteComponent = async (componentId: string) => {
    setState(prev => ({ ...prev, components: prev.components.filter(c => c.id !== componentId) }));
    await supabase.from('component_tasks').delete().eq('id', componentId);
  };

  // updateEventVisibility / updateProjectVisibility removed: they wrote a bare
  // can_see boolean with no relationship, which cannot express group ownership.
  // setEventGroupAccess / setProjectGroupAccess replace both.

  const updateEventIndividuals = async (eventId: string, individuals: AccessPerson[]): Promise<void> => {
    const prevIndividuals = state.eventVisibility.find(ev => ev.eventId === eventId)?.individuals ?? [];
    const eventType = state.eventVisibility.find(ev => ev.eventId === eventId)?.eventType
      ?? (state.bigEvents.some(e => e.id === eventId) ? 'big' : 'small');
    // Optimistic update
    setState(prev => ({
      ...prev,
      eventVisibility: prev.eventVisibility.map(ev =>
        ev.eventId === eventId ? { ...ev, individuals } : ev
      ),
    }));
    // Surgical diff, NOT delete-all-then-insert-all.
    //
    // The old version wiped every row for this event and re-inserted the list
    // this browser happened to be holding. Two admins in the drawer at once
    // meant the second save silently erased the first's change -- it deleted
    // rows it had never seen, because its `individuals` came from a stale
    // snapshot. Touching only what actually changed makes concurrent edits to
    // different people merge instead of clobber.
    //
    // It also fixes a quieter bug: the re-insert never passed `relationship`,
    // so every wipe-and-replace silently reset owners to the column default.
    // Rows that are unchanged are now left alone entirely, so their
    // relationship survives.
    //
    // Keyed on person_id, not person_name (BUG-004). Two people can share a
    // display name, so a name-keyed diff removed BOTH of them when you removed
    // one, and could never tell which of the two you had just added. `key()`
    // falls back to the name only for legacy rows that predate person_id being
    // populated -- there are none in production, but the fallback keeps such a
    // row addressable rather than silently unremovable.
    const key = (p: AccessPerson) => p.id ?? `name:${p.name}`;
    const wantedKeys = new Set(individuals.map(key));
    const prevKeys = new Set(prevIndividuals.map(key));

    const removed = prevIndividuals.filter(p => !wantedKeys.has(key(p)));
    const added = individuals.filter(p => !prevKeys.has(key(p)));

    if (removed.length > 0) {
      // Delete by person_id. `.in('person_name', …)` was the destructive form:
      // it matched every row whose name collided, so removing one of them
      // removed both.
      //
      // Legacy rows without a person_id are deleted in a separate statement
      // rather than folded into one `.or(…)` filter -- that would mean building
      // a PostgREST filter string out of user-supplied names, and a name
      // containing a comma or quote would corrupt the expression. Two plain
      // statements have no such failure mode.
      const removedIds = removed.map(p => p.id).filter((id): id is string => !!id);
      const removedLegacyNames = removed.filter(p => !p.id).map(p => p.name);

      let deleteError: { message: string } | null = null;

      if (removedIds.length > 0) {
        ({ error: deleteError } = await supabase.from('event_individual_access')
          .delete().eq('event_id', eventId).in('person_id', removedIds));
      }
      if (!deleteError && removedLegacyNames.length > 0) {
        ({ error: deleteError } = await supabase.from('event_individual_access')
          .delete().eq('event_id', eventId).is('person_id', null).in('person_name', removedLegacyNames));
      }
      if (deleteError) {
        console.error('updateEventIndividuals delete failed:', deleteError);
        setState(prev => ({
          ...prev,
          eventVisibility: prev.eventVisibility.map(ev =>
            ev.eventId === eventId ? { ...ev, individuals: prevIndividuals } : ev
          ),
        }));
        throw deleteError;
      }
    }
    if (added.length > 0) {
      const { error: insertError } = await supabase.from('event_individual_access')
        .insert(added.map(i => ({ event_id: eventId, event_type: eventType, person_name: i.name, ...(i.id ? { person_id: i.id } : {}) })));
      if (insertError) {
        console.error('updateEventIndividuals insert failed:', insertError);
        setState(prev => ({
          ...prev,
          eventVisibility: prev.eventVisibility.map(ev =>
            ev.eventId === eventId ? { ...ev, individuals: prevIndividuals } : ev
          ),
        }));
        throw insertError;
      }
    }

    // Collaborators added here are as much "work landed on you" as an owner
    // change, and previously sent nothing. `added` is already the diff, so
    // pre-existing collaborators are never re-notified.
    const eventName = (eventType === 'big'
      ? state.bigEvents.find(e => e.id === eventId)?.name
      : state.smallEvents.find(e => e.id === eventId)?.name) ?? '';
    const addedIds = added
      .map(i => i.id ?? state.people.find(p => p.name === i.name)?.id ?? null)
      .filter((pid): pid is string => !!pid);
    notifyAssigned({
      entityType: eventType === 'big' ? 'big_event' : 'small_event',
      entityId: eventId,
      personIds: addedIds,
      title: 'Added to an event',
      body: addedByBody(eventName, state.currentUserName),
      url: eventType === 'big' ? `/big-events/${eventId}` : `/small-events/${eventId}`,
    });
  };

  // Event owners are event_individual_access rows with relationship = 'owner'.
  //
  // They used to be written to big_event_owners / small_event_owners instead --
  // tables that no big-event policy has ever read (see 20260716000014). Adding
  // an owner therefore showed their face, notified them, put the event on their
  // calendar, and granted them no access to it whatsoever.
  //
  // Diffed rather than delete-then-insert. The old code deleted every owner row
  // and re-inserted, so a failed insert left the event with no owners at all,
  // and there was a window in which nobody owned it.
  //
  // Removing someone from Owners deletes their row outright rather than demoting
  // them to collaborator: the two lists are edited separately, so a silent
  // demotion would put them somewhere the user did not ask for.
  const syncEventOwners = async (
    eventId: string,
    eventType: 'big' | 'small',
    ownerNames: string[],
    ownerIds?: (string | null)[],
  ): Promise<{ error?: string }> => {
    const { data: existing, error: readError } = await supabase
      .from('event_individual_access')
      .select('id, person_id, person_name, relationship')
      .eq('event_id', eventId)
      .eq('event_type', eventType);
    if (readError) return { error: readError.message };

    const wanted = ownerNames.map((name, i) => ({
      name,
      id: ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null,
    }));
    const existingRows = existing ?? [];

    // Identity is person_id, falling back to name only for legacy rows with no
    // person_id (BUG-004). Matching on name alone meant that with two people
    // sharing a display name, removing one owner deleted the other's row and
    // the wrong person could be promoted in place below.
    const keyOf = (id: string | null | undefined, name: string) => id ?? `name:${name}`;
    const wantedKeys = new Set(wanted.map(o => keyOf(o.id, o.name)));

    // Owner rows for people no longer listed.
    const toDelete = existingRows
      .filter(r => r.relationship === 'owner' && !wantedKeys.has(keyOf(r.person_id, r.person_name)))
      .map(r => r.id);
    if (toDelete.length > 0) {
      const failed = await checkWrite(
        'syncEventOwners:delete',
        supabase.from('event_individual_access').delete().in('id', toDelete).select('id'),
      );
      if (failed) return { error: failed };
    }

    // Anyone already present (as collaborator) is promoted in place; the UNIQUE
    // on (event_id, person_id) means a second row is not an option.
    for (const owner of wanted) {
      // Matched by id, so promoting one of two same-named people no longer
      // promotes whichever of them the name happened to find first.
      const row = existingRows.find(r => keyOf(r.person_id, r.person_name) === keyOf(owner.id, owner.name));
      if (row) {
        if (row.relationship !== 'owner') {
          const failed = await checkWrite(
            'syncEventOwners:promote',
            supabase
              .from('event_individual_access')
              .update({ relationship: 'owner', ...(owner.id ? { person_id: owner.id } : {}) })
              .eq('id', row.id)
              .select('id'),
          );
          if (failed) return { error: failed };
        }
      } else {
        const failed = await checkWrite(
          'syncEventOwners:insert',
          supabase.from('event_individual_access').insert({
            event_id: eventId,
            event_type: eventType,
            person_name: owner.name,
            ...(owner.id ? { person_id: owner.id } : {}),
            relationship: 'owner',
          }).select('id'),
        );
        if (failed) return { error: failed };
      }
    }
    return {};
  };

  // One control for the whole group-access ladder. 'none' stores can_see=false
  // rather than deleting the row, matching what the permission drawer always
  // did and what 20260716000010 taught RLS to honour.
  const setEventGroupAccess = async (
    eventId: string,
    groupId: string,
    access: GroupAccess,
  ): Promise<{ error?: string }> => {
    const eventType: 'big' | 'small' = state.bigEvents.some(e => e.id === eventId) ? 'big' : 'small';
    const previous = state.eventVisibility.find(ev => ev.eventId === eventId)?.groups[groupId] ?? 'none';

    setState(prev => ({
      ...prev,
      eventVisibility: prev.eventVisibility.some(ev => ev.eventId === eventId)
        ? prev.eventVisibility.map(ev =>
            ev.eventId === eventId ? { ...ev, groups: { ...ev.groups, [groupId]: access } } : ev)
        : [...prev.eventVisibility, { eventId, eventType, groups: { [groupId]: access }, individuals: [] }],
    }));

    const failed = await checkWrite(
      'setEventGroupAccess',
      supabase.from('event_visibility').upsert(
        {
          event_id: eventId,
          event_type: eventType,
          group_id: groupId,
          can_see: access !== 'none',
          relationship: access === 'owner' ? 'owner' : 'collaborator',
        },
        { onConflict: 'event_id,group_id' }
      ).select('event_id'),
    );

    if (failed) {
      setState(prev => ({
        ...prev,
        eventVisibility: prev.eventVisibility.map(ev =>
          ev.eventId === eventId ? { ...ev, groups: { ...ev.groups, [groupId]: previous } } : ev),
      }));
      return { error: failed };
    }

    // Everyone in the group just gained access; tell the ones who did not have
    // it a moment ago. The route re-derives recipients server-side, so this list
    // is a hint, not a grant.
    if (access !== 'none' && previous === 'none') {
      const memberIds = state.groups.find(g => g.id === groupId)?.memberIds ?? [];
      const event = [...state.bigEvents, ...state.smallEvents].find(e => e.id === eventId);
      notifyAssigned({
        entityType: eventType === 'big' ? 'big_event' : 'small_event',
        entityId: eventId,
        personIds: memberIds,
        title: access === 'owner' ? 'Your group now owns an event' : 'Added to an event',
        body: addedByBody(event?.name ?? '', state.currentUserName),
        url: eventType === 'big' ? `/big-events/${eventId}` : `/small-events/${eventId}`,
      });
    }
    return {};
  };

  const setProjectGroupAccess = async (
    projectId: string,
    groupId: string,
    access: GroupAccess,
  ): Promise<{ error?: string }> => {
    const previous = state.projectVisibility.find(pv => pv.projectId === projectId)?.groups[groupId] ?? 'none';

    setState(prev => ({
      ...prev,
      projectVisibility: prev.projectVisibility.some(pv => pv.projectId === projectId)
        ? prev.projectVisibility.map(pv =>
            pv.projectId === projectId ? { ...pv, groups: { ...pv.groups, [groupId]: access } } : pv)
        : [...prev.projectVisibility, { projectId, groups: { [groupId]: access }, individuals: [] }],
    }));

    const failed = await checkWrite(
      'setProjectGroupAccess',
      supabase.from('project_visibility').upsert(
        {
          project_id: projectId,
          group_id: groupId,
          can_see: access !== 'none',
          relationship: access === 'owner' ? 'owner' : 'collaborator',
        },
        { onConflict: 'project_id,group_id' }
      ).select('project_id'),
    );

    if (failed) {
      setState(prev => ({
        ...prev,
        projectVisibility: prev.projectVisibility.map(pv =>
          pv.projectId === projectId ? { ...pv, groups: { ...pv.groups, [groupId]: previous } } : pv),
      }));
      return { error: failed };
    }

    if (access !== 'none' && previous === 'none') {
      const memberIds = state.groups.find(g => g.id === groupId)?.memberIds ?? [];
      const project = state.projects.find(p => p.id === projectId);
      notifyAssigned({
        entityType: 'project',
        entityId: projectId,
        personIds: memberIds,
        title: access === 'owner' ? 'Your group now owns a project' : 'Added to a project',
        body: addedByBody(project?.name ?? '', state.currentUserName),
        url: `/projects/${projectId}`,
      });
    }
    return {};
  };

  // Mirrors the RLS write policies for events and projects, so the UI hides
  // exactly what the database would refuse.
  //
  // The pages previously did `owners.includes(currentUserName)`, which had two
  // faults: it matched on display name, so a renamed person lost the ability to
  // edit their own event; and it knew nothing about group ownership, so someone
  // who owns an entity through a group saw the controls hidden while the policy
  // would have allowed the write.
  /** A subproject and every ancestor above it, nearest first. The client twin of
   *  project_item_lineage(). Guarded against a cycle even though a database
   *  trigger forbids one -- this runs over optimistic state, which the trigger
   *  has never seen. */
  const projectItemLineage = (itemId: string): ProjectItem[] => {
    const chain: ProjectItem[] = [];
    const seen = new Set<string>();
    let current = state.projectItems.find(i => i.id === itemId);
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.push(current);
      current = current.parentItemId
        ? state.projectItems.find(i => i.id === current!.parentItemId)
        : undefined;
    }
    return chain;
  };

  const canEditEntity = (kind: 'big' | 'small' | 'project' | 'subproject', id: string): boolean => {
    // A volunteer edits nothing but the tasks assigned to them -- not even
    // something they were made an owner of. Checked before ownership so the
    // grant cannot climb past the role. Mirrors `not is_volunteer() and (...)`
    // on every *_update policy.
    if (state.currentUserRole === 'volunteer') return false;
    if (isOrgMemberRole(state.currentUserRole)) return true;

    // Mirrors can_write_project_item (20260805000001): an owner of the root
    // project, or an owner of this subproject or ANY subproject above it.
    //
    // Before that migration this branch did not exist, and the detail page
    // called canEditEntity('project', <subproject id>) instead -- a lookup that
    // misses state.projects every time, so it returned false for everyone but a
    // lead and a subproject's own owner never saw their own controls.
    if (kind === 'subproject') {
      const item = state.projectItems.find(i => i.id === id);
      if (!item) return false;
      if (canEditEntity('project', item.rootProjectId)) return true;

      const me = state.people.find(p => p.id === state.currentPersonId);
      return projectItemLineage(id).some(ancestor =>
        (ancestor.ownerIds ?? []).includes(state.currentPersonId)
        || (!!me && ancestor.owners.includes(me.name))
        || ancestor.ownerGroupIds.some(gid =>
             (state.groups.find(g => g.id === gid)?.memberIds ?? []).includes(state.currentPersonId))
      );
    }

    const ownerNames = kind === 'project'
      ? state.projects.find(p => p.id === id)?.owners ?? []
      : (kind === 'big' ? state.bigEvents : state.smallEvents).find(e => e.id === id)?.owners ?? [];

    // Names are still consulted because `owners` is a name list, but the id
    // check below is what actually decides for anyone reachable by id.
    const me = state.people.find(p => p.id === state.currentPersonId);
    if (me && ownerNames.includes(me.name)) return true;

    const vis = kind === 'project'
      ? state.projectVisibility.find(pv => pv.projectId === id)
      : state.eventVisibility.find(ev => ev.eventId === id);
    if (!vis) return false;

    return Object.entries(vis.groups).some(([groupId, access]) =>
      access === 'owner'
      && (state.groups.find(g => g.id === groupId)?.memberIds ?? []).includes(state.currentPersonId)
    );
  };

  // Mirrors can_delete_entity (20260811000001): an editor, or the person the
  // task belongs to. The "owner of the parent event" branch is deliberately
  // gone -- after the role rewrite, owning an event no longer implies deleting
  // other people's tasks on it unless you are an admin or an editor, because
  // associates and volunteers are barred from deleting outright.
  const canDeleteTask = (taskId: string): boolean => {
    if (isEditorRole(state.currentUserRole)) return true;
    const task = state.tasks.find(t => t.id === taskId);
    if (!task) return false;

    if (task.ownerId && task.ownerId === state.currentPersonId) return true;
    // A personal task with no assignee still belongs to whoever created it.
    if (isPersonalTask(task) && task.createdBy === state.currentPersonId) return true;
    const me = state.people.find(p => p.id === state.currentPersonId);
    if (me && task.owner === me.name) return true;
    if (task.ownerGroupId) {
      const group = state.groups.find(g => g.id === task.ownerGroupId);
      if (group?.memberIds.includes(state.currentPersonId)) return true;
    }
    return false;
  };

  // Deleting an entity is now a flat role question: admins and editors only.
  // 20260811000001 removed the owner branch from every *_delete policy and from
  // can_delete_entity, so hiding the trash icon for anyone else is not a
  // courtesy -- it is what the database will do.
  const canDeleteEntity = (): boolean => isEditorRole(state.currentUserRole);

  const canDeleteProjectItem = (_itemId: string): boolean => canDeleteEntity();

  /** May this person originate anything at all -- an event, a project, a group,
   *  a task on somebody else's event? Mirrors `not is_volunteer()` on the
   *  insert policies. A private personal task is deliberately NOT gated by
   *  this: it creates nothing anyone else can see. */
  const canCreate = (): boolean => state.currentUserRole !== 'volunteer';

  /** Creating top-level events, projects and groups is org-member territory:
   *  admin, editor, associate. Mirrors the `is_org_member()` insert policies. */
  const canCreateTopLevel = (): boolean => isOrgMemberRole(state.currentUserRole);

  // -- Undo -------------------------------------------------------------------
  // One slot. A newer action replaces the previous, so only the most recent is
  // reversible from the toast -- deletes have the recently-deleted page as a
  // longer-lived backstop, and quick edits are the case where "I just did that
  // by accident" is the entire need.
  // Ids come from a counter, not from Date.now(). Two edits inside the same
  // millisecond -- which is exactly what "changing things rapidly" produces --
  // would otherwise share an id, and every consumer keys on it: React would
  // reuse one toast's DOM for another, and their countdowns would collide.
  const undoSeq = useRef(0);

  const registerUndo = (label: string, undo: () => Promise<void>) => {
    setState(prev => {
      const next = [...prev.pendingUndos, { id: `u-${++undoSeq.current}`, label, undo }];
      // Oldest fall off the end rather than growing without bound. Losing the
      // oldest is the same outcome as letting it expire, which it was about to
      // do anyway.
      return { ...prev, pendingUndos: next.slice(-MAX_PENDING_UNDOS) };
    });
  };

  const dismissUndo = (id?: string) => setState(prev => ({
    ...prev,
    pendingUndos: id ? prev.pendingUndos.filter(u => u.id !== id) : [],
  }));

  // Deleting is a soft delete: the row keeps its id and is hidden by RLS, so
  // restoring is an update rather than a re-insert and nothing that referenced
  // it has to be rebuilt.
  const softDelete = async (
    type: 'big_event' | 'small_event' | 'project' | 'subproject' | 'task',
    id: string,
    label: string,
  ): Promise<{ error?: string }> => {
    const { data: batch, error } = await supabase.rpc('soft_delete_entity', { p_type: type, p_id: id });
    if (error || !batch) {
      console.error('[softDelete] failed:', error);
      return { error: error?.message ?? 'Could not delete this.' };
    }
    // A delete is the write BUG-018 is about: the row is gone, and another tab
    // must stop showing it. Signal them to refetch, which drops the deleted row
    // (RLS hides deleted_at rows) rather than leaving it as an editable phantom.
    broadcastMutation();
    registerUndo(label, async () => {
      const { error: restoreError } = await supabase.rpc('restore_deleted_batch', { p_batch: batch });
      if (restoreError) console.error('[undo] restore failed:', restoreError);
      await loadData();
      broadcastMutation();
    });
    return {};
  };

  const restoreDeletedBatch = async (batch: string): Promise<{ error?: string }> => {
    const { error } = await supabase.rpc('restore_deleted_batch', { p_batch: batch });
    if (error) {
      console.error('[restoreDeletedBatch] failed:', error);
      return { error: error.message };
    }
    await loadData();
    broadcastMutation();
    return {};
  };

  const purgeDeletedBatch = async (batch: string): Promise<{ error?: string }> => {
    const { data, error } = await supabase.rpc('purge_deleted_batch', { p_batch: batch });
    if (error) {
      console.error('[purgeDeletedBatch] failed:', error);
      return { error: error.message };
    }
    // The function returns false when nothing matched -- someone else's batch,
    // one already purged, or a stale id from a tab left open. Treated as a
    // failure rather than reporting success over a row that is still there.
    if (data === false) {
      return { error: 'Nothing was deleted — it may already be gone.' };
    }
    return {};
  };

  // Read on demand rather than held in state: deleted rows are invisible to
  // every other query, so keeping them in the store would mean maintaining a
  // second copy of the world that nothing else uses.
  const getRecentlyDeleted = async (): Promise<DeletedItem[]> => {
    const { data, error } = await supabase.rpc('get_my_recently_deleted');
    if (error) {
      console.error('[getRecentlyDeleted] failed:', error);
      return [];
    }
    return ((data ?? []) as {
      batch: string; entity_type: string; entity_id: string;
      name: string; deleted_at: string; child_count: number;
    }[]).map(r => ({
      batch: r.batch,
      entityType: r.entity_type as DeletedItem['entityType'],
      entityId: r.entity_id,
      name: r.name,
      deletedAt: r.deleted_at,
      childCount: Number(r.child_count ?? 0),
    }));
  };

  const getVisibleEventIds = (): string[] =>
    [...state.bigEvents.map(e => e.id), ...state.smallEvents.map(e => e.id)];

  const getPersonByName = (name: string) => state.people.find(p => p.name === name);

  const addGroup = async (name: string, members: GroupMemberInput[]): Promise<{ error?: string }> => {
    // Was `group-${Date.now()}`, which collides on same-millisecond creation and
    // fails as a PK violation on a hard-deleted table with no soft-delete
    // backstop (BUG-014). next_group_id() mirrors the next_project_id() sequence
    // that projects already use. The three other Date.now() uses in this file
    // are fine and deliberately left alone: two are optimistic placeholders
    // replaced by the server id, and one is an in-memory undo key.
    const { data: newId, error: idError } = await supabase.rpc('next_group_id');
    if (idError || !newId) {
      console.error('[addGroup] id generation failed:', idError);
      return { error: idError?.message ?? 'Could not create the group.' };
    }
    setState(prev => ({
      ...prev,
      groups: [...prev.groups, { id: newId, name, members: members.map(m => m.name), memberIds: members.map(m => m.id) }],
    }));

    const { error: groupError } = await supabase.from('groups').insert({ id: newId, name });
    if (groupError) {
      console.error('[addGroup] group insert failed:', groupError);
      setState(prev => ({ ...prev, groups: prev.groups.filter(g => g.id !== newId) }));
      return { error: groupError.message };
    }

    if (members.length > 0) {
      const { error: memberError } = await supabase.from('group_members').insert(
        members.map(m => ({ group_id: newId, person_name: m.name, person_id: m.id }))
      );
      if (memberError) {
        console.error('[addGroup] member insert failed:', memberError);
        // Remove the now-empty group rather than leaving a half-built one.
        await supabase.from('groups').delete().eq('id', newId);
        setState(prev => ({ ...prev, groups: prev.groups.filter(g => g.id !== newId) }));
        return { error: memberError.message };
      }
    }
    return {};
  };

  // Membership is diffed, not rewritten. The previous implementation deleted
  // every row for the group and re-inserted the new set -- the same delete-then-
  // insert race already fixed in the permission drawers. If the insert failed
  // (or the tab closed between the two calls) the group was silently emptied,
  // and since group membership is what grants access, that quietly revoked
  // everything for everyone in it. Diffing means an unchanged member's row is
  // never touched, so no window exists in which they are not a member.
  const updateGroup = async (id: string, name: string, members: GroupMemberInput[]): Promise<{ error?: string }> => {
    const previous = state.groups.find(g => g.id === id);
    const previousIds = previous?.memberIds ?? [];
    const nextIds = members.map(m => m.id);

    const toRemove = previousIds.filter(pid => !nextIds.includes(pid));
    const toAdd = members.filter(m => !previousIds.includes(m.id));

    setState(prev => ({
      ...prev,
      groups: prev.groups.map(g =>
        g.id === id ? { ...g, name, members: members.map(m => m.name), memberIds: nextIds } : g
      ),
    }));

    const rollback = () => {
      if (!previous) return;
      setState(prev => ({ ...prev, groups: prev.groups.map(g => (g.id === id ? previous : g)) }));
    };

    const { error: nameError } = await supabase.from('groups').update({ name }).eq('id', id);
    if (nameError) {
      console.error('[updateGroup] rename failed:', nameError);
      rollback();
      return { error: nameError.message };
    }

    if (toRemove.length > 0) {
      const { error: removeError } = await supabase
        .from('group_members').delete().eq('group_id', id).in('person_id', toRemove);
      if (removeError) {
        console.error('[updateGroup] member removal failed:', removeError);
        rollback();
        return { error: removeError.message };
      }
    }

    if (toAdd.length > 0) {
      const { error: addError } = await supabase.from('group_members').insert(
        toAdd.map(m => ({ group_id: id, person_name: m.name, person_id: m.id }))
      );
      if (addError) {
        console.error('[updateGroup] member addition failed:', addError);
        rollback();
        return { error: addError.message };
      }
    }

    // Joining a group can hand someone a dozen events at once, and used to say
    // nothing -- work just appeared. One summary per person, not one per entity.
    if (toAdd.length > 0) {
      fetch('/api/push/notify-group-added', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_id: id, person_ids: toAdd.map(m => m.id) }),
      }).catch(() => {});
    }

    // Display names drift when a person is renamed. Membership is keyed on
    // person_id so access is unaffected, but person_name is what the UI reads,
    // so refresh it for members that stayed put.
    const unchanged = members.filter(m => previousIds.includes(m.id));
    for (const m of unchanged) {
      const priorIndex = previousIds.indexOf(m.id);
      if (previous && previous.members[priorIndex] !== m.name) {
        await supabase.from('group_members')
          .update({ person_name: m.name }).eq('group_id', id).eq('person_id', m.id);
      }
    }

    return {};
  };

  // What a group is attached to, resolved from state already in memory.
  const getGroupImpact = (id: string): GroupImpact => {
    // Compared against 'none' explicitly. groups[id] used to be a boolean; it is
    // now a GroupAccess string, and 'none' is truthy -- a bare truthiness check
    // silently counted every group that had ever been attached, including ones
    // whose access was revoked.
    const eventsWith = (access: GroupAccess) => state.eventVisibility
      .filter(ev => ev.groups[id] === access)
      .map(ev => {
        const event = [...state.bigEvents, ...state.smallEvents].find(e => e.id === ev.eventId);
        return { id: ev.eventId, name: event?.name || ev.eventId };
      });

    const projectsWith = (access: GroupAccess) => state.projectVisibility
      .filter(pv => pv.groups[id] === access)
      .map(pv => {
        const project = state.projects.find(p => p.id === pv.projectId);
        return { id: pv.projectId, name: project?.name || pv.projectId };
      });

    return {
      ownedTasks: state.tasks
        .filter(t => t.ownerGroupId === id)
        .map(t => ({ id: t.id, name: t.task || 'Untitled task' })),
      ownedEvents: eventsWith('owner'),
      ownedProjects: projectsWith('owner'),
      collaboratorEvents: eventsWith('collaborator'),
      collaboratorProjects: projectsWith('collaborator'),
    };
  };

  // `tasks.owner_group_id` references groups(id) with no ON DELETE action, so
  // deleting a group that owns tasks raises a foreign-key violation. The old
  // implementation checked no errors, so the delete failed while the optimistic
  // update removed the group from the UI -- it reappeared on the next reload.
  // Unassign owned tasks first, then delete for real. Callers are expected to
  // have shown getGroupImpact() to the user beforehand.
  const deleteGroup = async (id: string): Promise<{ error?: string }> => {
    const previous = state.groups.find(g => g.id === id);
    setState(prev => ({ ...prev, groups: prev.groups.filter(g => g.id !== id) }));

    const restore = () => {
      if (!previous) return;
      setState(prev => ({ ...prev, groups: [...prev.groups, previous] }));
    };

    const { error: unassignError } = await supabase
      .from('tasks')
      .update({ owner_group: null, owner_group_id: null })
      .eq('owner_group_id', id);
    if (unassignError) {
      console.error('[deleteGroup] unassigning tasks failed:', unassignError);
      restore();
      return { error: unassignError.message };
    }

    const { error: memberError } = await supabase.from('group_members').delete().eq('group_id', id);
    if (memberError) {
      console.error('[deleteGroup] member delete failed:', memberError);
      restore();
      return { error: memberError.message };
    }

    // event_visibility and project_visibility rows fall away by cascade
    // (project_visibility gained its foreign key in 20260716000011).
    const { error: groupError } = await supabase.from('groups').delete().eq('id', id);
    if (groupError) {
      console.error('[deleteGroup] group delete failed:', groupError);
      restore();
      return { error: groupError.message };
    }

    setState(prev => ({
      ...prev,
      tasks: prev.tasks.map(t =>
        t.ownerGroupId === id ? { ...t, ownerGroup: null, ownerGroupId: null } : t
      ),
    }));
    return {};
  };

  const addResource = async (eventId: string, eventType: 'big' | 'small', label: string, url: string) => {
    const entityType = eventType === 'big' ? 'big_event' : 'small_event';
    const { data, error } = await supabase
      .from('unified_resources')
      .insert({ entity_type: entityType, entity_id: eventId, label, url })
      .select('id')
      .single();
    if (error) {
      console.error('[addResource] insert failed:', error);
      return false;
    }
    if (data) {
      setState(prev => ({ ...prev, resources: [...prev.resources, { id: data.id, eventId, eventType, label, url, resourceType: 'link', driveFileName: null, driveIconUrl: null, driveWebViewLink: null }] }));
    }
    return true;
  };

  const refreshResources = async () => {
    const { data: unifiedResourceRows } = await supabase.from('unified_resources').select('*').order('created_at');
    const allUnifiedRows = (unifiedResourceRows ?? []) as { id: string; entity_id: string; entity_type: string; label: string; url: string; resource_type?: string; drive_file_name?: string | null; drive_icon_url?: string | null; drive_web_view_link?: string | null }[];

    const resources: Resource[] = allUnifiedRows
      .filter(r => r.entity_type === 'big_event' || r.entity_type === 'small_event')
      .map(r => ({
        id: r.id,
        eventId: r.entity_id,
        eventType: (r.entity_type === 'big_event' ? 'big' : 'small') as 'big' | 'small',
        label: r.label,
        url: r.url,
        resourceType: (r.resource_type === 'drive_file' ? 'drive_file' : 'link') as 'link' | 'drive_file',
        driveFileName: r.drive_file_name ?? null,
        driveIconUrl: r.drive_icon_url ?? null,
        driveWebViewLink: r.drive_web_view_link ?? null,
      }));

    const projectResources: ProjectResource[] = allUnifiedRows
      .filter(r => r.entity_type === 'project' || r.entity_type === 'subproject')
      .map(r => ({
        id: r.id,
        projectId: r.entity_id,
        entityType: r.entity_type as 'project' | 'subproject',
        label: r.label,
        url: r.url,
        resourceType: (r.resource_type === 'drive_file' ? 'drive_file' : 'link') as 'link' | 'drive_file',
        driveFileName: r.drive_file_name ?? null,
        driveIconUrl: r.drive_icon_url ?? null,
        driveWebViewLink: r.drive_web_view_link ?? null,
      }));

    setState(prev => ({ ...prev, resources, projectResources }));
  };

  const deleteResource = async (resourceId: string) => {
    const old = state.resources.find(r => r.id === resourceId);
    setState(prev => ({ ...prev, resources: prev.resources.filter(r => r.id !== resourceId) }));
    const { error } = await supabase.from('unified_resources').delete().eq('id', resourceId);
    if (error) {
      console.error('[deleteResource] delete failed:', error);
      if (old) setState(prev => ({ ...prev, resources: [...prev.resources, old] }));
    }
  };

  // --- Projects ---

  const createProject = async (data: { name: string; owners: string[]; ownerIds?: string[]; currentMilestone: string; description: string; status: Status; visibilityGroups?: string[]; visibilityIndividuals?: { id?: string; name: string; relationship: 'owner' | 'collaborator' }[] }): Promise<string> => {
    // Ids come from a Postgres sequence, not from counting local state -- see
    // 20260716000001. Two browsers both holding a stale snapshot would
    // otherwise compute the same P-NNN and the loser's insert would fail
    // silently. Same pattern as next_big_event_id() / next_task_id().
    const { data: newId, error: idError } = await supabase.rpc('next_project_id');
    if (idError || !newId) { console.error('[createProject] id generation failed:', idError); return ''; }

    const baseIndividuals = data.visibilityIndividuals ?? [];
    const creatorName = state.currentUserName;
    const creatorId = state.currentPersonId || undefined;

    // Only the groups explicitly selected by the creator get access — no groups by default
    const groupsMap: { [groupId: string]: GroupAccess } = Object.fromEntries((data.visibilityGroups ?? []).map(id => [id, 'collaborator' as GroupAccess]));

    // Shared with createBigEvent / createSmallEvent so all three creators grant
    // access by one rule. Projects never had the missing-owners bug, but they
    // did still filter the creator out of the collaborator list by display name
    // -- buildAccessRows keys on id, which is what BUG-004 required.
    const accessRows = buildAccessRows(
      creatorName ? { id: creatorId ?? null, name: creatorName } : null,
      data.owners.map((name, i) => ({
        id: data.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null,
        name,
      })),
      baseIndividuals
    );
    const ownerRows = accessRows.filter(r => r.relationship === 'owner');
    // collapseProjectVisibility keeps only collaborators here; owners live on
    // the project. Mirrored so the optimistic shape matches the loaded shape --
    // this previously listed owners in both places, showing them twice.
    const allIndividuals: AccessPerson[] = accessRows
      .filter(r => r.relationship === 'collaborator')
      .map(r => ({ id: r.person_id, name: r.person_name }));

    const newProject: Project = { id: newId, name: data.name, owners: ownerRows.map(r => r.person_name), ownerIds: ownerRows.map(r => r.person_id), currentMilestone: data.currentMilestone, description: data.description, status: data.status, createdAt: null, createdBy: creatorId ?? null };
    const newVis: ProjectVisibility = { projectId: newId, groups: groupsMap, individuals: allIndividuals };

    setState(prev => ({ ...prev, projects: [...prev.projects, newProject], projectVisibility: [...prev.projectVisibility, newVis] }));

    // The insert error was previously discarded, which is what made the id
    // collision invisible: the row failed, the optimistic state stood, and the
    // project vanished on the next refresh. Roll the optimistic state back so a
    // failure is at least visible instead of a phantom project.
    const { error: insertError } = await supabase.from('projects').insert({ id: newId, name: data.name, current_milestone: data.currentMilestone, description: data.description, status: data.status });
    if (insertError) {
      console.error('[createProject] insert failed:', insertError);
      setState(prev => ({
        ...prev,
        projects: prev.projects.filter(p => p.id !== newId),
        projectVisibility: prev.projectVisibility.filter(v => v.projectId !== newId),
      }));
      return '';
    }
    // Skipped when empty — see the note in createSmallEvent.
    if (Object.keys(groupsMap).length > 0) {
      await settleWrite(
        'createProject:visibility',
        supabase.from('project_visibility').insert(Object.entries(groupsMap).map(([gid, canSee]) => ({ project_id: newId, group_id: gid, can_see: canSee }))).select('project_id'),
      );
    }

    // Creator, owners and collaborators in one insert, deduplicated by id.
    // settleWrite so a refused access row is reported rather than discarded --
    // three separate unchecked inserts is how the event version hid the same
    // class of failure for so long.
    if (accessRows.length > 0) {
      await settleWrite(
        'createProject:access',
        supabase.from('project_individual_access')
          .insert(accessRows.map(r => ({ project_id: newId, ...r })))
          .select('project_id'),
      );
    }

    notifyCreated({ entityType: 'project', entityId: newId, title: 'New Project', body: createdByBody(data.name, creatorName), url: `/projects/${newId}` });

    return newId;
  };

  const updateProject = async (id: string, updates: Partial<Project> & { ownerIds?: string[] }) => {
    const old = state.projects.find(p => p.id === id);
    setState(s => ({ ...s, projects: s.projects.map(p => p.id === id ? { ...p, ...updates } : p) }));
    const db: Record<string, unknown> = {};
    if (updates.name !== undefined) db.name = updates.name;
    if (updates.currentMilestone !== undefined) db.current_milestone = updates.currentMilestone;
    if (updates.description !== undefined) db.description = updates.description;
    if (updates.status !== undefined) db.status = updates.status;
    if (Object.keys(db).length > 0) {
      const ok = await settleWrite(
        'updateProject',
        supabase.from('projects').update(db).eq('id', id).select('id'),
      );
      if (!ok && old) setState(s => ({ ...s, projects: s.projects.map(p => p.id === id ? old : p) }));
    }
    if (updates.owners !== undefined) {
      // Remove owner-relationship rows for people no longer in the owners list.
      // Rows with relationship='collaborator' are managed independently by
      // updateProjectIndividuals and are left untouched here.
      //
      // Keyed on person_id throughout (BUG-004). The removal loop previously
      // matched on person_name, so removing one of two same-named owners
      // deleted both rows.
      const previousOwners = old?.owners ?? [];
      const previousOwnerIds = old?.ownerIds ?? [];
      const wantedOwnerIds = new Set(
        updates.owners.map((o, i) => updates.ownerIds?.[i] ?? state.people.find(p => p.name === o)?.id ?? `name:${o}`)
      );
      const removedOwnerIds = previousOwners
        .map((name, i) => previousOwnerIds[i] ?? null)
        .filter((pid, i) => {
          const keyValue = pid ?? `name:${previousOwners[i]}`;
          return !wantedOwnerIds.has(keyValue);
        })
        .filter((pid): pid is string => !!pid);

      if (removedOwnerIds.length > 0) {
        await supabase.from('project_individual_access')
          .delete()
          .eq('project_id', id)
          .in('person_id', removedOwnerIds)
          .eq('relationship', 'owner');
      }
      // Upsert new owners — inserts a fresh row or upgrades an existing
      // collaborator row to owner via ON CONFLICT (project_id, person_id).
      // That conflict target must match the primary key re-keyed in
      // 20260720000006; naming the old (project_id, person_name) key here would
      // make every owner save fail once that migration is applied.
      if (updates.owners.length > 0) {
        await supabase.from('project_individual_access')
          .upsert(
            updates.owners.map((o, i) => {
              const personId = updates.ownerIds?.[i] ?? state.people.find(p => p.name === o)?.id;
              return { project_id: id, person_name: o, ...(personId ? { person_id: personId } : {}), relationship: 'owner' as const };
            }),
            { onConflict: 'project_id,person_id' }
          );
      }
      const addedIds = updates.owners
        .map((name, i) => (previousOwners.includes(name)
          ? null
          : updates.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null))
        .filter((pid): pid is string => !!pid);
      notifyAssigned({
        entityType: 'project',
        entityId: id,
        personIds: addedIds,
        title: 'Added to a project',
        body: addedByBody(updates.name ?? old?.name ?? '', state.currentUserName),
        url: `/projects/${id}`,
      });
    }
  };

  const deleteProject = async (id: string): Promise<{ error?: string }> => {
    const old = state.projects.find(p => p.id === id);
    const oldItems = state.projectItems.filter(i => i.rootProjectId === id);
    const oldTasks = state.tasks.filter(t => t.projectId === id);
    setState(prev => ({
      ...prev,
      projects: prev.projects.filter(p => p.id !== id),
      projectItems: prev.projectItems.filter(i => i.rootProjectId !== id),
      tasks: prev.tasks.filter(t => t.projectId !== id),
    }));
    const result = await softDelete('project', id, 'Deleted "' + (old?.name || 'project') + '"');
    if (result.error) {
      setState(prev => ({
        ...prev,
        projects: old ? [...prev.projects, old] : prev.projects,
        projectItems: [...prev.projectItems, ...oldItems],
        tasks: [...prev.tasks, ...oldTasks],
      }));
    }
    return result;
  };

  const createProjectItem = async (data: { rootProjectId: string; parentItemId: string | null; itemType: 'task' | 'subproject'; name: string; owners: string[]; ownerIds?: string[]; ownerGroupIds?: string[]; collaborators?: AccessPerson[]; collaboratorGroupIds?: string[]; dueDate: string | null; status: Status; description: string; currentMilestone?: string; priority?: Priority }): Promise<string> => {
    // Optimistic insert so the item appears immediately in the UI
    const tempId = `pi-${Date.now()}`;
    const optimisticItem: ProjectItem = {
      id: tempId,
      createdBy: state.currentPersonId ?? null,
      ownerGroupIds: data.ownerGroupIds ?? [],
      collaborators: (data.collaborators ?? []).map(p => p.name),
      collaboratorIds: (data.collaborators ?? []).map(p => p.id),
      collaboratorGroupIds: data.collaboratorGroupIds ?? [],
      currentMilestone: data.currentMilestone ?? '',
      rootProjectId: data.rootProjectId,
      parentItemId: data.parentItemId,
      itemType: data.itemType,
      createdAt: null,
      name: data.name,
      description: data.description,
      owners: data.owners,
      ownerIds: data.ownerIds ?? [],
      dueDate: data.dueDate,
      status: data.status,
      priority: data.priority ?? 'Medium',
    };
    setState(prev => ({ ...prev, projectItems: [...prev.projectItems, optimisticItem] }));

    // Persist to DB — try with priority first, fall back without it if the column doesn't exist yet
    let { data: row } = await supabase.from('project_items').insert({
      root_project_id: data.rootProjectId,
      parent_item_id: data.parentItemId,
      item_type: data.itemType,
      name: data.name,
      description: data.description,
      current_milestone: data.currentMilestone ?? '',
      due_date: data.dueDate,
      status: data.status,
      priority: data.priority ?? 'Medium',
    }).select('id').single();

    if (!row) {
      const fallback = await supabase.from('project_items').insert({
        root_project_id: data.rootProjectId,
        parent_item_id: data.parentItemId,
        item_type: data.itemType,
        name: data.name,
        description: data.description,
        due_date: data.dueDate,
        status: data.status,
      }).select('id').single();
      row = fallback.data;
    }

    if (row) {
      setState(prev => ({
        ...prev,
        projectItems: prev.projectItems.map(item => item.id === tempId ? { ...item, id: row!.id } : item),
      }));
      // Owners and collaborators, people and groups, all carrying an explicit
      // relationship (20260805000001). Deduplicated on person id with owner
      // winning, the same precedence buildAccessRows uses for events and
      // projects -- somebody named in both pickers is an owner.
      const accessRows: Record<string, unknown>[] = [];
      const seenPeople = new Set<string>();
      const seenGroups = new Set<string>();
      const addPerson = (id: string | null, name: string, relationship: 'owner' | 'collaborator') => {
        const key = id ?? `name:${name}`;
        if (seenPeople.has(key)) return;
        seenPeople.add(key);
        accessRows.push({ item_id: row!.id, person_name: name, person_id: id, relationship });
      };
      const addGroup = (groupId: string, relationship: 'owner' | 'collaborator') => {
        if (seenGroups.has(groupId)) return;
        seenGroups.add(groupId);
        const group = state.groups.find(g => g.id === groupId);
        accessRows.push({ item_id: row!.id, person_name: group?.name ?? groupId, group_id: groupId, relationship });
      };

      data.owners.forEach((name, i) =>
        addPerson(data.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null, name, 'owner'));
      (data.ownerGroupIds ?? []).forEach(gid => addGroup(gid, 'owner'));
      (data.collaborators ?? []).forEach(p => addPerson(p.id ?? null, p.name, 'collaborator'));
      (data.collaboratorGroupIds ?? []).forEach(gid => addGroup(gid, 'collaborator'));

      if (accessRows.length > 0) {
        await settleWrite(
          'createProjectItem:access',
          supabase.from('project_item_owners').insert(accessRows).select('item_id'),
        );
      }
      // Creation notifications only apply to subprojects, not project-item
      // tasks -- task creation flows through createTask instead, which is
      // the only path a 'task' itemType actually takes in the current UI.
      if (data.itemType === 'subproject') {
        notifyCreated({ entityType: 'subproject', entityId: row.id, title: 'New Subproject', body: createdByBody(data.name, state.currentUserName), url: `/projects/${data.rootProjectId}` });
      }
      return row.id;
    }

    // Both inserts came back without a row. The optimistic item was left in
    // state and returned as if it had been created, so the UI went on to show
    // -- and let people edit -- an item that exists nowhere but this tab.
    console.error('[createProjectItem] refused: no row returned by either insert');
    setState(prev => ({ ...prev, projectItems: prev.projectItems.filter(item => item.id !== tempId) }));
    setState(prev => ({ ...prev, writeError: WRITE_REFUSED }));
    return tempId;
  };

  /**
   * Reconcile ONE role's access rows on a subproject.
   *
   * project_item_owners holds people and groups, in both roles, in one table
   * (relationship, 20260805000001). So every write here has to be scoped to the
   * role it is changing -- editing owners must not touch collaborator rows and
   * vice versa. That scoping is the whole reason this is a shared function
   * rather than two copies: an owner-diff that forgot the filter would silently
   * delete every collaborator on the subproject.
   *
   * Diffed, not wiped. The original owner writer deleted every row for the item
   * and re-inserted the list this browser was holding, so a failed insert left
   * the subproject with no owners at all, and two people editing at once meant
   * the second save erased the first's change -- it deleted rows it had never
   * seen. Returns an error string on failure so the caller can roll back.
   */
  const syncItemAccess = async (
    itemId: string,
    relationship: 'owner' | 'collaborator',
    opts: {
      people: { id: string | null; name: string }[];
      groupIds: string[];
      previousPersonIds: (string | null)[];
      previousGroupIds: string[];
      notifyTitle: string;
      itemName: string;
      rootProjectId: string;
    },
  ): Promise<string | undefined> => {
    const { data: existing, error: readError } = await supabase
      .from('project_item_owners')
      .select('id, person_id, person_name, group_id')
      .eq('item_id', itemId)
      .eq('relationship', relationship);
    if (readError) {
      console.error(`[syncItemAccess:${relationship}] read failed:`, readError);
      return readError.message;
    }

    const existingRows = (existing ?? []) as {
      id: string; person_id: string | null; person_name: string; group_id: string | null;
    }[];

    const wantedGroupIds = new Set(opts.groupIds);
    // Legacy rows may carry a person_name with no person_id, so identity falls
    // back to the name -- otherwise every save would drop and re-add them.
    const wantedPersonKeys = new Set(opts.people.map(p => p.id ?? p.name));

    const staleRows = existingRows.filter(r =>
      r.group_id
        ? !wantedGroupIds.has(r.group_id)
        : !wantedPersonKeys.has(r.person_id ?? r.person_name)
    );
    if (staleRows.length > 0) {
      const { error } = await supabase
        .from('project_item_owners').delete().in('id', staleRows.map(r => r.id));
      if (error) {
        console.error(`[syncItemAccess:${relationship}] removal failed:`, error);
        return error.message;
      }
    }

    const existingPersonKeys = new Set(
      existingRows.filter(r => !r.group_id).map(r => r.person_id ?? r.person_name)
    );
    const existingGroupIds = new Set(existingRows.filter(r => r.group_id).map(r => r.group_id as string));

    const newRows: Record<string, unknown>[] = opts.people
      .filter(p => !existingPersonKeys.has(p.id ?? p.name))
      .map(p => ({ item_id: itemId, person_name: p.name, person_id: p.id, relationship }));
    for (const groupId of opts.groupIds) {
      if (existingGroupIds.has(groupId)) continue;
      const group = state.groups.find(g => g.id === groupId);
      // person_name is NOT NULL on this table, so a group row carries the
      // group's name as its display text.
      newRows.push({ item_id: itemId, person_name: group?.name ?? groupId, group_id: groupId, relationship });
    }
    if (newRows.length > 0) {
      const { error } = await supabase.from('project_item_owners').insert(newRows);
      if (error) {
        console.error(`[syncItemAccess:${relationship}] write failed:`, error);
        return error.message;
      }
    }
    broadcastMutation();

    // Only the newly added are notified; people already on the subproject must
    // not be pinged again every time somebody saves the list.
    const previousPeople = new Set(opts.previousPersonIds.filter((p): p is string => !!p));
    const addedPersonIds = opts.people
      .map(p => p.id)
      .filter((pid): pid is string => !!pid && !previousPeople.has(pid));
    const addedGroupMemberIds = opts.groupIds
      .filter(gid => !opts.previousGroupIds.includes(gid))
      .flatMap(gid => state.groups.find(g => g.id === gid)?.memberIds ?? []);

    notifyAssigned({
      entityType: 'subproject',
      entityId: itemId,
      personIds: [...new Set([...addedPersonIds, ...addedGroupMemberIds])],
      title: opts.notifyTitle,
      body: addedByBody(opts.itemName, state.currentUserName),
      url: `/projects/${opts.rootProjectId}`,
    });
    return undefined;
  };

  /** A subproject's collaborators, the twin of updateProjectIndividuals.
   *  Collaborators see the subproject and edit only what is assigned to them. */
  const updateProjectItemIndividuals = async (
    itemId: string,
    individuals: AccessPerson[],
  ): Promise<{ error?: string }> => {
    const old = state.projectItems.find(i => i.id === itemId);
    setState(s => ({
      ...s,
      projectItems: s.projectItems.map(i => i.id === itemId
        ? { ...i, collaborators: individuals.map(p => p.name), collaboratorIds: individuals.map(p => p.id) }
        : i),
    }));
    const failure = await syncItemAccess(itemId, 'collaborator', {
      people: individuals.map(p => ({ id: p.id ?? null, name: p.name })),
      groupIds: old?.collaboratorGroupIds ?? [],
      previousPersonIds: old?.collaboratorIds ?? [],
      previousGroupIds: old?.collaboratorGroupIds ?? [],
      notifyTitle: 'Added to a subproject',
      itemName: old?.name ?? '',
      rootProjectId: old?.rootProjectId ?? '',
    });
    if (failure) {
      if (old) setState(s => ({ ...s, projectItems: s.projectItems.map(i => i.id === itemId ? old : i) }));
      return { error: failure };
    }
    return {};
  };

  /**
   * Attach, re-role or detach ONE group on a subproject.
   *
   * The project twin upserts on (project_id, group_id) and stores 'no access'
   * as a can_see = false row. project_item_owners has neither a unique
   * constraint to upsert against nor a can_see column, so 'none' is a real
   * delete and a role change is an update of the existing row -- which is also
   * why this reads before it writes.
   */
  const setProjectItemGroupAccess = async (
    itemId: string,
    groupId: string,
    access: GroupAccess,
  ): Promise<{ error?: string }> => {
    const old = state.projectItems.find(i => i.id === itemId);
    if (!old) return { error: 'Subproject not found.' };

    const nextOwnerGroups = access === 'owner'
      ? [...new Set([...old.ownerGroupIds, groupId])]
      : old.ownerGroupIds.filter(g => g !== groupId);
    const nextCollaboratorGroups = access === 'collaborator'
      ? [...new Set([...old.collaboratorGroupIds, groupId])]
      : old.collaboratorGroupIds.filter(g => g !== groupId);

    setState(s => ({
      ...s,
      projectItems: s.projectItems.map(i => i.id === itemId
        ? { ...i, ownerGroupIds: nextOwnerGroups, collaboratorGroupIds: nextCollaboratorGroups }
        : i),
    }));

    const rollback = () => setState(s => ({
      ...s, projectItems: s.projectItems.map(i => i.id === itemId ? old : i),
    }));

    const { data: existing, error: readError } = await supabase
      .from('project_item_owners')
      .select('id')
      .eq('item_id', itemId)
      .eq('group_id', groupId);
    if (readError) {
      console.error('[setProjectItemGroupAccess] read failed:', readError);
      rollback();
      return { error: readError.message };
    }

    const rows = (existing ?? []) as { id: string }[];
    let failure: string | undefined;

    if (access === 'none') {
      if (rows.length > 0) {
        failure = await checkWrite(
          'setProjectItemGroupAccess:remove',
          supabase.from('project_item_owners').delete().in('id', rows.map(r => r.id)).select('id'),
        );
      }
    } else if (rows.length > 0) {
      // Already attached in the other role: move it rather than adding a second
      // row, so a group is never simultaneously owner and collaborator.
      failure = await checkWrite(
        'setProjectItemGroupAccess:rerole',
        supabase.from('project_item_owners').update({ relationship: access })
          .in('id', rows.map(r => r.id)).select('id'),
      );
    } else {
      const group = state.groups.find(g => g.id === groupId);
      failure = await checkWrite(
        'setProjectItemGroupAccess:add',
        supabase.from('project_item_owners')
          .insert({ item_id: itemId, person_name: group?.name ?? groupId, group_id: groupId, relationship: access })
          .select('id'),
      );
    }

    if (failure) {
      rollback();
      return { error: failure };
    }

    // Newly attached -- not a re-role, and not a detach -- is what warrants a push.
    const wasAttached = old.ownerGroupIds.includes(groupId) || old.collaboratorGroupIds.includes(groupId);
    if (access !== 'none' && !wasAttached) {
      notifyAssigned({
        entityType: 'subproject',
        entityId: itemId,
        personIds: state.groups.find(g => g.id === groupId)?.memberIds ?? [],
        title: access === 'owner' ? 'Your group now owns a subproject' : 'Added to a subproject',
        body: addedByBody(old.name, state.currentUserName),
        url: `/projects/${old.rootProjectId}`,
      });
    }
    return {};
  };

  const updateProjectItem = async (id: string, updates: Partial<ProjectItem> & { ownerIds?: string[] }) => {
    const old = state.projectItems.find(item => item.id === id);
    setState(s => ({ ...s, projectItems: s.projectItems.map(item => item.id === id ? { ...item, ...updates } : item) }));
    const db: Record<string, unknown> = {};
    if (updates.name !== undefined) db.name = updates.name;
    if (updates.description !== undefined) db.description = updates.description;
    if (updates.dueDate !== undefined) db.due_date = updates.dueDate;
    if (updates.status !== undefined) db.status = updates.status;
    if (updates.priority !== undefined) db.priority = updates.priority;
    if (updates.currentMilestone !== undefined) db.current_milestone = updates.currentMilestone;
    if (Object.keys(db).length > 0) {
      // .select() so an RLS denial is detectable. Without it PostgREST returns
      // neither an error nor rows when project_items_update rejects the write
      // (that policy allows team_leads, project owners and item owners only --
      // a plain collaborator is denied). The optimistic state above then stands
      // over a database that never changed, which is exactly the reported
      // "project item status changes don't persist": the UI showed the new
      // status, a refresh showed the old one, and nothing was logged.
      const { data: updated, error } = await supabase.from('project_items').update(db).eq('id', id).select('id');
      if (error || (updated && updated.length === 0)) {
        console.error('[updateProjectItem] failed or RLS denied (0 rows):', { error, updated, id });
        if (old) setState(s => ({ ...s, projectItems: s.projectItems.map(item => item.id === id ? old : item) }));
      }
    }
    if (updates.owners !== undefined || updates.ownerGroupIds !== undefined) {
      const nextOwners = updates.owners ?? old?.owners ?? [];
      const failure = await syncItemAccess(id, 'owner', {
        people: nextOwners.map((name, i) => ({
          id: updates.ownerIds?.[i] ?? state.people.find(p => p.name === name)?.id ?? null,
          name,
        })),
        groupIds: updates.ownerGroupIds ?? old?.ownerGroupIds ?? [],
        previousPersonIds: old?.ownerIds ?? [],
        previousGroupIds: old?.ownerGroupIds ?? [],
        notifyTitle: 'Assigned to you',
        itemName: updates.name ?? old?.name ?? '',
        rootProjectId: old?.rootProjectId ?? '',
      });
      if (failure && old) {
        setState(s => ({ ...s, projectItems: s.projectItems.map(item => item.id === id ? old : item) }));
      }
    }
  };

  const deleteProjectItem = async (id: string): Promise<{ error?: string }> => {
    const old = state.projectItems.find(item => item.id === id);
    const oldTasks = state.tasks.filter(t => t.parentProjectItemId === id);
    // Nested tasks go into the same batch server-side, so they leave together
    // and a restore brings the subproject back intact.
    setState(prev => ({
      ...prev,
      projectItems: prev.projectItems.filter(item => item.id !== id),
      tasks: prev.tasks.filter(t => t.parentProjectItemId !== id),
    }));
    const result = await softDelete('subproject', id, 'Deleted "' + (old?.name || 'subproject') + '"');
    if (result.error) {
      setState(prev => ({
        ...prev,
        projectItems: old ? [...prev.projectItems, old] : prev.projectItems,
        tasks: [...prev.tasks, ...oldTasks],
      }));
    }
    return result;
  };

  const addProjectResource = async (
    projectId: string,
    label: string,
    url: string,
    entityType: 'project' | 'subproject' = 'project',
  ) => {
    const { data, error } = await supabase
      .from('unified_resources')
      .insert({ entity_type: entityType, entity_id: projectId, label, url })
      .select('id')
      .single();
    if (error) {
      console.error('[addProjectResource] insert failed:', error);
      return false;
    }
    if (data) {
      setState(prev => ({ ...prev, projectResources: [...prev.projectResources, { id: data.id, projectId, entityType, label, url, resourceType: 'link', driveFileName: null, driveIconUrl: null, driveWebViewLink: null }] }));
      broadcastMutation();
    }
    return true;
  };

  const deleteProjectResource = async (id: string) => {
    const old = state.projectResources.find(r => r.id === id);
    setState(prev => ({ ...prev, projectResources: prev.projectResources.filter(r => r.id !== id) }));
    const { error } = await supabase.from('unified_resources').delete().eq('id', id);
    if (error) {
      console.error('[deleteProjectResource] delete failed:', error);
      if (old) setState(prev => ({ ...prev, projectResources: [...prev.projectResources, old] }));
    }
  };

  const updateProjectIndividuals = async (projectId: string, individuals: AccessPerson[]) => {
    const prevIndividuals = state.projectVisibility.find(pv => pv.projectId === projectId)?.individuals ?? [];
    setState(prev => ({
      ...prev,
      projectVisibility: prev.projectVisibility.map(pv =>
        pv.projectId === projectId ? { ...pv, individuals } : pv
      ),
    }));

    // Surgical diff rather than delete-all-then-insert-all -- same reasoning as
    // updateEventIndividuals above: two admins saving at once must not erase
    // each other, and untouched rows must keep their `relationship` (the old
    // re-insert dropped it, silently demoting owners to the column default).
    //
    // Keyed on person_id for the same reason as the event version (BUG-004).
    const key = (p: AccessPerson) => p.id ?? `name:${p.name}`;
    const wantedKeys = new Set(individuals.map(key));
    const prevKeys = new Set(prevIndividuals.map(key));

    const removed = prevIndividuals.filter(p => !wantedKeys.has(key(p)));
    const added = individuals.filter(p => !prevKeys.has(key(p)));
    const rollback = () => setState(prev => ({
      ...prev,
      projectVisibility: prev.projectVisibility.map(pv =>
        pv.projectId === projectId ? { ...pv, individuals: prevIndividuals } : pv
      ),
    }));

    if (removed.length > 0) {
      const removedIds = removed.map(p => p.id).filter((id): id is string => !!id);
      const removedLegacyNames = removed.filter(p => !p.id).map(p => p.name);

      let error: { message: string } | null = null;
      if (removedIds.length > 0) {
        ({ error } = await supabase.from('project_individual_access')
          .delete().eq('project_id', projectId).in('person_id', removedIds));
      }
      if (!error && removedLegacyNames.length > 0) {
        ({ error } = await supabase.from('project_individual_access')
          .delete().eq('project_id', projectId).is('person_id', null).in('person_name', removedLegacyNames));
      }
      if (error) {
        console.error('[updateProjectIndividuals] delete failed:', error);
        rollback();
        return;
      }
    }
    if (added.length > 0) {
      const { error } = await supabase.from('project_individual_access')
        .insert(added.map(i => ({ project_id: projectId, person_name: i.name, ...(i.id ? { person_id: i.id } : {}) })));
      if (error) {
        console.error('[updateProjectIndividuals] insert failed:', error);
        rollback();
        return;
      }
    }

    const addedIds = added
      .map(i => i.id ?? state.people.find(p => p.name === i.name)?.id ?? null)
      .filter((pid): pid is string => !!pid);
    notifyAssigned({
      entityType: 'project',
      entityId: projectId,
      personIds: addedIds,
      title: 'Added to a project',
      body: addedByBody(state.projects.find(p => p.id === projectId)?.name ?? '', state.currentUserName),
      url: `/projects/${projectId}`,
    });
  };

  const addPerson = async (data: { name: string; email: string; role: UserRole }): Promise<{ error?: string }> => {
    const { data: newId, error: idError } = await supabase.rpc('next_person_id');
    if (idError || !newId) return { error: `Failed to generate person ID: ${idError?.message}` };

    const { data: inserted, error } = await supabase
      .from('people')
      .insert({ id: newId, name: data.name, email: data.email, role: data.role, status: 'pending' })
      .select()
      .single();
    if (error) {
      return { error: error.code === '23505' ? 'email_taken' : error.message };
    }
    if (inserted) {
      setState(prev => ({
        ...prev,
        people: [...prev.people, {
          id: inserted.id,
          name: inserted.name,
          email: inserted.email ?? '',
          role: inserted.role as UserRole,
          memberStatus: (inserted.status ?? 'pending') as 'pending' | 'active' | 'revoked',
        }],
      }));
    }
    return {};
  };

  const updatePerson = async (id: string, updates: { role?: UserRole; memberStatus?: 'pending' | 'active' | 'revoked' }): Promise<void> => {
    const previous = state.people.find(p => p.id === id);
    setState(prev => ({
      ...prev,
      people: prev.people.map(p => p.id === id ? { ...p, ...updates } : p),
    }));
    const db: Record<string, unknown> = {};
    if (updates.role !== undefined) db.role = updates.role;
    if (updates.memberStatus !== undefined) db.status = updates.memberStatus;
    if (Object.keys(db).length > 0) {
      const ok = await settleWrite(
        'updatePerson',
        supabase.from('people').update(db).eq('id', id).select('id'),
      );
      // Role and member status are exactly the fields an associate cannot
      // change, so a refusal here is the expected path, not an edge case.
      if (!ok && previous) {
        setState(prev => ({ ...prev, people: prev.people.map(p => p.id === id ? previous : p) }));
      }
    }
  };

  // Removing a member: a real delete, not a status flag. The row disappears from
  // the members list; with no people row the middleware sends them to
  // /access-denied, so access is gone just as a revoke would do it. The DB
  // function clears the foreign-key references (access, membership, ownership,
  // audit columns) that would otherwise block the delete.
  const deletePerson = async (id: string): Promise<{ error?: string }> => {
    const previous = state.people;
    setState(prev => ({ ...prev, people: prev.people.filter(p => p.id !== id) }));
    const { error } = await supabase.rpc('delete_person', { p_id: id });
    if (error) {
      console.error('[deletePerson] failed:', error);
      setState(prev => ({ ...prev, people: previous }));
      return { error: error.message };
    }
    return {};
  };

  const getVisibleProjectIds = (): string[] =>
    state.projects.map(p => p.id);

  return (
    <AppContext.Provider value={{
      ...state,
      addEventTab,
      removeEventTab,
      updateTaskStatus,
      updateTaskOwner,
      updateTaskOwnerGroup,
      updateTaskName,
      updateTaskDueDate,
      updateTaskNotes,
      addTask,
      createTask,
      createPersonalTask,
      setTaskParent,
      reorderMyTasks,
      deleteTask,
      createSmallEvent,
      createBigEvent,
      updateSmallEvent,
      deleteSmallEvent,
      updateBigEvent,
      deleteBigEvent,
      updateComponentStatus,
      addComponent,
      createComponent,
      deleteComponent,
      updateEventIndividuals,
      getVisibleEventIds,
      getPersonByName,
      dismissUndo,
      dismissWriteError,
      restoreDeletedBatch,
      purgeDeletedBatch,
      getRecentlyDeleted,
      canEditEntity,
      canDeleteTask,
      canDeleteProjectItem,
      canDeleteEntity,
      canCreate,
      canCreateTopLevel,
      setEventGroupAccess,
      setProjectGroupAccess,
      addGroup,
      updateGroup,
      deleteGroup,
      getGroupImpact,
      addPerson,
      updatePerson,
      deletePerson,
      addResource,
      deleteResource,
      refreshResources,
      createProject,
      updateProject,
      deleteProject,
      createProjectItem,
      updateProjectItem,
      deleteProjectItem,
      moveProjectItem,
      updateProjectItemIndividuals,
      setProjectItemGroupAccess,
      addProjectResource,
      deleteProjectResource,
      updateProjectIndividuals,
      getVisibleProjectIds,
      refreshAll: loadData,
    }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) throw new Error('useApp must be used within AppProvider');
  return context;
}
