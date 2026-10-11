import { z } from "zod";
import { createProduct, listProductsAdmin, parseBody, route } from "@aisle/db";
import { adminContext } from "@/lib/server";
import { ProductFormBase } from "@/lib/schemas";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "products.view");
  const p = new URL(req.url).searchParams;
  return listProductsAdmin(store._id, { q: p.get("q") ?? undefined, categoryId: p.get("categoryId") ?? undefined, page: Number(p.get("page")) || 1, pageSize: Number(p.get("pageSize")) || 25 });
});

/** Managers/owners publish directly. Cashiers use /api/requests instead. */
export const POST = route(async (req) => {
  const { user, store } = await adminContext(req, "products.publish");
  const body = await parseBody(req, ProductFormBase.extend({ fromSource: z.object({ confidence: z.number(), fieldsFromSource: z.array(z.string()) }).nullable().optional() }));
  const { fromSource, ...form } = body;
  const product = await createProduct({ ...form, enrichment: fromSource ?? null }, { actorId: user._id, storeId: store._id });
  return { product };
});
