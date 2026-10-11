/**
 * Shifts and the cash drawer
 * ==========================
 *
 * A shift ties a cashier to a till for a stretch of time and is the unit of
 * cash accountability. The arithmetic a store manager checks at closing:
 *
 *     expectedCash = openingFloat
 *                  + cash taken on sales (net of change given)
 *                  - cash refunds
 *                  + cash paid in   (float top-ups)
 *                  - cash paid out  (petty expenses, safe drops)
 *
 *     variance     = declaredCash (counted by hand) - expectedCash
 *
 * `expectedCash` is maintained incrementally inside each sale's transaction,
 * so it is exact at every moment, not recomputed at close from a query that
 * might race with a late sale.
 */
import { ZERO, add, paise, subtract, ulid, type Paise, type Register, type Shift } from "@aisle/core";
import { col, withTransaction } from "../client";
import { DomainError, conflict, isDuplicateKey, notFound } from "../errors";
import { audit } from "./audit";

export async function getOpenShiftForRegister(registerId: string): Promise<Shift | null> {
  const shifts = await col<Shift>("shifts");
  return shifts.findOne({ registerId, status: "open" });
}

export async function listRegisters(storeId: string): Promise<Array<Register & { openShift: (Pick<Shift, "_id" | "cashierId" | "openedAt">) | null }>> {
  const registers = await col<Register>("registers");
  const shifts = await col<Shift>("shifts");
  const rows = await registers.find({ storeId, isActive: true }).sort({ code: 1 }).toArray();
  const open = await shifts
    .find({ storeId, status: "open" }, { projection: { _id: 1, registerId: 1, cashierId: 1, openedAt: 1 } })
    .toArray();
  const byRegister = new Map(open.map((s) => [s.registerId, s]));
  return rows.map((r) => {
    const s = byRegister.get(r._id);
    return { ...r, openShift: s ? { _id: s._id, cashierId: s.cashierId, openedAt: s.openedAt } : null };
  });
}

export async function openShift(input: { storeId: string; registerId: string; cashierId: string; openingFloat: Paise }): Promise<Shift> {
  if (input.openingFloat < 0) throw new DomainError("invalid_float", "Opening float cannot be negative", 422);

  return withTransaction(async (session) => {
    const registers = await col<Register>("registers");
    const register = await registers.findOne({ _id: input.registerId, storeId: input.storeId, isActive: true }, { session });
    if (!register) throw notFound("Till");

    const shifts = await col<Shift>("shifts");
    const existing = await shifts.findOne({ registerId: input.registerId, status: "open" }, { session });
    if (existing) {
      // Resuming your own shift (e.g. after a browser refresh) is not an error.
      if (existing.cashierId === input.cashierId) return existing;
      throw conflict("till_in_use", `${register.code} already has an open shift. Ask a manager to close it first.`);
    }

    const now = new Date();
    const shift: Shift = {
      _id: ulid(),
      storeId: input.storeId,
      registerId: input.registerId,
      cashierId: input.cashierId,
      openedAt: now,
      closedAt: null,
      openingFloat: input.openingFloat,
      cashIn: ZERO,
      cashOut: ZERO,
      expectedCash: input.openingFloat,
      declaredCash: null,
      variance: null,
      salesCount: 0,
      salesTotal: ZERO,
      voidCount: 0,
      returnCount: 0,
      status: "open",
      createdAt: now,
      updatedAt: now,
    };
    try {
      // The partial unique index `uq_open_shift_per_register` is the real
      // guard: if two cashiers race to open the same till, one insert fails.
      await shifts.insertOne(shift, { session });
    } catch (e) {
      if (isDuplicateKey(e)) throw conflict("till_in_use", `${register.code} was just opened by someone else.`);
      throw e;
    }
    await registers.updateOne({ _id: register._id }, { $set: { currentShiftId: shift._id, updatedAt: now } }, { session });
    await audit(
      { storeId: input.storeId, actorId: input.cashierId, actorRole: "cashier", action: "shift.open", entityType: "shift", entityId: shift._id, after: { openingFloat: input.openingFloat, register: register.code } },
      session,
    );
    return shift;
  });
}

export async function recordCashMovement(input: {
  shiftId: string;
  cashierId: string;
  direction: "in" | "out";
  amount: Paise;
  reason: string;
  approvedBy?: string | null;
}): Promise<Shift> {
  if (input.amount <= 0) throw new DomainError("invalid_amount", "Amount must be greater than zero", 422);
  return withTransaction(async (session) => {
    const shifts = await col<Shift>("shifts");
    const signed = input.direction === "in" ? input.amount : paise(-input.amount);
    const filter =
      input.direction === "out"
        ? // Cannot pay out more cash than is in the drawer.
          { _id: input.shiftId, status: "open" as const, expectedCash: { $gte: input.amount } }
        : { _id: input.shiftId, status: "open" as const };
    const updated = await shifts.findOneAndUpdate(
      filter,
      {
        $inc: { [input.direction === "in" ? "cashIn" : "cashOut"]: input.amount, expectedCash: signed },
        $set: { updatedAt: new Date() },
      },
      { session, returnDocument: "after" },
    );
    if (!updated) throw conflict("drawer_insufficient", "Not enough cash in the drawer, or the shift is closed");
    await audit(
      {
        storeId: updated.storeId,
        actorId: input.cashierId,
        actorRole: "cashier",
        action: `shift.cash_${input.direction}`,
        entityType: "shift",
        entityId: updated._id,
        after: { amount: input.amount, reason: input.reason, approvedBy: input.approvedBy ?? null },
      },
      session,
    );
    return updated;
  });
}

