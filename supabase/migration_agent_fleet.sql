create extension if not exists pgcrypto;

create table if not exists public.fleet_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('running', 'completed', 'failed')),
  task_count integer not null default 0 check (task_count >= 0),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  error_message text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint fleet_runs_lifecycle_check check (
    (status = 'running' and finished_at is null) or
    (status in ('completed', 'failed') and finished_at is not null)
  )
);

-- The composite unique index is also the referenced key for the owner-scoped task foreign key.
create unique index if not exists fleet_runs_id_owner_uidx on public.fleet_runs (id, owner_id);

create table if not exists public.fleet_tasks (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  department_id text not null,
  agent_name text not null,
  title text not null,
  summary text not null,
  severity text not null check (severity in ('info', 'watch', 'high')),
  evidence jsonb not null default '[]'::jsonb check (jsonb_typeof(evidence) = 'array'),
  status text not null default 'awaiting_review' check (status in ('awaiting_review', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  constraint fleet_tasks_lifecycle_check check (
    (status = 'awaiting_review' and reviewed_at is null) or
    (status in ('reviewed', 'dismissed') and reviewed_at is not null)
  ),
  constraint fleet_tasks_run_owner_fkey foreign key (run_id, owner_id)
    references public.fleet_runs (id, owner_id) on delete cascade
);

create index if not exists fleet_runs_owner_created_idx on public.fleet_runs (owner_id, created_at desc);
create index if not exists fleet_tasks_owner_status_created_idx on public.fleet_tasks (owner_id, status, created_at desc);
create index if not exists fleet_tasks_owner_created_idx on public.fleet_tasks (owner_id, created_at desc);
create index if not exists fleet_tasks_run_id_idx on public.fleet_tasks (run_id);

-- Apply the same integrity guarantees when this script is rerun against tables created earlier.
-- NOT VALID avoids a long blocking validation during constraint creation; validation below
-- still fails explicitly if existing rows violate the new rules.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'fleet_runs_lifecycle_check'
      and conrelid = 'public.fleet_runs'::regclass
  ) then
    alter table public.fleet_runs add constraint fleet_runs_lifecycle_check check (
      (status = 'running' and finished_at is null) or
      (status in ('completed', 'failed') and finished_at is not null)
    ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fleet_runs_summary_object_check'
      and conrelid = 'public.fleet_runs'::regclass
  ) then
    alter table public.fleet_runs add constraint fleet_runs_summary_object_check
      check (jsonb_typeof(summary) = 'object') not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fleet_tasks_lifecycle_check'
      and conrelid = 'public.fleet_tasks'::regclass
  ) then
    alter table public.fleet_tasks add constraint fleet_tasks_lifecycle_check check (
      (status = 'awaiting_review' and reviewed_at is null) or
      (status in ('reviewed', 'dismissed') and reviewed_at is not null)
    ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fleet_tasks_evidence_array_check'
      and conrelid = 'public.fleet_tasks'::regclass
  ) then
    alter table public.fleet_tasks add constraint fleet_tasks_evidence_array_check
      check (jsonb_typeof(evidence) = 'array') not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'fleet_tasks_run_owner_fkey'
      and conrelid = 'public.fleet_tasks'::regclass
  ) then
    alter table public.fleet_tasks add constraint fleet_tasks_run_owner_fkey
      foreign key (run_id, owner_id) references public.fleet_runs (id, owner_id)
      on delete cascade not valid;
  end if;
end $$;

alter table public.fleet_runs validate constraint fleet_runs_lifecycle_check;
alter table public.fleet_runs validate constraint fleet_runs_summary_object_check;
alter table public.fleet_tasks validate constraint fleet_tasks_lifecycle_check;
alter table public.fleet_tasks validate constraint fleet_tasks_evidence_array_check;
alter table public.fleet_tasks validate constraint fleet_tasks_run_owner_fkey;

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
