import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ALLOWED_SHOP = "colorpopmart2.myshopify.com";
const ALLOWED_TOPICS = new Set([
  "orders/create", "orders/updated", "orders/paid", "orders/cancelled",
  "refunds/create", "order_transactions/create",
  "products/create", "products/update",
  "app/uninstalled",
]);

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function safeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
async function verifyHmac(raw: string, supplied: string, secret: string): Promise<boolean> {
  let received: Uint8Array;
  try { received = Uint8Array.from(atob(supplied), (c) => c.charCodeAt(0)); }
  catch { return false; }
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  return safeEqual(digest, received);
}
function summaryFor(topic: string, body: Record<string, unknown>) {
  if (topic === "refunds/create") {
    return {
      refund_id: body.id === undefined ? null : String(body.id),
      order_id: body.order_id === undefined ? null : String(body.order_id),
      created_at: typeof body.created_at === "string" ? body.created_at : null,
      refund_line_item_count: Array.isArray(body.refund_line_items) ? body.refund_line_items.length : 0,
      transaction_count: Array.isArray(body.transactions) ? body.transactions.length : 0,
      currency: typeof body.currency === "string" ? body.currency : null
    };
  }
  if (topic === "order_transactions/create") {
    return {
      order_id: body.order_id === undefined ? null : String(body.order_id),
      kind: typeof body.kind === "string" ? body.kind : null,
      status: typeof body.status === "string" ? body.status : null,
      gateway: typeof body.gateway === "string" ? body.gateway : null,
      amount: typeof body.amount === "string" ? body.amount : null,
      currency: typeof body.currency === "string" ? body.currency : null,
      processed_at: typeof body.processed_at === "string" ? body.processed_at : null
    };
  }
  if (topic.startsWith("orders/")) {
    return {
      order_name: typeof body.name === "string" ? body.name : null,
      financial_status: typeof body.financial_status === "string" ? body.financial_status : null,
      fulfillment_status: typeof body.fulfillment_status === "string" ? body.fulfillment_status : null,
      total_price: typeof body.total_price === "string" ? body.total_price : null,
      total_tax: typeof body.total_tax === "string" ? body.total_tax : null,
      total_discounts: typeof body.total_discounts === "string" ? body.total_discounts : null,
      total_refunded: typeof body.total_refunded === "string" ? body.total_refunded : null,
      currency: typeof body.currency === "string" ? body.currency : null,
      line_item_count: Array.isArray(body.line_items) ? body.line_items.length : 0,
      created_at: typeof body.created_at === "string" ? body.created_at : null,
      updated_at: typeof body.updated_at === "string" ? body.updated_at : null,
    };
  }
  if (topic.startsWith("products/")) {
    return {
      title: typeof body.title === "string" ? body.title : null,
      handle: typeof body.handle === "string" ? body.handle : null,
      vendor: typeof body.vendor === "string" ? body.vendor : null,
      product_type: typeof body.product_type === "string" ? body.product_type : null,
      status: typeof body.status === "string" ? body.status : null,
      variant_count: Array.isArray(body.variants) ? body.variants.length : 0,
    };
  }
  return { event: "app_uninstalled" };
}
Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json(405, { error: "POST required" });
  const secret = Deno.env.get("SHOPIFY_API_SECRET");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!secret || !supabaseUrl || !serviceKey) return json(503, { error: "Webhook receiver is not configured yet." });
  const shop = (req.headers.get("x-shopify-shop-domain") ?? "").toLowerCase();
  const topic = (req.headers.get("x-shopify-topic") ?? "").toLowerCase();
  const eventId = req.headers.get("x-shopify-webhook-id") ?? "";
  const suppliedHmac = req.headers.get("x-shopify-hmac-sha256") ?? "";
  if (shop !== ALLOWED_SHOP) return json(403, { error: "Unrecognized Shopify shop." });
  if (!ALLOWED_TOPICS.has(topic)) return json(400, { error: "Unsupported webhook topic." });
  if (!eventId || eventId.length > 200 || !suppliedHmac) return json(400, { error: "Missing Shopify webhook headers." });
  const raw = await req.text();
  if (!(await verifyHmac(raw, suppliedHmac, secret))) return json(401, { error: "Invalid Shopify webhook signature." });
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json(400, { error: "Invalid webhook payload." });
    body = parsed as Record<string, unknown>;
  } catch { return json(400, { error: "Invalid JSON payload." }); }
  const resourceId = body.id === undefined || body.id === null ? null : String(body.id);
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await supabase.from("shopify_webhook_events").upsert({
    shop_domain: shop, topic, shopify_event_id: eventId, resource_id: resourceId,
    summary: summaryFor(topic, body),
  }, { onConflict: "shop_domain,shopify_event_id", ignoreDuplicates: true });
  if (error) return json(500, { error: "Unable to save verified webhook event." });
  return json(200, { received: true, duplicate_safe: true, topic });
});