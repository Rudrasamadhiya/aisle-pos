/**
 * Authentication
 * ==============
 *
 * Staff:    email or employee code + password (Argon2id), with lockout.
 * Till:     a short supervisor PIN for approvals (void, big discount).
 * Shoppers: phone + one-time code. Shopping never requires login — a guest
 *           cart works — login only unlocks order history and loyalty.
 *
 * Sessions are server-side documents with a TTL index; the cookie carries
 * only a signed session id. That makes "sign out everywhere" and "revoke a
 * fired employee" a single update, which a stateless JWT cannot do.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { newOpaqueToken, newOtp, ulid, type Customer, type Paise, type StaffRole, type StaffUser } from "@aisle/core";
import { col } from "../client";
import { DomainError, forbidden, unauthorized } from "../errors";
import { rateLimit } from "./ratelimit";

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const STAFF_SESSION_HOURS = 12; // one long shift
const CUSTOMER_SESSION_DAYS = 30;
const OTP_TTL_MINUTES = 5;
const OTP_MAX_ATTEMPTS = 5;

// OWASP 2024 baseline for Argon2id: m=19 MiB, t=2, p=1.
const ARGON_OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export const hashSecret = (plain: string) => hash(plain, ARGON_OPTS);

async function verifySecret(hashValue: string | null | undefined, plain: string): Promise<boolean> {
  if (!hashValue) return false;
  try {
    return await verify(hashValue, plain);
  } catch {
    return false;
  }
}

/**
 * A real Argon2 hash of a throwaway value. When the email does not exist we
 * still run a verify against this, so "no such user" and "wrong password"
 * take the same time — otherwise response timing reveals which emails are
 * staff accounts.
 */
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hash("timing-equaliser", ARGON_OPTS));

export interface SessionDoc {
  _id: string;
  subjectId: string;
  subjectType: "staff" | "customer";
  storeId?: string | null;
  userAgent?: string | null;
  createdAt: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
}

async function createSession(subjectId: string, subjectType: SessionDoc["subjectType"], hours: number, extra: Partial<SessionDoc> = {}) {
  const sessions = await col<SessionDoc>("sessions");
  const doc: SessionDoc = {
    _id: newOpaqueToken(24),
    subjectId,
    subjectType,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + hours * 3_600_000),
    revokedAt: null,
    ...extra,
  };
  await sessions.insertOne(doc);
  return doc;
}

export type PublicStaff = Pick<StaffUser, "_id" | "name" | "email" | "employeeCode" | "roles" | "storeIds" | "permissions">;

const toPublicStaff = (u: StaffUser): PublicStaff => ({
  _id: u._id,
  name: u.name,
  email: u.email,
  employeeCode: u.employeeCode,
  roles: u.roles,
  storeIds: u.storeIds,
  permissions: u.permissions ?? [],
});

export async function staffLogin(
  identifier: string,
  password: string,
  meta: { ip?: string; userAgent?: string; requiredRoles?: StaffRole[] } = {},
): Promise<{ session: SessionDoc; user: PublicStaff }> {
  const id = identifier.trim();
  const limit = await rateLimit(`login:${meta.ip ?? "unknown"}`, 20, 600);
  if (!limit.allowed) {
    throw new DomainError("rate_limited", `Too many sign-in attempts. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`, 429);
  }

  const users = await col<StaffUser>("staffUsers");
  const user = await users.findOne({
    $or: [{ email: id.toLowerCase() }, { employeeCode: id.toUpperCase() }],
    archivedAt: null,
  });

  if (!user) {
    await verifySecret(await getDummyHash(), password);
    throw unauthorized("Incorrect email or password");
  }

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new DomainError("locked", `Account locked after repeated failures. Try again in ${mins} min or ask a manager.`, 423);
  }

  const ok = await verifySecret(user.passwordHash, password);
  if (!ok) {
    const failed = user.failedLoginCount + 1;
    await users.updateOne(
      { _id: user._id },
      {
        $set: {
          failedLoginCount: failed >= MAX_FAILED_LOGINS ? 0 : failed,
          lockedUntil: failed >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null,
          updatedAt: new Date(),
        },
      },
    );
    throw unauthorized(
      failed >= MAX_FAILED_LOGINS
        ? `Too many attempts — account locked for ${LOCKOUT_MINUTES} minutes`
        : `Incorrect email or password (${MAX_FAILED_LOGINS - failed} attempt(s) left)`,
    );
  }

  if (!user.isActive) throw forbidden("This account has been deactivated");
  if (meta.requiredRoles && !user.roles.some((r) => meta.requiredRoles!.includes(r))) {
    throw forbidden("Your role cannot sign in to this app");
  }

  await users.updateOne(
    { _id: user._id },
    { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date(), updatedAt: new Date() } },
  );
  const session = await createSession(user._id, "staff", STAFF_SESSION_HOURS, {
    storeId: user.storeIds[0] ?? null,
    userAgent: meta.userAgent?.slice(0, 200) ?? null,
  });
  return { session, user: toPublicStaff(user) };
}

