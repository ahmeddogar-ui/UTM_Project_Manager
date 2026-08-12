-- Before converting due_date text -> date, confirm every value is a REAL date.
-- The ISO CHECK added in 000004 matches the shape '2026-02-31' but that is not
-- a valid date and would make the ALTER ... TYPE date fail. This finds any such
-- value without throwing, by validating each one in a sub-block.
do $$
declare
  rec record;
  bad_tasks int := 0;
  bad_items int := 0;
  d date;
begin
  for rec in select id, due_date from tasks where due_date is not null loop
    begin
      d := rec.due_date::date;
    exception when others then
      bad_tasks := bad_tasks + 1;
      raise notice 'tasks % has uncastable due_date "%"', rec.id, rec.due_date;
    end;
  end loop;

  for rec in select id, due_date from project_items where due_date is not null loop
    begin
      d := rec.due_date::date;
    exception when others then
      bad_items := bad_items + 1;
      raise notice 'project_items % has uncastable due_date "%"', rec.id, rec.due_date;
    end;
  end loop;

  raise exception E'DATE-CASTABLE \n  tasks uncastable         : % (want 0)\n  project_items uncastable : % (want 0)',
    bad_tasks, bad_items;
end $$;