export interface ShiftCloseReport {
  shift: Shift;
  paymentBreakdown: Array<{ method: string; count: number; amount: Paise }>;
  denominationsHint: string;
}

export async function closeShift(input: { shiftId: string; closedBy: string; declaredCash: Paise; note?: string }): Promise<ShiftCloseReport> {
  if (input.declaredCash < 0) throw new DomainError("invalid_amount", "Declared cash cannot be negative", 422);

  const shift = await withTransaction(async (session) => {
    const shifts = await col<Shift>("shifts");
    const current = await shifts.findOne({ _id: input.shiftId }, { session });
    if (!current) throw notFound("Shift");
    if (current.status !== "open") throw conflict("shift_closed", "This shift is already closed");

    const heldBills = await col("held_bills");
    const parked = await heldBills.countDocuments({ registerId: current.registerId }, { session });
    if (parked > 0) {
      throw conflict("held_bills_pending", `Resolve ${parked} parked bill(s) on this till before closing the shift.`);
    }

    const variance = subtract(input.declaredCash, current.expectedCash);
    const now = new Date();
    const closed = await shifts.findOneAndUpdate(
      { _id: current._id, status: "open" },
      {
        $set: {
          status: "closed",
          closedAt: now,
          closedBy: input.closedBy,
          declaredCash: input.declaredCash,
          variance,
          ...(input.note ? { note: input.note.slice(0, 300) } : {}),
          updatedAt: now,
        },
      },
      { session, returnDocument: "after" },
    );
    if (!closed) throw conflict("shift_closed", "This shift was closed by someone else");

    const registers = await col<Register>("registers");
    await registers.updateOne({ _id: current.registerId }, { $set: { currentShiftId: null, updatedAt: now } }, { session });
    await audit(
      {
        storeId: current.storeId,
        actorId: input.closedBy,
        actorRole: "cashier",
        action: "shift.close",
        entityType: "shift",
        entityId: current._id,
        after: { expectedCash: current.expectedCash, declaredCash: input.declaredCash, variance },
      },
      session,
    );
    return closed;
  });

  const sales = await col("sales");
  const breakdown = await sales
    .aggregate<{ _id: string; count: number; amount: number }>([
      { $match: { shiftId: shift._id, status: { $in: ["completed", "partially_refunded"] } } },
      { $unwind: "$payments" },
      { $match: { "payments.status": "captured" } },
      { $group: { _id: "$payments.method", count: { $sum: 1 }, amount: { $sum: "$payments.amount" } } },
      { $sort: { amount: -1 } },
    ])
    .toArray();

  const v = shift.variance ?? 0;
  return {
    shift,
    paymentBreakdown: breakdown.map((b) => ({ method: b._id, count: b.count, amount: paise(b.amount) })),
    denominationsHint:
      v === 0 ? "Drawer balanced exactly." : v > 0 ? "Drawer is OVER — check for an unrecorded sale or wrong change." : "Drawer is SHORT — recount, then check voids and change given.",
  };
}

/** Live snapshot for the till's shift panel. */
export async function shiftSnapshot(shiftId: string) {
  const shifts = await col<Shift>("shifts");
  const shift = await shifts.findOne({ _id: shiftId });
  if (!shift) throw notFound("Shift");
  const sales = await col("sales");
  const [agg] = await sales
    .aggregate<{ items: number; qr: number; avgSeconds: number | null }>([
      { $match: { shiftId, status: { $in: ["completed", "partially_refunded"] } } },
      {
        $group: {
          _id: null,
          items: { $sum: { $size: "$items" } },
          qr: { $sum: { $cond: [{ $ifNull: ["$qrHandoff", false] }, 1, 0] } },
          avgSeconds: { $avg: "$checkoutDurationSeconds" },
        },
      },
    ])
    .toArray();
  return {
    shift,
    itemsSold: agg?.items ?? 0,
    qrBills: agg?.qr ?? 0,
    averageCheckoutSeconds: agg?.avgSeconds ? Math.round(agg.avgSeconds) : null,
    averageBill: shift.salesCount > 0 ? paise(Math.round(shift.salesTotal / shift.salesCount)) : ZERO,
    netCashTaken: add(subtract(shift.expectedCash, shift.openingFloat), ZERO),
  };
}

/** The open shift a cashier is currently working, if any (one per cashier). */
export async function getOpenShiftForCashier(storeId: string, cashierId: string): Promise<Shift | null> {
  const shifts = await col<Shift>("shifts");
  return shifts.findOne({ storeId, cashierId, status: "open" }, { sort: { openedAt: -1 } });
}
