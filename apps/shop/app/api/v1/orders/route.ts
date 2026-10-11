import { listOrders, requireCustomer, route } from "@aisle/db";

export const GET = route(async (req) => {
  const c = await requireCustomer(req);
  return { orders: await listOrders(c._id, 50) };
});
