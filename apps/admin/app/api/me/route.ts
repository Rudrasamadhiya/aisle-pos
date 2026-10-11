import { route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { user, store } = await adminContext(req);
  return { user, store: { _id: store._id, code: store.code, name: store.name } };
});
