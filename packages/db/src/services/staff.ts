/**
 * Staff management
 * ================
 *
 * A manager can hire and disable cashiers and stock clerks; only the owner
 * can do that for managers. Nobody can disable themselves (no locking the
 * last owner out). Disabling someone revokes their sessions immediately,
 * which a stateless JWT could not do — the reason sessions are server-side.
 */
import { assignableRoles, can, ulid, type Shift, type StaffRole, type StaffUser } from "@aisle/core";
import { col } from "../client";
import { DomainError, conflict, forbidden, invalid, isDuplicateKey, notFound } from "../errors";
import { audit } from "./audit";
import { hashSecret, type PublicStaff } from "./auth";
import { startOfDayIST } from "./analytics";

const CODE_PREFIX: Record<StaffRole, string> = { owner: "1", admin: "1", manager: "1", cashier: "2", stock_clerk: "3", auditor: "4" };

async function nextEmployeeCode(role: StaffRole): Promise<string> {
  const users = await col<StaffUser>("staffUsers");
  const prefix = CODE_PREFIX[role];
  const [top] = await users.find({ employeeCode: { $regex: `^EMP-${prefix}\\d{3}$` } }).sort({ employeeCode: -1 }).limit(1).toArray();
  const next = top ? Number(top.employeeCode.slice(4)) + 1 : Number(`${prefix}001`);
  return `EMP-${next}`;
}

function assertCanManage(actor: Pick<PublicStaff, "roles">, targetRoles: StaffRole[]) {
  const allowed = assignableRoles(actor);
  if (!targetRoles.every((r) => allowed.includes(r))) {
    throw forbidden(allowed.length ? `You can only manage: ${allowed.join(", ")}` : "You cannot manage staff");
  }
}

export interface StaffRow {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  employeeCode: string;
  roles: StaffRole[];
  isActive: boolean;
  lastLoginAt: Date | null;
  hasPin: boolean;
  lockedUntil: Date | null;
  createdAt: Date;
  onTillNow: { registerCode: string; since: Date } | null;
  today: { bills: number; sales: number };
}

export async function listStaff(storeId: string): Promise<StaffRow[]> {
  const users = await col<StaffUser>("staffUsers");
  const rows = await users.find({ storeIds: storeId, archivedAt: null }).sort({ isActive: -1, employeeCode: 1 }).toArray();

  const shifts = await col<Shift>("shifts");
  const open = await shifts.find({ storeId, status: "open" }).toArray();
  const registers = await col("registers");
  const regCodes = new Map((await registers.find({ storeId }).toArray()).map((r) => [r._id as string, r.code as string]));

  const sales = await col("sales");
  const today = await sales
    .aggregate<{ _id: string; bills: number; sales: number }>([
      { $match: { storeId, status: { $in: ["completed", "partially_refunded"] }, completedAt: { $gte: startOfDayIST() } } },
      { $group: { _id: "$cashierId", bills: { $sum: 1 }, sales: { $sum: "$grandTotal" } } },
    ])
    .toArray();
  const todayBy = new Map(today.map((t) => [t._id, t]));

  return rows.map((u) => {
    const shift = open.find((s) => s.cashierId === u._id);
    return {
      _id: u._id,
      name: u.name,
      email: u.email,
      ...(u.phone ? { phone: u.phone } : {}),
      employeeCode: u.employeeCode,
      roles: u.roles,
      isActive: u.isActive,
      lastLoginAt: u.lastLoginAt ?? null,
      hasPin: Boolean(u.tillPinHash),
      lockedUntil: u.lockedUntil && u.lockedUntil > new Date() ? u.lockedUntil : null,
      createdAt: u.createdAt,
      onTillNow: shift ? { registerCode: regCodes.get(shift.registerId) ?? "?", since: shift.openedAt } : null,
      today: { bills: todayBy.get(u._id)?.bills ?? 0, sales: todayBy.get(u._id)?.sales ?? 0 },
    };
  });
}

