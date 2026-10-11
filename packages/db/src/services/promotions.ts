/**
 * Offers (promotions) management.
 *
 * Each offer is validated for its kind before it is stored — a "Buy X Get Y"
 * with no products in scope would otherwise silently give away the cheapest
 * item in every trolley.
 */
import { can, paise, ulid, type Promotion } from "@aisle/core";
import { col } from "../client";
import { conflict, forbidden, invalid, isDuplicateKey, notFound } from "../errors";
import { audit } from "./audit";
import type { PublicStaff } from "./auth";

export type PromotionStatus = "live" | "scheduled" | "paused" | "expired" | "exhausted";

export interface PromotionRow extends Promotion {
  status: PromotionStatus;
  discountGiven: number;
  billsUsedOn: number;
  scopeLabel: string;
}

function statusOf(p: Promotion, now = new Date()): PromotionStatus {
  if (!p.isActive) return "paused";
  if (p.validTo < now) return "expired";
  if (p.validFrom > now) return "scheduled";
  if (p.usageLimitTotal != null && p.usageCount >= p.usageLimitTotal) return "exhausted";
  return "live";
}

export async function listPromotions(storeId: string): Promise<PromotionRow[]> {
  const promos = await col<Promotion>("promotions");
  const rows = await promos.find({ archivedAt: null, $or: [{ storeIds: null }, { storeIds: storeId }] }).sort({ isActive: -1, validTo: -1 }).toArray();

  // Real impact: discount actually given on completed bills, per promotion.
  const sales = await col("sales");
  const impact = await sales
    .aggregate<{ _id: string; discount: number; bills: number }>([
      { $match: { storeId, status: "completed", "items.promotionIds.0": { $exists: true } } },
      { $unwind: "$items" },
      { $unwind: "$items.promotionIds" },
      { $group: { _id: "$items.promotionIds", discount: { $sum: "$items.discount" }, bills: { $addToSet: "$_id" } } },
      { $project: { discount: 1, bills: { $size: "$bills" } } },
    ])
    .toArray();
  const byId = new Map(impact.map((i) => [i._id, i]));

  const cats = await col("categories");
  const catNames = new Map((await cats.find({}).project({ name: 1 }).toArray()).map((c) => [c._id as string, c.name as string]));

  return rows.map((p) => {
    const s = p.scope;
    const scopeLabel = s.categoryIds?.length
      ? s.categoryIds.map((c) => catNames.get(c) ?? "category").join(", ")
      : s.productIds?.length
        ? `${s.productIds.length} product${s.productIds.length === 1 ? "" : "s"}`
        : s.minBillValue
          ? `Bills over ₹${(s.minBillValue / 100).toLocaleString("en-IN")}`
          : "Everything";
    return { ...p, status: statusOf(p), discountGiven: byId.get(p._id)?.discount ?? 0, billsUsedOn: byId.get(p._id)?.bills ?? 0, scopeLabel };
  });
}

export interface PromotionInput {
  name: string;
  code?: string;
  description?: string;
  kind: Promotion["kind"];
  categoryIds?: string[];
  productIds?: string[];
  minBillValue?: number;
  minQuantity?: number;
  percentOff?: number;
  flatOff?: number;
  buyQuantity?: number;
  getQuantity?: number;
  bundlePrice?: number;
  maxDiscount?: number;
  stackable?: boolean;
  requiresLoyaltyTier?: Promotion["requiresLoyaltyTier"];
  validFrom: string | Date;
  validTo: string | Date;
  usageLimitTotal?: number | null;
}

function validate(i: PromotionInput) {
  const hasScope = Boolean(i.categoryIds?.length || i.productIds?.length);
  switch (i.kind) {
    case "percentage_off":
      if (!i.percentOff || i.percentOff <= 0 || i.percentOff > 90) throw invalid("Percent off must be between 1 and 90");
      if (!hasScope) throw invalid("Choose which categories or products the % off applies to");
      break;
    case "flat_off":
      if (!i.flatOff || i.flatOff <= 0) throw invalid("Enter the rupees off");
      if (!hasScope) throw invalid("Choose which categories or products it applies to");
      break;
    case "buy_x_get_y":
      if (!i.buyQuantity || !i.getQuantity) throw invalid("Enter how many to buy and how many free");
      if (!hasScope) throw invalid("Buy-X-Get-Y needs categories or products, or it applies to the whole trolley");
      break;
    case "bundle_price":
      if (!i.minQuantity || i.minQuantity < 2) throw invalid("A bundle needs at least 2 items");
      if (!i.bundlePrice) throw invalid("Enter the bundle price");
      if (!hasScope) throw invalid("Choose the products in the bundle");
      break;
    case "threshold_discount":
      if (!i.minBillValue) throw invalid("Enter the minimum bill value");
      if (!i.flatOff && !i.percentOff) throw invalid("Enter rupees off or percent off");
      break;
  }
  const from = new Date(i.validFrom);
  const to = new Date(i.validTo);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw invalid("Enter valid start and end dates");
  if (to <= from) throw invalid("The offer must end after it starts");
  return { from, to };
}

