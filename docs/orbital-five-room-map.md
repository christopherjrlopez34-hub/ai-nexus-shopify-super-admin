# ORBITAL five-room navigation

## Scope

This change adds an interactive five-room navigation layer to the existing NEXUS dashboard. It is intentionally a lightweight CSS-3D interface, not a game-engine scene or a claim that GLB assets have been generated.

## Room map

| Room | Existing NEXUS destination | Data boundary |
| --- | --- | --- |
| CEO Command Bridge | `#overview` | Displays existing readiness and overview data only. |
| Minion Fleet Room | `#agents` | Uses the existing agent records; no synthetic agents or progress. |
| Product Design Lab | `#catalog` | Opens the existing catalog edit workflow; changes remain approval-gated. |
| Growth & Marketing Room | `#tasks` | Uses the existing task queue; no invented campaign analytics. |
| Revenue & Operations Room | `#revenue` | Uses the existing verified revenue and reconciliation workflow. |

The Approval Queue and Task Queue remain available as direct shortcuts.

## Runtime behavior

- Room buttons are keyboard-operable native buttons and expose selection through `aria-pressed`.
- The selected room description is announced through an `aria-live` region.
- Entering a room scrolls to the existing destination; this does not create or mutate Shopify records.
- Reduced-motion preferences are respected.
- The existing `/api/health` endpoint is the only source for backend readiness and safe-mode status in this interface.

## Safety and data integrity

- Keep `NEXUS_SAFE_MODE=true` and `LIVE_SHOPIFY_ACTIONS_ENABLED=false`.
- Keep owner approval for publishing, pricing, discounts, spending, refunds and customer-facing messages.
- Do not fabricate sales, inventory, campaign metrics, agent activity, supplier costs or profit.
- Preserve the existing Supabase schema, including `nexus_tasks`, `nexus_approvals`, `nexus_audit_logs` and the verified revenue ledger.
- No Neon project, desktop connection, paid asset provider, new credentials or game-engine dependency is introduced by this change.

## Full 3D asset pipeline — later phase

A true game-engine room requires the local Game Development Studio CLI and a verified project workspace. The required stages remain separate: capability/doctor checks, source asset inspection, Function/Form/Runtime specification, license review, any separately approved paid provider job, download verification, optional normalization, canonical package verification, then explicit project admission. No stage is implied by this CSS navigation work.

## Room interiors

Each room now exposes launch cards tied to exact existing DOM destinations:
- CEO: service readiness, store pulse, approval queue.
- Fleet: registered agent roster, task queue, approval queue.
- Product: catalog workbench, inventory console, owner-entered unit economics.
- Growth: task queue and approval queue. Campaign analytics are explicitly marked not connected.
- Revenue: verified revenue ledger, unit economics, reconciliation status.

Launch cards scroll to existing controls and panels. They do not create tasks, approve changes, or execute Shopify writes. Missing destinations are reported instead of silently redirecting.
