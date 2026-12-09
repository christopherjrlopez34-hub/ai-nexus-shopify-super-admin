-- Add deterministic deduplication for identical pending owner approvals.
-- Safe to run more than once.
alter table public.approval_requests
  add column if not exists idempotency_key text;

drop index if exists public.approval_requests_pending_idempotency_uidx;

create unique index if not exists approval_requests_pending_idempotency_uidx
  on public.approval_requests (owner_id, idempotency_key)
  where status in ('pending', 'executing') and idempotency_key is not null;
