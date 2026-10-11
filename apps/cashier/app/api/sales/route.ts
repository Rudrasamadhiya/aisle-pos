import { recentSales, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { shift } = await tillContext(req);
  return { sales: shift ? await recentSales(shift.registerId, 25) : [] };
});
