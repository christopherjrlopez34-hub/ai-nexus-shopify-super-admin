create extension if not exists pgcrypto;

create table if not exists public.approval_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  title text not null,
  action_type text not null check (action_type in ('INVENTORY_SET', 'PRODUCT_UPDATE', 'VARIANT_UPDATE')),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'executing', 'approved', 'rejected', 'failed')),
  execution_result jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id)
);

create index if not exists approval_requests_owner_status_created_idx
  on public.approval_requests (owner_id, status, created_at desc);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id),
  actor text not null,
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_owner_created_idx
  on public.audit_log (owner_id, created_at desc);

alter table public.approval_requests enable row level security;
alter table public.audit_log enable row level security;

create policy "Owners read their approvals" on public.approval_requests
  for select using (auth.uid() = owner_id);
create policy "Owners read their audit entries" on public.audit_log
  for select using (auth.uid() = owner_id);

-- All writes use the server's service-role client only after verifying the owner's Supabase session.
-- Never expose SUPABASE_SERVICE_ROLE_KEY or SHOPIFY_ADMIN_TOKEN to the browser.
