import { z } from "zod";
import { archiveProduct, changePrice, col, getProductDetail, parseBody, route, stockCard, updateProduct } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { store } = await adminContext(req, "products.view");
  const { id } = await ctx.params;
  const [detail, movements, product] = await Promise.all([getProductDetail(store._id, id), stockCard(store._id, id, 30), (await col("products")).findOne({ _id: id })]);
  return { detail, movements, product };
});

const Patch = z.object({
  name: z.string().min(2).max(200).optional(),
  categoryId: z.string().optional(),
  gstSlab: z.enum(["EXEMPT", "GST_0", "GST_5", "GST_12", "GST_18", "GST_28"]).optional(),
  hsnCode: z.string().regex(/^\d{4,8}$/).optional(),
  mrp: z.number().int().positive().optional(),
  isActive: z.boolean().optional(),
  price: z.object({ sellingPrice: z.number().int().positive(), costPrice: z.number().int().min(0).optional(), reason: z.enum(["revision", "promotion", "clearance", "cost_change", "correction"]), note: z.string().max(200).optional() }).optional(),
});

export const PATCH = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "products.publish");
  const { id } = await ctx.params;
  const { price, ...rest } = await parseBody(req, Patch);
  if (Object.keys(rest).length) await updateProduct(id, rest, { actorId: user._id, storeId: store._id });
  if (price) await changePrice({ productId: id, storeId: null, ...price, changedBy: user._id });
  return getProductDetail(store._id, id);
});

export const DELETE = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { user, store } = await adminContext(req, "products.publish");
  const { id } = await ctx.params;
  return { product: await archiveProduct(id, { actorId: user._id, storeId: store._id }) };
});
