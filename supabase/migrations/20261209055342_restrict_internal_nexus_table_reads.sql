-- Restrict direct client reads of internal execution records.
-- Backend Edge Functions continue to use service-role access after owner verification.

revoke select on table
  public.nexus_audit_logs,
  public.nexus_execution_ledger,
  public.nexus_inventory_jobs
from authenticated;