export async function getStaffSession(sessionId: string): Promise<{ session: SessionDoc; user: PublicStaff } | null> {
  const sessions = await col<SessionDoc>("sessions");
  const session = await sessions.findOne({ _id: sessionId, subjectType: "staff", revokedAt: null, expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const users = await col<StaffUser>("staffUsers");
  const user = await users.findOne({ _id: session.subjectId, isActive: true, archivedAt: null });
  return user ? { session, user: toPublicStaff(user) } : null;
}

export async function revokeSession(sessionId: string): Promise<void> {
  const sessions = await col<SessionDoc>("sessions");
  await sessions.updateOne({ _id: sessionId }, { $set: { revokedAt: new Date() } });
}

/**
 * Supervisor approval at the till. A manager walks over and types their
 * employee code and PIN on the cashier's screen; the approval is bound to
 * this one action and recorded against the manager's id.
 */
export async function verifySupervisor(
  storeId: string,
  employeeCode: string,
  pin: string,
  allowedRoles: StaffRole[] = ["owner", "admin", "manager"],
): Promise<PublicStaff> {
  const limit = await rateLimit(`pin:${storeId}:${employeeCode.toUpperCase()}`, 5, 300);
  if (!limit.allowed) throw new DomainError("rate_limited", "Too many PIN attempts for this supervisor. Wait 5 minutes.", 429);

  const users = await col<StaffUser>("staffUsers");
  const user = await users.findOne({ employeeCode: employeeCode.trim().toUpperCase(), storeIds: storeId, isActive: true, archivedAt: null });
  const ok = await verifySecret(user?.tillPinHash ?? (await getDummyHash()), pin);
  if (!user || !ok) throw new DomainError("approval_denied", "Supervisor code or PIN is incorrect", 403);
  if (!user.roles.some((r) => allowedRoles.includes(r))) {
    throw new DomainError("approval_denied", `${user.name} is not allowed to approve this`, 403);
  }
  return toPublicStaff(user);
}

export const hasRole = (user: Pick<StaffUser, "roles">, ...roles: StaffRole[]) => user.roles.some((r) => roles.includes(r));

// ---------------------------------------------------------------------------
// Shopper OTP login
// ---------------------------------------------------------------------------

function otpDigest(phone: string, otp: string): string {
  const secret = process.env.AUTH_SECRET ?? "";
  if (secret.length < 32) throw new Error("AUTH_SECRET is not configured");
  // HMAC rather than Argon2: a 6-digit code is protected by its 5-minute
  // life and 5-attempt cap, not by hash cost. The phone is in the MAC so a
  // digest cannot be replayed against another account.
  return createHmac("sha256", secret).update(`${phone}:${otp}`).digest("hex");
}

export function normalisePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  throw new DomainError("invalid_phone", "Enter a valid 10-digit Indian mobile number", 422);
}

/**
 * Issue a login code. There is no SMS gateway in this project, so outside
 * production the code is returned in the response (and shown on screen as a
 * clearly labelled "demo code"). In production the same function would hand
 * it to an SMS provider and return nothing.
 */
export async function requestOtp(rawPhone: string, ip?: string): Promise<{ phone: string; devCode?: string; expiresInSeconds: number }> {
  const phone = normalisePhone(rawPhone);
  const perPhone = await rateLimit(`otp:${phone}`, 3, 600);
  const perIp = await rateLimit(`otp-ip:${ip ?? "unknown"}`, 10, 600);
  if (!perPhone.allowed || !perIp.allowed) {
    throw new DomainError("rate_limited", "Too many codes requested. Please wait a few minutes.", 429);
  }

  const otp = newOtp(6);
  const customers = await col<Customer>("customers");
  const now = new Date();
  await customers.updateOne(
    { phone },
    {
      $set: { otpHash: otpDigest(phone, otp), otpExpiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60_000), otpAttempts: 0, updatedAt: now },
      $setOnInsert: {
        _id: ulid(),
        phone,
        loyaltyTier: "bronze",
        loyaltyPoints: 0,
        lifetimeSpend: 0 as Paise,
        visitCount: 0,
        consent: { marketing: false, personalisation: true, updatedAt: now },
        createdAt: now,
      },
    },
    { upsert: true },
  );

  return {
    phone,
    expiresInSeconds: OTP_TTL_MINUTES * 60,
    ...(process.env.NODE_ENV !== "production" ? { devCode: otp } : {}),
  };
}

export async function verifyOtp(rawPhone: string, otp: string): Promise<{ session: SessionDoc; customer: Customer }> {
  const phone = normalisePhone(rawPhone);
  const customers = await col<Customer>("customers");
  // Atomically consume an attempt BEFORE comparing, so parallel guesses
  // cannot all slip under the cap.
  const customer = await customers.findOneAndUpdate(
    { phone, otpHash: { $ne: null }, otpExpiresAt: { $gt: new Date() }, otpAttempts: { $lt: OTP_MAX_ATTEMPTS } },
    { $inc: { otpAttempts: 1 } },
    { returnDocument: "after" },
  );
  if (!customer || !customer.otpHash) {
    throw new DomainError("otp_invalid", "That code has expired or too many attempts were made. Request a new one.", 401);
  }

  const expected = Buffer.from(customer.otpHash, "hex");
  const actual = Buffer.from(otpDigest(phone, otp.trim()), "hex");
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    const left = OTP_MAX_ATTEMPTS - customer.otpAttempts;
    throw new DomainError("otp_invalid", left > 0 ? `Incorrect code. ${left} attempt(s) left.` : "Incorrect code. Request a new one.", 401);
  }

  await customers.updateOne(
    { _id: customer._id },
    { $set: { otpHash: null, otpExpiresAt: null, otpAttempts: 0, lastSeenAt: new Date(), updatedAt: new Date() } },
  );
  const session = await createSession(customer._id, "customer", CUSTOMER_SESSION_DAYS * 24);
  return { session, customer };
}

export async function getCustomerSession(sessionId: string): Promise<Customer | null> {
  const sessions = await col<SessionDoc>("sessions");
  const session = await sessions.findOne({ _id: sessionId, subjectType: "customer", revokedAt: null, expiresAt: { $gt: new Date() } });
  if (!session) return null;
  const customers = await col<Customer>("customers");
  return customers.findOne({ _id: session.subjectId, archivedAt: null }, { projection: { otpHash: 0 } });
}
