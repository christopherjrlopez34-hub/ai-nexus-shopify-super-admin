import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import path from "node:path";
import { analyzeStore, fleetAgents, fleetDecisionSchema } from "./fleet.js";

import { createHash, randomUUID } from "node:crypto";

const app = express();
const apiVersion = process.env.SHOPIFY_API_VERSION || "2026-10";
const supportedShopifyApiVersions = new Set(["2026-01", "2026-04", "2026-07", "2026-10"]);
if (!supportedShopifyApiVersions.has(apiVersion)) throw new Error(`SHOPIFY_API_VERSION ${apiVersion} is not supported for production. Use a currently supported stable version.`);
function requiredEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required Worker secret or variable: ${key}`);
  return value;
}
function getDb() {
  return createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
}
function getAuthClient() {
  return createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_ANON_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
}

type OwnerRequest = Request & { ownerId?: string };
const inventorySchema = z.object({
  inventoryItemId: z.string().min(1), locationId: z.string().min(1),
  compareQuantity: z.number().int().min(0), quantity: z.number().int().min(0).max(1_000_000),
});
const productSchema = z.object({
  productId: z.string().min(1),
  changes: z.object({ title: z.string().trim().min(1).max(255).optional(), vendor: z.string().trim().max(255).optional(), productType: z.string().trim().max(255).optional(), descriptionHtml: z.string().max(100_000).optional() }).refine(value => Object.keys(value).length > 0, "Provide at least one product field."),
});
const variantSchema = z.object({
  productId: z.string().min(1), variantId: z.string().min(1),
  changes: z.object({ price: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).optional(), compareAtPrice: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).nullable().optional(), sku: z.string().max(255).optional(), barcode: z.string().max(255).optional() }).refine(value => Object.keys(value).length > 0, "Provide at least one variant field."),
});
const decisionSchema = z.object({ decision: z.enum(["approved", "rejected"]) });
const unitEconomicsSchema = z.object({
  variantId: z.string().trim().min(1).max(255),
  sku: z.string().trim().max(255).optional(),
  cogsLanded: z.number().finite().min(0).max(1000000),
  shippingCost: z.number().finite().min(0).max(1000000),
  packagingCost: z.number().finite().min(0).max(1000000),
  minMarginPct: z.number().finite().min(0).max(100),
  currencyCode: z.string().trim().regex(/^[A-Z]{3}$/)
});

// Normalize CommonJS package call signatures for both the Cloudflare and Vercel TypeScript builders.
const helmetFactory = helmet as unknown as (options?: unknown) => RequestHandler;
const rateLimitFactory = rateLimit as unknown as (options?: unknown) => RequestHandler;
app.use(helmetFactory({ contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), "script-src": ["'self'", "https://cdn.jsdelivr.net"], "connect-src": ["'self'", "https://*.supabase.co"] } } }));
app.use(express.json({ limit: "100kb" }));
// Serve the existing dashboard assets on Vercel as well as local Node deployments.
// Cloudflare Workers continues to serve these files through its ASSETS binding.
app.use(express.static(path.resolve(process.cwd(), "public"), { index: "index.html", fallthrough: true, maxAge: "1h" }));
// Vercel runs behind its trusted platform proxy. Trust exactly the nearest proxy so
// express-rate-limit can derive client IPs from forwarded headers without trusting
// arbitrary client-supplied proxy chains. Cloudflare keeps its Worker-safe lazy path.
const isVercelRuntime = process.env.VERCEL === "1";
if (isVercelRuntime) app.set("trust proxy", 1);

// express-rate-limit must be constructed during app initialization on Vercel.
// Cloudflare Workers prohibit timer creation in global scope, so retain lazy creation there.
let apiRateLimiter: RequestHandler | undefined = isVercelRuntime
  ? rateLimitFactory({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false })
  : undefined;
app.use("/api/", (req, res, next) => {
  apiRateLimiter ??= rateLimitFactory({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false });
  return apiRateLimiter(req, res, next);
});

async function verifyOwner(req: OwnerRequest, res: Response, next: NextFunction) {
  try {
    const auth = req.header("authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Sign in required." });
    const { data, error } = await getAuthClient().auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: "Invalid session." });
    if (data.user.id !== requiredEnv("OWNER_USER_ID")) return res.status(403).json({ error: "Owner authorization required." });
    req.ownerId = data.user.id;
    next();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authentication failed.";
    return res.status(message.startsWith("Missing required Worker secret") ? 503 : 401).json({ error: message });
  }
}

function ownerId(req: OwnerRequest): string {
  if (!req.ownerId) throw new Error("Owner session missing.");
  return req.ownerId;
}

class ShopifyAccessRestrictedError extends Error {
  readonly statusCode = 423;
  constructor(message: string) { super(message); this.name = "ShopifyAccessRestrictedError"; }
}

async function shopify(query: string, variables: Record<string, unknown> = {}) {
  const domain = requiredEnv("SHOPIFY_STORE_DOMAIN").replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.myshopify\.com$/.test(domain)) throw new Error("SHOPIFY_STORE_DOMAIN must be a *.myshopify.com domain.");
  const response = await fetch(`https://${domain}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": requiredEnv("SHOPIFY_ADMIN_TOKEN") },
    body: JSON.stringify({ query, variables }),
  });
  // Consume the response stream once; calling json() and text() on one response fails.
  const raw = await response.text();
  let body: { data?: any; errors?: Array<{ message: string }> };
  try { body = JSON.parse(raw) as typeof body; }
  catch { throw new Error(`Shopify returned a non-JSON response (HTTP ${response.status}).`); }
  const messages = (body.errors || []).map(e => e.message);
  const diagnostic = [raw, ...messages].join(" ").toLowerCase();
  if (diagnostic.includes("shop is under review") ||
      ((response.status === 403 || response.status === 423) && diagnostic.includes("access denied"))) {
    throw new ShopifyAccessRestrictedError("Shopify has restricted Admin API access while this store is under review. The app will not retry or bypass this restriction. Store data will become available after Shopify restores access.");
  }
  if (!response.ok) throw new Error(`Shopify API returned HTTP ${response.status}: ${messages.join("; ") || "request rejected"}`);
  if (messages.length) throw new Error(messages.join("; "));
  if (!body.data) throw new Error("Shopify returned no GraphQL data.");
  return body.data;
}

function ensureNoUserErrors(payload: any) {
  const errors = payload?.userErrors || [];
  if (errors.length) throw new Error(errors.map((e: { field?: string[]; message: string }) => `${(e.field || []).join(".")}: ${e.message}`).join("; "));
  return payload;
}

