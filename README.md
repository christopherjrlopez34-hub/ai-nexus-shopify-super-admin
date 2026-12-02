# NEXUS Shopify Operations

A small owner-operated Shopify app for editing inventory quantities, product details, and variant details. Every write is placed in an approval queue; only the authenticated configured owner can approve it. Inventory writes use Shopify's compare-quantity guard to catch stale counts.

## Setup

1. Install Node.js 20+ and create a Shopify custom app with Admin API scopes `read_products`, `write_products`, `read_inventory`, and `write_inventory`.
2. In Shopify, install the app and copy its Admin API access token. Keep it server-side; never paste it into browser code or commit it.
3. Create a Supabase project and an owner user. Run `supabase/migration.sql` in the Supabase SQL editor.
4. Copy `.env.example` to `.env` and set the Supabase URL, public anon key, service-role key, owner's user UUID, Shopify store domain, and Shopify Admin API token. Never commit `.env`.
5. Install and run:

   ```bash
   npm install
   npm run typecheck
   npm run dev
   ```

6. Open `http://localhost:8787`, sign in as the configured Supabase owner, and load store data.

## Workflow

- Select a variant and active location to propose an absolute available-inventory quantity. The app captures the currently observed quantity; Shopify rejects the write if the value changed before approval.
- Queue product title/vendor/type/description updates and variant price/compare-at/SKU/barcode updates.
- Review the exact queued payload, then explicitly approve or reject it. Approve executes the Shopify mutation; reject makes no store change.
- Review execution status and errors in the approval queue and Supabase audit log.

## Safety and limitations

- This app does not execute autonomous or background Shopify writes. It has no direct write endpoint apart from the owner-gated approval decision route.
- Create a Shopify app token with only the listed scopes. Rotate it if exposed. Keep all secrets in the server environment.
- Shopify update APIs and scopes can vary by API version; verify the configured version and test against a development store before production.
- Product listing is capped at the first 100 products and 100 variants per product; location listing is capped at 50. Add pagination before using larger catalogs.
- Inventory changes are absolute available quantities, not adjustments to committed/on-hand quantities. Confirm the selected location and quantity before approving.
- This starter does not implement Shopify OAuth or embedded-app installation. Do not expose it publicly without adding appropriate deployment security, HTTPS, and Shopify-compliant authentication.
