# ColorPopMart Controlled Autopilot — Readiness Audit

Audit date: 2026-12-08

## Scope

Repository: `christopherjrlopez34-hub/ai-nexus-shopify-super-admin`

Supabase project: `Ai money command center`

This audit inspected the repository source, Supabase public-table metadata and records, deployed Edge Function definitions, and Supabase security/performance advisors. No live Shopify mutations were performed.

## Existing components

- Express server with Supabase Auth owner verification.
- Shopify Admin GraphQL read path for shop, products, variants, locations, and inventory.
- Owner approval queue for product, variant, and inventory writes.
- Supabase registry containing 10 active Division 001 agent records.
- Persistent `nexus_tasks`, `nexus_approvals`, `nexus_execution_ledger`, `nexus_execution_claims`, and `nexus_audit_logs` tables.
- `nexus-safe-queue` Edge Function (JWT required).
- `nexus-run-simulated-task` Edge Function (JWT required).
- `shopify-webhook` Edge Function (Shopify HMAC validation; JWT disabled by design for webhook delivery).

## Verified operating state

- 10 agent records are marked active.
- 18 task records exist; all are in SIMULATED mode.
- Existing tasks have no agent assignment.
- Task status distribution: 16 SIMULATED, 1 FAILED, 1 BLOCKED_REVIEW.
- Revenue ledger currently contains 0 rows.
- Shopify webhook event table currently contains 0 rows.
- Approval table currently contains 0 rows.
- The task runner has been switched to Google Gemini (`gemini-3.5-flash-lite`) for draft-only execution. The function is deployed as version 13 and requires the `GEMINI_API_KEY` Supabase secret before it can make a provider call.
- The queue function is deployed as version 10 and reports provider readiness based on the server-side secret's presence.
- The Zod dependency was upgraded to 4.6.7 after CI audit identified a high-severity issue in older releases; the latest npm audit reports zero vulnerabilities.
- A previous task records an OpenAI HTTP 429 error stating that no API credits remained. Provider readiness must be rechecked before claiming model execution.
- No pg_cron extension or persistent scheduled worker was found in the inspected database. The deployed Edge Functions are request-driven; their presence alone does not establish background scheduling.
- The webhook receiver is deployed and validates Shopify HMAC, but zero stored events means webhook delivery/registration has not been verified.
- Existing task records include historical shop domains. New safe-queue task creation and the webhook receiver are restricted to `colorpopmart2.myshopify.com`.

## Repository gaps

- `public/fleet.js` is not loaded by the main HTML page and references DOM IDs absent from that page.
- The repository frontend did not expose the existing Supabase agent/task registry.
- The Express app currently covers catalog and inventory operations, not the complete task, sales, finance, and reporting workflow.
- The app has a malformed approval status label; fixed on this branch.
- The health endpoint reports configuration presence, not a verified Shopify API round trip.
- The current UI does not prove that a webhook is registered or that revenue has been reconciled.

## Changes in this branch

- Fixed approval status formatting and added a configuration-response guard in `public/app.js`.
- Added `public/autopilot.js`, which reads the existing agent registry and task queue, creates persistent safe-mode tasks with existing agent IDs, and invokes the Gemini draft-only Edge Function for selected agents. The runner resolves agent assignments from saved task payloads as well as the task row.
- Added AI Fleet and Task Queue sections to `public/index.html`.
- Added responsive styling for the new sections.
- Updated `nexus-safe-queue` to return saved task payload, quality report, error, and agent status fields.
- Added a GitHub Actions workflow for TypeScript type-checking, browser JavaScript syntax checks, and Deno linting of the Gemini Edge Function.
- Added the Gemini Edge Function source to version control and pinned its Supabase JS import to `2.120.0`.
- Added `SUPABASE_GEMINI_SETUP.md` with secure secret-configuration instructions and Auth hardening steps.
- Updated the task UI to label Gemini-generated drafts accurately.
- Fixed agent identity resolution so the selected agent's database mission and role are supplied to Gemini even when the task RPC stores the agent key in the JSON payload.
- Changed provider status from `GEMINI READY` to `KEY SET`; key presence is not treated as proof of successful Gemini authentication or model access.
- Updated the dashboard notice to distinguish a configured key from a verified model call.
- Revoked authenticated SELECT on internal audit, execution-ledger, and inventory-job tables; RLS remains enabled and service-role backend access remains available.
- GitHub Actions run 33 passed server type-check, browser JavaScript syntax, and Deno lint/type-check for both Edge Functions.
- Draft pull request #3 is open against `main`; it has not been merged.

## Required before genuine AI autonomy

1. Add `GEMINI_API_KEY` as a Supabase Edge Function secret using the secure instructions in `SUPABASE_GEMINI_SETUP.md`; verify one test draft returns a successful Gemini response.
2. Reconcile the ten existing agent records with the requested operational roles without deleting existing records or silently changing their missions.
3. Implement durable task assignment, priority, deadline, progress, supervisor, and work-history semantics; keep existing metadata backward-compatible.
4. Add a persistent worker/scheduler with leases, retry limits, dead-letter handling, idempotency, and observable run outcomes. Do not rely on an in-process timer for production scheduling.
5. Verify Shopify Admin API credentials and scopes using a read-only authenticated request.
6. Register and verify the required Shopify webhooks for the correct store; process order, refund, and transaction events idempotently.
7. Populate revenue only from verified Shopify/payment records; reconcile refunds, fees, currency, and costs before reporting profit.
8. Keep publishing, price changes, inventory mutations, spending, refunds, and customer messages behind explicit owner approval.
9. Enable Supabase Auth leaked-password protection in Dashboard > Authentication > Password Security, then rerun the security advisor. Review remaining GraphQL schema-visibility warnings; the remaining tables retain owner-scoped RLS policies.
10. Run automated tests and a development-store acceptance test before merging to `main` or deploying production.

## Safety boundary

This branch is a development change. The Gemini draft runner requires `GEMINI_API_KEY` in Supabase secrets and one successful owner-authenticated task before provider access can be considered verified. It does not register Shopify webhooks, add revenue records, run a scheduler, or make Shopify mutations.
