/**
 * HTTP glue shared by the three Next.js apps.
 *
 * `route()` wraps a handler so every error becomes a consistent JSON body
 * `{ error: { code, message, details } }` with the right status. The UI keys
 * its behaviour off `code` (e.g. `approval_required` opens the supervisor-PIN
 * dialog), never off the human message.
 */
import { signValue, unsignValue } from "@aisle/core/tokens";
import { ZodError, type ZodSchema } from "zod";
import { DomainError } from "./errors";
import { getCustomerSession, getStaffSession, type PublicStaff } from "./services/auth";
import type { Customer, StaffRole } from "@aisle/core";

export const STAFF_COOKIE = "aisle_staff";
/** Separate from the till cookie: cookies are shared across ports on one host. */
export const ADMIN_COOKIE = "aisle_admin";
export const CUSTOMER_COOKIE = "aisle_customer";
export const DEVICE_COOKIE = "aisle_device";

const secret = () => {
  const s = process.env.AUTH_SECRET ?? "";
  if (s.length < 32) throw new Error("AUTH_SECRET must be set (32+ chars). Copy .env.example to .env.");
  return s;
};

export const sealCookie = (value: string) => signValue(value, secret());
export const openCookie = (value: string | undefined | null) => (value ? unsignValue(value, secret()) : null);

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? Number(v) : v)), {
    ...init,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...(init.headers ?? {}) },
  });
}

export function errorResponse(e: unknown): Response {
  if (e instanceof DomainError) {
    return json({ error: { code: e.code, message: e.message, details: e.details ?? null } }, { status: e.status });
  }
  if (e instanceof ZodError) {
    const first = e.issues[0];
    return json(
      { error: { code: "invalid", message: first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input", details: { issues: e.issues } } },
      { status: 422 },
    );
  }
  const message = e instanceof Error ? e.message : String(e);
  if (/ECONNREFUSED|Server selection timed out|getaddrinfo/i.test(message)) {
    return json({ error: { code: "db_unavailable", message: "The database is unreachable. Is MongoDB running? (npm run db:up)" } }, { status: 503 });
  }
  console.error("[api] unhandled error", e);
  return json({ error: { code: "internal", message: process.env.NODE_ENV === "production" ? "Something went wrong" : message } }, { status: 500 });
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response | unknown>;

/** Wrap a route handler: errors -> JSON, plain return values -> JSON 200. */
export function route<C = unknown>(handler: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const out = await handler(req, ctx);
      return out instanceof Response ? out : json(out ?? { ok: true });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

export async function parseBody<T>(req: Request, schema: ZodSchema<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new DomainError("invalid_json", "Request body must be JSON", 400);
  }
  return schema.parse(raw);
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function cookieHeader(name: string, value: string, opts: { maxAgeSeconds?: number; clear?: boolean } = {}): string {
  const parts = [`${name}=${opts.clear ? "" : encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (process.env.NODE_ENV === "production") parts.push("Secure");
  parts.push(`Max-Age=${opts.clear ? 0 : opts.maxAgeSeconds ?? 60 * 60 * 12}`);
  return parts.join("; ");
}

export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

/** Resolve and authorise the staff member behind a request. */
export async function requireStaff(req: Request, roles?: StaffRole[], cookieName: string = STAFF_COOKIE): Promise<{ user: PublicStaff; sessionId: string }> {
  const sessionId = openCookie(readCookie(req, cookieName));
  if (!sessionId) throw new DomainError("unauthorized", "Please sign in", 401);
  const found = await getStaffSession(sessionId);
  if (!found) throw new DomainError("unauthorized", "Your session has ended. Please sign in again.", 401);
  if (roles && !found.user.roles.some((r) => roles.includes(r))) throw new DomainError("forbidden", "Your role cannot do that", 403);
  return { user: found.user, sessionId };
}

export async function optionalCustomer(req: Request): Promise<Customer | null> {
  const sessionId = openCookie(readCookie(req, CUSTOMER_COOKIE));
  return sessionId ? getCustomerSession(sessionId) : null;
}

/**
 * Mobile clients: the shopper app sends `Authorization: Bearer <sealed
 * session id>` (cookies are awkward in React Native) and an anonymous
 * `X-Device-Id` so a guest cart survives app restarts without a login.
 */
export function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization");
  return h?.startsWith("Bearer ") ? h.slice(7).trim() : null;
}

export async function customerFromBearer(req: Request): Promise<Customer | null> {
  const token = bearerToken(req);
  const sessionId = token ? openCookie(token) : null;
  return sessionId ? getCustomerSession(sessionId) : null;
}

export async function requireCustomer(req: Request): Promise<Customer> {
  const c = await customerFromBearer(req);
  if (!c) throw new DomainError("unauthorized", "Sign in with your phone number to see this", 401);
  return c;
}

export function deviceIdFrom(req: Request): string {
  const id = req.headers.get("x-device-id") ?? "";
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) throw new DomainError("device_required", "Missing device id", 400);
  return id;
}
