'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const status = $('status');
  const configResponse = await fetch('/api/config');
  if (!configResponse.ok) return;
  const config = await configResponse.json();
  const supabase = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  let agents = [];
  let tasks = [];
  let active = false;
  let pendingIdempotencyKey = null;

  const departmentForAgent = {
    market_intelligence: 'Intelligence',
    product_architect: 'Operations',
    planner_studio: 'Operations',
    editorial_foundry: 'Customer Service',
    design_director: 'Marketing',
    pricing_analyst: 'Back Office',
    storefront_merchandiser: 'Sales',
    growth_strategist: 'Marketing',
    revenue_controller: 'Back Office',
    quality_risk_sentinel: 'Operations'
  };

  function say(message, error = false) {
    if (!status) return;
    status.textContent = message;
    status.className = `status${error ? ' error' : ''}`;
  }

  async function edge(name, method = 'GET', body) {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in to access the agent workspace.');
    const response = await fetch(`${config.supabaseUrl}/functions/v1/${name}`, {
      method,
      headers: {
        apikey: config.supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
        'Content-Type': 'application/json'
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Agent service returned ${response.status}.`);
    return data;
  }

  function renderAgents() {
    const host = $('agentGrid');
    if (!host) return;
    host.replaceChildren();
    agents.forEach(agent => {
      const card = document.createElement('article');
      card.className = 'agent-card';
      const top = document.createElement('div');
      top.className = 'agent-top';
      const state = document.createElement('span');
      state.className = 'agent-state';
      state.textContent = agent.is_active ? 'REGISTERED · SAFE MODE' : 'INACTIVE';
      top.append(state);
      const title = document.createElement('h3');
      title.textContent = agent.agent_name;
      const role = document.createElement('div');
      role.className = 'agent-role';
      role.textContent = agent.role_title;
      const department = document.createElement('div');
      department.className = 'agent-role';
      department.textContent = agent.department;
      const mission = document.createElement('p');
      mission.textContent = agent.mission;
      card.append(top, title, role, department, mission);
      host.append(card);
    });
    const selector = $('taskAgent');
    if (selector) {
      const current = selector.value;
      selector.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = 'Choose an existing agent';
      selector.append(placeholder);
      agents.filter(a => a.is_active).forEach(agent => {
        const option = document.createElement('option');
        option.value = agent.agent_key;
        option.textContent = `${agent.agent_name} — ${agent.department}`;
        selector.append(option);
      });
      if (agents.some(a => a.agent_key === current && a.is_active)) selector.value = current;
    }
  }

  function renderTasks() {
    const host = $('taskQueue');
    if (!host) return;
    host.replaceChildren();
    const sorted = [...tasks].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    if (!sorted.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No persisted tasks for ColorPopMart yet.';
      host.append(empty);
      return;
    }
    sorted.forEach(task => {
      const card = document.createElement('article');
      card.className = 'approval-card';
      const head = document.createElement('div');
      head.className = 'approval-head';
      const titleWrap = document.createElement('div');
      const title = document.createElement('h3');
      title.textContent = task.action_type;
      const meta = document.createElement('div');
      meta.className = 'approval-meta';
      const payload = task.payload || {};
      const taskAgentKey = task.agent_key || payload.agent_key;
      const agent = agents.find(a => a.agent_key === taskAgentKey);
      const agentName = agent?.agent_name || payload.assigned_agent_name || 'Unassigned';
      meta.textContent = `${task.department} · ${agentName} · ${task.mode} · ${task.status} · ${new Date(task.created_at).toLocaleString()}`;
      titleWrap.append(title, meta);
      const badge = document.createElement('span');
      badge.className = 'status-chip';
      badge.textContent = task.status;
      head.append(titleWrap, badge);
      card.append(head);

      const description = document.createElement('p');
      description.className = 'agent-result';
      description.textContent = payload.description || 'No task description supplied.';
      card.append(description);

      const facts = document.createElement('div');
      facts.className = 'approval-meta';
      const completion = task.quality_report?.quality_gate?.passed ? 100 : Number(payload.completion_percentage || 0);
      facts.textContent = `Priority: ${payload.priority || 'Normal'} · Deadline: ${payload.deadline || 'Not set'} · Supervisor: ${payload.supervisor || 'Boss AI'} · Completion: ${completion}%`;
      card.append(facts);

      if (task.last_error) {
        const error = document.createElement('p');
        error.className = 'form-error';
        error.textContent = task.last_error;
        card.append(error);
      }

      const report = task.quality_report;
      if (report?.result || report?.output) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = report.result ? 'Open saved structured AI deliverable' : 'Open saved safe-mode draft';
        const pre = document.createElement('pre');
        pre.className = 'approval-payload';
        pre.textContent = report.result
          ? [
              "SUMMARY\n" + report.result.summary,
              "DELIVERABLE\n" + report.result.deliverable,
              "NEXT STEPS\n" + (report.result.next_steps || []).map((step, index) => `${index + 1}. ${step}`).join("\n"),
              report.result.needs_approval ? "OWNER APPROVAL REQUIRED\n" + report.result.approval_reason : "OWNER APPROVAL\nNo external action requested."
            ].join("\n\n")
          : report.output;
        details.append(summary, pre);
        card.append(details);
        const note = document.createElement('p');
        note.className = 'agent-result';
        note.textContent = task.quality_report?.provider === 'google_gemini'
          ? `Gemini AI draft · ${task.quality_report.model || 'configured model'}. Draft only; no Shopify action was performed. Quality gate: ${task.quality_report.quality_gate?.passed ? 'passed' : 'needs review'}.`
          : 'Template-generated draft. This is not an AI-model response and does not represent live Shopify execution.';
        card.append(note);
      } else if (task.status === 'SIMULATED') {
        const actions = document.createElement('div');
        actions.className = 'approval-actions';
        const run = document.createElement('button');
        run.type = 'button';
        run.className = 'button secondary';
        run.textContent = 'Run minion · Generate AI draft';
        run.addEventListener('click', async () => {
          run.disabled = true;
          try {
            say('Generating and saving a safe Gemini draft…');
            const runResult = await edge('nexus-run-simulated-task', 'POST', { task_id: task.id });
            await load();
            window.dispatchEvent(new Event('nexus:approvals-updated'));
            say(runResult.status === 'AWAITING_APPROVAL'
              ? 'Structured AI draft saved and routed to the Owner Approval Airlock. No Shopify write or external action was performed.'
              : 'Structured Gemini AI draft saved. No Shopify write or external action was performed.');
          } catch (error) {
            run.disabled = false;
            say(error.message, true);
          }
        });
        actions.append(run);
        card.append(actions);
      }
      host.append(card);
    });
  }

  async function load() {
    const data = await edge('nexus-safe-queue', 'GET');
    agents = data.agents || [];
    tasks = data.tasks || [];
    const orbitalAgents = $('orbitalAgentCount');
    const orbitalTasks = $('orbitalTaskCount');
    if (orbitalAgents) orbitalAgents.textContent = `${agents.filter(agent => agent.is_active).length} active / ${agents.length} registered`;
    if (orbitalTasks) orbitalTasks.textContent = `${tasks.length} persisted task${tasks.length === 1 ? '' : 's'}`;
    const provider = data.ai_provider || {};
    let aiHealth = null;
    try { aiHealth = await edge('nexus-run-simulated-task', 'GET'); }
    catch (healthError) { aiHealth = { ok: false, error: healthError.message }; }
    const providerStatus = $('aiProviderStatus');
    const providerDetail = $('aiProviderDetail');
    const providerNotice = $('aiProviderNotice');
    if (providerStatus) providerStatus.textContent = aiHealth?.ok ? 'ENDPOINT READY' : provider.configured ? 'KEY SET' : 'KEY REQUIRED';
    if (providerDetail) providerDetail.textContent = aiHealth?.ok
      ? `${aiHealth.model || provider.model || 'Gemini model'} · authenticated endpoint ready; model test runs with first task`
      : aiHealth?.error || 'Add GEMINI_API_KEY to Supabase Edge Function secrets';
    if (providerNotice) providerNotice.textContent = aiHealth?.ok
      ? `Gemini ${aiHealth.model || provider.model || ''} endpoint is reachable. Structured task output is saved to Supabase; customer-facing or external actions enter the Owner Approval Airlock. A successful GET does not prove model access; the first POST task verifies that.`
      : `Gemini endpoint check failed: ${aiHealth?.error || 'AI provider not configured'}. Tasks can still be saved; AI draft generation remains unavailable until the server-side provider is configured.`;
    renderAgents();
    renderTasks();
    const agentCount = $('agentCount');
    const taskCount = $('taskCount');
    const simulatedCount = $('simulatedCount');
    if (agentCount) agentCount.textContent = String(agents.filter(a => a.is_active).length);
    if (taskCount) taskCount.textContent = String(tasks.length);
    if (simulatedCount) simulatedCount.textContent = String(tasks.filter(t => t.mode === 'SIMULATED').length);
  }

  const form = $('taskCreateForm');
  if (form) form.addEventListener('submit', async event => {
    event.preventDefault();
    const agentKey = $('taskAgent').value;
    const agent = agents.find(a => a.agent_key === agentKey);
    if (!agent) return say('Choose an active registered agent.', true);
    const action = $('taskAction').value.trim();
    const description = $('taskDescription').value.trim();
    if (!action || !description) return say('Enter a task title and description.', true);
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      say('Saving task to the existing Supabase queue…');
      pendingIdempotencyKey ||= `colorpopmart:${agentKey}:${crypto.randomUUID()}`;
      const result = await edge('nexus-safe-queue', 'POST', {
        department: departmentForAgent[agentKey] || 'Operations',
        action_type: action,
        idempotency_key: pendingIdempotencyKey,
        payload: {
          agent_key: agentKey,
          assigned_agent_name: agent.agent_name,
          description,
          priority: $('taskPriority').value,
          deadline: $('taskDeadline').value || null,
          supervisor: 'Boss AI',
          completion_percentage: 0
        }
      });
      pendingIdempotencyKey = null;
      form.reset();
      await load();
      say(`Task ${result.task_id} saved in safe mode. It has not changed Shopify.`);
    } catch (error) {
      say(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  const refresh = $('autopilotRefresh');
  if (refresh) refresh.addEventListener('click', async () => {
    try { await load(); say('Agent registry and persisted task queue refreshed.'); }
    catch (error) { say(error.message, true); }
  });

  async function activate() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token) { active = false; return; }
    if (active) return;
    active = true;
    try { await load(); }
    catch (error) { say(error.message, true); }
  }

  supabase.auth.onAuthStateChange((_event, session) => {
    if (session?.access_token) { active = false; void activate(); }
    else { active = false; }
  });
  await activate();
})();
