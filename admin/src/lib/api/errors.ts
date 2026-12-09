/** Error thrown for any non-2xx backend response. Safe to import from client code (type only use). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(message || code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * The backend answers with `{ code, message?, details? }` for domain errors and with the
 * Nest default `{ statusCode, message: string | string[], error }` for guards/validation.
 */
export function parseErrorBody(status: number, body: unknown): ApiError {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const rawMessage = b.message;
  const message = Array.isArray(rawMessage)
    ? rawMessage.join(", ")
    : typeof rawMessage === "string"
      ? rawMessage
      : undefined;

  let code: string;
  if (typeof b.code === "string") code = b.code;
  else if (status === 400 && Array.isArray(rawMessage)) code = "VALIDATION";
  else if (status === 401) code = "UNAUTHENTICATED";
  else if (status === 403) code = "FORBIDDEN";
  else if (status === 404) code = "NOT_FOUND";
  else code = `HTTP_${status}`;

  return new ApiError(status, code, message, b.details);
}

/** Serializable result returned from Server Actions. */
export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message?: string };

export function actionError(e: unknown): { ok: false; code: string; message?: string } {
  if (e instanceof ApiError) return { ok: false, code: e.code, message: e.message };
  // Rethrow framework control-flow errors (redirect/notFound) untouched.
  if (e && typeof e === "object" && "digest" in e) throw e;
  return { ok: false, code: "UNKNOWN", message: e instanceof Error ? e.message : undefined };
}

/** Localised message for an error code, with a generic fallback. */
export function errorMessage(
  errors: Record<string, string>,
  code: string,
  fallback?: string,
): string {
  return errors[code] ?? errors.UNKNOWN ?? fallback ?? code;
}
