import { errorResponse, sseResponse } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live price/stock/cart events for this store (MongoDB change streams over SSE). */
export async function GET(req: Request) {
  try {
    const { store } = await tillContext(req);
    return sseResponse(
      (e) => (e.type === "price" ? e.storeId === null || e.storeId === store._id : "storeId" in e && e.storeId === store._id),
      req.signal,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