function configuredShopDomain(): string {
  const configured = process.env.SHOPIFY_STORE_DOMAIN!;
  const withoutProtocol = configured.startsWith("https://") ? configured.slice(8)
    : configured.startsWith("http://") ? configured.slice(7) : configured;
  return withoutProtocol.replace(new RegExp("/+$"), "");
}

async function audit(owner: string, action: string, details: Record<string, unknown>, taskId?: string) {
  const { error } = await getDb().from("nexus_audit_logs").insert({
    task_id: taskId ?? null,
    shop_domain: configuredShopDomain(),
    actor: owner,
    event_type: action,
    mode: "LIVE",
    details
  });
  if (error) console.error("Nexus audit write failed:", error.message);
}

app.get("/api/config", (_req, res) => {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return res.status(503).json({ error: "Supabase public client configuration is missing on the Worker." });
  return res.json({ supabaseUrl, supabaseAnonKey });
});
app.get("/api/health", (_req, res) => {
  const requiredKeys = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OWNER_USER_ID", "SHOPIFY_STORE_DOMAIN", "SHOPIFY_ADMIN_TOKEN"];
  const missing = requiredKeys.filter(key => !process.env[key]);
  return res.status(missing.length ? 503 : 200).json({
    ok: missing.length === 0, service: "nexus-shopify-command-center", runtime: process.env.VERCEL === "1" ? "vercel-nodejs" : "cloudflare-workers",
    supabaseConfigured: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY),
    shopifyConfigured: Boolean(process.env.SHOPIFY_STORE_DOMAIN && process.env.SHOPIFY_ADMIN_TOKEN),
    ownerConfigured: Boolean(process.env.OWNER_USER_ID), safeMode: process.env.NEXUS_SAFE_MODE !== "false", liveShopifyActionsEnabled: process.env.LIVE_SHOPIFY_ACTIONS_ENABLED === "true", apiVersion, missing
  });
});

app.get("/api/shop-data", verifyOwner, async (_req: OwnerRequest, res) => {
  try {
    const data = await shopify(`query InventoryWorkspace {
      shop { name }
      locations(first: 50) { edges { node { id name isActive } } }
      products(first: 100, sortKey: TITLE) { edges { node {
        id title vendor productType descriptionHtml status
        variants(first: 100) { edges { node {
          id title sku barcode price compareAtPrice
          inventoryItem { id tracked inventoryLevels(first: 50) { edges { node { location { id name } quantities(names: ["available"]) { name quantity } } } } }
        } } }
      } } }
    }`);
    res.json(data);
  } catch (error) { const status = error instanceof ShopifyAccessRestrictedError ? error.statusCode : 502; res.status(status).json({ error: error instanceof Error ? error.message : "Shopify read failed.", code: error instanceof ShopifyAccessRestrictedError ? "SHOPIFY_ACCESS_RESTRICTED" : "SHOPIFY_READ_FAILED", storeAccess: error instanceof ShopifyAccessRestrictedError ? "restricted" : "unknown" }); }
});

// The department fleet performs read-only rule-based checks against live Shopify data.
// It never receives a Shopify mutation capability; owners still use the existing approval workflow for writes.
app.get("/api/fleet", verifyOwner, async (req: OwnerRequest, res) => {
  const owner = ownerId(req);
  const [runs, tasks] = await Promise.all([
    getDb().from("fleet_runs").select("id,status,task_count,summary,error_message,created_at,finished_at").eq("owner_id", owner).order("created_at", { ascending: false }).limit(10),
    getDb().from("fleet_tasks").select("id,run_id,department_id,agent_name,title,summary,severity,evidence,status,created_at,reviewed_at").eq("owner_id", owner).order("created_at", { ascending: false }).limit(100),
  ]);
  if (runs.error || tasks.error) return res.status(500).json({ error: "Could not load fleet data. Apply supabase/migration_agent_fleet.sql and try again." });
  res.json({ agents: fleetAgents, runs: runs.data ?? [], tasks: tasks.data ?? [] });
});

