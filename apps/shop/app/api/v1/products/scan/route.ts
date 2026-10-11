import { DomainError, getCardByCode, route } from "@aisle/db";
import { isValidGtin, normalizeGtin } from "@aisle/core";
import { shopContext } from "@/lib/ctx";

/** Shopper scans a pack in the aisle with their phone camera. */
export const GET = route(async (req) => {
  const { store } = await shopContext(req, { needDevice: false });
  const raw = (new URL(req.url).searchParams.get("code") ?? "").replace(/\D/g, "");
  if (!isValidGtin(normalizeGtin(raw))) throw new DomainError("bad_read", "That didn't scan cleanly — hold the barcode steady and try again", 422);
  const card = await getCardByCode(store._id, raw);
  if (!card) throw new DomainError("not_sold_here", "This store doesn't sell this product yet. Ask a staff member — they can request it.", 404, { code: raw });
  return { card };
});
