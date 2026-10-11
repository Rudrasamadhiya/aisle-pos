import { DomainError, findProductByCode, route, toCards } from "@aisle/db";
import { classifyScanInput } from "@aisle/core";
import { tillContext } from "@/lib/server";

/** Resolve one scanner read. Distinguishes "bad read" from "unknown product". */
export const GET = route(async (req) => {
  const { store } = await tillContext(req);
  const code = new URL(req.url).searchParams.get("code")?.trim() ?? "";
  if (!code) throw new DomainError("invalid", "No code", 422);

  const kind = classifyScanInput(code);
  if (kind.kind === "unknown") {
    const digits = code.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length === code.length) {
      throw new DomainError("bad_read", "That barcode failed its check digit — rescan the item", 422);
    }
    throw new DomainError("not_a_code", "Not a barcode or SKU", 422);
  }

  const found = await findProductByCode(code);
  if (!found) throw new DomainError("unknown_product", `No product with code ${kind.value}`, 404, { code: kind.value });
  const [card] = await toCards(store._id, [found.product]);
  return { card, embedded: found.embedded ?? null };
});
