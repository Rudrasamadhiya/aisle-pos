import { listRegisters, route, shiftSnapshot } from "@aisle/db";
import { tillContext } from "@/lib/server";

export const GET = route(async (req) => {
  const { user, store, shift } = await tillContext(req);
  const registers = await listRegisters(store._id);
  return {
    user,
    store: { _id: store._id, code: store.code, name: store.name, gstin: store.gstin, address: store.address },
    shift: shift ? await shiftSnapshot(shift._id) : null,
    register: shift ? registers.find((r) => r._id === shift.registerId) ?? null : null,
    upi: { vpa: process.env.UPI_PAYEE_VPA ?? "aislemart@upi", name: process.env.UPI_PAYEE_NAME ?? "Aisle Mart" },
  };
});
