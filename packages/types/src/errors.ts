/**
 * Stable error codes (S7-04, S7-02). A frontend branches on `code`; `message`
 * is display text and may be reworded at any time, so never match on it.
 * Add a new code here rather than reusing a loose fit.
 */
export const ERROR_CODES = [
  "VALIDATION_FAILED",
  "NOT_FOUND",
  "CONFLICT",
  "ALREADY_EXISTS",
  "UNAUTHORIZED",
  "FORBIDDEN",
  /** The kiosk session is gone or its request key does not match. */
  "SESSION_UNAVAILABLE",
  /** A stock value was negative, fractional or above what is on hand. */
  "STOCK_INVALID",
  "INVALID_IMAGE",
  "PAYLOAD_TOO_LARGE",
  "RATE_LIMITED",
  /** The garment tagger is unreachable or returned an error. */
  "AI_UNAVAILABLE",
  /** The server is running but something it needs is not configured. */
  "NOT_CONFIGURED",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** One field that failed validation. `path` is dotted, e.g. `answers.sizeInput`. */
export interface FieldIssue {
  path: string;
  message: string;
}
