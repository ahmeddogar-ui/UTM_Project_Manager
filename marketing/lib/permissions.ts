import type { Role, Status } from '@marketing/types';

type Permission =
  | 'create_request'
  | 'view_all_requests'
  | 'edit_any_request'
  | 'delete_request'
  | 'assign_request'
  | 'change_status'
  | 'manage_users'
  | 'manage_categories'
  | 'view_audit'
  | 'view_dashboard'
  | 'view_calendar'
  | 'manage_settings';

const rolePermissions: Record<Role, Permission[]> = {
  // MEMBER: auto-provisioned baseline for every PM-tool person. Least-privileged
  // on purpose — raise a request, move the ones they're on, see nothing else.
  MEMBER: [
    'create_request',
    'change_status',
  ],
  // DESIGNER ("Graphic Designer") coordinates requests: sees everything and can
  // re-assign, but stops short of the Webmaster's user/category/settings powers.
  DESIGNER: [
    'create_request',
    'change_status',
    'view_all_requests',
    'assign_request',
  ],
  // MANAGER ("Photographer"), CONTENT_CREATOR and SOCIAL_MEDIA_MANAGER are
  // baseline doers — they create requests and move the ones they touch. The
  // Webmaster (ADMIN) is the single elevated role.
  MANAGER: [
    'create_request',
    'change_status',
  ],
  CONTENT_CREATOR: [
    'create_request',
    'change_status',
  ],
  SOCIAL_MEDIA_MANAGER: [
    'create_request',
    'change_status',
  ],
  VOLUNTEER_COORDINATOR: [
    'create_request',
    'change_status',
  ],
  ADMIN: [
    'create_request',
    'view_all_requests',
    'edit_any_request',
    'delete_request',
    'assign_request',
    'change_status',
    'manage_users',
    'manage_categories',
    'view_audit',
    'view_dashboard',
    'view_calendar',
    'manage_settings',
  ],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return rolePermissions[role]?.includes(permission) ?? false;
}

// Roles that see (and coordinate) every request: the Webmaster and the Graphic
// Designer. Used by both the API list filter and the per-request checks below.
export function seesAllRequests(role: Role): boolean {
  return role === 'ADMIN' || role === 'DESIGNER';
}

// A Social Media Manager can see Posts/Reels once they reach Awaiting Approval.
// "Posts" auto-assign to DESIGNER and "Reels" to CONTENT_CREATOR, so the
// category's auto-assign role identifies them.
function smmCanSee(
  role: Role,
  status?: Status | null,
  autoAssignRole?: Role | null
): boolean {
  return (
    role === 'SOCIAL_MEDIA_MANAGER' &&
    status === 'AWAITING_APPROVAL' &&
    (autoAssignRole === 'DESIGNER' || autoAssignRole === 'CONTENT_CREATOR')
  );
}

export function canViewRequest(
  role: Role,
  userId: string,
  creatorId: string,
  assigneeIds: string[],
  status?: Status | null,
  autoAssignRole?: Role | null
): boolean {
  if (seesAllRequests(role)) return true;
  if (smmCanSee(role, status, autoAssignRole)) return true;
  return userId === creatorId || assigneeIds.includes(userId);
}

export function canEditRequest(
  role: Role,
  userId: string,
  creatorId: string
): boolean {
  if (role === 'ADMIN') return true;
  return userId === creatorId;
}

export function canChangeStatus(
  role: Role,
  userId: string,
  creatorId: string,
  assigneeIds: string[]
): boolean {
  // Coordinators (Webmaster, Graphic Designer) can move any request; everyone
  // else can only move the ones they created or are assigned to.
  if (seesAllRequests(role)) return true;
  return userId === creatorId || assigneeIds.includes(userId);
}

export function canDeleteRequest(
  role: Role,
  userId: string,
  creatorId: string,
  // Kept for call-site compatibility; deletion deliberately does NOT consult it.
  _assigneeIds: string[]
): boolean {
  // Deletion is a hard delete that cascades away the whole request — chat,
  // attachments, status history — with no undo, so it is restricted to the same
  // people canEditRequest allows: the creator and admins. Previously ANY assignee
  // could delete a request they were merely assigned to (destroying everyone
  // else's discussion and files) while being unable to so much as edit its title.
  if (role === 'ADMIN') return true;
  return userId === creatorId;
}

export function canAccessChat(
  role: Role,
  userId: string,
  creatorId: string,
  assigneeIds: string[],
  status?: Status | null,
  autoAssignRole?: Role | null
): boolean {
  if (seesAllRequests(role)) return true;
  if (smmCanSee(role, status, autoAssignRole)) return true;
  return userId === creatorId || assigneeIds.includes(userId);
}

export function getRoleLabel(role: Role): string {
  const labels: Record<Role, string> = {
    MEMBER: 'Member',
    DESIGNER: 'Graphic Designer',
    MANAGER: 'Photographer',
    ADMIN: 'Webmaster',
    CONTENT_CREATOR: 'Content Creator',
    SOCIAL_MEDIA_MANAGER: 'Social Media Manager',
    VOLUNTEER_COORDINATOR: 'Volunteer Coordinator',
  };
  return labels[role];
}
