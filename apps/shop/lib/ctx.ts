import "server-only";
import { customerFromBearer, deviceIdFrom, getDefaultStore } from "@aisle/db";

/** Every shopper request: the store, the device, and (if signed in) the customer. */
export async function shopContext(req: Request, opts: { needDevice?: boolean } = {}) {
  const [store, customer] = await Promise.all([getDefaultStore(), customerFromBearer(req)]);
  const deviceId = opts.needDevice === false ? (req.headers.get("x-device-id") ?? "anonymous") : deviceIdFrom(req);
  return { store, customer, deviceId };
}
