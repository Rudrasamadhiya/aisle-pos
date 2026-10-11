import { z } from "zod";

const GST = z.enum(["EXEMPT", "GST_0", "GST_5", "GST_12", "GST_18", "GST_28"]);
const UOM = z.enum(["piece", "kg", "g", "litre", "ml", "pack", "dozen", "metre"]);
const Nutrition = z
  .object({
    servingSizeG: z.number().optional(),
    energyKcal: z.number().min(0).max(1000).optional(),
    proteinG: z.number().min(0).max(100).optional(),
    carbohydrateG: z.number().min(0).max(100).optional(),
    ofWhichSugarsG: z.number().min(0).max(100).optional(),
    fatG: z.number().min(0).max(100).optional(),
    ofWhichSaturatesG: z.number().min(0).max(100).optional(),
    fibreG: z.number().min(0).max(100).optional(),
    sodiumMg: z.number().min(0).max(40000).optional(),
    nutriScore: z.enum(["a", "b", "c", "d", "e"]).optional(),
    novaGroup: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  })
  .partial()
  .nullable()
  .optional();

/** A publishable product: everything a manager confirms before it goes live. */
export const ProductFormBase = z.object({
    gtin: z.string().regex(/^\d{8,14}$/).nullable().optional(),
    name: z.string().min(2).max(200),
    brandName: z.string().max(80).nullable().optional(),
    categoryId: z.string().min(1, "Choose a category"),
    unitOfMeasure: UOM,
    netQuantity: z.number().positive().nullable().optional(),
    netQuantityUnit: UOM.nullable().optional(),
    gstSlab: GST,
    hsnCode: z.string().regex(/^\d{4,8}$/, "HSN is 4 to 8 digits").optional(),
    mrp: z.number().int().positive("Enter the MRP"),
    sellingPrice: z.number().int().positive("Enter the selling price"),
    costPrice: z.number().int().min(0).optional(),
    imageUrl: z.string().url().nullable().optional(),
    ingredients: z.string().max(3000).optional(),
    allergens: z.array(z.string().max(60)).max(20).optional(),
    dietaryMark: z.enum(["veg", "non_veg", "vegan", "egg"]).nullable().optional(),
    nutrition: Nutrition,
    isPerishable: z.boolean().optional(),
    shelfLifeDays: z.number().int().positive().max(3650).optional(),
    openingStock: z.number().int().min(0).max(100000).optional(),
  });

export const ProductForm = ProductFormBase.refine((v) => v.sellingPrice <= v.mrp, { message: "Selling price cannot be above MRP", path: ["sellingPrice"] });

/** What a cashier proposes — price and category are optional, the manager decides. */
export const DraftSchema = z.object({
  name: z.string().min(2).max(200),
  brandName: z.string().max(80).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  imageUrl: z.string().url().nullable().optional(),
  netQuantity: z.number().positive().nullable().optional(),
  netQuantityUnit: UOM.nullable().optional(),
  gstSlab: GST.nullable().optional(),
  hsnCode: z.string().nullable().optional(),
  mrp: z.number().int().positive().nullable().optional(),
  sellingPrice: z.number().int().positive().nullable().optional(),
  nutrition: Nutrition,
  ingredients: z.string().max(3000).nullable().optional(),
  allergens: z.array(z.string()).optional(),
  dietaryMark: z.enum(["veg", "non_veg", "vegan", "egg"]).nullable().optional(),
  sourceCategories: z.array(z.string()).optional(),
});
