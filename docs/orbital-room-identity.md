# ORBITAL room identity lighting

## Change
The selected room now sets a `data-active-room` attribute on the five-room scene. CSS uses that state to apply a room-specific accent palette:

- CEO Command Bridge: cyan
- Minion Fleet: blue
- Product Design Lab: violet
- Growth & Marketing: amber
- Revenue & Operations: green

The selected room's ring, command core, grid floor, detail panel and selected room control share the active palette.

## Behavior and boundaries
- Room selection is presentation-only; it does not start agents, create tasks, or trigger Shopify actions.
- Each room continues to use its existing NEXUS destination and existing persisted data.
- Unavailable campaign analytics remain explicitly marked not connected.
- Existing safe-mode, owner approval, and verified-revenue boundaries are unchanged.
- Reduced-motion support remains in place.
