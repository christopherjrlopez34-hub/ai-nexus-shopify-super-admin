# ORBITAL integrations — implementation contract

## Current verified environment

- Shopify store: `colorpopmart2.myshopify.com` (Advanced, USD).
- Supabase project already in use; preserve its existing Nexus schema and RLS.
- Existing Edge Functions: `nexus-owner-dashboard`, `nexus-run-simulated-task`, `shopify-webhook`, `nexus-safe-queue`.
- Existing core tables include `nexus_tasks`, `nexus_approvals`, `nexus_audit_logs`, `nexus_execution_ledger`, `nexus_execution_claims`, `nexus_revenue_ledger`, `nexus_division_agents`, `sku_unit_economics`, and `shopify_webhook_events`.
- Stripe account is visible in the ChatGPT connector, but has not been authorized or configured as a ColorPopMart backend connection.
- Etsy research is available in ChatGPT; it is not an authorized supplier feed or backend API connection.
- No Remote Desktop Commander device is paired.

## Integration boundaries

1. Shopify is the source of truth for products, orders, inventory, refunds and Shopify Payments transaction details. Read scopes and webhook delivery must be verified before data is treated as complete.
2. Supabase owns tasks, owner identity, approvals, audit events, execution claims and verified financial reconciliation. Never create replacement legacy tables such as `approval_requests` or `audit_log`.
3. Etsy is research and inspiration only unless the owner separately establishes seller/API authorization and supplier terms. Etsy asking prices are not ColorPopMart COGS, margin, or revenue.
4. Stripe data may be linked only after the owner confirms the detected Stripe account is the intended ColorPopMart account and authorizes the exact read scope. Never create live charges or payment links during setup.
5. Desktop access remains unavailable until the owner pairs an authorized machine.

## Safety invariants

- `NEXUS_SAFE_MODE=true`
- `LIVE_SHOPIFY_ACTIONS_ENABLED=false`
- Owner approval for publishing, price changes, discounts, spending, refunds, payment configuration and customer-facing messages.
- Every proposed write has an idempotency key, immutable action diff, reviewer identity, expiry and audit record.
- No fake revenue, invented inventory, synthetic supplier costs or simulated metrics in production views.
- Secrets remain in the hosting provider's encrypted environment and Supabase function secrets; never in browser code, Git, prompts or chat.

## 3D room direction

The first ORBITAL room is a responsive, CSS-3D operations bridge with a central NEXUS core and four service bays. It is deliberately lightweight and does not invoke paid Meshy generation. A later full game-engine room must pass Function, Form and Runtime review gates, including a human approval of the layout before any paid mesh generation.

## Remaining backend work

- Configure the existing missing Vercel server variables: `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `OWNER_USER_ID`, `SHOPIFY_ADMIN_TOKEN`.
- Configure `SHOPIFY_API_SECRET` in Supabase Edge Function secrets for webhook HMAC verification.
- Verify Shopify order read scopes and real webhook delivery before revenue sync is trusted.
- Confirm the Stripe account identity and then add a read-only server-side connector with restricted key/OAuth and signed webhooks.
- Establish authorized Etsy API access or keep Etsy research in ChatGPT only.
- Pair a Desktop Commander device only if local-file/terminal access is required.
