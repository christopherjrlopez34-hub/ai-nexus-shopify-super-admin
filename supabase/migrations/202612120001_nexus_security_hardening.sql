-- ColorPopMart NEXUS security hardening.
-- REVIEW AND APPLY ONLY AFTER A STAGING BACKUP/TEST. This file is not run by the app.
-- No table data is modified and no Shopify action is enabled.

begin;

-- These SECURITY DEFINER RPCs are server-only. The Worker must call them with
-- the service-role JWT; browser clients must never invoke them directly.
revoke all on function public.nexus_consume_minion_run(uuid) from public, anon, authenticated;
grant execute on function public.nexus_consume_minion_run(uuid) to service_role;

revoke all on function public.nexus_create_worker_task(uuid, text, text, text, text, text, text, text, uuid, text, timestamptz, numeric, jsonb, text) from public, anon, authenticated;
grant execute on function public.nexus_create_worker_task(uuid, text, text, text, text, text, text, text, uuid, text, timestamptz, numeric, jsonb, text) to service_role;

-- Operational task creation is currently not used by the owner-facing safe queue.
-- Keep it server-only until its body enforces the singleton owner guard.
revoke all on function public.nexus_create_operational_task(text, text, text, text, text, text, uuid, text, timestamptz, numeric, jsonb, text) from public, anon, authenticated;
grant execute on function public.nexus_create_operational_task(text, text, text, text, text, text, uuid, text, timestamptz, numeric, jsonb, text) to service_role;

-- Trigger functions are callable only by PostgreSQL trigger execution, not API roles.
revoke all on function public.nexus_enforce_owner_approval_update() from public, anon, authenticated, service_role;
revoke all on function public.nexus_enforce_owner_task_insert() from public, anon, authenticated, service_role;
revoke all on function public.nexus_log_approval_decision() from public, anon, authenticated, service_role;
revoke all on function public.nexus_record_agent_task_outcome() from public, anon, authenticated, service_role;

-- Anonymous API clients must not have table-level access to private operational data.
revoke all on table public.nexus_tasks from anon;
revoke all on table public.nexus_approvals from anon;
revoke all on table public.nexus_audit_logs from anon;
revoke all on table public.nexus_execution_ledger from anon;
revoke all on table public.nexus_execution_claims from anon;
revoke all on table public.nexus_minion_run_limits from anon;

commit;
