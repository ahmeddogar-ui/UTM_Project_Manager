-- =============================================================================
-- Sign-in bug #1: a capitalised email address locks the person out entirely.
--
-- Both the OAuth callback and the middleware find the caller's people row with
--
--     .eq('email', user.email)
--
-- `=` on text is case-sensitive in Postgres, and Google always returns the
-- address lowercased. So a people row stored with any capital letter can never
-- be matched: the callback finds nothing, calls signOut(), and sends the person
-- to /access-denied with no explanation. From their side the app simply refuses
-- them, forever, with no way to tell why.
--
-- Found in production on 2026-08-01:
--
--   select id, email from people where email <> lower(email);
--   → MBR-015   Caroline@utmsu.ca
--
-- One row today, but the members page takes the address as free text, so the
-- next person typed in with a capital letter is locked out the same way. This
-- is a data-shape problem, so it is fixed in the data layer rather than by
-- making every caller remember to lowercase.
--
-- ── Trigger AND check, deliberately ─────────────────────────────────────────
--
-- The trigger normalises, so the check can never actually fire. That is the
-- point: the trigger keeps the app working without every write site having to
-- know, and the check is the thing that fails loudly if the trigger is ever
-- dropped. A check on its own would reject saves from the members page instead
-- of quietly fixing them.
--
-- The address is also trimmed: a trailing space is invisible in the UI and
-- breaks the match exactly as surely as a capital letter.
-- =============================================================================

-- ── What the first attempt at this migration uncovered ─────────────────────
--
-- A blanket `update people set email = lower(email)` fails:
--
--     ERROR: duplicate key value violates unique constraint "people_email_unique"
--
-- because there is already a row holding the lowercase form. The two rows are:
--
--   MBR-016  caroline@utmsu.ca   team_lead  active   auth linked
--   MBR-015  Caroline@utmsu.ca   team_lead  revoked  never linked
--
-- Both named "Caroline Gombalova". **They are one person entered twice** — and
-- the capital C is precisely what let the duplicate past the unique index in
-- the first place. This pair is the production example the whole project has
-- cited as "two people share a display name" (BUG-004). Two people genuinely
-- can share a name, so the id-based fixes made for that remain correct; but
-- THIS particular pair was never two people.
--
-- Resolving it means deciding what happens to MBR-015, which is a human's call,
-- not a migration's. It is already revoked and was never linked to a Google
-- account, so it grants nothing and blocks nobody: MBR-016 is the row that
-- signs in. Left in place, flagged here and in testing/CLOSEOUT.md.
--
-- The migration therefore normalises everything it safely can, and adds the
-- constraint as NOT VALID: enforced for every future insert and update, while
-- tolerating the one legacy row until somebody merges it.

do $$
declare
  v_n int;
  v_dupes text;
begin

-- ── 1. Normalise every row that can be normalised without colliding ────────
update people p
   set email = lower(btrim(p.email))
 where p.email is not null
   and p.email <> lower(btrim(p.email))
   and not exists (
     select 1 from people other
     where other.id <> p.id
       and lower(btrim(other.email)) = lower(btrim(p.email))
   );
get diagnostics v_n = row_count;
raise notice 'normalised % people email(s)', v_n;

-- ── 2. Report anything that could not be normalised ────────────────────────
select string_agg(id || ' (' || email || ')', ', ' order by id)
  into v_dupes
  from people p
 where p.email is not null
   and p.email <> lower(btrim(p.email));

if v_dupes is not null then
  raise warning 'NOT normalised — a lowercase row already holds this address: %', v_dupes;
  raise warning 'these people cannot sign in until the duplicate is merged or removed';
end if;

-- ── 3. Enforce it going forward ────────────────────────────────────────────
-- NOT VALID: applies to new and updated rows, skips the existing-row scan, and
-- can be promoted with `alter table people validate constraint
-- people_email_normalised;` once the duplicate above is resolved.
if not exists (
  select 1 from pg_constraint
  where conname = 'people_email_normalised'
    and conrelid = 'public.people'::regclass
) then
  alter table public.people
    add constraint people_email_normalised
    check (email is null or email = lower(btrim(email)))
    not valid;
  raise notice 'added people_email_normalised (NOT VALID)';
end if;

end $$;

-- ── 3. Normalise on write, so the check never has to reject anything ───────
create or replace function public.people_normalise_email()
returns trigger
language plpgsql
as $$
begin
  if new.email is not null then
    new.email := lower(btrim(new.email));
  end if;
  return new;
end;
$$;

drop trigger if exists people_normalise_email_trg on public.people;
create trigger people_normalise_email_trg
  before insert or update of email on public.people
  for each row execute function public.people_normalise_email();

-- No index is added here: people_email_unique already covers lookups by email,
-- which is what the callback and the middleware do on every request.
