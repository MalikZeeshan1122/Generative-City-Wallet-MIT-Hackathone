drop policy if exists "anyone can insert event logs" on public.event_logs;
-- No client-facing policies. All writes go through server-side code using the service role.
