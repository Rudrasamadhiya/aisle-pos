import { listRegisters, route } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await tillContext(req);
  return { registers: await listRegisters(store._id) };
});
