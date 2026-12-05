/**
 * Reading the one response envelope on the kiosk (DEC-53), and the failure a
 * screen shows (S7-07, DEC-56).
 *
 * Before S7-07 each caller threw its own fixed sentence and the server's reply
 * was discarded, so "nothing in your size" and "the database is down" looked
 * identical on screen. Now the server's `message` is shown, with its `code`
 * beneath it for the staff member to quote.
 */

import type { ApiFailure, ErrorCode } from "@fitfirst/types";

/**
 * A failure a screen can show. `code` is null when the reply carried no error
 * envelope — the backend is unreachable, or something between us answered with
 * HTML — so the screen shows its own sentence and no code rather than
 * inventing one the server never sent.
 */
export class ScreenError extends Error {
  readonly code: ErrorCode | null;

  constructor(message: string, code: ErrorCode | null) {
    super(message);
    this.name = "ScreenError";
    this.code = code;
  }
}

/** Is this body the failure half of the envelope? */
export function isFailure(body: unknown): body is ApiFailure {
  if (typeof body !== "object" || body === null) return false;
  const failure = body as Partial<ApiFailure>;
  return failure.success === false && typeof failure.error?.message === "string";
}

/**
 * Read `data` out of a successful envelope, or throw a `ScreenError`.
 * `fallback` is used only when there is no error envelope to read.
 */
export async function readData<T>(res: Response, fallback: string): Promise<T> {
  const body = await res.json().catch(() => null);
  if (!res.ok || (body as { success?: unknown })?.success !== true) {
    if (isFailure(body)) throw new ScreenError(body.error.message, body.error.code);
    throw new ScreenError(fallback, null);
  }
  return (body as { data: T }).data;
}
