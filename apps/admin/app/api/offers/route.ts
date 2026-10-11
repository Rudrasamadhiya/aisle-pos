import { z } from "zod";
import { createPromotion, listPromotions, parseBody, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "promotions.manage");
  return { offers: await listPromotions(store._id) };
});

const Body = z.object({
  name: z.string().min(3).max(80),
  code: z.string().max(24).optional(),
  description: z.string().max(300).optional(),
  kind: z.enum(["percentage_off", "flat_off", "buy_x_get_y", "bundle_price", "threshold_discount"]),
  categoryIds: z.array(z.string()).optional(),
  productIds: z.array(z.string()).optional(),
  minBillValue: z.number().int().positive().optional(),
  minQuantity: z.number().int().positive().optional(),
  percentOff: z.number().positive().max(90).optional(),
  flatOff: z.number().int().positive().optional(),
  buyQuantity: z.number().int().positive().optional(),
  getQuantity: z.number().int().positive().optional(),
  bundlePrice: z.number().int().positive().optional(),
  maxDiscount: z.number().int().positive().optional(),
  stackable: z.boolean().optional(),
  requiresLoyaltyTier: z.enum(["bronze", "silver", "gold", "platinum"]).nullable().optional(),
  validFrom: z.string(),
  validTo: z.string(),
  usageLimitTotal: z.number().int().positive().nullable().optional(),
});

export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "promotions.manage");
  return { offer: await createPromotion(user, store._id, await parseBody(req, Body)) };
});
