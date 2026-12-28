-- =============================================================================
-- Demo data for local development: `npx supabase start` (or `db reset`) loads
-- it after the migrations.
--
-- Every name here is fictional and every address is on example.org, a domain
-- reserved for documentation. Dates are relative to the day it runs, so the
-- workspace always looks current.
--
-- Four accounts can sign in with email + password. Local-only password:
--   demo-password
--
--   admin.demo@example.org      admin       Priya Raman
--   editor.demo@example.org     editor      Daniel Okafor
--   associate.demo@example.org  associate   Sofia Marquez
--   volunteer.demo@example.org  volunteer   Liam Chen
-- =============================================================================

-- Each block below first sets request.jwt.claims to a person, so created_by is
-- filled in the way the app fills it.
-- ── Sign-in accounts ─────────────────────────────────────────────────────────
do $$
declare
  u record;
begin
  for u in select * from (values
    ('11111111-1111-4111-8111-000000000001'::uuid, 'admin.demo@example.org'),
    ('11111111-1111-4111-8111-000000000002'::uuid, 'editor.demo@example.org'),
    ('11111111-1111-4111-8111-000000000003'::uuid, 'associate.demo@example.org'),
    ('11111111-1111-4111-8111-000000000004'::uuid, 'volunteer.demo@example.org')
  ) as t(id, email)
  loop
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated',
      u.email, extensions.crypt('demo-password', extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');

    insert into auth.identities (provider_id, user_id, identity_data, provider,
      last_sign_in_at, created_at, updated_at)
    values (u.id::text, u.id, json_build_object('sub', u.id::text, 'email', u.email),
      'email', now(), now(), now());
  end loop;
end $$;

-- ── People ──────────────────────────────────────────────────────────────────
insert into people (id, name, email, role, status, auth_user_id, created_at) values
  ('MBR-001', 'Priya Raman',    'admin.demo@example.org',     'admin',     'active',  '11111111-1111-4111-8111-000000000001', (now() - interval '40 days')),
  ('MBR-002', 'Daniel Okafor',  'editor.demo@example.org',    'editor',    'active',  '11111111-1111-4111-8111-000000000002', (now() - interval '38 days')),
  ('MBR-003', 'Sofia Marquez',  'associate.demo@example.org', 'associate', 'active',  '11111111-1111-4111-8111-000000000003', (now() - interval '35 days')),
  ('MBR-004', 'Liam Chen',      'volunteer.demo@example.org', 'volunteer', 'active',  '11111111-1111-4111-8111-000000000004', (now() - interval '30 days')),
  ('MBR-005', 'Hannah Weiss',   'hannah.weiss@example.org',   'editor',    'pending', null, (now() - interval '29 days')),
  ('MBR-006', 'Omar Haddad',    'omar.haddad@example.org',    'associate', 'pending', null, (now() - interval '27 days')),
  ('MBR-007', 'Grace Kim',      'grace.kim@example.org',      'volunteer', 'pending', null, (now() - interval '21 days')),
  ('MBR-008', 'Mateo Rossi',    'mateo.rossi@example.org',    'volunteer', 'pending', null, (now() - interval '14 days')),
  ('MBR-009', 'Aisha Bello',    'aisha.bello@example.org',    'associate', 'pending', null, (now() - interval '12 days')),
  ('MBR-010', 'Noah Tremblay',  'noah.tremblay@example.org',  'volunteer', 'revoked', null, (now() - interval '33 days'));

-- ── Groups ──────────────────────────────────────────────────────────────────
insert into groups (id, name, created_at) values
  ('G-001', 'Events Committee', (now() - interval '36 days')),
  ('G-002', 'Volunteer Crew',   (now() - interval '28 days')),
  ('G-003', 'Outreach',         (now() - interval '20 days'));

insert into group_members (group_id, person_id, person_name)
select g, p, (select name from people where id = p) from (values
  ('G-001', 'MBR-001'), ('G-001', 'MBR-002'), ('G-001', 'MBR-003'), ('G-001', 'MBR-005'),
  ('G-002', 'MBR-004'), ('G-002', 'MBR-007'), ('G-002', 'MBR-008'),
  ('G-003', 'MBR-003'), ('G-003', 'MBR-006'), ('G-003', 'MBR-009')
) as t(g, p);

-- ── Events ──────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-002'), 'role', 'authenticated')::text, false);
insert into big_events (id, name, priority, status, start_date, end_date, start_time, end_time, created_at) values
  ('BE-001', 'Orientation Week',  'High',   'In progress', to_char(current_date + 18, 'YYYY-MM-DD'), to_char(current_date + 24, 'YYYY-MM-DD'), '09:00', '17:00', (now() - interval '34 days')),
  ('BE-002', 'Winter Gala',       'Medium', 'Not started', to_char(current_date + 45, 'YYYY-MM-DD'), to_char(current_date + 45, 'YYYY-MM-DD'), '19:00', '23:30', (now() - interval '19 days')),
  ('BE-003', 'Fall Clubs Fair',   'Medium', 'Done',        to_char(current_date + -20, 'YYYY-MM-DD'), to_char(current_date + -19, 'YYYY-MM-DD'), '10:00', '16:00', (now() - interval '39 days'));

select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-003'), 'role', 'authenticated')::text, false);
insert into small_events (id, name, priority, status, start_date, end_date, start_time, end_time, created_at) values
  ('SE-001', 'Exam De-Stress Day',         'High',   'In progress', to_char(current_date + 6, 'YYYY-MM-DD'),  to_char(current_date + 6, 'YYYY-MM-DD'),  '11:00', '15:00', (now() - interval '16 days')),
  ('SE-002', 'Town Hall: Transit Pass',    'Medium', 'Not started', to_char(current_date + 11, 'YYYY-MM-DD'), to_char(current_date + 11, 'YYYY-MM-DD'), '18:00', '19:30', (now() - interval '9 days')),
  ('SE-003', 'Campus Blood Drive',         'Low',    'Done',        to_char(current_date + -9, 'YYYY-MM-DD'), to_char(current_date + -9, 'YYYY-MM-DD'), '10:00', '14:00', (now() - interval '26 days')),
  ('SE-004', 'Volunteer Training Night',   'Medium', 'Blocked',     to_char(current_date + 3, 'YYYY-MM-DD'),  to_char(current_date + 3, 'YYYY-MM-DD'),  '18:30', '20:30', (now() - interval '11 days'));

insert into event_individual_access (event_id, event_type, person_id, person_name, relationship)
select e, t, p, (select name from people where id = p), r from (values
  ('BE-001', 'big',   'MBR-002', 'owner'),        ('BE-001', 'big',   'MBR-005', 'owner'),
  ('BE-001', 'big',   'MBR-006', 'collaborator'),
  ('BE-002', 'big',   'MBR-001', 'owner'),        ('BE-002', 'big',   'MBR-003', 'collaborator'),
  ('BE-003', 'big',   'MBR-005', 'owner'),
  ('SE-001', 'small', 'MBR-003', 'owner'),        ('SE-001', 'small', 'MBR-009', 'collaborator'),
  ('SE-002', 'small', 'MBR-006', 'owner'),
  ('SE-003', 'small', 'MBR-009', 'owner'),
  ('SE-004', 'small', 'MBR-002', 'owner')
) as v(e, t, p, r);

insert into event_visibility (event_id, event_type, group_id, can_see, relationship) values
  ('BE-001', 'big',   'G-001', true, 'owner'),
  ('BE-001', 'big',   'G-002', true, 'collaborator'),
  ('SE-002', 'small', 'G-003', true, 'collaborator'),
  ('SE-004', 'small', 'G-002', true, 'collaborator');

-- ── Projects ────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-001'), 'role', 'authenticated')::text, false);
insert into projects (id, name, current_milestone, description, status, created_at) values
  ('P-001', 'Food Bank Expansion', 'Pilot weekend hours',
   'Extend the student food bank to weekends and add a second pickup point.', 'In progress', (now() - interval '32 days')),
  ('P-002', 'Website Refresh', 'Content audit',
   'Rewrite the union website around what students actually look for.', 'Not started', (now() - interval '15 days'));

insert into project_individual_access (project_id, person_id, person_name, relationship)
select pr, p, (select name from people where id = p), r from (values
  ('P-001', 'MBR-001', 'owner'), ('P-001', 'MBR-009', 'collaborator'),
  ('P-002', 'MBR-003', 'owner'), ('P-002', 'MBR-006', 'collaborator')
) as v(pr, p, r);

insert into project_visibility (project_id, group_id, can_see, relationship) values
  ('P-001', 'G-003', true, 'collaborator');

insert into project_items (id, root_project_id, parent_item_id, item_type, name, description, due_date, status, priority, current_milestone, created_at) values
  ('22222222-2222-4222-8222-000000000001', 'P-001', null, 'subproject', 'Supplier outreach',
   'Line up two grocery partners for weekend stock.', current_date + 10, 'In progress', 'High', 'Second partner signed', (now() - interval '25 days')),
  ('22222222-2222-4222-8222-000000000002', 'P-001', null, 'subproject', 'Volunteer scheduling',
   'Cover every weekend shift for the pilot month.', current_date + 14, 'Not started', 'Medium', 'Shift template', (now() - interval '22 days')),
  ('22222222-2222-4222-8222-000000000003', 'P-001', '22222222-2222-4222-8222-000000000002', 'subproject', 'Shift template',
   'One reusable rota for Saturday and Sunday.', current_date + 5, 'In progress', 'Medium', '', (now() - interval '13 days')),
  ('22222222-2222-4222-8222-000000000004', 'P-002', null, 'subproject', 'Content audit',
   'Every page, who owns it, and whether anyone reads it.', current_date + 21, 'Not started', 'Low', '', (now() - interval '10 days'));

insert into project_item_owners (item_id, person_id, person_name, relationship) values
  ('22222222-2222-4222-8222-000000000001', 'MBR-009', 'Aisha Bello',  'owner'),
  ('22222222-2222-4222-8222-000000000002', 'MBR-005', 'Hannah Weiss', 'owner'),
  ('22222222-2222-4222-8222-000000000004', 'MBR-006', 'Omar Haddad',  'owner');

-- ── Tasks ───────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-002'), 'role', 'authenticated')::text, false);
insert into tasks (id, event_id, project_id, parent_project_item_id, task, owner, owner_id, owner_group, owner_group_id, due_date, status, notes, created_at) values
  ('T-001', 'BE-001', null, null, 'Book the main gym for the kickoff',      'Daniel Okafor', 'MBR-002', null, null, current_date - 6,  'Done',        '', (now() - interval '33 days')),
  ('T-002', 'BE-001', null, null, 'Order 1,200 welcome kits',               'Hannah Weiss',  'MBR-005', null, null, current_date + 2,  'In progress', '', (now() - interval '30 days')),
  ('T-003', 'BE-001', null, null, 'Confirm the campus tour route',          'Liam Chen',     'MBR-004', null, null, current_date + 4,  'Not started', '', (now() - interval '27 days')),
  ('T-004', 'BE-001', null, null, 'Recruit 40 orientation leaders',         null, null, 'Volunteer Crew', 'G-002',  current_date + 7,  'In progress', '', (now() - interval '26 days')),
  ('T-005', 'BE-001', null, null, 'Print the schedule booklet',             'Omar Haddad',   'MBR-006', null, null, current_date + 12, 'Not started', '', (now() - interval '18 days')),
  ('T-006', 'BE-001', null, null, 'Get the food vendor insurance certificate', 'Hannah Weiss', 'MBR-005', null, null, current_date - 1, 'Blocked',    '', (now() - interval '24 days')),
  ('T-007', 'BE-002', null, null, 'Shortlist three venues',                 'Priya Raman',   'MBR-001', null, null, current_date + 9,  'In progress', '', (now() - interval '17 days')),
  ('T-008', 'BE-002', null, null, 'Draft the ticket pricing',               'Sofia Marquez', 'MBR-003', null, null, current_date + 16, 'Not started', '', (now() - interval '12 days')),
  ('T-009', 'BE-003', null, null, 'Assign club table numbers',              'Hannah Weiss',  'MBR-005', null, null, current_date - 22, 'Done',        '', (now() - interval '38 days')),
  ('T-010', 'BE-003', null, null, 'Collect feedback forms',                 'Grace Kim',     'MBR-007', null, null, current_date - 15, 'Done',        '', (now() - interval '25 days')),
  ('T-011', 'SE-001', null, null, 'Book the therapy dogs',                  'Sofia Marquez', 'MBR-003', null, null, current_date + 1,  'Done',        '', (now() - interval '15 days')),
  ('T-012', 'SE-001', null, null, 'Buy colouring supplies and snacks',      'Liam Chen',     'MBR-004', null, null, current_date + 3,  'In progress', '', (now() - interval '14 days')),
  ('T-013', 'SE-001', null, null, 'Post the event on Instagram',            'Aisha Bello',   'MBR-009', null, null, current_date + 2,  'Not started', '', (now() - interval '8 days')),
  ('T-014', 'SE-002', null, null, 'Invite the transit authority rep',       'Omar Haddad',   'MBR-006', null, null, current_date + 4,  'In progress', '', (now() - interval '8 days')),
  ('T-015', 'SE-002', null, null, 'Prepare the fare survey results',        null, null, 'Outreach', 'G-003',        current_date + 8,  'Not started', '', (now() - interval '7 days')),
  ('T-016', 'SE-003', null, null, 'Confirm donor appointments',             'Aisha Bello',   'MBR-009', null, null, current_date - 11, 'Done',        '', (now() - interval '24 days')),
  ('T-017', 'SE-004', null, null, 'Find a room that fits 60',               'Daniel Okafor', 'MBR-002', null, null, current_date - 2,  'Blocked',     '', (now() - interval '10 days')),
  ('T-018', 'SE-004', null, null, 'Write the training slides',              'Grace Kim',     'MBR-007', null, null, current_date + 2,  'In progress', '', (now() - interval '9 days')),
  ('T-019', null, 'P-001', '22222222-2222-4222-8222-000000000001', 'Call the two grocery partners', 'Aisha Bello', 'MBR-009', null, null, current_date + 3, 'In progress', '', (now() - interval '20 days')),
  ('T-020', null, 'P-001', '22222222-2222-4222-8222-000000000003', 'Draft the Saturday rota',      'Liam Chen',   'MBR-004', null, null, current_date + 5, 'Not started', '', (now() - interval '6 days')),
  ('T-021', null, 'P-001', null, 'Measure weekend demand from sign-in sheets', 'Priya Raman', 'MBR-001', null, null, current_date - 4, 'Done', '', (now() - interval '28 days')),
  ('T-022', null, 'P-002', '22222222-2222-4222-8222-000000000004', 'List every page on the current site', 'Omar Haddad', 'MBR-006', null, null, current_date + 13, 'Not started', '', (now() - interval '5 days')),
  ('T-023', 'SE-002', null, null, 'Reserve the lecture hall AV',            'Sofia Marquez', 'MBR-003', null, null, current_date + 9,  'N/A',         'Hall has built-in AV.', (now() - interval '6 days'));

-- Personal tasks: parentless, visible only to their owner (My Work).
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-002'), 'role', 'authenticated')::text, false);
insert into tasks (id, task, owner, owner_id, due_date, status, created_at) values
  ('T-024', 'Reply to the residence council about co-hosting', 'Daniel Okafor', 'MBR-002', current_date + 1, 'Not started', (now() - interval '2 days')),
  ('T-025', 'Expense the gala deposit',                       'Daniel Okafor', 'MBR-002', null,             'Not started', (now() - interval '1 days'));
select set_config('request.jwt.claims', json_build_object('sub', (select auth_user_id from public.people where id = 'MBR-004'), 'role', 'authenticated')::text, false);
insert into tasks (id, task, owner, owner_id, due_date, status, created_at) values
  ('T-026', 'Pick up the volunteer T-shirts', 'Liam Chen', 'MBR-004', current_date + 2, 'Not started', (now() - interval '3 days'));

-- ── Resources ───────────────────────────────────────────────────────────────
insert into unified_resources (entity_type, entity_id, label, url, resource_type) values
  ('small_event', 'SE-001', 'Room booking',       'https://example.org/bookings/destress',        'link'),
  ('project',     'P-001',  'Pilot proposal',     'https://example.org/foodbank/pilot-proposal',  'link');

-- Files linked from Google Drive, shaped the way /api/resources/link-drive
-- stores them. The file ids and names are invented.
insert into unified_resources
  (entity_type, entity_id, label, url, resource_type,
   drive_file_id, drive_file_name, drive_mime_type, drive_icon_url, drive_web_view_link) values
  ('big_event', 'BE-001', 'Orientation run of show', 'https://docs.google.com/document/d/demo-run-of-show/view', 'drive_file',
   'demo-run-of-show', 'Orientation run of show', 'application/vnd.google-apps.document',
   'https://drive-thirdparty.googleusercontent.com/32/type/application/vnd.google-apps.document',
   'https://docs.google.com/document/d/demo-run-of-show/view'),
  ('big_event', 'BE-001', 'Orientation budget', 'https://docs.google.com/spreadsheets/d/demo-budget/view', 'drive_file',
   'demo-budget', 'Orientation budget', 'application/vnd.google-apps.spreadsheet',
   'https://drive-thirdparty.googleusercontent.com/32/type/application/vnd.google-apps.spreadsheet',
   'https://docs.google.com/spreadsheets/d/demo-budget/view'),
  ('big_event', 'BE-001', 'Welcome kit designs', 'https://docs.google.com/presentation/d/demo-kit/view', 'drive_file',
   'demo-kit', 'Welcome kit designs', 'application/vnd.google-apps.presentation',
   'https://drive-thirdparty.googleusercontent.com/32/type/application/vnd.google-apps.presentation',
   'https://docs.google.com/presentation/d/demo-kit/view'),
  ('project', 'P-001', 'Weekend demand survey', 'https://docs.google.com/spreadsheets/d/demo-survey/view', 'drive_file',
   'demo-survey', 'Weekend demand survey', 'application/vnd.google-apps.spreadsheet',
   'https://drive-thirdparty.googleusercontent.com/32/type/application/vnd.google-apps.spreadsheet',
   'https://docs.google.com/spreadsheets/d/demo-survey/view');

-- Keep the id generators ahead of the rows above.
select setval('people_id_seq',      10);
select setval('group_id_seq',        3);
select setval('big_event_id_seq',    3);
select setval('small_event_id_seq',  4);
select setval('project_id_seq',      2);
select setval('task_id_seq',        26);

select set_config('request.jwt.claims', '', false);


-- Lock the four shared demo logins (see 20261228000001_demo_account_lock.sql).
-- Last, so nothing above trips it.
insert into demo_lock default values on conflict do nothing;
