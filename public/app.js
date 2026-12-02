'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const login = $('login'), workspace = $('workspace'), status = $('status');
  const configResponse = await fetch('/api/config');
  const config = await configResponse.json();
  const supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  let shopData = null;

  function say(message, isError = false) { status.textContent = message; status.className = `status${isError ? ' error' : ''}`; }
  async function api(url, options = {}) {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}), ...(options.headers || {}) } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Request failed (${response.status})`);
    return result;
  }
  function option(select, value, label) { const el = document.createElement('option'); el.value = value; el.textContent = label; select.append(el); }
  function allVariants() { return (shopData?.products?.edges || []).flatMap(({ node: product }) => (product.variants?.edges || []).map(({ node: variant }) => ({ product, variant }))); }
  function availableAt(variant, locationId) { return variant.inventoryItem?.inventoryLevels?.edges?.find(({ node }) => node.location.id === locationId)?.node.quantities?.find(q => q.name === 'available')?.quantity ?? null; }
  function renderStore(data) {
    shopData = data;
    const productEdges = data.products?.edges || [], variants = allVariants();
    $('storeLabel').textContent = data.shop?.name || 'Shopify store';
    $('metricProducts').textContent = productEdges.length;
    $('metricVariants').textContent = variants.length;
    let out = 0, low = 0;
    for (const { variant } of variants) {
      if (!variant.inventoryItem?.tracked) continue;
      const levels = variant.inventoryItem.inventoryLevels?.edges || [];
      const quantities = levels.flatMap(({ node }) => node.quantities || []).filter(q => q.name === 'available');
      if (quantities.length && quantities.every(q => q.quantity <= 0)) out++;
      else if (quantities.some(q => q.quantity > 0 && q.quantity <= 5)) low++;
    }
    $('metricOut').textContent = out; $('metricLow').textContent = low;
    $('syncTime').textContent = `Synced ${new Date().toLocaleTimeString()}`;

    const products = $('productSelect'); products.replaceChildren(); option(products, '', 'Select a product');
    for (const { node } of productEdges) option(products, node.id, node.title);
    const variantsSelect = $('variantSelect'), inventoryVariant = $('inventoryVariant');
    variantsSelect.replaceChildren(); inventoryVariant.replaceChildren(); option(variantsSelect, '', 'Select a variant'); option(inventoryVariant, '', 'Select a variant');
    for (const { product, variant } of variants) {
      const label = `${product.title} — ${variant.title}${variant.sku ? ` · ${variant.sku}` : ''}`;
      option(variantsSelect, variant.id, label); option(inventoryVariant, variant.id, label);
    }
    const locations = (data.locations?.edges || []).map(({ node }) => node).filter(location => location.isActive);
    const locationFilter = $('locationFilter'), inventoryLocation = $('inventoryLocation');
    locationFilter.replaceChildren(); option(locationFilter, '', 'All locations');
    inventoryLocation.replaceChildren(); option(inventoryLocation, '', 'Select a location');
    for (const location of locations) { option(locationFilter, location.id, location.name); option(inventoryLocation, location.id, location.name); }
    renderInventory(); updateCurrentQuantity();
  }
  function renderInventory() {
    const rows = $('inventoryRows'); rows.replaceChildren();
    if (!shopData) return;
    const query = $('inventorySearch').value.trim().toLowerCase(), locationFilter = $('locationFilter').value;
    let count = 0;
    for (const { product, variant } of allVariants()) {
      const item = variant.inventoryItem;
      if (!item?.tracked) continue;
      for (const { node: level } of item.inventoryLevels?.edges || []) {
        if (locationFilter && level.location.id !== locationFilter) continue;
        const quantity = level.quantities?.find(q => q.name === 'available')?.quantity;
        const searchable = `${product.title} ${variant.title} ${variant.sku || ''} ${level.location.name}`.toLowerCase();
        if (!searchable.includes(query)) continue;
        count++;
        const tr = document.createElement('tr');
        const productCell = document.createElement('td'); const title = document.createElement('strong'); title.textContent = product.title; const subtitle = document.createElement('small'); subtitle.textContent = variant.title; productCell.append(title, subtitle);
        const sku = document.createElement('td'); sku.textContent = variant.sku || '—';
        const location = document.createElement('td'); location.textContent = level.location.name;
        const qty = document.createElement('td'); qty.className = 'qty'; qty.textContent = quantity == null ? '—' : quantity;
        const state = document.createElement('td'); const pill = document.createElement('span');
        if (quantity == null) { pill.className = 'pill'; pill.textContent = 'UNKNOWN'; }
        else if (quantity <= 0) { pill.className = 'pill out'; pill.textContent = 'OUT OF STOCK'; }
        else if (quantity <= 5) { pill.className = 'pill low'; pill.textContent = 'LOW STOCK'; }
        else { pill.className = 'pill'; pill.textContent = 'IN STOCK'; }
        state.append(pill);
        const action = document.createElement('td'); const button = document.createElement('button'); button.className = 'row-button'; button.textContent = 'Propose edit'; button.addEventListener('click', () => { $('inventoryVariant').value = variant.id; $('inventoryLocation').value = level.location.id; updateCurrentQuantity(); $('newQuantity').focus(); $('inventory').scrollIntoView({ behavior: 'smooth' }); }); action.append(button);
        tr.append(productCell, sku, location, qty, state, action); rows.append(tr);
      }
    }
    if (!count) { const tr = document.createElement('tr'), td = document.createElement('td'); td.colSpan = 6; td.className = 'empty'; td.textContent = 'No tracked inventory matches this search.'; tr.append(td); rows.append(tr); }
  }
  function updateCurrentQuantity() {
    const found = allVariants().find(({ variant }) => variant.id === $('inventoryVariant').value), locationId = $('inventoryLocation').value;
    const quantity = found ? availableAt(found.variant, locationId) : null;
    $('currentQuantity').value = quantity == null ? '' : quantity;
    $('newQuantity').value = quantity == null ? '' : quantity;
  }
  async function loadStore() { say('Loading live Shopify catalog and inventory…'); renderStore(await api('/api/shop-data')); say('Live store data refreshed.'); }
  async function loadApprovals() {
    const { approvals } = await api('/api/approvals'), host = $('approvalList'); host.replaceChildren();
    const pending = approvals.filter(item => item.status === 'pending').length;
    $('pendingCount').textContent = pending;
    if (!approvals.length) { const empty = document.createElement('div'); empty.className = 'panel empty'; empty.textContent = 'No approval requests yet.'; host.append(empty); return; }
    for (const item of approvals) {
      const card = document.createElement('article'); card.className = 'approval-card';
      const top = document.createElement('div'); top.className = 'approval-top';
      const details = document.createElement('div'); const title = document.createElement('h3'); title.textContent = item.title; const meta = document.createElement('div'); meta.className = 'approval-meta'; meta.textContent = `${item.action_type} · ${item.status.toUpperCase()} · ${new Date(item.created_at).toLocaleString()}`; details.append(title, meta); top.append(details);
      const payload = document.createElement('pre'); payload.textContent = JSON.stringify(item.payload, null, 2); card.append(top, payload);
      if (item.execution_result) { const result = document.createElement('pre'); result.textContent = `Execution result\n${JSON.stringify(item.execution_result, null, 2)}`; card.append(result); }
      if (item.error_message) { const error = document.createElement('p'); error.className = 'error'; error.textContent = item.error_message; card.append(error); }
      if (item.status === 'pending') {
        const actions = document.createElement('div'); actions.className = 'approval-actions';
        for (const [label, decision, style] of [['Approve & execute', 'approved', 'primary'], ['Reject', 'rejected', 'secondary reject']]) {
          const button = document.createElement('button'); button.className = `button ${style}`; button.textContent = label;
          button.addEventListener('click', async () => {
            if (decision === 'approved' && !window.confirm(`Execute this ${item.action_type} change in Shopify? Review the payload before confirming.`)) return;
            button.disabled = true;
            try { await api(`/api/approvals/${encodeURIComponent(item.id)}/decide`, { method: 'POST', body: JSON.stringify({ decision }) }); say(decision === 'approved' ? 'Approved and executed in Shopify.' : 'Request rejected; no Shopify change made.'); await Promise.all([loadApprovals(), loadStore()]); }
            catch (e) { say(e.message, true); button.disabled = false; }
          }); actions.append(button);
        }
        card.append(actions);
      }
      host.append(card);
    }
  }
  async function queue(url, body) { await api(url, { method: 'POST', body: JSON.stringify(body) }); say('Queued for owner approval. Shopify has not been changed.'); await loadApprovals(); }

  $('loginForm').addEventListener('submit', async e => { e.preventDefault(); $('loginError').textContent = ''; const { error } = await supabase.auth.signInWithPassword({ email: $('email').value, password: $('password').value }); if (error) { $('loginError').textContent = error.message; return; } await init(); });
  $('signOut').addEventListener('click', async () => { await supabase.auth.signOut(); workspace.classList.add('hidden'); login.classList.remove('hidden'); $('signOut').classList.add('hidden'); });
  $('refresh').addEventListener('click', () => Promise.all([loadStore(), loadApprovals()]).catch(e => say(e.message, true)));
  $('refreshApprovals').addEventListener('click', () => loadApprovals().catch(e => say(e.message, true)));
  $('inventorySearch').addEventListener('input', renderInventory); $('locationFilter').addEventListener('change', renderInventory);
  $('inventoryVariant').addEventListener('change', updateCurrentQuantity); $('inventoryLocation').addEventListener('change', updateCurrentQuantity);
  $('inventoryForm').addEventListener('submit', async e => { e.preventDefault(); try { const found = allVariants().find(({ variant }) => variant.id === $('inventoryVariant').value); if (!found?.variant.inventoryItem?.id) throw new Error('Select a tracked inventory variant.'); if ($('currentQuantity').value === '') throw new Error('Current quantity is unavailable for this variant and location. Refresh the store data.'); await queue('/api/approvals/inventory', { inventoryItemId: found.variant.inventoryItem.id, locationId: $('inventoryLocation').value, compareQuantity: Number($('currentQuantity').value), quantity: Number($('newQuantity').value) }); } catch (e) { say(e.message, true); } });
  $('productForm').addEventListener('submit', async e => { e.preventDefault(); try { const changes = {}; for (const [key, id] of [['title','productTitle'],['vendor','productVendor'],['productType','productType'],['descriptionHtml','productDescription']]) { const value = $(id).value.trim(); if (value) changes[key] = value; } if (!Object.keys(changes).length) throw new Error('Enter at least one product field to change.'); await queue('/api/approvals/product', { productId: $('productSelect').value, changes }); e.target.reset(); } catch (e) { say(e.message, true); } });
  $('variantForm').addEventListener('submit', async e => { e.preventDefault(); try { const selected = allVariants().find(({ variant }) => variant.id === $('variantSelect').value); if (!selected) throw new Error('Select a variant.'); const changes = {}; const price = $('variantPrice').value.trim(), compare = $('variantCompare').value.trim(), sku = $('variantSku').value.trim(), barcode = $('variantBarcode').value.trim(); if (price) changes.price = price; if (compare) changes.compareAtPrice = compare === '0' ? null : compare; if (sku) changes.sku = sku; if (barcode) changes.barcode = barcode; if (!Object.keys(changes).length) throw new Error('Enter at least one variant field to change.'); await queue('/api/approvals/variant', { productId: selected.product.id, variantId: selected.variant.id, changes }); e.target.reset(); } catch (e) { say(e.message, true); } });
  document.querySelectorAll('.nav-link').forEach(link => link.addEventListener('click', () => { document.querySelectorAll('.nav-link').forEach(item => item.classList.toggle('active', item === link)); }));
  async function init() { const { data: { session } } = await supabase.auth.getSession(); if (!session) return; login.classList.add('hidden'); workspace.classList.remove('hidden'); $('signOut').classList.remove('hidden'); try { await Promise.all([loadStore(), loadApprovals()]); } catch (e) { say(e.message, true); } }
  await init();
})();
