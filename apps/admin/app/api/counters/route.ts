import { col, countersToday, listRegisters, route } from "@aisle/db";
import { adminContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { store } = await adminContext(req, "shifts.view");
  const [today, registers, history] = await Promise.all([
    countersToday(store._id),
    listRegisters(store._id),
    (await col("v_shift_summary")).find({ storeId: store._id, status: { $ne: "open" } }).sort({ openedAt: -1 }).limit(40).toArray(),
  ]);
  return { today, registers, history };
});
