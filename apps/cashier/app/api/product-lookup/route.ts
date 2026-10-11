import { previewBarcode, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

/** Unknown barcode at the till: is it requested already, or fetchable from the global database? */
export const GET = route(async (req) => {
  const { store } = await tillContext(req);
  return previewBarcode(store._id, new URL(req.url).searchParams.get("code") ?? "");
});
