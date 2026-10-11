import { aisleDirectory, route } from "@aisle/db";
import { shopContext } from "@/lib/ctx";

/** Store directory: every aisle with its product count and main categories. */
export const GET = route(async (req) => {
  const { store } = await shopContext(req, { needDevice: false });
  return { aisles: await aisleDirectory(store._id) };
});
