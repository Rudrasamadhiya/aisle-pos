/**
 * Domain errors carry a stable machine code and an HTTP status, so route
 * handlers can translate them without string-matching messages, and the UI
 * can react to `code` (e.g. show a supervisor-PIN prompt on
 * `approval_required`) instead of parsing prose.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "DomainError";
  }
}

export const notFound = (what: string, details?: Record<string, unknown>) =>
  new DomainError("not_found", `${what} not found`, 404, details);

export const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new DomainError(code, message, 409, details);

export const forbidden = (message = "You do not have permission to do that") =>
  new DomainError("forbidden", message, 403);

export const unauthorized = (message = "Please sign in") => new DomainError("unauthorized", message, 401);

export const invalid = (message: string, details?: Record<string, unknown>) =>
  new DomainError("invalid", message, 422, details);

/** Mongo duplicate-key -> a readable conflict. */
export function isDuplicateKey(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: number }).code === 11000;
}

/** Mongo document-validation failure (the $jsonSchema rejected the write). */
export function isValidationFailure(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: number }).code === 121;
}
