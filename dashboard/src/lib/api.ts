/**
 * The one place the dashboard talks to the API.
 *
 * Every reply is the one envelope (S7-02, DEC-53; types in `@fitfirst/types`):
 *
 *   success  { success: true,  data, meta? }
 *   failure  { success: false, error: { code, message, details? } }
 *
 * `apiFetch` returns `data` and throws an `ApiError` on any failure, so a
 * screen never reads a raw response. `code` is stable and safe to branch on;
 * `message` is display text and may be reworded, so never match on it.
 */

import type { ApiFailure, ApiPage, ErrorCode, PageMeta } from "@fitfirst/types";

/** The server's codes, plus one for a request that never reached it. */
export type ApiErrorCode = ErrorCode | "NETWORK";

export class ApiError extends Error {
  constructor(
    message: string,
    public code: ApiErrorCode,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }

  is(code: ApiErrorCode) {
    return this.code === code;
  }
}

const FALLBACK = "Unable to complete the request. Please try again.";

/** Send a request and return the parsed envelope. Throws `ApiError` on any failure. */
async function request(input: string, init: RequestInit = {}): Promise<{ data: unknown; meta?: unknown } | null> {
  const headers = new Headers(init.headers);
  headers.set("x-fitfirst-request", "1");

  let response: Response;
  try {
    response = await fetch(input, { ...init, credentials: "same-origin", headers });
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection.", "NETWORK", 0);
  }

  // A 204 (e.g. deactivating a product) has no body by design.
  if (response.status === 204) return null;

  const body = (await response.json().catch(() => null)) as
    | { success?: unknown; data?: unknown; meta?: unknown; error?: Partial<ApiFailure["error"]> }
    | null;

  if (!response.ok || body?.success !== true) {
    const error = body?.error;
    if (response.status === 401 && !input.includes("/auth/"))
      window.dispatchEvent(new Event("fitfirst:unauthorized"));

    throw new ApiError(
      error?.message || `${FALLBACK} (${response.status})`,
      error?.code ?? "INTERNAL",
      response.status,
      error?.details,
    );
  }

  return { data: body.data, meta: body.meta };
}

/**
 * Call the API and return `data`. `T` is the endpoint's type from
 * `@fitfirst/types`, e.g. `apiFetch<Product>(…)`. A 204 returns `null`.
 */
export async function apiFetch<T = unknown>(input: string, init: RequestInit = {}): Promise<T> {
  const envelope = await request(input, init);
  return (envelope?.data ?? null) as T;
}

/** Call a list that pages and return its rows plus `meta` (total, next cursor). */
export async function apiFetchPage<T>(input: string, init: RequestInit = {}): Promise<{ data: T[]; meta: PageMeta }> {
  const envelope = await request(input, init);
  return { data: (envelope?.data ?? []) as ApiPage<T>["data"], meta: envelope?.meta as PageMeta };
}
