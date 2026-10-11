import { errorResponse, sseResponse } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    const { store } = await adminContext(req, "dashboard.view");
    return sseResponse((e) => (e.type === "price" ? e.storeId === null || e.storeId === store._id : "storeId" in e && e.storeId === store._id), req.signal);
  } catch (e) {
    return errorResponse(e);
  }
}
