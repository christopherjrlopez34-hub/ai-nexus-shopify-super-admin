# ColorPopMart NEXUS Skills Engine Upgrade

Status: implementation plan and production-safety gate. This document does not enable live Shopify operations.

## Objective

Adapt the useful parts of a plugin/skills architecture into NEXUS-native capabilities. Do not install or execute Claude-specific plugin packages. NEXUS remains the owner-controlled Shopify command center.

## Preserve the current system

- Shopify store: `colorpopmart2.myshopify.com`.
- Existing Cloudflare Worker and Supabase project.
- Existing Supabase tables and data, including `nexus_tasks`, `nexus_approvals`, `nexus_audit_logs`, `nexus_execution_ledger`, and `nexus_execution_claims`.
- Existing 10-agent Division 001 roster and read-only specialist fleet.
- Existing revenue ledger and owner-entered unit-economics data.
- Existing dashboard, login, task queue, approval queue, and audit trail.

No new database, schema replacement, automatic migration, or second approval system is part of this upgrade.

## Proposed capability architecture

Each capability is a versioned, declarative skill with:
- stable `id` and `version`;
- owning agent/department;
- purpose, allowed inputs, and output contract;
- explicit read/write capability classification;
- execution mode defaulting to `SIMULATED`;
- approval policy and required evidence;
- timeout, input-size, and output-size limits;
- audit event name and idempotency requirements.

Initial skill groups:

1. Product intelligence — sourced research briefs; facts and hypotheses separated.
2. Product planning — product briefs, page maps, and production checklists.
3. Product design — creative briefs and asset specifications; no copyrighted imitation.
4. Listing studio — titles, descriptions, tags, and SEO drafts; never publish.
5. Marketing studio — campaign plans and experiment drafts; never spend or launch.
6. Store operations — read-only catalog and inventory checks.
7. Customer support — response drafts only; never send.
8. Finance intelligence — verified inputs only; never invent revenue, costs, or profit.
9. Quality assurance — factual, rights, policy, and completeness checks.
10. Executive supervisor — task assignment, duplicate detection, prioritization, and review summaries.

## Execution and approval policy

- Default every task to `SIMULATED`; provider output is a draft, not proof that an external action occurred.
- Read-only Shopify access may be used only through existing authenticated server routes and approved scopes.
- Any Shopify mutation, publication, customer message, refund, payment action, purchase, ad spend, webhook registration, or other external commitment must be represented by the existing NEXUS approval workflow.
- Approval must bind to the exact action type and payload shown to the owner. A changed payload requires a new approval.
- Use the existing idempotency and execution-claim model to prevent duplicate execution.
- Record skill ID/version, agent, task ID, approval ID (when applicable), mode, outcome, and evidence in the existing audit model.
- Gemini remains draft-only. Never expose provider or Shopify secrets in browser code, logs, task output, or repository files.
- Never claim an action succeeded until the external service confirms it.

## Verified implementation blockers on current main

The following issues were found by reading the current `src/server.ts` and current Supabase function files. They must be fixed and tested before adding executable skills or deploying:

1. The Shopify GraphQL helper reads the response with `response.json()` and then attempts to read the same response again with `response.text()`. A Fetch response body is single-use; parse it once and classify Shopify access restrictions from that one parsed response.
2. The fleet routes reference `db.from(...)`, but the current server file does not declare `db`. They need to use the existing lazy `getDb()` client (or a single explicitly scoped client) consistently.
3. Legacy routes still reference `approval_requests`, while the current NEXUS approval model is `nexus_approvals`. Do not create the legacy table or migrate the database backwards. Reconcile those routes to the current approval/task/ledger schema only after inspecting the exact column contracts and preserving existing records.
4. The current CI workflow does not run for every push to `main`; production readiness must be based on a CI workflow that validates the actual main/PR branch, not a successful CodeQL scan alone.
5. Production health is still gated on secure Cloudflare Worker secrets. Required server-side configuration includes `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_USER_ID`, `SHOPIFY_STORE_DOMAIN`, and `SHOPIFY_ADMIN_TOKEN`. Secrets must be added through Cloudflare's secure secret interface, never committed or pasted into chat.

## Required implementation sequence

1. Repair and type-check the current server against the existing database schema. Add regression coverage for single-read Shopify response parsing, owner authorization, safe-mode task creation, approval payload binding, idempotency, and audit writes.
2. Verify the existing Supabase schema and edge-function contracts without running migrations.
3. Add a typed NEXUS skill registry and owner-authenticated, read-only skill catalog endpoint. Validate every skill definition at startup.
4. Connect the registry to the existing 10 agents and task queue. Skills may create only safe-mode draft tasks at first.
5. Add UI panels for skill catalog, agent-to-skill assignments, task history, QA results, and owner review using the existing design system.
6. Add integration tests with mocked Shopify/Gemini responses. Confirm that no test can execute a live mutation without an explicit owner-approved action.
7. Open a reviewed PR, run the complete CI suite, and wait for owner review before merge.
8. Deploy only after Cloudflare secrets are configured securely and `/api/health` reports all required configuration present. Then perform read-only Shopify verification. Keep all writes approval-gated.

## Not performed

- No Shopify products, inventory, orders, customers, payments, or webhooks were changed.
- No Supabase migration or data mutation was performed.
- No Cloudflare secrets were read, exposed, or changed.
- No production deployment was triggered.
