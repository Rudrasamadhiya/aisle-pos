import { DomainError, previewBarcode, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

/** Barcode -> already sold? already requested? or fetched details from Open Food Facts. */
export const GET = route(async (req) => {
  const { store } = await adminContext(req, "products.request");
  const code = new URL(req.url).searchParams.get("code")?.replace(/\D/g, "") ?? "";
  if (code.length < 8) throw new DomainError("invalid", "Enter the full barcode (8 to 14 digits)", 422);
  return previewBarcode(store._id, code);
});
