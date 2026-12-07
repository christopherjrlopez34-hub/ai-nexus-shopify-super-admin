import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import path from "node:path";
import { analyzeStore, fleetAgents, fleetDecisionSchema } from "./fleet.js";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OWNER_USER_ID", "SHOPIFY_STORE_DOMAIN", "SHOPIFY_ADMIN_TOKEN"] as const;
for (const key of required) if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);

const app = express();
const port = Number(process.env.PORT || 8787);
const apiVersion = process.env.SHOPIFY_API_VERSION || "2025-01";
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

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

app.use(helmet({ contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), "script-src": ["'self'", "https://cdn.jsdelivr.net"], "connect-src": ["'self'", "https://*.supabase.co"] } } }));
app.use(express.json({ limit: "100kb" }));
app.use("/api/", rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-8", legacyHeaders: false }));
app.use(express.static(path.join(process.cwd(), "public")));

async function verifyOwner(req: OwnerRequest, res: Response, next: NextFunction) {
  try {
    const auth = req.header("authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return res.status(401).json({ error: "Sign in required." });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: "Invalid session." });
    if (data.user.id !== process.env.OWNER_USER_ID) return res.status(403).json({ error: "Owner authorization required." });
    req.ownerId = data.user.id;
    next();
  } catch { return res.status(401).json({ error: "Authentication failed." }); }
}

function ownerId(req: OwnerRequest): string {
  if (!req.ownerId) throw new Error("Owner session missing.");
  return req.ownerId;
}

async function shopify(query: string, variables: Record<string, unknown> = {}) {
  const domain = process.env.SHOPIFY_STORE_DOMAIN!.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.myshopify\.com$/.test(domain)) throw new Error("SHOPIFY_STORE_DOMAIN must be a *.myshopify.com domain.");
  const response = await fetch(`https://${domain}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.SHOPIFY_ADMIN_TOKEN! },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json() as { data?: any; errors?: Array<{ message: string }> };
  if (!response.ok) throw new Error(`Shopify API returned HTTP ${response.status}.`);
  if (body.errors?.length) throw new Error(body.errors.map(e => e.message).join("; "));
  if (!body.data) throw new Error("Shopify returned no data.");
  return body.data;
}

function ensureNoUserErrors(payload: any) {
  const errors = payload?.userErrors || [];
  if (errors.length) throw new Error(errors.map((e: { field?: string[]; message: string }) => `${(e.field || []).join(".")}: ${e.message}`).join("; "));
  return payload;
}

async function audit(owner: string, action: string, details: Record<string, unknown>) {
  const { error } = await db.from("audit_log").insert({ owner_id: owner, actor: "OWNER", action, details });
  if (error) console.error("Audit write failed:", error.message);
}

app.get("/api/config", (_req, res) => res.json({ supabaseUrl: process.env.SUPABASE_URL, supabaseAnonKey: process.env.SUPABASE_ANON_KEY }));
app.get("/api/health", (_req, res) => res.json({ ok: true, shopDomainConfigured: Boolean(process.env.SHOPIFY_STORE_DOMAIN), apiVersion }));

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
  } catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : "Shopify read failed." }); }
});

// The department fleet performs read-only rule-based checks against live Shopify data.
// It never receives a Shopify mutation capability; owners still use the existing approval workflow for writes.
app.get("/api/fleet", verifyOwner, async (req: OwnerRequest, res) => {
  const owner = ownerId(req);
  const [runs, tasks] = await Promise.all([
    db.from("fleet_runs").select("id,status,task_count,summary,error_message,created_at,finished_at").eq("owner_id", owner).order("created_at", { ascending: false }).limit(10),
    db.from("fleet_tasks").select("id,run_id,department_id,agent_name,title,summary,severity,evidence,status,created_at,reviewed_at").eq("owner_id", owner).order("created_at", { ascending: false }).limit(100),
  ]);
  if (runs.error || tasks.error) return res.status(500).json({ error: "Could not load fleet data. Apply supabase/migration_agent_fleet.sql and try again." });
  res.json({ agents: fleetAgents, runs: runs.data ?? [], tasks: tasks.data ?? [] });
});

app.post("/api/fleet/run", verifyOwner, async (req: OwnerRequest, res) => {
  const owner = ownerId(req);
  const { data: run, error: runError } = await db.from("fleet_runs").insert({ owner_id: owner, status: "running" }).select("id").single();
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
    const { error: tasksError } = await db.from("fleet_tasks").insert(rows);
    if (tasksError) throw new Error("Could not save agent findings. Apply the fleet migration and try again.");
    const summary = { products_checked: products.length, departments_run: findings.length, findings: findings.filter(item => item.severity !== "info").length };
    const { error: updateError } = await db.from("fleet_runs").update({ status: "completed", task_count: findings.length, summary, finished_at: new Date().toISOString() }).eq("id", run.id).eq("owner_id", owner);
    if (updateError) throw new Error("Scan completed but its run summary could not be saved.");
    await audit(owner, "SHOPIFY_AGENT_FLEET_SCAN_COMPLETED", { run_id: run.id, ...summary });
    return res.json({ run_id: run.id, summary, tasks: findings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Fleet scan failed.";
    await db.from("fleet_runs").update({ status: "failed", error_message: message, finished_at: new Date().toISOString() }).eq("id", run.id).eq("owner_id", owner);
    await audit(owner, "SHOPIFY_AGENT_FLEET_SCAN_FAILED", { run_id: run.id, error: message });
    return res.status(502).json({ error: message, run_id: run.id });
  }
});

app.post("/api/fleet/tasks/:id/decide", verifyOwner, async (req: OwnerRequest, res) => {
  const parsed = fleetDecisionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Decision must be reviewed or dismissed." });
  const owner = ownerId(req);
  const { data, error } = await db.from("fleet_tasks").update({ status: parsed.data.decision, reviewed_at: new Date().toISOString() }).eq("id", req.params.id).eq("owner_id", owner).eq("status", "awaiting_review").select("id,status").single();
  if (error || !data) return res.status(409).json({ error: "Task was already reviewed or was not found." });
  await audit(owner, "SHOPIFY_AGENT_TASK_" + parsed.data.decision.toUpperCase(), { task_id: data.id });
  res.json({ ok: true, task: data });
});

async function createApproval(owner: string, actionType: string, title: string, payload: Record<string, unknown>, res: Response) {
  const { data, error } = await db.from("approval_requests").insert({ owner_id: owner, action_type: actionType, title, payload, status: "pending" }).select("id,title,action_type,payload,status,created_at").single();
  if (error || !data) return res.status(500).json({ error: "Could not queue approval. Apply the migration and check server configuration." });
  await audit(owner, "SHOPIFY_CHANGE_QUEUED", { approval_id: data.id, action_type: actionType, title });
  return res.status(201).json({ approval: data });
}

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
  const { data, error } = await db.from("approval_requests").select("id,title,action_type,payload,status,execution_result,error_message,created_at,decided_at").eq("owner_id", ownerId(req)).order("created_at", { ascending: false }).limit(100);
  if (error) return res.status(500).json({ error: "Could not load approval queue." });
  res.json({ approvals: data ?? [] });
});

async function executeApproval(actionType: string, payload: any) {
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
  const { data: item, error } = await db.from("approval_requests").update({ status: parsed.data.decision === "approved" ? "executing" : "rejected", decided_at: new Date().toISOString(), decided_by: owner }).eq("id", req.params.id).eq("owner_id", owner).eq("status", "pending").select("*").single();
  if (error || !item) return res.status(409).json({ error: "Approval is already processed or was not found." });
  if (parsed.data.decision === "rejected") {
    await audit(owner, "SHOPIFY_CHANGE_REJECTED", { approval_id: item.id, action_type: item.action_type });
    return res.json({ ok: true, status: "rejected" });
  }
  try {
    const result = await executeApproval(item.action_type, item.payload);
    const { error: updateError } = await db.from("approval_requests").update({ status: "approved", execution_result: result }).eq("id", item.id).eq("owner_id", owner);
    if (updateError) throw new Error("Shopify accepted the change, but saving its result failed. Check Shopify before retrying.");
    await audit(owner, "SHOPIFY_CHANGE_APPROVED_AND_EXECUTED", { approval_id: item.id, action_type: item.action_type, result });
    return res.json({ ok: true, status: "approved", result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Shopify update failed.";
    await db.from("approval_requests").update({ status: "failed", error_message: message }).eq("id", item.id).eq("owner_id", owner);
    await audit(owner, "SHOPIFY_CHANGE_EXECUTION_FAILED", { approval_id: item.id, action_type: item.action_type, error: message });
    return res.status(502).json({ error: message, status: "failed" });
  }
});

app.listen(port, () => console.log(`NEXUS Shopify operations app listening on http://localhost:${port}`));
