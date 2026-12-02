# NEXUS Shopify Command Center

An owner-operated Shopify dashboard combining live inventory visibility with approval-gated product, variant, and inventory edits. The interface contains no demo data, simulated revenue, or simulated agent actions.

## Setup

1. Install Node.js 20+ and create a Shopify custom app with Admin API scopes `read_products`, `write_products`, `read_inventory`, and `write_inventory`.
2. Install the Shopify app and copy its Admin API access token. Keep it server-side; never paste it into browser code or commit it.
3. Create a Supabase project and owner user. Run `supabase/migration.sql` in the Supabase SQL editor.
4. Copy `.env.example` to `.env` and set Supabase URL, public anon key, service-role key, owner user UUID, Shopify store domain, and Shopify Admin API token. Never commit `.env`.
5. Install and run `npm install`, `npm run typecheck`, then `npm run dev`. Open `http://localhost:8787` and sign in as the configured owner.

## Dashboard behavior

- Overview counts are computed from the current connected Shopify catalog response, not illustrative figures. Low stock uses an explicitly labeled 1–5 available threshold. Out of stock means all returned location levels for a tracked variant are zero or less.
- Inventory table lists tracked variants, current available counts, and locations. A proposed absolute quantity is queued with the observed count as Shopify's compare-quantity guard.
- Product title, vendor, product type, and description, plus variant price, compare-at price, SKU, and barcode can be proposed.
- No request changes Shopify until the authenticated owner reviews the payload and confirms approval. Rejection makes no Shopify write.
- Approval history and failures are shown in the queue and recorded to the server-side audit log.

## Security and limits

- Shopify and Supabase service-role secrets are server-only. Configure HTTPS and appropriate deployment controls before exposing this starter app publicly.
- This starter does not implement Shopify OAuth or embedded-app installation; it uses a configured Admin API token and Supabase owner authentication.
- Listing is limited to the first 100 products, first 100 variants per product, and 50 locations. Add pagination for larger catalogs.
- Validate Shopify API version and mutation support on a development store before production. An approved update is a real Shopify write.
