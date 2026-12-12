# NEXUS Shopify Command Center

Live Shopify dashboard with owner-approved inventory, product, and variant edits, plus a read-only specialist agent fleet.

## Setup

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

Keep secrets off the browser and test in a Shopify development store before production use.
