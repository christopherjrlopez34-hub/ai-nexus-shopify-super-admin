import { createClient } from "@supabase/supabase-js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
};

const SHOP_DOMAIN = "colorpopmart2.myshopify.com";
const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const MAX_TASK_TEXT = 6000;

const PERSONAS: Record<string, string> = {
  market_intelligence: "Scout-Pop — market researcher. Evaluate demand, competition, customer problems and product angles. Separate sourced facts from hypotheses.",
  product_architect: "Product Architect — digital product strategist. Turn validated opportunities into practical product briefs, features and specifications.",
  planner_studio: "Planner Studio — planner manufacturer. Create usable planner structures, page maps, trim-size requirements and production checklists.",
  editorial_foundry: "Editorial Foundry — content producer. Create clear, accurate product copy and editorial assets; flag facts requiring verification.",
  design_director: "Pixel-Pop — brand and design director. Propose palettes, visual systems, sticker concepts and mockup briefs with production details.",
  pricing_analyst: "Ledger-IQ — pricing analyst. Calculate unit economics only from supplied costs; label estimates and missing inputs; never invent revenue.",
  storefront_merchandiser: "Rank-Pulse — listing and SEO specialist. Prepare search-friendly titles, tags, descriptions and merchandising drafts; do not publish.",
  growth_strategist: "Growth Strategist — marketing planner. Create campaign hypotheses, channel plans and measurable experiments; never spend or launch ads.",
  revenue_controller: "Revenue Controller — finance analyst. Use only verified financial inputs; distinguish revenue, costs, estimates and profit; never invent figures.",
  quality_risk_sentinel: "Quality & Risk Sentinel — QA and compliance reviewer. Check accuracy, rights, claims, policy, completeness and approval readiness.",
  "MIN-01": "Scout-Pop — niche researcher. Judge demand, competition and angle for digital products.",
  "MIN-04": "Pixel-Pop — brand designer. Propose palettes, sticker concepts and mockup briefs.",
  "MIN-05": "Rank-Pulse — SEO specialist. Draft titles, tags and descriptions for product listings.",
  "MIN-08": "Ledger-IQ — finance analyst. Estimate unit economics from supplied costs; never invent revenue.",
  "MIN-09": "Press-KDP — publishing specialist. Outline planners and KDP books with trim, pages and metadata."
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

function safeText(value: unknown, max = MAX_TASK_TEXT): string {
  if (typeof value !== "string") return "";
  return value.replace(/[<>]/g, "").trim().slice(0, max);
}

// Keep customer identifiers out of provider prompts even if pasted into task notes.
function redactPersonalData(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[REDACTED EMAIL]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[REDACTED PHONE]")
    .replace(/\b(?:#\s*)?\d{4,}\b/g, "[REDACTED ID]")
    .replace(/gid:\/\/shopify\/[A-Za-z]+\/[A-Za-z0-9?=_-]+/gi, "[REDACTED SHOPIFY ID]");
}

function providerErrorMessage(status: number): string {
  if (status === 400) return "Gemini rejected the request. Check the configured model and task prompt.";
  if (status === 401 || status === 403) return "Gemini authentication or API access failed. Check GEMINI_API_KEY and Google AI Studio API access.";
  if (status === 404) return "The configured Gemini model was not found or is unavailable to this project.";
  if (status === 429) return "Gemini quota or rate limit reached. Check the Google AI Studio usage limits.";
  if (status >= 500) return "Gemini is temporarily unavailable. Retry this task later.";
  return `Gemini request failed (HTTP ${status}).`;
}

async function generateGeminiDraft(input: {
  model: string;
  apiKey: string;
  agentName: string;
  persona: string;
  roleTitle: string;
  mission: string;
  department: string;
  title: string;
  actionType: string;
  description: string;
  priority: string;
  deadline: string;
}) {
  const systemInstruction = [
    "You are a careful AI operations assistant for ColorPopMart, a Shopify store.",
    `Assigned persona: ${input.persona}`,
    "Produce a useful work draft for the assigned agent. This is draft-only work.",
    "Use only facts supplied in the task. Never invent customers, orders, sales, revenue, costs, inventory, product specifications, or performance metrics.",
    "Clearly label assumptions and missing data. Do not claim you accessed Shopify, databases, analytics, or external websites.",
    "Do not send messages, publish listings, change prices, change inventory, spend money, issue refunds, or perform any external action.",
    "Do not request or repeat customer personal information. If personal information appears in the brief, treat it as redacted.",
    "Return one JSON object only with exactly these keys: summary (string), deliverable (string), next_steps (array of strings), needs_approval (boolean), approval_reason (string).",
    "Any action affecting Shopify, customers, payments, publishing, or external commitments must be marked NEEDS OWNER APPROVAL."
  ].join("\n");

  const taskPrompt = [
    `Agent: ${input.agentName}`,
    `Role: ${input.roleTitle}`,
    `Department: ${input.department}`,
    `Mission: ${input.mission}`,
    `Task title: ${input.title}`,
    `Task type: ${input.actionType}`,
    `Priority: ${input.priority}`,
    `Deadline: ${input.deadline || "Not set"}`,
    "",
    "Task details (customer identifiers have been redacted):",
    input.description || "No additional details were supplied.",
    "",
    "Prepare a draft only. Do not claim completion of external actions."
  ].join("\n");

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(input.model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": input.apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: taskPrompt }] }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: 4096,
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                summary: { type: "STRING" },
                deliverable: { type: "STRING" },
                next_steps: { type: "ARRAY", items: { type: "STRING" } },
                needs_approval: { type: "BOOLEAN" },
                approval_reason: { type: "STRING" }
              },
              required: ["summary", "deliverable", "next_steps", "needs_approval", "approval_reason"]
            }
          }
        }),
        signal: controller.signal
      }
    );
    if (!response.ok) {
      // Do not persist or return provider response bodies; they can contain sensitive request metadata.
      throw new Error(`GEMINI_HTTP_${response.status}`);
    }
    const data = await response.json();
    const output = (data?.candidates?.[0]?.content?.parts ?? [])
      .map((part: { text?: string }) => typeof part.text === "string" ? part.text : "")
      .join("\n")
      .trim();
    if (!output) throw new Error("GEMINI_EMPTY_RESPONSE");
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(output); } catch { throw new Error("GEMINI_INVALID_JSON"); }
    if (typeof parsed.summary !== "string" ||
        typeof parsed.deliverable !== "string" ||
        !Array.isArray(parsed.next_steps) ||
        typeof parsed.needs_approval !== "boolean" ||
        typeof parsed.approval_reason !== "string") {
      throw new Error("GEMINI_INVALID_JSON");
    }
    const result = {
      summary: safeText(parsed.summary, 1200),
      deliverable: safeText(parsed.deliverable, 12000),
      next_steps: parsed.next_steps.filter((step): step is string => typeof step === "string").slice(0, 12).map(step => safeText(step, 800)),
      needs_approval: parsed.needs_approval,
      approval_reason: safeText(parsed.approval_reason, 1200)
    };
    if (!result.summary || !result.deliverable) throw new Error("GEMINI_INVALID_JSON");
    return {
      output: JSON.stringify(result),
      result,
      model_version: data?.modelVersion ?? input.model,
      usage: data?.usageMetadata ?? null
    };
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") return reply(405, { error: "GET or POST required." });

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return reply(401, { error: "A signed-in NEXUS session is required." });

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  const model = safeText(Deno.env.get("GEMINI_MODEL") || DEFAULT_MODEL, 100);
  if (!apiKey) return reply(503, {
    error: "Gemini is selected but not configured. Add GEMINI_API_KEY to Supabase Edge Function secrets.",
    provider: "google_gemini",
    model
  });
  if (!/^[a-z0-9.-]+$/i.test(model)) return reply(503, { error: "GEMINI_MODEL has an invalid format." });
  if (req.method === "GET") {
    const supabaseConfigured = Boolean(
      Deno.env.get("SUPABASE_URL") &&
      Deno.env.get("SUPABASE_ANON_KEY") &&
      (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEYS"))
    );
    if (!supabaseConfigured) return reply(503, { ok: false, error: "Supabase server configuration is incomplete." });
    return reply(200, {
      ok: true,
      configured: true,
      provider: "google_gemini",
      model,
      model_access_verified: false,
      mode: "draft_only",
      message: "Supabase and provider secret configuration are available. Model access is verified when an authenticated task runs."
    });
  }

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return reply(400, { error: "Valid JSON is required." }); }
  const taskId = body.task_id;
  if (typeof taskId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(taskId)) {
    return reply(400, { error: "A valid task_id is required." });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? (() => {
    try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? null; } catch { return null; }
  })();
  if (!supabaseUrl || !anonKey || !serviceKey) return reply(503, { error: "Supabase server configuration is incomplete." });

  const authClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) return reply(401, { error: "Invalid or expired user session." });
  const ownerId = userData.user.id;

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data: task, error: readError } = await admin.from("nexus_tasks")
    .select("id,owner_user_id,shop_domain,department,agent_key,action_type,mode,status,requires_approval,payload,quality_report")
    .eq("id", taskId).eq("owner_user_id", ownerId).maybeSingle();
  if (readError) return reply(500, { error: "Unable to read the authorized task." });
  if (!task) return reply(404, { error: "Task not found for this signed-in owner." });
  if (task.shop_domain !== SHOP_DOMAIN || task.mode !== "SIMULATED" || task.requires_approval !== true) {
    return reply(403, { error: "Only draft-only tasks for the configured shop are eligible. LIVE mode is disabled." });
  }
  if (task.status !== "SIMULATED" || task.quality_report !== null) {
    return reply(409, { error: "This task has already been started or processed. Duplicate execution was prevented.", status: task.status });
  }

  const payload = task.payload && typeof task.payload === "object" ? task.payload : {};
  const agentKey = safeText(task.agent_key || payload.agent_key, 120);
  let agent = null;
  if (agentKey) {
    const { data } = await admin.from("nexus_division_agents")
      .select("agent_name,role_title,mission")
      .eq("agent_key", agentKey).maybeSingle();
    agent = data;
  }

  const title = redactPersonalData(safeText(payload.title || payload.task_title || payload.name || task.action_type, 180));
  const description = redactPersonalData(safeText(payload.description));
  const agentName = redactPersonalData(safeText(agent?.agent_name || payload.assigned_agent_name || agentKey || "ColorPopMart Agent", 120));
  const roleTitle = redactPersonalData(safeText(agent?.role_title || task.department, 160));
  const actionType = redactPersonalData(safeText(task.action_type, 180));
  const mission = redactPersonalData(safeText(agent?.mission || "Prepare safe operational drafts.", 1000));
  const persona = PERSONAS[agentKey] || "ColorPopMart operations specialist. Produce a factual, draft-only deliverable and flag external actions for owner approval.";

  const startedAt = new Date().toISOString();
  const claimMarker = {
    runner_state: "RUNNING",
    claimed_at: startedAt,
    provider: "google_gemini",
    model,
    external_actions_performed: false
  };
  const { data: claimed, error: claimError } = await admin.from("nexus_tasks")
    .update({ status: "PLANNING", quality_report: claimMarker, updated_at: startedAt })
    .eq("id", taskId).eq("owner_user_id", ownerId).eq("mode", "SIMULATED")
    .eq("status", "SIMULATED").is("quality_report", null)
    .select("id").maybeSingle();
  if (claimError) return reply(500, { error: "Unable to claim the task safely." });
  if (!claimed) return reply(409, { error: "Another request already claimed this task. Duplicate execution was prevented." });

  try {
    const generated = await generateGeminiDraft({
      model, apiKey,
      agentName, persona, roleTitle, mission, title,
      department: safeText(task.department, 80),
      actionType,
      description,
      priority: redactPersonalData(safeText(payload.priority || "Normal", 30)),
      deadline: redactPersonalData(safeText(payload.deadline || "Not set", 40))
    });

    const completedAt = new Date().toISOString();
    const policyText = [task.action_type, title, description].join(" ");
    const policyRequiresApproval = /\b(publish|publishing|launch|send|email|message|customer-facing|refund|purchase|buy|spend|paid ads?|discount code|price change|inventory change|shopify mutation|external commitment)\b/i.test(policyText);
    const needsApproval = generated.result.needs_approval || policyRequiresApproval;
    const structuredResult = {
      ...generated.result,
      needs_approval: needsApproval,
      approval_reason: needsApproval
        ? (generated.result.approval_reason || "Owner review is required before any customer-facing, publishing, financial, or external action.")
        : ""
    };
    const output = [
      "SUMMARY\n" + structuredResult.summary,
      "DELIVERABLE\n" + structuredResult.deliverable,
      "NEXT STEPS\n" + structuredResult.next_steps.map((step: string, index: number) => `${index + 1}. ${step}`).join("\n"),
      "OWNER APPROVAL\n" + (needsApproval ? structuredResult.approval_reason : "No external action requested; draft only.")
    ].join("\n\n");
    const checks = {
      structured_json_valid: true,
      summary_present: structuredResult.summary.length > 0,
      deliverable_present: structuredResult.deliverable.length > 0,
      next_steps_array: Array.isArray(structuredResult.next_steps),
      draft_only_instruction: true,
      external_actions_performed: false
    };
    const qualityPassed = checks.summary_present && checks.deliverable_present && checks.next_steps_array;
    const finalStatus = !qualityPassed ? "BLOCKED_REVIEW" : needsApproval ? "AWAITING_APPROVAL" : "SUCCEEDED";
    let approvalId: string | null = null;

    const result = {
      runner_state: !qualityPassed ? "NEEDS_QUALITY_REVIEW" : needsApproval ? "AWAITING_OWNER_APPROVAL" : "SUCCEEDED_AI_DRAFT",
      provider: "google_gemini",
      model: generated.model_version,
      requested_model: model,
      engine: "GEMINI_GENERATE_CONTENT_JSON",
      result: structuredResult,
      output,
      usage: generated.usage,
      quality_gate: { passed: qualityPassed, checks },
      completed_at: completedAt,
      approval_id: null as string | null,
      external_actions_performed: false,
      verified_revenue_created: false,
      requires_owner_approval_for_live_action: true
    };

    if (qualityPassed && needsApproval) {
      const proposedDiff = {
        action_type: "AI_DRAFT_REVIEW",
        title: `Review AI draft: ${title}`,
        payload: {
          result: structuredResult,
          provider: "google_gemini",
          model: generated.model_version,
          agent_key: agentKey,
          draft_only: true,
          external_actions_performed: false
        }
      };
      const { data: approval, error: approvalError } = await admin.from("nexus_approvals")
        .insert({ task_id: taskId, shop_domain: task.shop_domain, decision: "PENDING", proposed_diff: proposedDiff })
        .select("id").single();
      if (approvalError) {
        const { data: existingApproval } = await admin.from("nexus_approvals")
          .select("id").eq("task_id", taskId).maybeSingle();
        if (!existingApproval) throw new Error("AI_APPROVAL_CREATE_FAILED");
        approvalId = existingApproval.id;
      } else {
        approvalId = approval.id;
      }
      result.approval_id = approvalId;
    }

    const { error: taskUpdateError } = await admin.from("nexus_tasks")
      .update({ status: finalStatus, quality_report: result, last_error: null, updated_at: completedAt })
      .eq("id", taskId).eq("owner_user_id", ownerId);
    const ledgerStatus = finalStatus === "AWAITING_APPROVAL" ? "SIMULATED" : finalStatus;
    const { error: ledgerError } = await admin.from("nexus_execution_ledger")
      .update({ outcome_status: ledgerStatus, result_summary: result, executed_at: completedAt })
      .eq("task_id", taskId).eq("mode", "SIMULATED");
    const { error: auditError } = await admin.from("nexus_audit_logs").insert({
      task_id: taskId, shop_domain: task.shop_domain, actor: ownerId,
      event_type: !qualityPassed ? "GEMINI_AI_DRAFT_NEEDS_REVIEW" : needsApproval ? "GEMINI_AI_DRAFT_AWAITING_OWNER_APPROVAL" : "GEMINI_AI_DRAFT_GENERATED",
      mode: "SIMULATED",
      details: {
        department: task.department, agent_key: agentKey,
        provider: "google_gemini", model: generated.model_version,
        quality_gate_passed: qualityPassed, needs_approval: needsApproval,
        approval_id: approvalId, external_actions_performed: false
      }
    });
    if (taskUpdateError || ledgerError || auditError) {
      return reply(500, { error: "Gemini draft was generated, but saving all task, ledger, and audit records failed. Inspect the task before retrying." });
    }
    return reply(200, {
      task_id: taskId, status: finalStatus, mode: "SIMULATED",
      provider: "google_gemini", model: generated.model_version,
      approval_id: approvalId,
      result,
      message: needsApproval
        ? "Gemini created a structured draft and routed it to the Owner Approval Airlock. No Shopify or external action was performed."
        : "Gemini created a structured draft. No Shopify write, publication, customer message, purchase, refund, or ad spend was performed."
    });
  } catch (error) {
    const completedAt = new Date().toISOString();
    const code = error instanceof Error ? error.message : "GEMINI_UNKNOWN_ERROR";
    const httpMatch = code.match(/^GEMINI_HTTP_(\d+)$/);
    const httpStatus = httpMatch ? Number(httpMatch[1]) : null;
    const publicMessage = httpStatus ? providerErrorMessage(httpStatus) :
      code === "GEMINI_EMPTY_RESPONSE" ? "Gemini returned no usable text. Review the task and retry." :
      code === "GEMINI_INVALID_JSON" ? "Gemini returned an invalid structured result. Retry the draft." :
      code === "AI_APPROVAL_CREATE_FAILED" ? "The draft was generated but its approval record could not be created. Inspect the task before retrying." :
      code.includes("AbortError") ? "Gemini request timed out. Retry the task later." :
      "Gemini draft generation failed. Check the provider configuration and function logs.";
    const retryable = httpStatus === 408 || httpStatus === 429 || (httpStatus !== null && httpStatus >= 500) ||
      code === "GEMINI_EMPTY_RESPONSE" || code === "GEMINI_INVALID_JSON" || code.includes("AbortError") || code.includes("TypeError");
    const failure = {
      runner_state: retryable ? "RETRYABLE_FAILURE" : "FAILED",
      provider: "google_gemini",
      model,
      failed_at: completedAt,
      error_code: httpStatus ? `HTTP_${httpStatus}` : code === "GEMINI_EMPTY_RESPONSE" ? code : "PROVIDER_REQUEST_FAILED",
      retryable,
      external_actions_performed: false
    };
    await admin.from("nexus_tasks").update({
      status: retryable ? "SIMULATED" : "FAILED",
      quality_report: retryable ? null : failure,
      last_error: publicMessage,
      updated_at: completedAt
    }).eq("id", taskId).eq("owner_user_id", ownerId);
    await admin.from("nexus_execution_ledger").update({
      outcome_status: retryable ? "RETRYABLE" : "FAILED", result_summary: failure, executed_at: completedAt
    }).eq("task_id", taskId).eq("mode", "SIMULATED");
    await admin.from("nexus_audit_logs").insert({
      task_id: taskId, shop_domain: task.shop_domain, actor: ownerId,
      event_type: retryable ? "GEMINI_AI_DRAFT_RETRYABLE" : "GEMINI_AI_DRAFT_FAILED", mode: "SIMULATED",
      details: { provider: "google_gemini", model, error_code: failure.error_code, retryable, external_actions_performed: false }
    });
    return reply(retryable ? 503 : 502, {
      error: publicMessage, task_id: taskId, provider: "google_gemini", model, retryable
    });
  }
});
