'use strict';
(() => {
  const boot = () => {
    const workspace = document.getElementById('workspace');
    const nav = document.querySelector('.side-nav');
    if (!workspace || !nav || document.getElementById('orbital')) return;

    const link = document.createElement('a');
    link.className = 'nav-link';
    link.href = '#orbital';
    link.dataset.section = 'orbital';
    link.innerHTML = '<span>✧</span> ORBITAL 3D Rooms';
    const revenueLink = nav.querySelector('[data-section="revenue"]');
    if (revenueLink) revenueLink.after(link); else nav.append(link);

    const rooms = [
      { id: 'ceo', target: 'overview', name: 'CEO COMMAND BRIDGE', title: 'CEO Command Bridge', desc: 'Your business overview and system readiness. Start with service readiness, then review store pulse and owner decisions.', mark: '01', systems: [
        { label: 'System readiness', detail: 'Backend configuration and safety checks', target: 'readinessPanel' },
        { label: 'Store pulse', detail: 'Verified Shopify catalog and inventory metrics', target: 'overview' },
        { label: 'Owner decisions', detail: 'Review pending requests before execution', target: 'approvals' }
      ] },
      { id: 'fleet', target: 'agents', name: 'MINION FLEET', title: 'Minion Fleet Room', desc: 'Inspect registered agents, persisted work and owner approvals. Registered agents are not assumed to be running.', mark: '02', systems: [
        { label: 'Agent roster', detail: 'Existing Supabase agent records', target: 'agentGrid' },
        { label: 'Task queue', detail: 'Persisted agent work and task status', target: 'taskQueue' },
        { label: 'Approval airlock', detail: 'Owner review before protected actions', target: 'approvalList' }
      ] },
      { id: 'product', target: 'catalog', name: 'PRODUCT DESIGN LAB', title: 'Product Design Lab', desc: 'Prepare product and variant edits, inspect stock and enter verified unit costs. All changes remain proposals until approved.', mark: '03', systems: [
        { label: 'Catalog workbench', detail: 'Product title, vendor, type and description edits', target: 'catalog' },
        { label: 'Inventory console', detail: 'Tracked variants and location quantities', target: 'inventory' },
        { label: 'Unit economics', detail: 'Owner-entered landed and fulfillment costs', target: 'unitCostForm' }
      ] },
      { id: 'growth', target: 'tasks', name: 'GROWTH & MARKETING', title: 'Growth & Marketing Room', desc: 'Coordinate growth work through the real task queue and approvals. Campaign performance analytics are not connected in this workspace yet.', mark: '04', systems: [
        { label: 'Growth task queue', detail: 'Create and review real persisted work items', target: 'taskQueue' },
        { label: 'Approval airlock', detail: 'Review proposed customer-facing or spend actions', target: 'approvalList' },
        { label: 'Campaign analytics', detail: 'Not connected — no fabricated campaign metrics', unavailable: true }
      ] },
      { id: 'revenue-room', target: 'revenue', name: 'REVENUE OPERATIONS', title: 'Revenue & Operations Room', desc: 'Reconcile verified Shopify orders, refunds and owner-entered costs. Missing costs are never treated as zero.', mark: '05', systems: [
        { label: 'Revenue ledger', detail: 'Verified Shopify order and adjustment records', target: 'revenueRows' },
        { label: 'Unit economics', detail: 'Owner-entered product and fulfillment costs', target: 'unitCostForm' },
        { label: 'Reconciliation status', detail: 'Current ledger sync and data-quality messages', target: 'revenueStatus' }
      ] }
    ];

    const section = document.createElement('section');
    section.id = 'orbital';
    section.className = 'section-block';
    section.innerHTML = `
      <div class="orbital-shell">
        <div class="orbital-head">
          <div><div class="eyebrow">NEXUS / IMMERSIVE OPERATIONS</div><h2>ORBITAL Command Deck</h2><p>Five navigable operations rooms, connected to the existing NEXUS workspace.</p></div>
          <span class="orbital-tag" id="orbitalMode">SAFE MODE · SIMULATED</span>
        </div>
        <div class="orbital-stage orbital-five-stage" role="group" aria-label="Interactive five-room orbital command deck" data-active-room="ceo">
          <div class="orbital-gridfloor"></div><div class="orbital-ring"></div>
          <div class="orbital-core"><div><strong>NEXUS</strong><small>COMMAND CORE</small></div></div>
          <button class="orbital-room-node room-ceo" type="button" data-room="ceo" aria-controls="orbitalRoomDetail orbitalRoomSystems" aria-label="Select CEO Command Bridge" aria-pressed="true"><small>01</small><b>CEO BRIDGE</b><span>Overview</span></button>
          <button class="orbital-room-node room-fleet" type="button" data-room="fleet" aria-controls="orbitalRoomDetail orbitalRoomSystems" aria-label="Select Minion Fleet Room" aria-pressed="false"><small>02</small><b>MINION FLEET</b><span>Agents</span></button>
          <button class="orbital-room-node room-product" type="button" data-room="product" aria-controls="orbitalRoomDetail orbitalRoomSystems" aria-label="Select Product Design Lab" aria-pressed="false"><small>03</small><b>PRODUCT LAB</b><span>Catalog</span></button>
          <button class="orbital-room-node room-growth" type="button" data-room="growth" aria-controls="orbitalRoomDetail orbitalRoomSystems" aria-label="Select Growth and Marketing Room" aria-pressed="false"><small>04</small><b>GROWTH ROOM</b><span>Tasks</span></button>
          <button class="orbital-room-node room-revenue" type="button" data-room="revenue-room" aria-controls="orbitalRoomDetail orbitalRoomSystems" aria-label="Select Revenue and Operations Room" aria-pressed="false"><small>05</small><b>REVENUE OPS</b><span>Ledger</span></button>
        </div>
        <div class="orbital-room-detail" id="orbitalRoomDetail" aria-live="polite">
          <div><div class="eyebrow" id="orbitalRoomEyebrow">ROOM 01 / CEO BRIDGE</div><h3 id="orbitalRoomTitle">CEO Command Bridge</h3><p id="orbitalRoomDescription">Your business overview and system readiness.</p></div>
          <button class="orbital-enter" id="orbitalEnter" type="button">Enter room <span aria-hidden="true">↗</span></button>
        </div>
        <div class="orbital-room-systems" id="orbitalRoomSystems" role="region" aria-live="polite" aria-label="Selected room systems"></div>
        <div class="orbital-status">
          <article><small>EXECUTION POLICY</small><strong id="orbitalExecution">Checking…</strong><p>Live Shopify mutations remain disabled in safe mode.</p></article>
          <article><small>OWNER GATE</small><strong>Required</strong><p>Publishing, pricing, discounts, spend, refunds and sensitive messages.</p></article>
          <article><small>REVENUE LEDGER</small><strong>Verified data only</strong><p>No sample revenue or unverified supplier costs.</p></article>
          <article><small>BACKEND READINESS</small><strong id="orbitalBackend">Checking…</strong><p>Connection status is read from the NEXUS health endpoint.</p></article>
        </div>
        <div class="orbital-actions">
          <button type="button" data-jump="approvals">Open Approval Queue</button>
          <button type="button" data-jump="tasks">Open Task Queue</button>
        </div>
        <p class="orbital-footnote">This is a responsive CSS-3D navigation layer, not a full game-engine runtime. Each room opens an existing NEXUS section; unavailable metrics and unbuilt modules are clearly identified rather than filled with sample data.</p>
      </div>`;

    const revenue = document.getElementById('revenue');
    if (revenue && revenue.parentNode === workspace) revenue.after(section); else workspace.prepend(section);

    let selectedRoom = rooms[0];
    const renderRoomSystems = room => {
      const host = document.getElementById('orbitalRoomSystems');
      host.replaceChildren();
      room.systems.forEach(system => {
        const card = document.createElement('article');
        card.className = 'orbital-system-card' + (system.unavailable ? ' is-unavailable' : '');
        const title = document.createElement('strong');
        title.textContent = system.label;
        const detail = document.createElement('p');
        detail.textContent = system.detail;
        card.append(title, detail);
        if (!system.unavailable) {
          const action = document.createElement('button');
          action.type = 'button';
          action.className = 'orbital-system-open';
          action.textContent = 'Open system ↗';
          action.addEventListener('click', () => {
            const target = document.getElementById(system.target);
            if (!target) {
              const status = document.getElementById('status');
              if (status) status.textContent = 'This system is not available in the current workspace yet.';
              return;
            }
            target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
          });
          card.append(action);
        } else {
          const label = document.createElement('span');
          label.className = 'orbital-system-unavailable';
          label.textContent = 'NOT CONNECTED';
          card.append(label);
        }
        host.append(card);
      });
    };

    const enterRoom = () => {
      const target = document.getElementById(selectedRoom.target);
      if (!target) {
        const status = document.getElementById('status');
        if (status) status.textContent = 'This room is not available in the current workspace yet.';
        return;
      }
      target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      const targetLink = nav.querySelector('[data-section="' + selectedRoom.target + '"]');
      if (targetLink) {
        nav.querySelectorAll('.nav-link').forEach(item => item.classList.toggle('active', item === targetLink));
      }
    };

    const selectRoom = roomId => {
      const room = rooms.find(item => item.id === roomId);
      if (!room) return;
      selectedRoom = room;
      const stage = section.querySelector('.orbital-five-stage');
      if (stage) stage.dataset.activeRoom = room.id;
      section.querySelectorAll('[data-room]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.room === room.id));
      });
      document.getElementById('orbitalRoomEyebrow').textContent = 'ROOM ' + room.mark + ' / ' + room.name;
      document.getElementById('orbitalRoomTitle').textContent = room.title;
      document.getElementById('orbitalRoomDescription').textContent = room.desc;
      renderRoomSystems(room);
    };

    renderRoomSystems(selectedRoom);
    const roomButtons = [...section.querySelectorAll('[data-room]')];
    roomButtons.forEach((button, index) => {
      button.addEventListener('click', () => selectRoom(button.dataset.room));
      button.addEventListener('keydown', event => {
        let next = index;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % roomButtons.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + roomButtons.length) % roomButtons.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = roomButtons.length - 1;
        else return;
        event.preventDefault();
        roomButtons[next].focus();
        selectRoom(roomButtons[next].dataset.room);
      });
    });
    document.getElementById('orbitalEnter').addEventListener('click', enterRoom);
    section.querySelectorAll('[data-jump]').forEach(button => button.addEventListener('click', () => {
      const target = document.getElementById(button.dataset.jump);
      if (target) target.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }));
    link.addEventListener('click', () => {
      nav.querySelectorAll('.nav-link').forEach(item => item.classList.toggle('active', item === link));
    });

    fetch('/api/health', { cache: 'no-store' }).then(response => response.json()).then(health => {
      const safe = health.safeMode !== false || health.liveShopifyActionsEnabled !== true;
      document.getElementById('orbitalMode').textContent = safe ? 'SAFE MODE · SIMULATED' : 'LIVE MODE · VERIFY OWNER';
      document.getElementById('orbitalExecution').textContent = safe ? 'Simulation only · live actions off' : 'Live gate requires review';
      const shopify = health.shopifyConfigured === true;
      const supabase = health.supabaseConfigured === true;
      document.getElementById('orbitalBackend').textContent = shopify && supabase ? 'Shopify + Supabase configured' : 'Setup incomplete';
    }).catch(() => {
      document.getElementById('orbitalBackend').textContent = 'Health check unavailable';
      document.getElementById('orbitalExecution').textContent = 'Unverified — locked';
      document.getElementById('orbitalMode').textContent = 'SAFE MODE · STATUS UNVERIFIED';
    });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