app.post("/api/fleet/run", verifyOwner, async (req: OwnerRequest, res) => {
  const owner = ownerId(req);
  const { data: run, error: runError } = await getDb().from("fleet_runs").insert({ owner_id: owner, status: "running" }).select("id").single();
  if (runError || !run) return res.status(500).json({ error: "Could not start fleet scan. Apply the fleet migration and try again." });
  try {
    const data = await shopify(`query FleetReadOnlyScan {
      products(first: 100, sortKey: TITLE) { edges { node {
        id title vendor productType descriptionHtml status
        variants(first: 100) { edges { node {
          id title sku price compareAtPrice
          inventoryItem { tracked unitCost { amount } inventoryLevels(first: 50) { edges { node { location { name } quantities(names: ["available"]) { name quantity } } } } }
        } } }
      } } }
    }`);
    const products = (data.products?.edges ?? []).map((edge: { node: unknown }) => edge.node);
    const findings = analyzeStore(products);
    const rows = findings.map(finding => ({ ...finding, run_id: run.id, owner_id: owner }));
    const { error: tasksError } = await getDb().from("fleet_tasks").insert(rows);
    if (tasksError) throw new Error("Could not save agent findings. Apply the fleet migration and try again.");
    const summary = { products_checked: products.length, departments_run: findings.length, findings: findings.filter(item => item.severity !== "info").length };
    const { error: updateError } = await getDb().from("fleet_runs").update({ status: "completed", task_count: findings.length, summary, finished_at: new Date().toISOString() }).eq("id", run.id).eq("owner_id", owner);
    if (updateError) throw new Error("Scan completed but its run summary could not be saved.");
    await audit(owner, "SHOPIFY_AGENT_FLEET_SCAN_COMPLETED", { run_id: run.id, ...summary });
    return res.json({ run_id: run.id, summary, tasks: findings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Fleet scan failed.";
    await getDb().from("fleet_runs").update({ status: "failed", error_message: message, finished_at: new Date().toISOString() }).eq("id", run.id).eq("owner_id", owner);
    await audit(owner, "SHOPIFY_AGENT_FLEET_SCAN_FAILED", { run_id: run.id, error: message });
    return res.status(502).json({ error: message, run_id: run.id });
  }
});

app.post("/api/fleet/tasks/:id/decide", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = fleetDecisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Decision must be reviewed or dismissed." });
  const owner = ownerId(req);
  const { data, error } = await getDb().from("fleet_tasks").update({ status: parsed.data.decision, reviewed_at: new Date().toISOString() }).eq("id", req.params.id).eq("owner_id", owner).eq("status", "awaiting_review").select("id,status").single();
  if (error || !data) return res.status(409).json({ error: "Task was already reviewed or was not found." });
  await audit(owner, "SHOPIFY_AGENT_TASK_" + parsed.data.decision.toUpperCase(), { task_id: data.id });
  res.json({ ok: true, task: data });
});

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

async function createApproval(owner: string, actionType: string, title: string, payload: Record<string, unknown>, res: Response) {
  const idempotencyKey = createHash("sha256").update(`${actionType}:${stableStringify(payload)}`).digest("hex");
  const shopDomain = configuredShopDomain();
  const taskPayload = { ...payload, approval_title: title };
  let task: { id: string; idempotency_key: string } | null = null;

  const { data: insertedTask, error: taskInsertError } = await getDb().from("nexus_tasks")
    .insert({
      shop_domain: shopDomain,
      department: "Operations",
      action_type: actionType,
      mode: "LIVE",
      status: "AWAITING_APPROVAL",
      requires_approval: true,
      idempotency_key: idempotencyKey,
      payload: taskPayload,
      owner_user_id: owner
    })
    .select("id,idempotency_key")
    .single();

  if (taskInsertError) {
    const { data: existingTask, error: lookupError } = await getDb().from("nexus_tasks")
      .select("id,idempotency_key")
      .eq("owner_user_id", owner)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (lookupError || !existingTask) {
      console.error("Nexus task creation failed:", taskInsertError.message);
      return res.status(500).json({ error: "Could not create the approval task in the existing Nexus queue." });
    }
    task = existingTask;
  } else {
    task = insertedTask;
  }

  const { data: existingApproval, error: approvalLookupError } = await getDb().from("nexus_approvals")
    .select("id,task_id,decision,proposed_diff,created_at")
    .eq("task_id", task.id)
    .maybeSingle();
  if (approvalLookupError) {
    await getDb().from("nexus_tasks").update({ status: "BLOCKED_REVIEW", last_error: "Approval lookup failed; inspect before retrying.", updated_at: new Date().toISOString() }).eq("id", task.id).eq("owner_user_id", owner);
    return res.status(500).json({ error: "Could not check the existing Nexus approval." });
  }
  if (existingApproval) {
    const diff = existingApproval.proposed_diff as Record<string, unknown>;
    return res.status(200).json({
      approval: {
        id: existingApproval.id, task_id: task.id, title: diff.title || title,
        action_type: diff.action_type || actionType, payload: diff.payload || payload,
        status: String(existingApproval.decision).toLowerCase(), created_at: existingApproval.created_at
      },
      deduplicated: true
    });
  }

  const proposedDiff = { action_type: actionType, title, payload };
  const { data: approval, error: approvalInsertError } = await getDb().from("nexus_approvals")
    .insert({
      task_id: task.id,
      shop_domain: shopDomain,
      decision: "PENDING",
      proposed_diff: proposedDiff
    })
    .select("id,task_id,decision,created_at")
    .single();

  if (approvalInsertError) {
    const { data: raced } = await getDb().from("nexus_approvals")
      .select("id,task_id,decision,created_at")
      .eq("task_id", task.id)
      .maybeSingle();
    if (raced) return res.status(200).json({
      approval: { id: raced.id, task_id: task.id, title, action_type: actionType, payload, status: String(raced.decision).toLowerCase(), created_at: raced.created_at },
      deduplicated: true
    });
    console.error("Nexus approval insert failed:", approvalInsertError.message);
    await getDb().from("nexus_tasks").update({ status: "BLOCKED_REVIEW", last_error: "Approval record creation failed; inspect before retrying.", updated_at: new Date().toISOString() }).eq("id", task.id).eq("owner_user_id", owner);
    return res.status(500).json({ error: "Task was saved, but its approval record could not be created. Inspect the Nexus task before retrying." });
  }

  await audit(owner, "SHOPIFY_CHANGE_QUEUED", { approval_id: approval.id, action_type: actionType, title }, task.id);
  return res.status(201).json({
    approval: { id: approval.id, task_id: task.id, title, action_type: actionType, payload, status: "pending", created_at: approval.created_at },
    deduplicated: false
  });
}
app.post("/api/approvals/webhooks", verifyOwner, async (req: OwnerRequest, res) => {
  return createApproval(ownerId(req), "WEBHOOKS_REGISTER", "Register Shopify order, refund, transaction, product and uninstall webhooks", { request_id: randomUUID() }, res);
});
app.post("/api/approvals/inventory", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = inventorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid inventory update." });
  const p = parsed.data;
  return createApproval(ownerId(req), "INVENTORY_SET", `Set available inventory to ${p.quantity} (was ${p.compareQuantity})`, p, res);
});
app.post("/api/approvals/product", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid product update." });
  return createApproval(ownerId(req), "PRODUCT_UPDATE", `Update product details: ${parsed.data.productId}`, parsed.data, res);
});
app.post("/api/approvals/variant", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = variantSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid variant update." });
  return createApproval(ownerId(req), "VARIANT_UPDATE", `Update variant details: ${parsed.data.variantId}`, parsed.data, res);
});

app.get("/api/approvals", verifyOwner, async (req: OwnerRequest, res) => {
  const { data: approvals, error } = await getDb().from("nexus_approvals")
    .select("id,task_id,decision,proposed_diff,reviewer_note,decided_by,decided_at,created_at")
    .eq("shop_domain", configuredShopDomain())
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return res.status(500).json({ error: "Could not load the existing Nexus approval queue." });
  const taskIds = (approvals ?? []).map(item => item.task_id);
  const { data: tasks, error: taskError } = taskIds.length
    ? await getDb().from("nexus_tasks").select("id,owner_user_id,status,last_error,quality_report,created_at").in("id", taskIds).eq("owner_user_id", ownerId(req))
    : { data: [], error: null };
  if (taskError) return res.status(500).json({ error: "Could not load approval task details." });
  const taskMap = new Map((tasks ?? []).map(task => [task.id, task]));
  const rows = (approvals ?? []).filter(item => taskMap.has(item.task_id)).map(item => {
    const diff = (item.proposed_diff || {}) as Record<string, any>;
    const task = taskMap.get(item.task_id);
    const taskStatus = task?.status;
    const status = taskStatus === "EXECUTING" ? "executing"
      : taskStatus === "SUCCEEDED" ? "approved"
      : taskStatus === "FAILED" ? "failed"
      : taskStatus === "BLOCKED_REVIEW" ? "rejected"
      : String(item.decision).toLowerCase();
    return {
      id: item.id, task_id: item.task_id,
      title: diff.title || diff.action_type || "Shopify change",
      action_type: diff.action_type || "SHOPIFY_CHANGE",
      payload: diff.payload || {},
      status, error_message: task?.last_error || null,
      execution_result: task?.quality_report || null,
      created_at: item.created_at, decided_at: item.decided_at
    };
  });
  res.json({ approvals: rows });
});

