import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import path from "node:path";
import { createHash } from "node:crypto";

const required = ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY", "OWNER_USER_ID", "SHOPIFY_STORE_DOMAIN", "SHOPIFY_ADMIN_TOKEN"] as const;
for (const key of required) if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);

const app = express();
const port = Number(process.env.PORT || 8787);
const apiVersion = process.env.SHOPIFY_API_VERSION || "2026-10";
const supportedShopifyApiVersions = new Set(["2026-01", "2026-04", "2026-07", "2026-10"]);
if (!supportedShopifyApiVersions.has(apiVersion)) throw new Error(`SHOPIFY_API_VERSION ${apiVersion} is not supported for production. Use a currently supported stable version.`);
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const authClient = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

type OwnerRequest = Request & { ownerId?: string };
const inventorySchema = z.object({
  inventoryItemId: z.string().min(1), locationId: z.string().min(1),
  compareQuantity: z.number().int().min(0), quantity: z.number().int().min(0).max(1_000_000),
});
const productSchema = z.object({
  productId: z.string().min(1),
  changes: z.object({ title: z.string().trim().min(1).max(255).optional(), vendor: z.string().trim().max(255).optional(), productType: z.string().trim().max(255).optional(), descriptionHtml: z.string().max(20_000).optional() }).refine(v => Object.keys(v).length > 0, "Provide at least one product field to update."),
});
const variantSchema = z.object({
  productId: z.string().min(1), variantId: z.string().min(1),
  changes: z.object({ price: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).optional(), compareAtPrice: z.string().regex(/^\d{1,8}(\.\d{1,2})?$/).nullable().optional(), sku: z.string().max(255).optional(), barcode: z.string().max(255).optional() }).refine(v => Object.keys(v).length > 0, "Provide at least one variant field to update."),
});
const decisionSchema = z.object({ decision: z.enum(["approved", "rejected"]) });

app.use(helmet({ contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), "script-src": ["'self'", "https://cdn.jsdelivr.net"], "connect-src": ["'self'", "https://*.supabase.co"], "style-src": ["'self'", "'unsafe-inline'"] } } }));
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

class ShopifyAccessRestrictedError extends Error {
  readonly statusCode = 423;
  constructor(message: string) { super(message); this.name = "ShopifyAccessRestrictedError"; }
}

async function shopify(query: string, variables: Record<string, unknown> = {}) {
  const domain = process.env.SHOPIFY_STORE_DOMAIN!.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.myshopify\.com$/.test(domain)) throw new Error("SHOPIFY_STORE_DOMAIN must be a *.myshopify.com domain.");
  const response = await fetch(`https://${domain}/admin/api/${apiVersion}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": process.env.SHOPIFY_ADMIN_TOKEN! },
    body: JSON.stringify({ query, variables }),
  });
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
        id title vendor productType descriptionHtml
        variants(first: 100) { edges { node {
          id title sku barcode price compareAtPrice
          inventoryItem { id tracked inventoryLevels(first: 50) { edges { node { location { id name } quantities(names: ["available"]) { name quantity } } } } }
        } } }
      } } }
    }`);
    res.json(data);
  } catch (error) { const status = error instanceof ShopifyAccessRestrictedError ? error.statusCode : 502; res.status(status).json({ error: error instanceof Error ? error.message : "Shopify read failed.", code: error instanceof ShopifyAccessRestrictedError ? "SHOPIFY_ACCESS_RESTRICTED" : "SHOPIFY_READ_FAILED", storeAccess: error instanceof ShopifyAccessRestrictedError ? "restricted" : "unknown" }); }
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
  const columns = "id,title,action_type,payload,status,created_at";
  const { data: existing, error: lookupError } = await db.from("approval_requests")
    .select(columns).eq("owner_id", owner).eq("idempotency_key", idempotencyKey).in("status", ["pending", "executing"]).maybeSingle();
  if (lookupError) return res.status(500).json({ error: "Could not check for an existing approval. Verify the latest database migration." });
  if (existing) return res.status(200).json({ approval: existing, deduplicated: true });

  const { data, error } = await db.from("approval_requests")
    .insert({ owner_id: owner, action_type: actionType, title, payload, status: "pending", idempotency_key: idempotencyKey })
    .select(columns).single();
  if (error) {
    const { data: raced } = await db.from("approval_requests")
      .select(columns).eq("owner_id", owner).eq("idempotency_key", idempotencyKey).in("status", ["pending", "executing"]).maybeSingle();
    if (raced) return res.status(200).json({ approval: raced, deduplicated: true });
    return res.status(500).json({ error: "Could not queue approval. Apply the latest migration and check server configuration." });
  }
  await audit(owner, "SHOPIFY_CHANGE_QUEUED", { approval_id: data.id, action_type: actionType, title });
  return res.status(201).json({ approval: data, deduplicated: false });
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
  const { data: item, error } = await db.from("approval_requests").update({ status: parsed.data.decision === "approved" ? "executing" : "rejected", decided_at: new Date().toISOString(), decided_by: owner }).eq("id", req.params.id).eq("owner_id", owner).eq("status", "pending").select("*").maybeSingle();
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
    const restricted = error instanceof ShopifyAccessRestrictedError;
    return res.status(restricted ? 423 : 502).json({
      error: message,
      code: restricted ? "SHOPIFY_ACCESS_RESTRICTED" : "SHOPIFY_WRITE_FAILED",
      status: "failed",
    });
  }
});

app.listen(port, () => console.log(`NEXUS Shopify operations app listening on http://localhost:${port}`));
