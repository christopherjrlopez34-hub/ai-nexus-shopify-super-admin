'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const configResponse = await fetch('/api/config');
  if (!configResponse.ok) return;
  const config = await configResponse.json();
  const supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  const status = $('revenueStatus');
  const syncButton = $('revenueSync');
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
    $('revenueProfit').textContent = 'NOT VERIFIED';
    $('revenueWarning').textContent = data.profit_reason || 'Profit is withheld until all required cost and fee inputs are verified.';
    const totals = data.currencies || [];
    $('revenueGross').textContent = totals.length === 1 ? money(totals[0].order_total, totals[0].currency) : (totals.length ? 'Multiple currencies' : '—');
    $('revenueCurrent').textContent = totals.length === 1 ? money(totals[0].current_total, totals[0].currency) : (totals.length ? 'Multiple currencies' : '—');
    (data.records || []).forEach(row => {
      const tr = document.createElement('tr'); const meta = row.metadata || {};
      const values = [meta.order_name || row.external_ref || 'Shopify order', new Date(row.recorded_at).toLocaleString(), money(row.gross_amount, row.currency_code), money(row.net_amount, row.currency_code), meta.refund_amount == null ? 'Not supplied' : money(meta.refund_amount, row.currency_code), 'Fees / COGS unverified'];
      values.forEach(value => { const td = document.createElement('td'); td.textContent = value; tr.append(td); }); host.append(tr);
    });
    if (!host.children.length) { const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty'; td.textContent = 'No verified Shopify order records have been reconciled yet.'; tr.append(td); host.append(tr); }
    say('Showing ' + (data.order_count || 0) + ' verified Shopify order records. Profit remains withheld.');
  }
  async function load() { render(await api('/api/revenue')); }
  if (syncButton) syncButton.addEventListener('click', async () => {
    syncButton.disabled = true;
    try { say('Reading Shopify order records and reconciling the Nexus ledger…'); const result = await api('/api/revenue/sync', { method: 'POST', body: '{}' }); await load(); say('Sync complete: ' + result.inserted + ' inserted, ' + result.updated + ' updated, ' + result.skipped + ' skipped. Profit is still unverified.'); }
    catch (error) { say(error.message, true); } finally { syncButton.disabled = false; }
  });
  const refresh = $('revenueRefresh'); if (refresh) refresh.addEventListener('click', () => load().catch(error => say(error.message, true)));
  supabase.auth.onAuthStateChange((_event, session) => { if (session && session.access_token) void load().catch(error => say(error.message, true)); });
  const sessionResult = await supabase.auth.getSession(); if (sessionResult.data.session) await load().catch(error => say(error.message, true));
})();