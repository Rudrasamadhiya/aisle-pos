import type { ClientSession } from "mongodb";
import { ulid, type AuditLogEntry } from "@aisle/core";
import { col } from "../client";

/**
 * Append to the audit log. Pass the caller's session so the audit row commits
 * or rolls back WITH the change it describes — an audit entry for a price
 * change that never happened is as misleading as a missing one.
 */
export async function audit(
  entry: Omit<AuditLogEntry, "_id" | "occurredAt">,
  session?: ClientSession,
): Promise<void> {
  const log = await col<AuditLogEntry>("auditLog");
  await log.insertOne({ _id: ulid(), occurredAt: new Date(), ...entry }, session ? { session } : {});
}