async function registerShopifyWebhooks() {
  const configuredUrl = process.env.SUPABASE_URL!;
  const callbackUrl = configuredUrl.replace(new RegExp("/+$"), "") + "/functions/v1/shopify-webhook";
  const topics = [
    "ORDERS_CREATE", "ORDERS_PAID", "ORDERS_UPDATED", "ORDERS_CANCELLED",
    "REFUNDS_CREATE", "ORDER_TRANSACTIONS_CREATE",
    "PRODUCTS_CREATE", "PRODUCTS_UPDATE", "APP_UNINSTALLED"
  ];
  const existingData = await shopify(`query ExistingWebhookSubscriptions {
    webhookSubscriptions(first: 100) { edges { node { id topic uri } } }
  }`);
  const existing = new Set<string>((existingData?.webhookSubscriptions?.edges ?? [])
    .map((edge: any) => String(edge?.node?.topic || "") + "|" + String(edge?.node?.uri || "")));
  const created: Array<{ topic: string; id: string }> = [];
  const alreadyPresent: string[] = [];
  const errors: Array<{ topic: string; message: string }> = [];
  for (const topic of topics) {
    if (existing.has(topic + "|" + callbackUrl)) {
      alreadyPresent.push(topic);
      continue;
    }
    try {
      const result = await shopify(`mutation CreateWebhookSubscription($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
          webhookSubscription { id topic uri }
          userErrors { field message }
        }
      }`, { topic, webhookSubscription: { uri: callbackUrl } });
      const payload = ensureNoUserErrors(result.webhookSubscriptionCreate);
      const subscription = payload.webhookSubscription;
      if (!subscription?.id) throw new Error("Shopify returned no webhook subscription ID.");
      created.push({ topic, id: subscription.id });
    } catch (error) {
      errors.push({ topic, message: error instanceof Error ? error.message : "Webhook registration failed." });
    }
  }
  return {
    callback_url: callbackUrl,
    created,
    already_present: alreadyPresent,
    errors,
    complete: errors.length === 0,
    event_delivery_still_needs_verification: true
  };
}

async function executeApproval(actionType: string, payload: any) {
  if (actionType === "WEBHOOKS_REGISTER") {
    return registerShopifyWebhooks();
  }
  if (actionType === "INVENTORY_SET") {
    const p = inventorySchema.parse(payload);
    const data = await shopify(`mutation SetAvailable($input: InventorySetQuantitiesInput!) {
      inventorySetQuantities(input: $input) { inventoryAdjustmentGroup { createdAt reason changes { name delta } } userErrors { field message } }
    }`, { input: { name: "available", reason: "correction", quantities: [{ inventoryItemId: p.inventoryItemId, locationId: p.locationId, quantity: p.quantity, compareQuantity: p.compareQuantity }] } });
    return ensureNoUserErrors(data.inventorySetQuantities);
  }
  if (actionType === "PRODUCT_UPDATE") {
    const p = productSchema.parse(payload);
    const data = await shopify(`mutation UpdateProduct($product: ProductUpdateInput!) {
      productUpdate(product: $product) { product { id title vendor productType } userErrors { field message } }
    }`, { product: { id: p.productId, ...p.changes } });
    return ensureNoUserErrors(data.productUpdate);
  }
  if (actionType === "VARIANT_UPDATE") {
    const p = variantSchema.parse(payload);
    const changes: Record<string, unknown> = { id: p.variantId };
    if (p.changes.price !== undefined) changes.price = p.changes.price;
    if (p.changes.compareAtPrice !== undefined) changes.compareAtPrice = p.changes.compareAtPrice;
    if (p.changes.barcode !== undefined) changes.barcode = p.changes.barcode;
    if (p.changes.sku !== undefined) changes.inventoryItem = { sku: p.changes.sku };
    const data = await shopify(`mutation UpdateVariant($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
      productVariantsBulkUpdate(productId: $productId, variants: $variants) { productVariants { id title sku barcode price compareAtPrice } userErrors { field message } }
    }`, { productId: p.productId, variants: [changes] });
    return ensureNoUserErrors(data.productVariantsBulkUpdate);
  }
  throw new Error("Unsupported approval action.");
}