export async function createPromotion(actor: PublicStaff, storeId: string, i: PromotionInput): Promise<Promotion> {
  if (!can(actor, "promotions.manage")) throw forbidden("Only managers can create offers");
  const { from, to } = validate(i);
  const now = new Date();
  const code = (i.code?.trim() || i.name).toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || `OFFER-${Date.now().toString(36).toUpperCase()}`;
  const doc: Promotion = {
    _id: ulid(),
    code: code.length >= 3 ? code : `${code}-OFFER`,
    name: i.name.trim().slice(0, 80),
    ...(i.description ? { description: i.description.slice(0, 300) } : {}),
    kind: i.kind,
    storeIds: [storeId],
    scope: {
      ...(i.categoryIds?.length ? { categoryIds: i.categoryIds } : {}),
      ...(i.productIds?.length ? { productIds: i.productIds } : {}),
      ...(i.minBillValue ? { minBillValue: paise(i.minBillValue) } : {}),
      ...(i.minQuantity ? { minQuantity: i.minQuantity } : {}),
    },
    benefit: {
      ...(i.percentOff ? { percentOff: i.percentOff } : {}),
      ...(i.flatOff ? { flatOff: paise(i.flatOff) } : {}),
      ...(i.buyQuantity ? { buyQuantity: i.buyQuantity } : {}),
      ...(i.getQuantity ? { getQuantity: i.getQuantity } : {}),
      ...(i.bundlePrice ? { bundlePrice: paise(i.bundlePrice) } : {}),
      ...(i.maxDiscount ? { maxDiscount: paise(i.maxDiscount) } : {}),
    },
    stackable: Boolean(i.stackable),
    priority: i.kind === "threshold_discount" ? 50 : 10,
    validFrom: from,
    validTo: to,
    usageLimitTotal: i.usageLimitTotal ?? null,
    usageLimitPerCustomer: null,
    usageCount: 0,
    requiresLoyaltyTier: i.requiresLoyaltyTier ?? null,
    isActive: true,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const promos = await col<Promotion>("promotions");
  try {
    await promos.insertOne(doc);
  } catch (e) {
    if (isDuplicateKey(e)) throw conflict("code_taken", `An offer with code ${doc.code} already exists`);
    throw e;
  }
  await audit({ storeId, actorId: actor._id, actorRole: actor.roles[0]!, action: "promotion.create", entityType: "promotion", entityId: doc._id, after: { code: doc.code, kind: doc.kind } });
  return doc;
}

export async function setPromotionActive(actor: PublicStaff, storeId: string, id: string, isActive: boolean): Promise<Promotion> {
  if (!can(actor, "promotions.manage")) throw forbidden("Only managers can change offers");
  const promos = await col<Promotion>("promotions");
  const res = await promos.findOneAndUpdate({ _id: id }, { $set: { isActive, updatedAt: new Date() } }, { returnDocument: "after" });
  if (!res) throw notFound("Offer");
  await audit({ storeId, actorId: actor._id, actorRole: actor.roles[0]!, action: isActive ? "promotion.resume" : "promotion.pause", entityType: "promotion", entityId: id });
  return res;
}

export async function endPromotionNow(actor: PublicStaff, storeId: string, id: string): Promise<Promotion> {
  if (!can(actor, "promotions.manage")) throw forbidden("Only managers can change offers");
  const promos = await col<Promotion>("promotions");
  const res = await promos.findOneAndUpdate({ _id: id }, { $set: { validTo: new Date(), updatedAt: new Date() } }, { returnDocument: "after" });
  if (!res) throw notFound("Offer");
  await audit({ storeId, actorId: actor._id, actorRole: actor.roles[0]!, action: "promotion.end", entityType: "promotion", entityId: id });
  return res;
}
