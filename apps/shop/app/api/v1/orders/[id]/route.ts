import { getOrder, requireCustomer, route } from "@aisle/db";

export const GET = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const c = await requireCustomer(req);
  const { id } = await ctx.params;
  const { sale, store, images } = await getOrder(c._id, id);
  return {
    order: {
      id: sale._id,
      billNumber: sale.billNumber,
      completedAt: sale.completedAt,
      status: sale.status,
      storeName: store?.name ?? "",
      items: sale.items.filter((i) => !i.productId.startsWith("__")).map((i) => ({ productId: i.productId, name: i.name, quantity: i.quantity, unitPrice: i.unitPrice, mrp: i.mrp, lineTotal: i.lineTotal, discount: i.discount, imageUrl: images[i.productId] ?? null })),
      bags: sale.bagCount ?? 0,
      subtotal: sale.grossSubtotal,
      discounts: sale.itemDiscountTotal + sale.billDiscountTotal,
      tax: sale.taxTotal,
      roundOff: sale.roundOff,
      total: sale.grandTotal,
      payments: sale.payments.map((p) => ({ method: p.method, amount: p.amount })),
      pointsEarned: sale.loyalty?.pointsEarned ?? 0,
      usedExpressCheckout: Boolean(sale.qrHandoff),
    },
  };
});
