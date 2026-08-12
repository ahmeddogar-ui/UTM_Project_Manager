-- BUG-011 — the notification kill switch was world-readable.
--
-- `notification_kill_switch` holds the admin emergency-stop for each
-- notification category. Its SELECT policy was `USING (true)`, so any
-- authenticated user could read the org-wide notification posture, while UPDATE
-- was correctly `is_admin()`.
--
-- Restricted to admins, matching the UPDATE policy. Verified this breaks no
-- read path: every legitimate reader goes through a SECURITY DEFINER function
-- (get_kill_switch, and people_wanting_notification which the notify-* routes
-- call), and those bypass RLS entirely. There is no RLS-respecting client read
-- of this table anywhere in the app, so tightening the policy only removes the
-- leak.
--
-- Kept a policy (rather than dropping SELECT outright) so a future admin-facing
-- direct read still works without having to remember to add one back.

do $$
begin
  execute $c$ drop policy if exists kill_switch_select on public.notification_kill_switch $c$;
  execute $c$
    create policy kill_switch_select on public.notification_kill_switch
    for select using (is_admin()) $c$;
end $$;
