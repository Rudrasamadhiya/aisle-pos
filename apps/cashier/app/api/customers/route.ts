import { DomainError, findCustomerByPhone, route } from "@aisle/db";
import { maxRedeemable, paise } from "@aisle/core";
import { tillContext } from "@/lib/server";

export const GET = route(async (req) => {
  await tillContext(req);
  const phone = new URL(req.url).searchParams.get("phone") ?? "";
  const c = await findCustomerByPhone(phone);
  if (!c) throw new DomainError("customer_not_found", "No loyalty member with that number", 404);
  return {
    customer: {
      _id: c._id,
      name: c.name ?? null,
      phone: c.phone,
      loyaltyTier: c.loyaltyTier,
      loyaltyPoints: c.loyaltyPoints,
      visitCount: c.visitCount,
      pointsValue: maxRedeemable(c.loyaltyPoints, paise(1_00_00_000)).value,
    },
  };
});
