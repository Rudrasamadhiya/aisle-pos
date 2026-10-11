import { z } from "zod";
import { getProfile, parseBody, requireCustomer, route, updateProfile } from "@aisle/db";

export const GET = route(async (req) => {
  const c = await requireCustomer(req);
  return shape(await getProfile(c._id));
});

export const PATCH = route(async (req) => {
  const c = await requireCustomer(req);
  const b = await parseBody(req, z.object({
    name: z.string().min(2).max(80).optional(),
    email: z.string().email().nullable().optional(),
    dietaryMark: z.enum(["veg", "non_veg", "vegan", "egg"]).nullable().optional(),
    consent: z.object({ marketing: z.boolean().optional(), personalisation: z.boolean().optional() }).optional(),
  }));
  return shape(await updateProfile(c._id, b));
});

function shape(p: Awaited<ReturnType<typeof getProfile>>) {
  const c = p.customer;
  return {
    customer: { id: c._id, name: c.name ?? null, phone: c.phone, email: c.email ?? null, tier: c.loyaltyTier, points: c.loyaltyPoints, lifetimeSpend: c.lifetimeSpend, visits: c.visitCount, memberSince: c.createdAt, dietaryMark: c.preferences?.dietaryMark ?? null, consent: c.consent },
    tier: p.tier,
    recentPoints: p.recentPoints.map((e) => ({ id: e._id, type: e.type, points: e.points, at: e.occurredAt })),
  };
}
