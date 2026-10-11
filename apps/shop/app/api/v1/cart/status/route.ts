import { DomainError, cartStatus, col, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

/** Polled by the QR screen: active -> handed_off (scanned at the till) -> checked_out (paid). */
export const GET = route(async (req) => {
  const { customer, deviceId } = await shopContext(req);
  const cartId = new URL(req.url).searchParams.get("cartId") ?? "";
  if (!cartId) throw new DomainError("invalid", "cartId required", 422);
  const status = await cartStatus(cartId, deviceId, customer?._id ?? null);
  let bill = null;
  if (status.saleId) {
    const sale = await (await col("sales")).findOne({ _id: status.saleId }, { projection: { billNumber: 1, grandTotal: 1, items: 1, payments: 1, loyalty: 1, completedAt: 1, checkoutDurationSeconds: 1 } });
    if (sale) {
      const items = (sale.items as Array<{ productId: string; mrp: number; quantity: number; lineTotal: number }>).filter((i) => !i.productId.startsWith("__"));
      bill = {
        id: sale._id,
        billNumber: sale.billNumber,
        total: sale.grandTotal,
        itemCount: items.length,
        savings: items.reduce((s, i) => s + Math.max(0, i.mrp * i.quantity - i.lineTotal), 0),
        pointsEarned: (sale.loyalty as { pointsEarned?: number } | null)?.pointsEarned ?? 0,
        paidWith: (sale.payments as Array<{ method: string }>).map((p) => p.method),
        seconds: sale.checkoutDurationSeconds ?? null,
        completedAt: sale.completedAt,
      };
    }
  }
  return { ...status, bill };
});
