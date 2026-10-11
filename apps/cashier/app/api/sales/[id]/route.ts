import { DomainError, getSaleForReceipt, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const GET = route(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { store } = await tillContext(req);
  const { id } = await ctx.params;
  const data = await getSaleForReceipt(decodeURIComponent(id));
  if (data.sale.storeId !== store._id) throw new DomainError("not_found", "Bill not found", 404);
  return data;
});
