create extension if not exists pgcrypto;

create table if not exists public.fleet_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('running', 'completed', 'failed')),
  task_count integer not null default 0 check (task_count >= 0),
  summary jsonb not null default '{}'::jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists public.fleet_tasks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.fleet_runs(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  department_id text not null,
  agent_name text not null,
  title text not null,
  summary text not null,
  severity text not null check (severity in ('info', 'watch', 'high')),
  evidence jsonb not null default '[]'::jsonb,
  status text not null default 'awaiting_review' check (status in ('awaiting_review', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create index if not exists fleet_runs_owner_created_idx on public.fleet_runs (owner_id, created_at desc);
create index if not exists fleet_tasks_owner_status_created_idx on public.fleet_tasks (owner_id, status, created_at desc);

alter table public.fleet_runs enable row level security;
alter table public.fleet_tasks enable row level security;

drop policy if exists "Owners read their fleet runs" on public.fleet_runs;
create policy "Owners read their fleet runs" on public.fleet_runs for select using (auth.uid() = owner_id);
drop policy if exists "Owners read their fleet tasks" on public.fleet_tasks;
create policy "Owners read their fleet tasks" on public.fleet_tasks for select using (auth.uid() = owner_id);

-- Writes are performed by the server service-role client only after owner JWT validation.


-- Explicit API grants: authenticated owners can read only through the RLS
-- policies above; all writes are performed by the verified server Worker.
revoke all on table public.fleet_runs from anon;
revoke all on table public.fleet_tasks from anon;
grant select on table public.fleet_runs to authenticated;
grant select on table public.fleet_tasks to authenticated;
grant all on table public.fleet_runs to service_role;
grant all on table public.fleet_tasks to service_role;

-- Do not grant browser-side insert/update/delete. RLS remains enabled.