export async function createStaff(
  actor: PublicStaff,
  storeId: string,
  input: { name: string; email: string; phone?: string; role: StaffRole; password: string; pin?: string },
): Promise<{ user: StaffRow; employeeCode: string }> {
  assertCanManage(actor, [input.role]);
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  if (name.length < 2) throw invalid("Enter the person's full name");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw invalid("Enter a valid email address");
  if (input.password.length < 8) throw invalid("Password must be at least 8 characters");
  if (input.pin && !/^\d{4,6}$/.test(input.pin)) throw invalid("PIN must be 4 to 6 digits");
  if (input.role === "manager" && !input.pin) throw invalid("Managers need a till PIN to approve discounts and voids");

  const users = await col<StaffUser>("staffUsers");
  const now = new Date();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const employeeCode = await nextEmployeeCode(input.role);
    const doc: StaffUser = {
      _id: ulid(),
      storeIds: [storeId],
      employeeCode,
      name,
      email,
      ...(input.phone ? { phone: input.phone.trim() } : {}),
      passwordHash: await hashSecret(input.password),
      tillPinHash: input.pin ? await hashSecret(input.pin) : null,
      roles: [input.role],
      permissions: [],
      lastLoginAt: null,
      failedLoginCount: 0,
      lockedUntil: null,
      isActive: true,
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await users.insertOne(doc);
      await audit({ storeId, actorId: actor._id, actorRole: actor.roles[0]!, action: "staff.create", entityType: "staff_user", entityId: doc._id, after: { employeeCode, name, role: input.role } });
      const row = (await listStaff(storeId)).find((r) => r._id === doc._id)!;
      return { user: row, employeeCode };
    } catch (e) {
      if (!isDuplicateKey(e)) throw e;
      const field = Object.keys((e as { keyValue?: Record<string, unknown> }).keyValue ?? {})[0];
      if (field === "email") throw conflict("email_taken", "Someone already uses that email");
      // employeeCode race with another manager: take the next number.
    }
  }
  throw new DomainError("code_clash", "Could not allocate an employee code. Try again.", 409);
}

export async function updateStaff(
  actor: PublicStaff,
  storeId: string,
  targetId: string,
  patch: { isActive?: boolean; password?: string; pin?: string | null; unlock?: boolean },
): Promise<StaffRow> {
  const users = await col<StaffUser>("staffUsers");
  const target = await users.findOne({ _id: targetId, storeIds: storeId });
  if (!target) throw notFound("Staff member");
  assertCanManage(actor, target.roles);
  if (target._id === actor._id && patch.isActive === false) throw invalid("You cannot disable your own account");

  const $set: Record<string, unknown> = { updatedAt: new Date() };
  const changes: string[] = [];
  if (patch.isActive !== undefined) {
    $set.isActive = patch.isActive;
    changes.push(patch.isActive ? "enabled" : "disabled");
  }
  if (patch.password) {
    if (patch.password.length < 8) throw invalid("Password must be at least 8 characters");
    $set.passwordHash = await hashSecret(patch.password);
    changes.push("password reset");
  }
  if (patch.pin !== undefined) {
    if (patch.pin !== null && !/^\d{4,6}$/.test(patch.pin)) throw invalid("PIN must be 4 to 6 digits");
    $set.tillPinHash = patch.pin ? await hashSecret(patch.pin) : null;
    changes.push(patch.pin ? "PIN set" : "PIN removed");
  }
  if (patch.unlock) {
    $set.lockedUntil = null;
    $set.failedLoginCount = 0;
    changes.push("unlocked");
  }
  await users.updateOne({ _id: targetId }, { $set });

  // Disabling or resetting credentials ends every session they have, now.
  if (patch.isActive === false || patch.password) {
    const sessions = await col("sessions");
    await sessions.updateMany({ subjectId: targetId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  }
  await audit({ storeId, actorId: actor._id, actorRole: actor.roles[0]!, action: "staff.update", entityType: "staff_user", entityId: targetId, after: { changes } });
  return (await listStaff(storeId)).find((r) => r._id === targetId)!;
}

export { can };
