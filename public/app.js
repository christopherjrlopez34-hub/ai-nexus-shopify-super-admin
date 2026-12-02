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
  function renderStore(data) {
    shopData = data;
    $('shopName').textContent = `Connected store: ${data.shop?.name || 'Shopify'}. ${data.products?.edges?.length || 0} products loaded.`;
    const productSelect = $('productSelect'); productSelect.replaceChildren(); option(productSelect, '', 'Select a product');
    for (const { node } of data.products?.edges || []) option(productSelect, node.id, `${node.title} · ${node.id}`);
    const variantSelect = $('variantSelect'); const inventoryVariant = $('inventoryVariant');
    variantSelect.replaceChildren(); inventoryVariant.replaceChildren(); option(variantSelect, '', 'Select a variant'); option(inventoryVariant, '', 'Select a variant');
    for (const { product, variant } of allVariants()) {
      const label = `${product.title} — ${variant.title} · SKU ${variant.sku || '—'}`;
      option(variantSelect, variant.id, label); option(inventoryVariant, variant.id, label);
    }
    const locations = $('inventoryLocation'); locations.replaceChildren(); option(locations, '', 'Select a location');
    for (const { node } of data.locations?.edges || []) if (node.isActive) option(locations, node.id, node.name);
    updateCurrentQuantity();
  }
  function updateCurrentQuantity() {
    const found = allVariants().find(({ variant }) => variant.id === $('inventoryVariant').value);
    const locationId = $('inventoryLocation').value;
    const level = found?.variant.inventoryItem?.inventoryLevels?.edges?.find(({ node }) => node.location.id === locationId)?.node;
    const quantity = level?.quantities?.find(q => q.name === 'available')?.quantity;
    $('currentQuantity').value = quantity ?? '';
    $('newQuantity').value = quantity ?? '';
  }
  async function loadStore() { say('Loading Shopify catalog and inventory…'); renderStore(await api('/api/shop-data')); say('Store data loaded. Changes still require your approval.'); }
  async function loadApprovals() {
    const { approvals } = await api('/api/approvals'); const host = $('approvals'); host.replaceChildren();
    if (!approvals.length) { host.textContent = 'No approval requests yet.'; return; }
    for (const item of approvals) {
      const card = document.createElement('article'); card.className = 'approval';
      const title = document.createElement('h3'); title.textContent = item.title;
      const meta = document.createElement('div'); meta.className = 'muted'; meta.textContent = `${item.action_type} · ${item.status} · ${new Date(item.created_at).toLocaleString()}`;
      const payload = document.createElement('pre'); payload.textContent = JSON.stringify(item.payload, null, 2);
      card.append(title, meta, payload);
      if (item.status === 'pending') {
        const actions = document.createElement('div'); actions.className = 'actions';
        for (const [label, decision, style] of [['Approve & execute', 'approved', ''], ['Reject', 'rejected', 'danger']]) {
          const button = document.createElement('button'); button.textContent = label; if (style) button.className = style;
          button.addEventListener('click', async () => {
            if (decision === 'approved' && !window.confirm(`Execute this ${item.action_type} change in Shopify?`)) return;
            button.disabled = true;
            try { await api(`/api/approvals/${encodeURIComponent(item.id)}/decide`, { method: 'POST', body: JSON.stringify({ decision }) }); say(decision === 'approved' ? 'Approved and executed.' : 'Request rejected.'); await Promise.all([loadApprovals(), loadStore()]); }
            catch (e) { say(e.message, true); button.disabled = false; }
          }); actions.append(button);
        }
        card.append(actions);
      }
      if (item.error_message) { const error = document.createElement('p'); error.className = 'error'; error.textContent = item.error_message; card.append(error); }
      host.append(card);
    }
  }
  async function queue(url, body) { await api(url, { method: 'POST', body: JSON.stringify(body) }); say('Queued for owner approval. Shopify has not been changed yet.'); await loadApprovals(); }

  $('loginForm').addEventListener('submit', async e => { e.preventDefault(); $('loginError').textContent = ''; const { error } = await supabase.auth.signInWithPassword({ email: $('email').value, password: $('password').value }); if (error) { $('loginError').textContent = error.message; return; } await init(); });
  $('signOut').addEventListener('click', async () => { await supabase.auth.signOut(); workspace.classList.add('hidden'); login.classList.remove('hidden'); $('signOut').classList.add('hidden'); });
  $('refresh').addEventListener('click', () => loadStore().catch(e => say(e.message, true)));
  $('refreshApprovals').addEventListener('click', () => loadApprovals().catch(e => say(e.message, true)));
  $('inventoryVariant').addEventListener('change', updateCurrentQuantity); $('inventoryLocation').addEventListener('change', updateCurrentQuantity);
  $('inventoryForm').addEventListener('submit', async e => { e.preventDefault(); try { const found = allVariants().find(({ variant }) => variant.id === $('inventoryVariant').value); if (!found?.variant.inventoryItem?.id) throw new Error('Selected variant has no inventory item.'); await queue('/api/approvals/inventory', { inventoryItemId: found.variant.inventoryItem.id, locationId: $('inventoryLocation').value, compareQuantity: Number($('currentQuantity').value), quantity: Number($('newQuantity').value) }); } catch (e) { say(e.message, true); } });
  $('productForm').addEventListener('submit', async e => { e.preventDefault(); try { const changes = {}; for (const [key, id] of [['title','productTitle'],['vendor','productVendor'],['productType','productType'],['descriptionHtml','productDescription']]) { const value = $(id).value.trim(); if (value) changes[key] = value; } await queue('/api/approvals/product', { productId: $('productSelect').value, changes }); e.target.reset(); } catch (e) { say(e.message, true); } });
  $('variantForm').addEventListener('submit', async e => { e.preventDefault(); try { const selected = allVariants().find(({ variant }) => variant.id === $('variantSelect').value); if (!selected) throw new Error('Select a variant.'); const changes = {}; const price = $('variantPrice').value.trim(), compare = $('variantCompare').value.trim(), sku = $('variantSku').value.trim(), barcode = $('variantBarcode').value.trim(); if (price) changes.price = price; if (compare) changes.compareAtPrice = compare === '0' ? null : compare; if (sku) changes.sku = sku; if (barcode) changes.barcode = barcode; await queue('/api/approvals/variant', { productId: selected.product.id, variantId: selected.variant.id, changes }); e.target.reset(); } catch (e) { say(e.message, true); } });
  async function init() { const { data: { session } } = await supabase.auth.getSession(); if (!session) return; login.classList.add('hidden'); workspace.classList.remove('hidden'); $('signOut').classList.remove('hidden'); try { await Promise.all([loadStore(), loadApprovals()]); } catch (e) { say(e.message, true); } }
  await init();
})();
