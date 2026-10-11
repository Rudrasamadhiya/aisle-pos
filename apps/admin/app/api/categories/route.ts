import { listLeafCategories, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  await adminContext(req, "products.view");
  return { categories: await listLeafCategories() };
});
