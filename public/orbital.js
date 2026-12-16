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
      { id: 'ceo', target: 'overview', name: 'CEO COMMAND BRIDGE', title: 'CEO Command Bridge', desc: 'Your business overview and system readiness. This is the launch point for priorities and owner decisions.', mark: '01', tone: 'cyan' },
      { id: 'fleet', target: 'agents', name: 'MINION FLEET', title: 'Minion Fleet Room', desc: 'Open the existing AI Fleet to review agent assignments and available work. Only agent records returned by NEXUS are shown.', mark: '02', tone: 'blue' },
      { id: 'product', target: 'catalog', name: 'PRODUCT DESIGN LAB', title: 'Product Design Lab', desc: 'Work with the existing catalog-edit workflow. Product changes remain proposals until you review and approve them.', mark: '03', tone: 'violet' },
      { id: 'growth', target: 'tasks', name: 'GROWTH & MARKETING', title: 'Growth & Marketing Room', desc: 'Open the real task queue for marketing and growth work. Dedicated campaign analytics are not shown until a verified data source is connected.', mark: '04', tone: 'gold' },
      { id: 'revenue-room', target: 'revenue', name: 'REVENUE OPERATIONS', title: 'Revenue & Operations Room', desc: 'Open the existing revenue ledger and reconciliation workflow. Only verified Shopify records count as revenue; missing costs are not treated as zero.', mark: '05', tone: 'green' }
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
        <div class="orbital-stage orbital-five-stage" aria-label="Interactive five-room orbital command deck">
          <div class="orbital-gridfloor"></div><div class="orbital-ring"></div>
          <div class="orbital-core"><div><strong>NEXUS</strong><small>COMMAND CORE</small></div></div>
          <button class="orbital-room-node room-ceo" type="button" data-room="ceo" aria-pressed="true"><small>01</small><b>CEO BRIDGE</b><span>Overview</span></button>
          <button class="orbital-room-node room-fleet" type="button" data-room="fleet" aria-pressed="false"><small>02</small><b>MINION FLEET</b><span>Agents</span></button>
          <button class="orbital-room-node room-product" type="button" data-room="product" aria-pressed="false"><small>03</small><b>PRODUCT LAB</b><span>Catalog</span></button>
          <button class="orbital-room-node room-growth" type="button" data-room="growth" aria-pressed="false"><small>04</small><b>GROWTH ROOM</b><span>Tasks</span></button>
          <button class="orbital-room-node room-revenue" type="button" data-room="revenue-room" aria-pressed="false"><small>05</small><b>REVENUE OPS</b><span>Ledger</span></button>
        </div>
        <div class="orbital-room-detail" aria-live="polite">
          <div><div class="eyebrow" id="orbitalRoomEyebrow">ROOM 01 / CEO BRIDGE</div><h3 id="orbitalRoomTitle">CEO Command Bridge</h3><p id="orbitalRoomDescription">Your business overview and system readiness.</p></div>
          <button class="orbital-enter" id="orbitalEnter" type="button">Enter room <span aria-hidden="true">↗</span></button>
        </div>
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
      section.querySelectorAll('[data-room]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.room === room.id));
      });
      document.getElementById('orbitalRoomEyebrow').textContent = 'ROOM ' + room.mark + ' / ' + room.name;
      document.getElementById('orbitalRoomTitle').textContent = room.title;
      document.getElementById('orbitalRoomDescription').textContent = room.desc;
    };

    section.querySelectorAll('[data-room]').forEach(button => button.addEventListener('click', () => selectRoom(button.dataset.room)));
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
