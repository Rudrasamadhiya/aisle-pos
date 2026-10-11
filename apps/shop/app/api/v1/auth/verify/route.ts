import { z } from "zod";
import { getDefaultStore, getOrCreateCart, parseBody, route, sealCookie, verifyOtp } from "@aisle/db";

/** Verify the code, return a bearer token, and attach this device's guest cart to the account. */
export const POST = route(async (req) => {
  const b = await parseBody(req, z.object({ phone: z.string().min(10).max(16), code: z.string().regex(/^\d{6}$/), deviceId: z.string().min(8).max(80).optional() }));
  const { session, customer } = await verifyOtp(b.phone, b.code);
  if (b.deviceId) {
    const store = await getDefaultStore();
    await getOrCreateCart(store._id, b.deviceId, customer._id).catch(() => undefined);
  }
  return {
    token: sealCookie(session._id),
    expiresAt: session.expiresAt,
    customer: { id: customer._id, name: customer.name ?? null, phone: customer.phone, tier: customer.loyaltyTier, points: customer.loyaltyPoints, isNew: !customer.name },
  };
});
