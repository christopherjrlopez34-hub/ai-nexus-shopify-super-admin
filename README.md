# NEXUS Shopify Command Center

Live Shopify dashboard with owner-approved inventory, product, and variant edits, plus a read-only specialist agent fleet.
Production-minded, single-store Shopify command center for ColorPopMart. Live writes require owner approval. The Gemini task runner is draft-only.

## Existing ColorPopMart environment

1. Create a Shopify custom app with `read_products`, `write_products`, `read_inventory`, and `write_inventory` scopes.
2. Create a Supabase project, run `supabase/migration.sql` and `supabase/migration_agent_fleet.sql`, and create the configured owner user.
3. Copy `.env.example` to `.env` and set only server-side secrets plus the owner UUID.
4. Run `npm install && npm run typecheck && npm run dev`, then open `http://localhost:8787` and sign in.
5. Open `http://localhost:8787/fleet.html` for the department fleet dashboard.

## Fleet behavior

- Six read-only specialists scan live product, variant, and inventory data: Store Operations, Inventory Control, Catalog Quality, Pricing Guard, Merchandising, and Variant Integrity.
- A manual scan checks the first 100 products and up to 100 variants per product, then saves run history and findings to Supabase for owner review.
- Findings are rule-based operational checks, not AI-generated research, and may need human interpretation. Missing Shopify scopes or larger catalogs can limit coverage.
- Agents cannot call Shopify mutations. They cannot change inventory, products, prices, publish listings, spend money, contact customers, or claim revenue.
- Findings can be marked reviewed or dismissed. Actual supported store edits are prepared through the main command center and continue through the existing owner approval queue before Shopify execution.

## Existing store operations

- Inventory, product, and variant screens use live Shopify API data.
- Proposed writes enter Supabase's approval queue and are not executed until the authenticated owner approves them.
- Inventory writes use Shopify's `compareQuantity` guard.
- Approvals and failures are recorded in the audit log.
This repository is aligned to the existing Supabase Nexus schema:
- `nexus_tasks`
- `nexus_approvals`
- `nexus_audit_logs`
- `nexus_execution_ledger`
- `nexus_execution_claims`
- `nexus_revenue_ledger`
- `nexus_division_agents`
- `sku_unit_economics`
- `shopify_webhook_events`

**Do not run `supabase/migrations/20261208_approval_deduplication.sql` against the existing ColorPopMart project.** It targets the retired `approval_requests` table. This repair reuses the existing Nexus tables and unique indexes and intentionally contains no database migration. This repository is not a fresh-Supabase bootstrap: a new environment must first be provisioned with the same Nexus schema and constraints from the authoritative existing project schema before the application is started. The legacy `approval_requests` / `audit_log` scaffold is not compatible with this branch.

## Required Shopify scopes

Keep the existing product and inventory scopes and add `read_orders` for verified order, refund, line-item and Shopify Payments transaction data. Shopify only exposes orders from the default recent-access window unless the app is granted `read_all_orders`; older history may require Shopify approval. Webhook topics also require their corresponding scopes.

After changing requested scopes in the Shopify app configuration, update/re-authorize the custom app so the server-side Admin API token actually receives them. A declared scope that has not been approved and granted does not enable access.

## Cloudflare Workers deployment

The Express API runs on Cloudflare Workers through Cloudflare's supported `cloudflare:node` HTTP server adapter. The existing `public/` directory is deployed as static assets; only `/api/*` is routed through Express. The Worker does not depend on a Node filesystem at runtime.

1. Install dependencies with `npm install`.
2. Add the six required Worker secrets from `wrangler.jsonc` using `npx wrangler secret put SECRET_NAME`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_USER_ID`, `SHOPIFY_STORE_DOMAIN`, and `SHOPIFY_ADMIN_TOKEN`. Never commit or paste secret values into chat.
3. Deploy with `npm run deploy`.
4. Verify `/api/health` returns HTTP 200 and `/api/config` returns the public Supabase client configuration before signing in. Health returns HTTP 503 with missing variable names until configured; it never returns secret values.
5. For local Express development, use `npm run dev` with a private `.env` file based on `.env.example`.

The Worker reuses the existing ColorPopMart Nexus schema. It does not create or migrate Supabase tables, and Shopify writes remain owner-approved.

## Server setup

1. Set server-side environment variables from `.env.example`, including Shopify store domain, Admin API token, API version `2026-10`, Supabase URL/service key and owner UUID.
2. Keep all Shopify and Supabase service credentials server-side; never expose them in browser JavaScript.
3. Run `npm install`, `npm run typecheck`, and `npm run dev`.
4. Sign in as the configured owner.

## Gemini and Edge Functions

- Add `GEMINI_API_KEY` as a Supabase Edge Function secret. Never paste it into the repository or chat.
- Deploy `nexus-safe-queue`, `nexus-run-simulated-task`, and `shopify-webhook` after this pull request is reviewed and merged.
- The existing `nexus-run-simulated-task` function now returns structured JSON for each registered agent persona and supports an authenticated GET health ping.\n- Customer-facing, publishing, financial or external-action drafts are routed to `nexus_approvals` as `AI_DRAFT_REVIEW`; approving/rejecting that item reviews the draft only and never executes a Shopify mutation.\n- Gemini creates draft task output only. It does not publish products, message customers, spend money, issue refunds, or change Shopify records.
- Verify a real owner-authenticated test task and confirm the output, task state, execution ledger and audit record are saved.

## Revenue and profit integrity

- `POST /api/revenue/sync` reconciles 100 Shopify orders per cursor page into the existing `nexus_revenue_ledger`. The dashboard retains the next cursor so the owner can continue through older pages; each page is safely re-runnable because order IDs are deduplicated. It is a manual sync; it is not a background scheduler.
- Only PAID, PARTIALLY_REFUNDED and REFUNDED orders are included in paid-order financial totals; unpaid, pending, authorized, voided and expired orders are excluded from revenue/profit aggregates. Shopify order totals, current totals and refunds are sourced from Shopify. Product-level revenue uses Shopify line-item prices after discounts and before taxes, with refunded/removed quantities excluded.
- Enter real per-variant landed product cost, outbound shipping and packaging costs in the Unit Economics panel. These are stored as owner-entered, non-simulated values.
- Transaction fee amounts are marked verified only when Shopify Payments provides transaction fee records. Other payment gateways need their own authoritative fee source.
- Gross profit and contribution are only displayed when their source data is complete. Net profit is withheld until overhead, marketing, subscription, tax and other operating expenses are reconciled.
- Each manual sync action processes one 100-order page. Continue with “Sync older orders” until Shopify reports no more pages. Older history may require `read_all_orders`.

## Webhooks

The webhook receiver validates Shopify HMAC signatures and deduplicates event IDs in `shopify_webhook_events`. The command center can queue registration of order, refund, transaction, product and uninstall subscriptions; the actual Shopify subscription changes happen only after owner approval. After registration, verify delivery and event freshness. The receiver stores verified event summaries; the manual revenue sync remains the source for full order reconciliation.

## Operational safeguards

- Inventory, product and variant changes enter the existing Nexus approval queue.
- Persistent live execution claims prevent duplicate Shopify writes.
- Shopify API restrictions are surfaced; the app does not retry around or bypass Shopify's access restrictions.
- The integration is single-store and uses a server-side Admin API token. It is not a Prisma/OAuth multi-tenant scaffold.
- Test on a development store and review all CI checks before production deployment.
