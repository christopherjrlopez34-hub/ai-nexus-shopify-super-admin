# NEXUS Shopify Command Center

Live Shopify dashboard with owner-approved inventory, product, and variant edits. No demo or simulated operations.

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
