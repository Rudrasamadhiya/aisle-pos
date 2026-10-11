import { pingDb, realtime, route } from "@aisle/db";

export const dynamic = "force-dynamic";

export const GET = route(async () => ({ db: await pingDb(), realtime: realtime.status, at: new Date().toISOString() }));
