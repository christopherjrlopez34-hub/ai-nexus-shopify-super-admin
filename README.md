# NEXUS Shopify Command Center

Live Shopify dashboard with owner-approved inventory, product, and variant edits. No demo or simulated operations.

## Setup

1. Create a Shopify custom app with `read_products`, `write_products`, `read_inventory`, and `write_inventory` scopes.
2. Create a Supabase project. In the Supabase SQL Editor, run `supabase/migration.sql` first, then `supabase/migrations/20261208_approval_deduplication.sql`. Create the configured owner user.
3. Copy `.env.example` to `.env` and set only server-side secrets plus the owner UUID.
4. Run `npm install && npm run typecheck && npm run dev`, then open `http://localhost:8787` and sign in.

## Behavior

- Inventory, product, and variant screens use live Shopify API data.
- Listings are capped to 100 products and 100 variants per product; add pagination for larger stores.
- Proposed writes enter Supabase's approval queue and are not executed until the authenticated owner approves them.
- Inventory writes use Shopify's `compareQuantity` guard.
- Approvals and failures are recorded in the audit log.


## Production-hardening notes

- The default Admin GraphQL API version is `2026-10`; keep it on a supported stable quarterly version.
- Pending and currently executing identical approval payloads are deduplicated by a deterministic key and a database unique index.
- Shopify's `Shop is under review` / Admin API access-denied response is surfaced as a restricted-store state. The app does not retry around or bypass Shopify's restriction; wait for Shopify to restore access.
- This repository is a single-store custom-app integration using a server-side Admin API token and Supabase owner authentication. It is not the separate Prisma/OAuth scaffold. Do not add Prisma models or OAuth routes without an intentional architecture migration.
- Real order margins/COGS, abandoned-cart dispatch, and marketing automations are not implemented by this repository yet. Do not display estimated values as verified sales or profit.

Keep secrets off the browser and test in a Shopify development store before production use.
