create table if not exists public.event_logs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  source text not null,
  level text not null check (level in ('info','warn','error')),
  message text not null,
  details jsonb,
  user_agent text,
  route text
);

create index if not exists event_logs_created_at_idx on public.event_logs (created_at desc);
create index if not exists event_logs_source_level_idx on public.event_logs (source, level);

alter table public.event_logs enable row level security;

-- Anyone can insert a log entry (anon + authenticated). No select/update/delete from the client.
create policy "anyone can insert event logs"
  on public.event_logs
  for insert
  to anon, authenticated
  with check (true);