app.post("/api/approvals/:id/decide", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = decisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Decision must be approved or rejected." });
  const owner = ownerId(req);
  const nextDecision = parsed.data.decision === "approved" ? "APPROVED" : "REJECTED";

  const { data: item, error: approvalReadError } = await getDb().from("nexus_approvals")
    .select("id,task_id,shop_domain,decision,proposed_diff")
    .eq("id", req.params.id)
    .eq("shop_domain", configuredShopDomain())
    .maybeSingle();
  if (approvalReadError) return res.status(500).json({ error: "Could not load the Nexus approval." });
  if (!item || item.decision !== "PENDING") return res.status(409).json({ error: "Approval is already processed or was not found." });

  const { data: task, error: taskReadError } = await getDb().from("nexus_tasks")
    .select("id,idempotency_key,action_type,owner_user_id,status,mode,quality_report")
    .eq("id", item.task_id)
    .eq("shop_domain", configuredShopDomain())
    .eq("owner_user_id", owner)
    .maybeSingle();
  if (taskReadError || !task) return res.status(404).json({ error: "The associated owner task was not found." });

  // Live Shopify mutations are disabled unless the owner explicitly enables both safety switches.
  // Simulated tasks may only be reviewed as AI drafts; they never reach Shopify mutation handlers.
  const requestedAction = String(((item.proposed_diff || {}) as Record<string, any>).action_type || task.action_type);
  if (nextDecision === "APPROVED" && requestedAction !== "AI_DRAFT_REVIEW" &&
      (task.mode !== "LIVE" || process.env.NEXUS_SAFE_MODE !== "false" || process.env.LIVE_SHOPIFY_ACTIONS_ENABLED !== "true")) {
    return res.status(423).json({ error: "Live Shopify actions are disabled. Keep NEXUS in safe mode until the owner explicitly enables live execution after verification.", code: "LIVE_ACTIONS_DISABLED" });
  }

  const diff = (item.proposed_diff || {}) as Record<string, any>;
  const actionType = String(diff.action_type || task.action_type);
  const payload = (diff.payload || {}) as Record<string, unknown>;
  const taskNextStatus = nextDecision === "APPROVED" ? "EXECUTING" : "BLOCKED_REVIEW";
  const taskError = nextDecision === "REJECTED" ? "Owner rejected this proposed Shopify change." : null;

  const { data: taskClaim, error: taskClaimError } = await getDb().from("nexus_tasks")
    .update({ status: taskNextStatus, last_error: taskError, updated_at: new Date().toISOString() })
    .eq("id", task.id)
    .eq("owner_user_id", owner)
    .eq("status", "AWAITING_APPROVAL")
    .select("id")
    .maybeSingle();
  if (taskClaimError || !taskClaim) return res.status(409).json({ error: "The task is no longer awaiting approval; no Shopify action was started." });

  const { data: decidedApproval, error: decisionError } = await getDb().from("nexus_approvals")
    .update({ decision: nextDecision, decided_at: new Date().toISOString(), decided_by: owner })
    .eq("id", item.id)
    .eq("shop_domain", configuredShopDomain())
    .eq("decision", "PENDING")
    .select("id")
    .maybeSingle();
  if (decisionError || !decidedApproval) {
    await getDb().from("nexus_tasks")
      .update({ status: "AWAITING_APPROVAL", last_error: null, updated_at: new Date().toISOString() })
      .eq("id", task.id).eq("owner_user_id", owner).eq("status", taskNextStatus);
    return res.status(409).json({ error: "The approval changed while this decision was being saved. The task was returned to the approval queue." });
  }

  if (actionType === "AI_DRAFT_REVIEW") {
    const reviewedAt = new Date().toISOString();
    const finalStatus = nextDecision === "APPROVED" ? "SUCCEEDED" : "BLOCKED_REVIEW";
    const reviewResult = {
      ...((task.quality_report || {}) as Record<string, unknown>),
      owner_review: {
        decision: nextDecision,
        decided_at: reviewedAt,
        decided_by: owner,
        external_actions_performed: false
      }
    };
    const { error: reviewTaskError } = await getDb().from("nexus_tasks")
      .update({
        status: finalStatus,
        quality_report: reviewResult,
        last_error: nextDecision === "REJECTED" ? "Owner rejected the AI draft; no external action was performed." : null,
        updated_at: reviewedAt
      })
      .eq("id", task.id).eq("owner_user_id", owner);
    const { error: reviewApprovalError } = await getDb().from("nexus_approvals")
      .update({
        execution_status: nextDecision === "APPROVED" ? "SUCCEEDED" : "BLOCKED",
        execution_result: reviewResult,
        executed_at: reviewedAt
      })
      .eq("id", item.id);
    if (task.mode === "SIMULATED") {
      const { error: reviewLedgerError } = await getDb().from("nexus_execution_ledger")
        .update({ outcome_status: finalStatus, result_summary: reviewResult, executed_at: reviewedAt })
        .eq("task_id", task.id).eq("mode", "SIMULATED");
      if (reviewLedgerError) console.error("AI draft review ledger update failed:", reviewLedgerError.message);
    }
    if (reviewTaskError || reviewApprovalError) {
      return res.status(500).json({ error: "The AI draft decision was recorded, but its review status could not be fully saved. Inspect the task before retrying." });
    }
    await audit(owner, nextDecision === "APPROVED" ? "AI_DRAFT_APPROVED" : "AI_DRAFT_REJECTED", {
      approval_id: item.id, action_type: actionType, external_actions_performed: false
    }, task.id);
    return res.json({
      ok: true,
      status: nextDecision === "APPROVED" ? "approved" : "rejected",
      external_actions_performed: false,
      message: "This decision reviews the AI draft only. No Shopify action was executed."
    });
  }

  if (nextDecision === "REJECTED") {
    await audit(owner, "SHOPIFY_CHANGE_REJECTED", { approval_id: item.id, action_type: actionType }, task.id);
    return res.json({ ok: true, status: "rejected" });
  }

  const { data: priorClaim, error: priorClaimError } = await getDb().from("nexus_execution_claims")
    .select("idempotency_key,claim_state")
    .eq("idempotency_key", task.idempotency_key)
    .maybeSingle();
  let executionClaimError: Error | null = priorClaimError ? new Error(priorClaimError.message) : null;
  if (!executionClaimError && !priorClaim) {
    const { error } = await getDb().from("nexus_execution_claims").insert({
      idempotency_key: task.idempotency_key,
      task_id: task.id,
      shop_domain: item.shop_domain,
      mode: "LIVE",
      claimed_by: owner,
      claim_state: "CLAIMED"
    });
    executionClaimError = error ? new Error(error.message) : null;
  } else if (!executionClaimError) {
    executionClaimError = new Error("A prior live execution claim exists and is not retryable.");
  }
  if (executionClaimError) {
    const message = "A live execution claim already exists or could not be recorded. No Shopify action was started.";
    await getDb().from("nexus_tasks").update({ status: "FAILED", last_error: message, updated_at: new Date().toISOString() }).eq("id", task.id).eq("owner_user_id", owner);
    await audit(owner, "SHOPIFY_CHANGE_BLOCKED_DUPLICATE_CLAIM", { approval_id: item.id, action_type: actionType }, task.id);
    return res.status(409).json({ error: message, status: "failed" });
  }

  try {
    const result = await executeApproval(actionType, payload);
    const completedAt = new Date().toISOString();
    const { error: taskUpdateError } = await getDb().from("nexus_tasks")
      .update({ status: "SUCCEEDED", quality_report: { execution_result: result, completed_at: completedAt, external_actions_performed: true }, last_error: null, updated_at: completedAt })
      .eq("id", task.id).eq("owner_user_id", owner);
    if (taskUpdateError) throw new Error("Shopify accepted the change, but the Nexus task result could not be saved. Check Shopify before retrying.");
    const { error: claimCompleteError } = await getDb().from("nexus_execution_claims")
      .update({ claim_state: "COMPLETED", resolved_at: completedAt })
      .eq("idempotency_key", task.idempotency_key).eq("task_id", task.id);
    if (claimCompleteError) console.error("Nexus execution claim completion failed:", claimCompleteError.message);
    const { error: ledgerError } = await getDb().from("nexus_execution_ledger").upsert({
      idempotency_key: task.idempotency_key, task_id: task.id, shop_domain: item.shop_domain,
      mode: "LIVE", outcome_status: "SUCCEEDED", result_summary: { action_type: actionType, result },
      executed_at: completedAt
    }, { onConflict: "idempotency_key" });
    if (ledgerError) console.error("Nexus execution ledger write failed:", ledgerError.message);
    await audit(owner, "SHOPIFY_CHANGE_APPROVED_AND_EXECUTED", { approval_id: item.id, action_type: actionType, result, ledger_saved: !ledgerError }, task.id);
    return res.json({ ok: true, status: "approved", result, ledger_saved: !ledgerError });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify update failed.";
    const failedAt = new Date().toISOString();
    if (error instanceof ShopifyAccessRestrictedError) {
      // The existing database constraint does not allow a RELEASED claim state.
      // Shopify explicitly denied this request, so remove only this still-claimed row
      // before returning the unchanged proposal to the owner's approval queue.
      const { data: releasedClaim, error: claimReleaseError } = await getDb().from("nexus_execution_claims")
        .delete()
        .eq("idempotency_key", task.idempotency_key)
        .eq("task_id", task.id)
        .eq("claim_state", "CLAIMED")
        .select("idempotency_key")
        .maybeSingle();
      if (claimReleaseError || !releasedClaim) {
        const blockedMessage = "Shopify denied access and the execution claim could not be safely released. Manual inspection is required before retrying.";
        await getDb().from("nexus_tasks")
          .update({ status: "FAILED", last_error: blockedMessage, updated_at: failedAt })
          .eq("id", task.id).eq("owner_user_id", owner);
        await getDb().from("nexus_approvals")
          .update({ execution_status: "BLOCKED", last_error: blockedMessage })
          .eq("id", item.id);
        await audit(owner, "SHOPIFY_CHANGE_RESTRICTED_CLAIM_RELEASE_FAILED", {
          approval_id: item.id, action_type: actionType, external_action_started: false
        }, task.id);
        return res.status(500).json({
          error: blockedMessage, code: "EXECUTION_CLAIM_RELEASE_FAILED", status: "blocked"
        });
      }
      const { error: approvalResetError } = await getDb().from("nexus_approvals")
        .update({ decision: "PENDING", decided_at: null, decided_by: null, execution_status: "WAITING_APPROVAL", last_error: message })
        .eq("id", item.id).eq("decision", "APPROVED");
      const { error: taskResetError } = await getDb().from("nexus_tasks")
        .update({ status: "AWAITING_APPROVAL", last_error: message, updated_at: failedAt })
        .eq("id", task.id).eq("owner_user_id", owner).eq("status", "EXECUTING");
      if (approvalResetError || taskResetError) {
        const resetMessage = "Shopify denied access, but the approval/task state could not be fully reset. Inspect before retrying.";
        await getDb().from("nexus_tasks")
          .update({ status: "FAILED", last_error: resetMessage, updated_at: failedAt })
          .eq("id", task.id).eq("owner_user_id", owner);
        await audit(owner, "SHOPIFY_CHANGE_RESTRICTED_STATE_RESET_FAILED", {
          approval_id: item.id, action_type: actionType, external_action_started: false
        }, task.id);
        return res.status(500).json({ error: resetMessage, code: "APPROVAL_RESET_FAILED", status: "blocked" });
      }
      await audit(owner, "SHOPIFY_CHANGE_REQUEUED_ACCESS_RESTRICTED", {
        approval_id: item.id, action_type: actionType, retryable: true, external_action_started: false
      }, task.id);
      return res.status(423).json({
        error: message, code: "SHOPIFY_ACCESS_RESTRICTED", status: "pending", retryable: true
      });
    }
    await getDb().from("nexus_execution_claims")
      .update({ claim_state: "UNKNOWN", resolved_at: failedAt })
      .eq("idempotency_key", task.idempotency_key).eq("task_id", task.id);
    await getDb().from("nexus_tasks").update({ status: "FAILED", last_error: message, updated_at: failedAt }).eq("id", task.id).eq("owner_user_id", owner);
    const { error: ledgerError } = await getDb().from("nexus_execution_ledger").upsert({
      idempotency_key: task.idempotency_key, task_id: task.id, shop_domain: item.shop_domain,
      mode: "LIVE", outcome_status: "FAILED", result_summary: { action_type: actionType, error: message },
      executed_at: failedAt
    }, { onConflict: "idempotency_key" });
    await audit(owner, "SHOPIFY_CHANGE_EXECUTION_FAILED", { approval_id: item.id, action_type: actionType, error: message, ledger_saved: !ledgerError }, task.id);
    const restricted = error instanceof ShopifyAccessRestrictedError;
    return res.status(restricted ? 423 : 502).json({
      error: message, code: restricted ? "SHOPIFY_ACCESS_RESTRICTED" : "SHOPIFY_WRITE_FAILED", status: "failed"
    });
  }
});

