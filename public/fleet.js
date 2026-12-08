'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const loginPanel = $('loginPanel');
  const workspace = $('workspace');
  const statusLine = $('status');
  const configResponse = await fetch('/api/config');
  if (!configResponse.ok) throw new Error('Could not load application configuration.');
  const config = await configResponse.json();
  const supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  let shopData = null;
  let approvals = [];
  const disabledAgents = new Set();
  const queuedActions = new Set();
  const activity = [];
  const agentDefinitions = [
    { id: 'stock', icon: '▤', name: 'Stock Sentinel', role: 'Inventory risk monitor', description: 'Scans live available quantities and flags stockouts or low-stock variants. Can propose a guarded restock target for owner approval.' },
    { id: 'catalog', icon: '◇', name: 'Catalog Curator', role: 'Product data quality', description: 'Reviews the loaded product and variant catalog for missing identifiers and incomplete listings. Findings are advisory; edit proposals in Catalog controls.' },
    { id: 'approval', icon: '✓', name: 'Approval Guardian', role: 'Human-in-the-loop control', description: 'Keeps the pending queue visible and highlights changes waiting for your decision. It never approves or rejects on your behalf.' },
    { id: 'sync', icon: '↻', name: 'Store Sync Monitor', role: 'Shopify data connection', description: 'Refreshes store, product, inventory, and approval data from the authenticated Shopify operations API.' }
  ];
  function say(message, isError = false) { statusLine.textContent = message; statusLine.className = `fleet-status${isError ? ' error' : ''}`; }
  function escapeText(value) { return String(value ?? ''); }
  async function api(url, options = {}) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Your session expired. Sign in again.');
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}`, ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }
  function allVariants() {
    return (shopData?.products?.edges || []).flatMap(({ node: product }) => (product.variants?.edges || []).map(({ node: variant }) => ({ product, variant })));
  }
  function inventoryLevels(variant) {
    return variant.inventoryItem?.inventoryLevels?.edges || [];
  }
  function availableQty(level) {
    return level.node.quantities?.find(quantity => quantity.name === 'available')?.quantity ?? null;
  }
  function stockFindings() {
    return allVariants().flatMap(({ product, variant }) => inventoryLevels(variant).map(level => ({
      product, variant, location: level.node.location, quantity: availableQty(level)
    })).filter(item => Number.isInteger(item.quantity) && item.quantity <= 5 && item.location?.id));
  }
  function addActivity(title, detail) {
    activity.unshift({ title, detail, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    activity.splice(8);
    renderActivity();
  }
  function renderActivity() {
    const host = $('activityFeed');
    host.replaceChildren();
    if (!activity.length) {
      const empty = document.createElement('div'); empty.className = 'empty-state'; empty.textContent = 'No recent fleet activity. Run an agent scan to inspect live Shopify data.'; host.append(empty); return;
    }
    activity.forEach(item => {
      const row = document.createElement('div'); row.className = 'activity-item';
      const content = document.createElement('div'); const title = document.createElement('strong'); title.textContent = item.title;
      const detail = document.createElement('span'); detail.textContent = item.detail; content.append(title, detail);
      const time = document.createElement('time'); time.textContent = item.time; row.append(content, time); host.append(row);
    });
  }
  function renderMetrics() {
    const products = shopData?.products?.edges || [];
    $('metricProducts').textContent = products.length;
    $('metricVariants').textContent = allVariants().length;
    $('metricAlerts').textContent = stockFindings().length;
    const pending = approvals.filter(item => item.status === 'pending').length;
    $('metricApprovals').textContent = pending;
    $('pendingBadge').textContent = pending;
    $('pendingBadge').classList.toggle('hidden', pending === 0);
    $('storeName').textContent = shopData?.shop?.name || 'Connected Shopify store';
    $('lastUpdated').textContent = `Last synced ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  }
  function makeButton(text, className, handler) {
    const button = document.createElement('button'); button.type = 'button'; button.className = `button ${className}`; button.textContent = text; button.addEventListener('click', handler); return button;
  }
  function renderAgents() {
    const host = $('agentGrid'); host.replaceChildren();
    const findings = stockFindings();
    const products = shopData?.products?.edges || [];
    const pending = approvals.filter(item => item.status === 'pending').length;
    agentDefinitions.forEach(agent => {
      const card = document.createElement('article'); card.className = 'agent-card';
      const top = document.createElement('div'); top.className = 'agent-top';
      const icon = document.createElement('div'); icon.className = 'agent-icon'; icon.textContent = agent.icon;
      const state = document.createElement('span'); state.className = 'agent-state'; state.textContent = disabledAgents.has(agent.id) ? 'PAUSED' : 'READY'; top.append(icon, state);
      const title = document.createElement('h3'); title.textContent = agent.name;
      const role = document.createElement('div'); role.className = 'agent-role'; role.textContent = agent.role;
      const description = document.createElement('p'); description.textContent = agent.description;
      const foot = document.createElement('div'); foot.className = 'agent-foot';
      const result = document.createElement('span'); result.className = 'agent-result';
      result.textContent = agent.id === 'stock' ? `${findings.length} live stock alert${findings.length === 1 ? '' : 's'}` : agent.id === 'catalog' ? `${products.length} products scanned` : agent.id === 'approval' ? `${pending} request${pending === 1 ? '' : 's'} pending` : 'Shopify API status';
      const actions = document.createElement('div'); actions.className = 'agent-actions';
      const pause = makeButton(disabledAgents.has(agent.id) ? 'Enable' : 'Pause', 'secondary', () => {
        if (disabledAgents.has(agent.id)) disabledAgents.delete(agent.id); else disabledAgents.add(agent.id);
        addActivity(`${agent.name} ${disabledAgents.has(agent.id) ? 'paused' : 'enabled'}`, 'Agent controls are local to this browser session; no Shopify data was changed.'); renderAgents();
      });
      const run = makeButton('Run scan', 'primary', () => runAgent(agent.id)); run.disabled = disabledAgents.has(agent.id);
      actions.append(pause, run); foot.append(result, actions); card.append(top, title, role, description, foot); host.append(card);
    });
  }
  function renderApprovals() {
    const host = $('approvalList'); host.replaceChildren();
    if (!approvals.length) { const empty = document.createElement('div'); empty.className = 'empty-state'; empty.textContent = 'No approval requests. Changes proposed by the fleet will appear here for owner review.'; host.append(empty); return; }
    approvals.forEach(item => {
      const card = document.createElement('article'); card.className = 'approval-card';
      const head = document.createElement('div'); head.className = 'approval-head';
      const info = document.createElement('div'); const title = document.createElement('h3'); title.textContent = item.title;
      const meta = document.createElement('div'); meta.className = 'approval-meta'; meta.textContent = `${item.action_type} · ${item.created_at ? new Date(item.created_at).toLocaleString() : 'Recently queued'}`; info.append(title, meta);
      const badge = document.createElement('span'); badge.className = `status-chip ${item.status}`; badge.textContent = item.status; head.append(info, badge);
      const details = document.createElement('pre'); details.className = 'approval-payload'; details.textContent = JSON.stringify(item.payload || {}, null, 2);
      card.append(head, details);
      if (item.error_message) { const error = document.createElement('p'); error.className = 'form-error'; error.textContent = item.error_message; card.append(error); }
      if (item.status === 'pending') {
        const actions = document.createElement('div'); actions.className = 'approval-actions';
        const reject = makeButton('Reject', 'secondary reject', () => decide(item.id, 'rejected'));
        const approve = makeButton('Approve & execute', 'primary', () => decide(item.id, 'approved'));
        actions.append(reject, approve); card.append(actions);
      }
      host.append(card);
    });
  }
  async function loadApprovals() {
    const data = await api('/api/approvals'); approvals = data.approvals || []; renderApprovals(); renderMetrics(); renderAgents();
  }
  async function refreshStore(showMessage = true) {
    if (showMessage) say('Refreshing live Shopify data…');
    try {
      shopData = await api('/api/shop-data');
      renderMetrics(); renderAgents();
      if (showMessage) say('Live Shopify catalog and inventory refreshed.');
      return true;
    } catch (error) { say(error.message, true); throw error; }
  }
  async function runAgent(id) {
    if (disabledAgents.has(id)) return;
    try {
      if (id === 'sync') {
        await refreshStore(false); await loadApprovals(); addActivity('Store sync completed', 'Fetched current product, variant, inventory, and approval data from Shopify.'); say('Shopify store data refreshed.'); return;
      }
      if (id === 'approval') {
        await loadApprovals(); addActivity('Approval queue reviewed', `${approvals.filter(item => item.status === 'pending').length} request(s) currently await owner review.`); say('Approval queue refreshed.'); return;
      }
      if (id === 'stock') {
        await refreshStore(false);
        const alerts = stockFindings();
        addActivity('Stock Sentinel scan complete', alerts.length ? `${alerts.length} low-stock location/variant finding(s). Review the proposals below.` : 'No zero or low-stock variants found in the loaded catalog.');
        say(alerts.length ? `Found ${alerts.length} low-stock item(s).` : 'Stock scan complete; no low-stock alerts.');
        renderAgents(); renderStockProposals(); return;
      }
      if (id === 'catalog') {
        await refreshStore(false);
        const missingSku = allVariants().filter(({ variant }) => !variant.sku?.trim()).length;
        const missingVendor = (shopData?.products?.edges || []).filter(({ node }) => !node.vendor?.trim()).length;
        addActivity('Catalog Curator scan complete', `${missingSku} variant(s) without SKU and ${missingVendor} product(s) without vendor in the loaded catalog.`);
        say('Catalog scan complete. Review findings in activity; changes can be prepared in Catalog controls.'); renderAgents();
      }
    } catch (error) { say(error.message, true); }
  }
  function renderStockProposals() {
    const host = $('activityFeed');
    const alerts = stockFindings();
    if (!alerts.length) return;
    const panel = document.createElement('div'); panel.className = 'approval-card';
    const heading = document.createElement('div'); heading.className = 'approval-head';
    const h = document.createElement('div'); const title = document.createElement('h3'); title.textContent = 'Low-stock findings · proposed quantity 10';
    const meta = document.createElement('div'); meta.className = 'approval-meta'; meta.textContent = 'Each proposal uses Shopify compareQuantity and requires owner approval.'; h.append(title, meta); heading.append(h);
    panel.append(heading);
    alerts.slice(0, 20).forEach(({ product, variant, location, quantity }) => {
      const row = document.createElement('div'); row.className = 'activity-item';
      const info = document.createElement('div'); const name = document.createElement('strong'); name.textContent = `${product.title} · ${variant.title}`;
      const detail = document.createElement('span'); detail.textContent = `${location.name}: ${quantity} available${variant.sku ? ` · SKU ${variant.sku}` : ''}`; info.append(name, detail);
      const key = `${variant.inventoryItem?.id}:${location.id}`;
      const proposal = makeButton(queuedActions.has(key) ? 'Queued' : 'Queue +10 proposal', queuedActions.has(key) ? 'secondary' : 'primary', async event => {
        const button = event.currentTarget; button.disabled = true;
        try {
          await api('/api/approvals/inventory', { method: 'POST', body: JSON.stringify({ inventoryItemId: variant.inventoryItem.id, locationId: location.id, compareQuantity: quantity, quantity: 10 }) });
          queuedActions.add(key); addActivity('Inventory proposal queued', `${product.title} / ${variant.title} at ${location.name}; compare quantity ${quantity}, proposed 10.`);
          await loadApprovals(); renderStockProposals(); say('Inventory proposal queued. Shopify remains unchanged until you approve it.');
        } catch (error) { button.disabled = false; say(error.message, true); }
      });
      row.append(info, proposal); panel.append(row);
    });
    if (alerts.length > 20) { const note = document.createElement('p'); note.className = 'agent-result'; note.textContent = `Showing first 20 of ${alerts.length} findings.`; panel.append(note); }
    host.prepend(panel);
  }
  async function decide(id, decision) {
    const verb = decision === 'approved' ? 'approve and execute' : 'reject';
    if (decision === 'approved' && !window.confirm('This will execute the displayed change in Shopify. Continue?')) return;
    try {
      say(`Processing request: ${verb}…`);
      await api(`/api/approvals/${encodeURIComponent(id)}/decide`, { method: 'POST', body: JSON.stringify({ decision }) });
      addActivity(decision === 'approved' ? 'Approval executed' : 'Proposal rejected', `Request ${id} was ${decision}.`);
      await Promise.all([loadApprovals(), decision === 'approved' ? refreshStore(false) : Promise.resolve()]);
      say(decision === 'approved' ? 'Approved change executed. Shopify data refreshed.' : 'Proposal rejected.');
    } catch (error) { say(error.message, true); try { await loadApprovals(); } catch {} }
  }
  async function activate() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { loginPanel.classList.remove('hidden'); workspace.classList.add('hidden'); $('signOut').classList.add('hidden'); return; }
    loginPanel.classList.add('hidden'); workspace.classList.remove('hidden'); $('signOut').classList.remove('hidden');
    try { await Promise.all([refreshStore(false), loadApprovals()]); addActivity('Fleet connected', 'Authenticated owner session loaded live Shopify data and approvals.'); say('Fleet connected to the live Shopify workspace.'); }
    catch (error) { say(error.message, true); }
  }
  $('loginForm').addEventListener('submit', async event => {
    event.preventDefault(); $('loginError').textContent = '';
    const { error } = await supabase.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
    if (error) { $('loginError').textContent = error.message; return; }
    await activate();
  });
  $('signOut').addEventListener('click', async () => { await supabase.auth.signOut(); shopData = null; approvals = []; await activate(); say('Signed out.'); });
  $('refreshButton').addEventListener('click', async () => { try { await Promise.all([refreshStore(), loadApprovals()]); addActivity('Manual refresh complete', 'Store data and approval requests reloaded.'); } catch {} });
  $('runAllButton').addEventListener('click', async () => {
    for (const agent of ['stock', 'catalog', 'approval']) if (!disabledAgents.has(agent)) await runAgent(agent);
  });
  await activate();
})();
