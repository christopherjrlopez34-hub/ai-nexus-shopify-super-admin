# ORBITAL command-station depth pass

## What changed
- Added a layered starfield and low-intensity horizon glow to the five-room stage.
- Added subtle depth to room nodes and the NEXUS core using CSS 3D transforms.
- Added restrained core breathing and star drift only when the user has not requested reduced motion.
- Kept all existing room destinations, data sources, approval boundaries and safe-mode behavior unchanged.

## Runtime and data boundaries
- This remains a browser-rendered CSS scene; it does not create a game-engine project, GLB/FBX assets, or native 3D room geometry.
- Room cards still navigate to the existing NEXUS panels.
- No task is created, no approval is issued, and no Shopify mutation is performed by this visual layer.
- Backend readiness remains sourced from the existing `/api/health` endpoint.
- No sample revenue, agent activity, inventory, campaign metrics or supplier costs are introduced.

## Accessibility
- Motion is disabled when `prefers-reduced-motion: reduce` is active.
- Existing room controls remain native keyboard-operable buttons with `aria-pressed` state.