app.get("/api/unit-economics", verifyOwner, async (req: OwnerRequest, res) => {
  const { data, error } = await getDb().from("sku_unit_economics")
    .select("id,variant_id,sku,cogs_landed,shipping_cost,packaging_cost,min_margin_pct,lead_time_days,reorder_point,safety_stock,currency_code,is_simulated,updated_at")
    .eq("owner_user_id", ownerId(req))
    .eq("shop_domain", configuredShopDomain())
    .order("updated_at", { ascending: false });
  if (error) return res.status(500).json({ error: "Could not load saved unit economics." });
  res.json({ costs: data ?? [] });
});

app.post("/api/unit-economics", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = unitEconomicsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid unit cost data." });
  const p = parsed.data;
  const owner = ownerId(req);
  const record = {
    owner_user_id: owner,
    shop_domain: configuredShopDomain(),
    variant_id: p.variantId,
    sku: p.sku || null,
    cogs_landed: p.cogsLanded,
    shipping_cost: p.shippingCost,
    packaging_cost: p.packagingCost,
    min_margin_pct: p.minMarginPct,
    currency_code: p.currencyCode,
    is_simulated: false,
    updated_at: new Date().toISOString()
  };
  const { data, error } = await getDb().from("sku_unit_economics")
    .upsert(record, { onConflict: "owner_user_id,shop_domain,variant_id,is_simulated" })
    .select("id,variant_id,sku,cogs_landed,shipping_cost,packaging_cost,min_margin_pct,currency_code,is_simulated,updated_at")
    .single();
  if (error) return res.status(500).json({ error: "Could not save verified unit economics. Check the existing unique index and owner configuration." });
  await audit(owner, "SKU_UNIT_ECONOMICS_UPDATED", {
    variant_id: p.variantId, sku: p.sku || null, currency_code: p.currencyCode,
    cogs_landed: p.cogsLanded, shipping_cost: p.shippingCost,
    packaging_cost: p.packagingCost, min_margin_pct: p.minMarginPct,
    source: "owner_entered"
  });
  return res.status(200).json({ cost: data, message: "Owner-entered unit costs saved. These values are now marked as non-simulated inputs." });
});

function amountFromMoneySet(value: any): { amount: number; currency: string } | null {
  const money = value?.shopMoney;
  const amount = Number(money?.amount);
  const currency = typeof money?.currencyCode === "string" ? money.currencyCode : "";
  return Number.isFinite(amount) && currency ? { amount, currency } : null;
}

