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
    link.innerHTML = '<span>✧</span> ORBITAL 3D Room';
    const revenueLink = nav.querySelector('[data-section="revenue"]');
    if (revenueLink) revenueLink.after(link); else nav.append(link);

    const section = document.createElement('section');
    section.id = 'orbital';
    section.className = 'section-block';
    section.innerHTML = `
      <div class="orbital-shell">
        <div class="orbital-head">
          <div><div class="eyebrow">NEXUS / IMMERSIVE OPERATIONS</div><h2>ORBITAL Command Bridge</h2><p>A spatial operations room for your commerce, intelligence, approvals and finance systems.</p></div>
          <span class="orbital-tag" id="orbitalMode">SAFE MODE · SIMULATED</span>
        </div>
        <div class="orbital-stage" aria-label="Stylized three-dimensional orbital command room">
          <div class="orbital-gridfloor"></div><div class="orbital-ring"></div>
          <div class="orbital-core"><div><strong>NEXUS</strong><small>COMMAND CORE</small></div></div>
          <div class="orbital-node n1"><b>SHOPIFY / STORE</b><span><i></i><span id="orbitalShopify">Checking backend…</span></span></div>
          <div class="orbital-node n2"><b>SUPABASE / DATA</b><span><i></i><span id="orbitalSupabase">Checking backend…</span></span></div>
          <div class="orbital-node n3"><b>MARKET INTEL / ETSY</b><span><i></i>Research connector available in ChatGPT; not server-wired</span></div>
          <div class="orbital-node n4"><b>PAYMENTS / STRIPE</b><span><i></i>Account detected in ChatGPT; NEXUS connection not configured</span></div>
        </div>
        <div class="orbital-status">
          <article><small>EXECUTION POLICY</small><strong id="orbitalExecution">Checking…</strong><p>Live mutations remain blocked unless separately enabled and approved.</p></article>
          <article><small>OWNER GATE</small><strong>Required</strong><p>Publishing, price changes, spend, refunds and customer messages.</p></article>
          <article><small>REVENUE LEDGER</small><strong>Verified data only</strong><p>No imported Etsy listing prices or unverified payment data counted as sales.</p></article>
          <article><small>DESKTOP LINK</small><strong>Not connected</strong><p>Remote Desktop Commander has no paired device yet.</p></article>
        </div>
        <div class="orbital-actions">
          <button type="button" data-jump="agents">Open AI Fleet</button>
          <button type="button" data-jump="approvals">Open Approval Queue</button>
          <button type="button" data-jump="revenue">Open Revenue Ledger</button>
          <button type="button" data-jump="tasks">Open Task Queue</button>
        </div>
        <p class="orbital-footnote">This is the first spatial interface layer, not a game engine runtime. The scene is built from lightweight CSS 3D geometry so it works on mobile without paid mesh generation. Connector cards intentionally distinguish ChatGPT-connected tools from services actually configured inside the NEXUS backend.</p>
      </div>`;
    const revenue = document.getElementById('revenue');
    if (revenue && revenue.parentNode === workspace) revenue.after(section); else workspace.prepend(section);

    section.querySelectorAll('[data-jump]').forEach(button => button.addEventListener('click', () => {
      const target = document.getElementById(button.dataset.jump);
      if (target) target.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block:'start'});
    }));
    link.addEventListener('click', () => {
      nav.querySelectorAll('.nav-link').forEach(item => item.classList.toggle('active', item === link));
    });
    fetch('/api/health', {cache:'no-store'}).then(r => r.json()).then(h => {
      const safe = h.safeMode !== false || h.liveShopifyActionsEnabled !== true;
      document.getElementById('orbitalMode').textContent = safe ? 'SAFE MODE · SIMULATED' : 'LIVE MODE · VERIFY OWNER';
      document.getElementById('orbitalExecution').textContent = safe ? 'Simulation only' : 'Live gate requires review';
      document.getElementById('orbitalShopify').textContent = h.shopifyConfigured ? 'Backend credentials present' : 'Backend credentials missing';
      document.getElementById('orbitalSupabase').textContent = h.supabaseConfigured ? 'Backend credentials present' : 'Backend credentials missing';
    }).catch(() => {
      document.getElementById('orbitalShopify').textContent = 'Health check unavailable';
      document.getElementById('orbitalSupabase').textContent = 'Health check unavailable';
      document.getElementById('orbitalExecution').textContent = 'Unverified — locked';
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, {once:true}); else boot();
})();
