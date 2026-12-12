import { z } from "zod";

export const fleetAgents = [
  { id: "store-operations", name: "Store Operations", agent: "Ops Sentinel", scope: "Catalog and store-wide readiness" },
  { id: "inventory", name: "Inventory Control", agent: "Stock Watch", scope: "Tracked inventory by active location" },
  { id: "catalog-quality", name: "Catalog Quality", agent: "Catalog Auditor", scope: "Product content completeness" },
  { id: "pricing", name: "Pricing Guard", agent: "Margin Watch", scope: "Variant prices and cost-data readiness" },
  { id: "merchandising", name: "Merchandising", agent: "Launch Readiness", scope: "Product publication status" },
  { id: "variant-integrity", name: "Variant Integrity", agent: "SKU Inspector", scope: "Variant identifiers and duplicate SKUs" },
] as const;

export type FleetFinding = {
  department_id: string;
  agent_name: string;
  title: string;
  summary: string;
  severity: "info" | "watch" | "high";
  evidence: string[];
};

type InventoryLevel = {
  location?: { name?: string };
  quantities?: Array<{ name: string; quantity: number }>;
};
type Variant = {
  id: string;
  title?: string;
  sku?: string | null;
  price?: string | null;
  compareAtPrice?: string | null;
  inventoryItem?: {
    tracked?: boolean;
    unitCost?: { amount?: string | null } | null;
    inventoryLevels?: { edges?: Array<{ node: InventoryLevel }> };
  } | null;
};
type Product = {
  id: string;
  title?: string;
  vendor?: string | null;
  productType?: string | null;
  descriptionHtml?: string | null;
  status?: string;
  variants?: { edges?: Array<{ node: Variant }> };
};

export function analyzeStore(products: Product[]): FleetFinding[] {
  const variants = products.flatMap(product =>
    (product.variants?.edges ?? []).map(({ node }) => ({ product, variant: node })),
  );
  const findings: FleetFinding[] = [];
  const add = (department_id: string, title: string, summary: string, evidence: string[], severity: FleetFinding["severity"] = "watch") => {
    const agent = fleetAgents.find(item => item.id === department_id)!;
    findings.push({ department_id, agent_name: agent.agent, title, summary, evidence: evidence.slice(0, 12), severity });
  };

  const lowStock = variants.flatMap(({ product, variant }) => {
    if (!variant.inventoryItem?.tracked) return [];
    return (variant.inventoryItem.inventoryLevels?.edges ?? []).flatMap(({ node }) => {
      const available = node.quantities?.find(quantity => quantity.name === "available")?.quantity;
      if (available === undefined || available > 5) return [];
      return [`${product.title || product.id} · ${variant.title || "Default variant"} · ${node.location?.name || "Location"}: ${available} available`];
    });
  });
  add("inventory", "Inventory exceptions", lowStock.length ? `${lowStock.length} tracked variant/location combination(s) have five or fewer available units.` : "No low-stock or out-of-stock tracked inventory was found in the loaded catalog.", lowStock.length ? lowStock : ["Inventory was checked for the loaded products and locations."], lowStock.some(item => item.endsWith(": 0 available")) ? "high" : lowStock.length ? "watch" : "info");

  const incomplete = products.flatMap(product => {
    const missing = [!product.vendor?.trim() && "vendor", !product.productType?.trim() && "product type", !product.descriptionHtml?.replace(/<[^>]*>/g, " ").trim() && "description"].filter(Boolean);
    return missing.length ? [`${product.title || product.id}: missing ${missing.join(", ")}`] : [];
  });
  add("catalog-quality", "Product content completeness", incomplete.length ? `${incomplete.length} product(s) are missing one or more basic catalog fields.` : "No missing vendor, product type, or description fields were found.", incomplete.length ? incomplete : ["Loaded products have the checked catalog fields."], incomplete.length ? "watch" : "info");

  const pricingIssues = variants.flatMap(({ product, variant }) => {
    const problems: string[] = [];
    const price = Number(variant.price);
    if (!Number.isFinite(price) || price <= 0) problems.push("price is missing or not positive");
    const compareAt = variant.compareAtPrice ? Number(variant.compareAtPrice) : null;
    if (compareAt !== null && Number.isFinite(compareAt) && compareAt <= price) problems.push("compare-at price is not higher than the selling price");
    if (variant.inventoryItem?.unitCost?.amount == null) problems.push("unit cost is unavailable; margin cannot be calculated");
    return problems.length ? [`${product.title || product.id} · ${variant.title || "Variant"}: ${problems.join("; ")}`] : [];
  });
  add("pricing", "Pricing and cost-data checks", pricingIssues.length ? `${pricingIssues.length} variant(s) need a pricing or cost-data review. No price changes were calculated or applied.` : "Prices passed basic checks and unit cost is available for the loaded variants.", pricingIssues.length ? pricingIssues : ["No pricing anomalies were found in the loaded variants."], pricingIssues.some(item => item.includes("price is missing")) ? "high" : pricingIssues.length ? "watch" : "info");

  const notActive = products.filter(product => product.status && product.status !== "ACTIVE").map(product => `${product.title || product.id}: status is ${product.status}`);
  add("merchandising", "Publication readiness", notActive.length ? `${notActive.length} product(s) are not currently active on the storefront. This is informational; draft/archive status may be intentional.` : "All loaded products report ACTIVE status.", notActive.length ? notActive : ["No non-active products were found in the loaded catalog."], notActive.length ? "watch" : "info");

  const skuGroups = new Map<string, string[]>();
  for (const { product, variant } of variants) {
    const sku = variant.sku?.trim();
    if (!sku) continue;
    const group = skuGroups.get(sku) ?? [];
    group.push(`${product.title || product.id} · ${variant.title || "Variant"}`);
    skuGroups.set(sku, group);
  }
  const duplicateSkus = [...skuGroups.entries()].filter(([, items]) => items.length > 1).map(([sku, items]) => `SKU ${sku}: ${items.join("; ")}`);
  const missingSkus = variants.filter(({ variant }) => !variant.sku?.trim()).map(({ product, variant }) => `${product.title || product.id} · ${variant.title || "Variant"}: SKU is blank`);
  const identifierIssues = [...duplicateSkus, ...missingSkus];
  add("variant-integrity", "Variant identifier checks", identifierIssues.length ? `${duplicateSkus.length} duplicate SKU group(s) and ${missingSkus.length} blank SKU(s) were found.` : "No duplicate or blank SKUs were found.", identifierIssues.length ? identifierIssues : ["Loaded variants have unique, non-empty SKUs."], duplicateSkus.length ? "high" : identifierIssues.length ? "watch" : "info");

  const noVariants = products.filter(product => !(product.variants?.edges?.length)).map(product => `${product.title || product.id}: no variants returned`);
  add("store-operations", "Store data coverage", noVariants.length ? `${noVariants.length} product(s) returned no variants in the current catalog read.` : `The scan checked ${products.length} product(s) and ${variants.length} variant(s). Shopify reads are limited to the first 100 products and 100 variants per product.`, noVariants.length ? noVariants : ["This scan is limited to the current first-page catalog data; use Shopify pagination for larger stores."], noVariants.length ? "watch" : "info");

  return findings;
}

export const fleetDecisionSchema = z.object({ decision: z.enum(["reviewed", "dismissed"]) });
