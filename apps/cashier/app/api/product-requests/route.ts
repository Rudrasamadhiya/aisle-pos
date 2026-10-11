import { z } from "zod";
import { parseBody, route, submitProductRequest } from "@aisle/db";
import { tillContext } from "@/lib/server";

const Body = z.object({
  gtin: z.string().regex(/^\d{8,14}$/),
  draft: z.object({
    name: z.string().min(2).max(200),
    brandName: z.string().max(80).nullable().optional(),
    categoryId: z.string().nullable().optional(),
    imageUrl: z.string().url().nullable().optional(),
    netQuantity: z.number().positive().nullable().optional(),
    netQuantityUnit: z.enum(["piece", "kg", "g", "litre", "ml", "pack", "dozen", "metre"]).nullable().optional(),
    gstSlab: z.enum(["EXEMPT", "GST_0", "GST_5", "GST_12", "GST_18", "GST_28"]).nullable().optional(),
    hsnCode: z.string().nullable().optional(),
    mrp: z.number().int().positive().nullable().optional(),
    nutrition: z.record(z.unknown()).nullable().optional(),
    ingredients: z.string().max(3000).nullable().optional(),
    allergens: z.array(z.string()).optional(),
    dietaryMark: z.enum(["veg", "non_veg", "vegan", "egg"]).nullable().optional(),
    sourceCategories: z.array(z.string()).optional(),
  }),
  source: z.enum(["open_food_facts", "manual"]),
  confidence: z.number().nullable().optional(),
  fieldsFromSource: z.array(z.string()).optional(),
  note: z.string().max(300).optional(),
});

/** A cashier asks for a product to be added. It waits for a manager to verify. */
export const POST = route(async (req) => {
  const { user, store } = await tillContext(req);
  const b = await parseBody(req, Body);
  const request = await submitProductRequest({
    storeId: store._id,
    actor: user,
    gtin: b.gtin,
    draft: { ...b.draft, nutrition: (b.draft.nutrition as never) ?? null },
    source: b.source,
    confidence: b.confidence ?? null,
    fieldsFromSource: b.fieldsFromSource,
    note: b.note,
  });
  return { request };
});
