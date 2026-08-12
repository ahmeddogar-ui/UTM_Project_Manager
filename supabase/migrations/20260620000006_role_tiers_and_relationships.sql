-- 1. Expand people.role to three sitewide tiers.
-- admin = Adam, full bypass everywhere.
-- team_lead = Adam's internal team, can originate events/projects,
--             auto-becomes owner on whatever they create.
-- associate = default, sees nothing until granted access.
alter table people drop constraint if exists people_role_check;
alter table people add constraint people_role_check
  check (role in ('admin', 'team_lead', 'associate'));

-- 2. is_team_lead(): true if admin OR team_lead. Admin is included
-- here because admin should pass every check team_lead passes, plus more.
create or replace function is_team_lead()
returns boolean
language sql
security definer
stable
as $$
  select coalesce(
    (select role in ('admin', 'team_lead') from people where auth_user_id = auth.uid()),
    false
  );
$$;

-- 3. relationship column on every access-grant table.
-- 'owner'       = can create/assign/edit any task under this event/project.
-- 'collaborator' = can see all tasks, edit only tasks assigned to them.
-- Groups added via *_visibility are always 'collaborator' — only
-- individually-named people in *_individual_access can be 'owner'.

alter table event_individual_access
  add column relationship text not null default 'collaborator'
    check (relationship in ('owner', 'collaborator'));

alter table project_individual_access
  add column relationship text not null default 'collaborator'
    check (relationship in ('owner', 'collaborator'));

alter table event_visibility
  add column relationship text not null default 'collaborator'
    check (relationship = 'collaborator');

alter table project_visibility
  add column relationship text not null default 'collaborator'
    check (relationship = 'collaborator');
