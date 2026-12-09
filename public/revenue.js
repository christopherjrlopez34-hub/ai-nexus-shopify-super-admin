'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const configResponse = await fetch('/api/config');
  if (!configResponse.ok) return;
  const config = await configResponse.json();
  const supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  const status = $('revenueStatus');
  const syncButton = $('revenueSync');
  const cursorStorageKey = 'nexusRevenueSyncCursor';
  let memoryCursor = null;
  function readCursor() { try { return window.localStorage.getItem(cursorStorageKey) || memoryCursor; } catch { return memoryCursor; } }
  function saveCursor(value) {
    memoryCursor = value || null;
    try { if (memoryCursor) window.localStorage.setItem(cursorStorageKey, memoryCursor); else window.localStorage.removeItem(cursorStorageKey); }
    catch { /* Keep the cursor in memory for this page session when storage is unavailable. */ }
  }
  function updateSyncLabel() { if (syncButton) syncButton.textContent = readCursor() ? 'Sync older orders' : 'Sync Shopify orders'; }
  function say(message, error) { if (!status) return; status.textContent = message; status.className = error ? 'error' : 'muted'; }
  async function api(url, options) {
    const sessionResult = await supabase.auth.getSession();
    const session = sessionResult.data.session;
    if (!session || !session.access_token) throw new Error('Sign in to view the revenue ledger.');
    const response = await fetch(url, Object.assign({}, options || {}, { headers: Object.assign({ 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token }, (options && options.headers) || {}) }));
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || ('Revenue request failed (' + response.status + ').'));
    return data;
  }
  function money(value, currency) { const amount = Number(value || 0); try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount); } catch { return currency + ' ' + amount.toFixed(2); } }
  function render(data) {
    const host = $('revenueRows'); host.replaceChildren();
    $('revenueOrders').textContent = String(data.order_count || 0);
    const singleCurrency = (data.currencies || []).length === 1 ? data.currencies[0] : null;
    $('revenueProfit').textContent = singleCurrency && singleCurrency.contribution_after_variable_costs != null
      ? money(singleCurrency.contribution_after_variable_costs, singleCurrency.currency)
      : 'INCOMPLETE';
    $('revenueWarning').textContent = (data.profit_reason || 'Net profit is not calculated.') +
      ' COGS complete: ' + (data.orders_with_complete_costs || 0) + '/' + (data.order_count || 0) +
      ' orders; payment fees verified: ' + (data.orders_with_verified_fees || 0) + '/' + (data.order_count || 0) +
      '. Net profit remains uncalculated until operating expenses are reconciled.' +
      ' Excluded non-paid/voided orders: ' + (data.excluded_non_paid_orders || 0) + '.' +
      (readCursor() ? ' Historical order sync is partial. Continue with “Sync older orders” to load the next page.' : '');
    const totals = data.currencies || [];
    $('revenueGross').textContent = totals.length === 1 ? money(totals[0].order_total, totals[0].currency) : (totals.length ? 'Multiple currencies' : '—');
    $('revenueCurrent').textContent = totals.length === 1 ? money(totals[0].current_total, totals[0].currency) : (totals.length ? 'Multiple currencies' : '—');
    (data.records || []).forEach(row => {
      const tr = document.createElement('tr'); const meta = row.metadata || {};
      const breakdown = row.profit_breakdown || {};
      const values = [
        meta.order_name || row.external_ref || 'Shopify order',
        new Date(row.recorded_at).toLocaleString(),
        money(row.gross_amount, row.currency_code),
        money(row.net_amount, row.currency_code),
        meta.refund_amount == null ? 'Not supplied' : money(meta.refund_amount, row.currency_code),
        meta.fees_verified ? money(row.fees_amount, row.currency_code) : 'Not verified',
        meta.cogs_verified ? 'Verified' : 'Missing',
        breakdown.contribution_after_variable_costs == null ? 'Incomplete' : money(breakdown.contribution_after_variable_costs, row.currency_code)
      ];
      values.forEach(value => { const td = document.createElement('td'); td.textContent = value; tr.append(td); }); host.append(tr);
    });
    if (!host.children.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 8; td.className = 'empty'; td.textContent = 'No verified Shopify order records have been reconciled yet.'; tr.append(td); host.append(tr); }
    say('Showing ' + (data.order_count || 0) + ' verified Shopify order records. Profit remains withheld.');
  }
  function renderCosts(costs) {
    const host = $('unitCostRows');
    if (!host) return;
    host.replaceChildren();
    (costs || []).forEach(cost => {
      const tr = document.createElement('tr');
      const values = [
        cost.variant_id,
        cost.sku || '—',
        money(cost.cogs_landed, cost.currency_code),
        money(cost.shipping_cost, cost.currency_code),
        money(cost.packaging_cost, cost.currency_code),
        Number(cost.min_margin_pct || 0).toFixed(1) + '%'
      ];
      values.forEach(value => { const td = document.createElement('td'); td.textContent = value; tr.append(td); });
      host.append(tr);
    });
    if (!host.children.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty'; td.textContent = 'No owner-entered unit costs saved.';
      tr.append(td); host.append(tr);
    }
  }
  async function loadVariants() {
    const selector = $('unitCostVariant');
    if (!selector) return;
    const data = await api('/api/shop-data');
    selector.replaceChildren();
    const placeholder = document.createElement('option');
    placeholder.value = ''; placeholder.textContent = 'Choose a Shopify variant';
    selector.append(placeholder);
    (data.products?.edges || []).forEach(({ node: product }) => {
      (product.variants?.edges || []).forEach(({ node: variant }) => {
        const option = document.createElement('option');
        option.value = variant.id;
        option.textContent = product.title + ' — ' + variant.title + (variant.sku ? ' · ' + variant.sku : '');
        option.dataset.sku = variant.sku || '';
        selector.append(option);
      });
    });
  }
  async function load() {
    const results = await Promise.all([api('/api/revenue'), api('/api/unit-economics')]);
    render(results[0]);
    renderCosts(results[1].costs || []);
  }
  if (syncButton) syncButton.addEventListener('click', async () => {
    syncButton.disabled = true;
    try {
      const after = readCursor();
      say(after ? 'Reading the next 100 older Shopify orders…' : 'Reading the newest Shopify orders…');
      const result = await api('/api/revenue/sync', { method: 'POST', body: JSON.stringify({ after }) });
      saveCursor(result.has_more_orders ? result.next_cursor : null);
      await load();
      updateSyncLabel();
      const coverage = result.has_more_orders ? ' More historical orders remain; click again to continue.' : ' The available order history has been paged through.';
      say('Page complete: ' + result.inserted + ' inserted, ' + result.updated + ' updated, ' + result.skipped + ' skipped.' + coverage + ' Profit is still unverified.');
    } catch (error) { say(error.message, true); }
    finally { syncButton.disabled = false; }
  });
  const variantSelect = $('unitCostVariant');
  if (variantSelect) variantSelect.addEventListener('change', () => {
    const selected = variantSelect.options[variantSelect.selectedIndex];
    $('unitCostSku').value = selected?.dataset?.sku || '';
  });
  const costForm = $('unitCostForm');
  if (costForm) costForm.addEventListener('submit', async event => {
    event.preventDefault();
    const button = costForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const variantId = $('unitCostVariant').value;
      if (!variantId) throw new Error('Choose a Shopify variant.');
      const currencyCode = $('unitCostCurrency').value.trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currencyCode)) throw new Error('Enter a valid three-letter currency code.');
      const payload = {
        variantId,
        sku: $('unitCostSku').value.trim(),
        cogsLanded: Number($('unitCostCogs').value),
        shippingCost: Number($('unitCostShipping').value),
        packagingCost: Number($('unitCostPackaging').value),
        minMarginPct: Number($('unitCostMargin').value),
        currencyCode
      };
      const saved = await api('/api/unit-economics', { method: 'POST', body: JSON.stringify(payload) });
      await load();
      say(saved.message || 'Unit costs saved.');
    } catch (error) { say(error.message, true); }
    finally { button.disabled = false; }
  });
  const refresh = $('revenueRefresh'); if (refresh) refresh.addEventListener('click', () => load().catch(error => say(error.message, true)));
  updateSyncLabel();
  supabase.auth.onAuthStateChange((_event, session) => {
    if (session && session.access_token) {
      void load().catch(error => say(error.message, true));
      void loadVariants().catch(error => say(error.message, true));
    }
  });
  const sessionResult = await supabase.auth.getSession();
  if (sessionResult.data.session) {
    await load().catch(error => say(error.message, true));
    await loadVariants().catch(error => say('Could not load Shopify variants for cost entry: ' + error.message, true));
  }
})();