# NEXUS Shopify Command Center

Live Shopify dashboard with owner-approved inventory, product, and variant edits. AI Fleet tasks are draft-only until Gemini credentials are configured; no simulated revenue or live AI execution is represented as real.

## Setup

1. Create a Shopify custom app with `read_products`, `write_products`, `read_inventory`, and `write_inventory` scopes.
2. Create a Supabase project, run `supabase/migration.sql`, and create the configured owner user.
3. Copy `.env.example` to `.env` and set only server-side secrets plus the owner UUID.
4. Run `npm install && npm run typecheck && npm run dev`, then open `http://localhost:8787` and sign in.

## Behavior

- Inventory, product, and variant screens use live Shopify API data.
- Listings are capped to 100 products and 100 variants per product; add pagination for larger stores.
- Proposed writes enter Supabase's approval queue and are not executed until the authenticated owner approves them.
- Inventory writes use Shopify's `compareQuantity` guard.
- Approvals and failures are recorded in the audit log.

Keep secrets off the browser and test in a Shopify development store before production use.

## Controlled AI Autopilot

- The existing Supabase Division 001 agent registry and task queue are surfaced in the AI Fleet and Task Queue sections.
- Gemini (`gemini-3.5-flash-lite`) generates draft-only agent work through the `nexus-run-simulated-task` Edge Function.
- Configure `GEMINI_API_KEY` as a Supabase Edge Function secret using [SUPABASE_GEMINI_SETUP.md](SUPABASE_GEMINI_SETUP.md). Never commit the key or place it in browser code.
- Gemini drafts do not publish products, change prices or inventory, message customers, issue refunds, or spend money. Live actions remain owner-approved.
- GitHub Actions checks the Express TypeScript server, browser JavaScript, and Gemini Edge Function.
