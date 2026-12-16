'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const panel = $('readinessPanel');
  if (!panel) return;
  const title = $('readinessTitle');
  const summary = $('readinessSummary');
  const details = $('readinessDetails');
  const badge = $('readinessBadge');
  const connection = $('connectionState');
  const setState = (state, label) => {
    badge.dataset.state = state;
    badge.textContent = label;
    connection.dataset.state = state;
    connection.textContent = state === 'ready' ? 'Backend ready' : state === 'blocked' ? 'Setup required' : 'Checking backend';
    const dot = document.createElement('i');
    connection.prepend(dot);
  };
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    const health = await response.json();
    const missing = Array.isArray(health.missing) ? health.missing : [];
    const safeMode = health.safeMode !== false || health.liveShopifyActionsEnabled !== true;
    if (!response.ok || missing.length) {
      setState('blocked', 'SETUP REQUIRED');
      title.textContent = 'Backend configuration is incomplete';
      summary.textContent = 'Owner sign-in is paused until the required server configuration is present.';
      details.replaceChildren();
      const p = document.createElement('p');
      p.textContent = 'Add these variables to the backend project as encrypted server-side environment variables. Never put their values in browser code or chat.';
      details.append(p);
      if (missing.length) {
        const list = document.createElement('ul');
        list.className = 'readiness-list';
        missing.forEach(key => { const li = document.createElement('li'); li.textContent = key; list.append(li); });
        details.append(list);
      } else {
        const p2 = document.createElement('p');
        p2.textContent = 'The health endpoint returned an error. Check the backend deployment logs.';
        details.append(p2);
      }
      const login = $('login');
      if (login) login.classList.add('hidden');
      return;
    }
    setState('ready', 'BACKEND READY');
    title.textContent = 'NEXUS backend is configured';
    summary.textContent = 'Sign in with the Supabase owner account to load authenticated store data.';
    details.textContent = safeMode
      ? 'Safe mode is active. AI drafts can be reviewed; live Shopify changes remain locked.'
      : 'Backend is configured. Confirm owner permissions and approval controls before any live operations.';
  } catch (error) {
    setState('blocked', 'HEALTH CHECK FAILED');
    title.textContent = 'Could not verify backend readiness';
    summary.textContent = 'The dashboard will not assume Shopify or Supabase is connected.';
    details.textContent = error instanceof Error ? error.message : 'Health check failed.';
    const login = $('login');
    if (login) login.classList.add('hidden');
  }
})();