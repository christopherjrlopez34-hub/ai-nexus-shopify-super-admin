import { createClient } from "@supabase/supabase-js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json",
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: cors });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") {
    return reply(405, { error: "Method not allowed" });
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return reply(401, { error: "A signed-in Supabase user session is required." });

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return reply(503, { error: "Supabase function environment is not configured." });

  const supabase = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !userData.user) return reply(401, { error: "Invalid or expired user session." });

  if (req.method === "GET") {
    const { data, error } = await supabase
      .from("nexus_tasks")
      .select("id,shop_domain,department,agent_key,action_type,mode,status,requires_approval,payload,quality_report,external_id,last_error,created_at,updated_at")
      .eq("shop_domain", "colorpopmart2.myshopify.com")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) return reply(400, { error: "Unable to load authorized NEXUS tasks." });
    const { data: agents, error: agentsError } = await supabase
      .from("nexus_division_agents")
      .select("agent_key,agent_name,role_title,department,mission,is_active,sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    if (agentsError) return reply(400, { error: "Unable to load Division 001 agents." });
    return reply(200, {
      tasks: data ?? [],
      agents: agents ?? [],
      safe_mode: true,
      ai_provider: {
        name: "google_gemini",
        model: Deno.env.get("GEMINI_MODEL") || "gemini-3.5-flash-lite",
        configured: Boolean(Deno.env.get("GEMINI_API_KEY")),
        execution_mode: "draft_only"
      }
    });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Request body must be valid JSON." });
  }

  const department = body.department;
  const actionType = body.action_type;
  const payload = body.payload ?? {};
  const idempotencyKey = body.idempotency_key ?? null;

  const allowedDepartments = [
    "Sales", "Deals", "Marketing", "Customer Service",
    "Operations", "Back Office", "Intelligence",
  ];
  if (typeof department !== "string" || !allowedDepartments.includes(department)) {
    return reply(400, { error: "Choose one valid NEXUS department." });
  }
  if (typeof actionType !== "string" || actionType.trim().length < 1 || actionType.length > 120) {
    return reply(400, { error: "action_type must be a non-empty string of at most 120 characters." });
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload) ||
      new TextEncoder().encode(JSON.stringify(payload)).length > 16000) {
    return reply(400, { error: "payload must be a JSON object no larger than 16 KB." });
  }
  if (idempotencyKey !== null &&
      (typeof idempotencyKey !== "string" || idempotencyKey.length > 200)) {
    return reply(400, { error: "idempotency_key must be a string of at most 200 characters." });
  }

  // This endpoint intentionally accepts no LIVE mode or Shopify mutation request.
  const { data: taskId, error } = await supabase.rpc("nexus_create_simulated_task", {
    p_department: department,
    p_action_type: actionType,
    p_payload: payload,
    p_idempotency_key: idempotencyKey,
  });
  if (error || !taskId) {
    return reply(400, { error: "NEXUS could not create the safe-mode task. Check your account access and idempotency key." });
  }

  return reply(201, {
    task_id: taskId,
    mode: "SIMULATED",
    status: "SIMULATED",
    requires_approval: true,
    shop_domain: "colorpopmart2.myshopify.com",
    message: "Task saved. No Shopify mutation, publishing, customer message, purchase, refund, or ad spend was performed.",
  });
});
