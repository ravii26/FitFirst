/**
 * One envelope for every JSON response (S7-02, DEC-53).
 *
 *   success  { "success": true,  "data": …, "meta"?: { "total": 47, "nextCursor": "…" | null } }
 *   failure  { "success": false, "error": { "code": "NOT_FOUND", "message": "…", "details"?: … } }
 *
 * `data` is `null`, never `[]`, when there is nothing to return. `meta` is
 * there only on lists that page. HTTP status codes are unchanged, so a client
 * may check either `success` or the status. Not wrapped: a `DELETE` answers
 * 204 with no body, and files under `/uploads/` are files.
 */

import type { ErrorCode } from "./errors";

/** Paging details for a list that pages (DEC-51, moved from headers by DEC-53). */
export interface PageMeta {
  /** How many rows match the filters, across every page. */
  total: number;
  /** Pass back as `?cursor=` for the next page; `null` on the last page. */
  nextCursor: string | null;
}

export interface ApiSuccess<T, M = undefined> {
  success: true;
  data: T;
  meta?: M;
}

/** A list that pages: `meta` is always there. */
export interface ApiPage<T> {
  success: true;
  data: T[];
  meta: PageMeta;
}

export interface ApiFailure {
  success: false;
  error: { code: ErrorCode; message: string; details?: unknown };
}

export type ApiResponse<T, M = undefined> = ApiSuccess<T, M> | ApiFailure;