app.get("/api/revenue", verifyOwner, async (req: OwnerRequest, res) => {
  const { data, error } = await getDb().from("nexus_revenue_ledger")
    .select("source_type,is_verified,currency_code,gross_amount,fees_amount,net_amount,metadata,recorded_at")
    .eq("shop_domain", configuredShopDomain())
    .eq("source_type", "SHOPIFY_ORDER")
    .order("recorded_at", { ascending: false })
    .limit(5000);
  if (error) return res.status(500).json({ error: "Could not read the existing Nexus revenue ledger." });
  const verified = (data ?? []).filter(row => row.is_verified === true);
  const paidOrders = verified.filter(row => {
    const financialStatus = String((row.metadata as Record<string, any> | null)?.financial_status || "").toUpperCase();
    return ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(financialStatus);
  });
  const excludedNonPaidOrders = verified.length - paidOrders.length;
  const { data: costRows, error: costError } = await getDb().from("sku_unit_economics")
    .select("variant_id,cogs_landed,shipping_cost,packaging_cost,currency_code")
    .eq("owner_user_id", ownerId(req))
    .eq("shop_domain", configuredShopDomain())
    .eq("is_simulated", false);
  if (costError) return res.status(500).json({ error: "Could not load owner-entered unit costs." });
  const costMap = new Map((costRows ?? []).map(row => [row.variant_id, row]));
  let ordersWithCompleteCosts = 0;
  let ordersMissingCosts = 0;
  let ordersWithVerifiedFees = 0;
  let ordersMissingFees = 0;
  const totals = new Map<string, {
    orders: number; order_total: number; current_total: number; refunds: number; discounts: number;
    merchandise_sales: number; gross_profit: number; gross_profit_complete: boolean;
    contribution: number; contribution_complete: boolean;
  }>();
  const enrichedRecords = paidOrders.map(row => {
    const currency = String(row.currency_code || "USD").trim();
    const current = totals.get(currency) || {
      orders: 0, order_total: 0, current_total: 0, refunds: 0, discounts: 0,
      merchandise_sales: 0, gross_profit: 0, gross_profit_complete: true,
      contribution: 0, contribution_complete: true
    };
    const metadata = (row.metadata || {}) as Record<string, any>;
    current.orders += 1;
    current.order_total += Number(row.gross_amount || 0);
    current.current_total += Number(row.net_amount || 0);
    current.refunds += Number(metadata.refund_amount || 0);
    current.discounts += Number(metadata.discount_amount || 0);
    const lines = Array.isArray(metadata.line_items) ? metadata.line_items : [];
    const activeLines = lines.filter((line: any) => Number(line.current_quantity || 0) > 0);
    const hasRefundedOrRemovedUnits = lines.some((line: any) => Number(line.current_quantity || 0) !== Number(line.ordered_quantity || 0));
    const allCostsKnown = metadata.line_items_complete !== false && !hasRefundedOrRemovedUnits &&
      Number(metadata.refund_amount || 0) === 0 && activeLines.length > 0 && activeLines.every((line: any) => {
        const cost = line.variant_id ? costMap.get(line.variant_id) : null;
        return Boolean(cost && cost.currency_code === currency);
      });
    const merchandiseSales = activeLines.every((line: any) => Number.isFinite(Number(line.merchandise_revenue)))
      ? activeLines.reduce((sum: number, line: any) => sum + Number(line.merchandise_revenue || 0), 0) : null;
    let landedCogs = 0;
    let variableCosts = 0;
    if (allCostsKnown) {
      for (const line of activeLines) {
        const cost = costMap.get(line.variant_id)!;
        const quantity = Number(line.current_quantity || 0);
        landedCogs += Number(cost.cogs_landed || 0) * quantity;
        variableCosts += (Number(cost.cogs_landed || 0) + Number(cost.shipping_cost || 0) + Number(cost.packaging_cost || 0)) * quantity;
      }
      ordersWithCompleteCosts += 1;
    } else {
      ordersMissingCosts += 1;
      current.gross_profit_complete = false;
      current.contribution_complete = false;
    }
    if (metadata.fees_verified === true) ordersWithVerifiedFees += 1;
    else { ordersMissingFees += 1; current.contribution_complete = false; }
    if (merchandiseSales !== null) {
      current.merchandise_sales += merchandiseSales;
      if (allCostsKnown) current.gross_profit += merchandiseSales - landedCogs;
      else current.gross_profit_complete = false;
      if (allCostsKnown && metadata.fees_verified === true) {
        current.contribution += merchandiseSales - variableCosts - Number(row.fees_amount || 0);
      } else current.contribution_complete = false;
    } else {
      current.gross_profit_complete = false;
      current.contribution_complete = false;
    }
    totals.set(currency, current);
    return {
      ...row,
      metadata: { ...metadata, cogs_verified: allCostsKnown, merchandise_sales: merchandiseSales },
      profit_breakdown: {
        gross_profit: allCostsKnown && merchandiseSales !== null ? merchandiseSales - landedCogs : null,
        contribution_after_variable_costs: allCostsKnown && metadata.fees_verified === true && merchandiseSales !== null
          ? merchandiseSales - variableCosts - Number(row.fees_amount || 0) : null,
        payment_fees_verified: metadata.fees_verified === true
      }
    };
  });
  const currencySummaries = Array.from(totals.entries()).map(([currency, values]) => ({
    currency, ...values,
    gross_profit: values.gross_profit_complete ? values.gross_profit : null,
    contribution_after_variable_costs: values.contribution_complete ? values.contribution : null
  }));
  res.json({
    source: "paid Shopify order records with verified Shopify source data",
    order_count: paidOrders.length,
    verified_order_count: verified.length,
    excluded_non_paid_orders: excludedNonPaidOrders,
    currencies: currencySummaries,
    gross_profit_status: ordersMissingCosts === 0 && paidOrders.length > 0 ? "COSTS_COMPLETE" : "INCOMPLETE",
    contribution_status: ordersMissingCosts === 0 && ordersMissingFees === 0 && paidOrders.length > 0 ? "COSTS_AND_FEES_COMPLETE" : "INCOMPLETE",
    net_profit_status: "NOT_CALCULATED",
    profit_reason: "Net profit is not calculated because overhead, marketing spend, subscriptions, taxes payable, and other operating expenses are not fully reconciled. Orders with refunds, returned/removed units, incomplete line-item pages, or non-Shopify-Payments fee data are excluded from contribution calculations until reconciled.",
    fees_verified: paidOrders.length > 0 && ordersMissingFees === 0,
    cogs_verified: paidOrders.length > 0 && ordersMissingCosts === 0,
    orders_with_complete_costs: ordersWithCompleteCosts,
    orders_missing_costs: ordersMissingCosts,
    orders_with_verified_fees: ordersWithVerifiedFees,
    orders_missing_fees: ordersMissingFees,
    saved_unit_cost_records: costRows?.length ?? 0,
    records: enrichedRecords
  });
});

