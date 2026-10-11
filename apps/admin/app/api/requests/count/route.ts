import { can } from "@aisle/core";
import { countPendingRequests, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { user, store } = await adminContext(req, "products.request");
  return { pendingRequests: can(user, "products.publish") ? await countPendingRequests(store._id) : 0 };
});