app.post("/api/revenue/sync", verifyOwner, async (req: OwnerRequest, res) => {
  try {
    const after = req.body?.after;
    if (after !== undefined && after !== null && (typeof after !== "string" || after.length > 1024)) {
      return res.status(400).json({ error: "Invalid Shopify order cursor." });
    }
    const data = await shopify(`query RevenueReconciliation($after: String) {
      orders(first: 100, after: $after, sortKey: CREATED_AT, reverse: true) {
        pageInfo { hasNextPage endCursor }
        edges { node {
          id name createdAt processedAt currencyCode displayFinancialStatus
          totalPriceSet { shopMoney { amount currencyCode } }
          currentTotalPriceSet { shopMoney { amount currencyCode } }
          totalRefundedSet { shopMoney { amount currencyCode } }
          totalDiscountsSet { shopMoney { amount currencyCode } }
          transactions { kind status gateway fees { amount { amount currencyCode } } }
          lineItems(first: 100) { pageInfo { hasNextPage } edges { node {
            quantity currentQuantity priceAfterAllDiscountsBeforeTaxesSet { shopMoney { amount currencyCode } }
            variant { id sku }
          } } }
        } }
      }
    }`, { after: after || null });
    const orders = data?.orders?.edges ?? [];
    const pageInfo = data?.orders?.pageInfo ?? { hasNextPage: false, endCursor: null };
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    for (const edge of orders) {
      const order = edge?.node;
      const gross = amountFromMoneySet(order?.totalPriceSet);
      const current = amountFromMoneySet(order?.currentTotalPriceSet);
      const refunds = amountFromMoneySet(order?.totalRefundedSet);
      const discounts = amountFromMoneySet(order?.totalDiscountsSet);
      const successfulTransactions = (order?.transactions ?? []).filter((transaction: any) => transaction?.status === "SUCCESS");
      const chargeTransactions = successfulTransactions.filter((transaction: any) => ["SALE", "CAPTURE"].includes(transaction?.kind));
      const hasRefundTransaction = successfulTransactions.some((transaction: any) => transaction?.kind === "REFUND");
      const feesVerified = chargeTransactions.length > 0 && !hasRefundTransaction && chargeTransactions.every((transaction: any) =>
        transaction?.gateway === "shopify_payments" && Array.isArray(transaction?.fees) && transaction.fees.length > 0
      );
      const feeEntries = chargeTransactions.flatMap((transaction: any) => transaction.fees ?? []);
      const feeAmounts = feeEntries.map((fee: any) => ({
        amount: Number(fee?.amount?.amount),
        currency: fee?.amount?.currencyCode
      }));
      const feeCurrencyValid = feeAmounts.every((fee: any) => Number.isFinite(fee.amount) && fee.currency === gross?.currency);
      const verifiedFees = feesVerified && feeCurrencyValid ? feeAmounts.reduce((sum: number, fee: any) => sum + fee.amount, 0) : null;
      if (!order?.id || !gross || !current || gross.currency !== current.currency) {
        skipped += 1;
        continue;
      }
      const currency = gross.currency;
      const metadata = {
        order_name: String(order.name || ""),
        processed_at: order.processedAt || null,
        financial_status: order.displayFinancialStatus || "UNKNOWN",
        refund_amount: refunds?.amount ?? null,
        discount_amount: discounts?.amount ?? null,
        line_items_complete: order.lineItems?.pageInfo?.hasNextPage !== true,
        line_items: (order.lineItems?.edges ?? []).map((line: any) => {
          const item = line?.node;
          const itemRevenue = amountFromMoneySet(item?.priceAfterAllDiscountsBeforeTaxesSet);
          return {
            variant_id: item?.variant?.id || null,
            sku: item?.variant?.sku || null,
            ordered_quantity: Number(item?.quantity || 0),
            current_quantity: Number(item?.currentQuantity || 0),
            merchandise_revenue: itemRevenue?.amount ?? null,
            currency_code: itemRevenue?.currency || null
          };
        }),
        fees_verified: Boolean(verifiedFees !== null),
        fee_gateway: successfulTransactions.map((transaction: any) => transaction.gateway).filter(Boolean),
        verified_transaction_fees: verifiedFees,
        cogs_verified: false,
        profit_calculation: "WITHHELD_PENDING_COST_AND_FEE_RECONCILIATION",
        source: "Shopify Admin GraphQL",
        synced_at: new Date().toISOString()
      };
      const record = {
        shop_domain: configuredShopDomain(),
        source_type: "SHOPIFY_ORDER",
        is_verified: true,
        external_ref: String(order.id),
        currency_code: currency,
        gross_amount: gross.amount,
        fees_amount: verifiedFees ?? 0,
        net_amount: current.amount,
        metadata,
        recorded_at: order.processedAt || order.createdAt || new Date().toISOString()
      };
      const { data: existing, error: lookupError } = await getDb().from("nexus_revenue_ledger")
        .select("id")
        .eq("shop_domain", configuredShopDomain())
        .eq("source_type", "SHOPIFY_ORDER")
        .eq("external_ref", String(order.id))
        .maybeSingle();
      if (lookupError) throw new Error("Could not check for a previously reconciled Shopify order.");
      if (existing) {
        const { error: updateError } = await getDb().from("nexus_revenue_ledger").update(record).eq("id", existing.id);
        if (updateError) throw new Error("Could not update a Shopify order in the Nexus revenue ledger.");
        updated += 1;
      } else {
        const { error: insertError } = await getDb().from("nexus_revenue_ledger").insert(record);
        if (insertError) throw new Error("Could not save a Shopify order to the Nexus revenue ledger.");
        inserted += 1;
      }
    }
    await audit(ownerId(req), "SHOPIFY_REVENUE_SYNC_COMPLETED", {
      orders_received: orders.length, inserted, updated, skipped,
      has_more_orders: pageInfo.hasNextPage === true,
      fees_verified: false, cogs_verified: false, profit_calculated: false
    });
    return res.json({
      ok: true, source: "Shopify Admin GraphQL", orders_received: orders.length,
      inserted, updated, skipped, page_limit: 100,
      has_more_orders: pageInfo.hasNextPage === true,
      next_cursor: pageInfo.hasNextPage === true ? pageInfo.endCursor : null,
      profit_status: "INCOMPLETE",
      message: "Verified Shopify order totals were reconciled. Payment fees and landed costs remain unverified, so profit is not calculated."
    });
  } catch (error) {
    const restricted = error instanceof ShopifyAccessRestrictedError;
    return res.status(restricted ? 423 : 502).json({
      error: error instanceof Error ? error.message : "Shopify revenue sync failed.",
      code: restricted ? "SHOPIFY_ACCESS_RESTRICTED" : "SHOPIFY_REVENUE_SYNC_FAILED"
    });
  }
});

export { app };
export default app;
