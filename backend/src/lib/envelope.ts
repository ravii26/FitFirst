/**
 * One envelope for every JSON response (S7-02, DEC-53).
 *
 *   success  { "success": true,  "data": …, "meta"?: { "total", "nextCursor" } }
 *   failure  { "success": false, "error": { "code", "message", "details"? } }   (lib/errors.ts)
 *
 * Every route returns `ok(data)` or, for a list that pages, `paged(...)`.
 * `data` is `null`, never `[]`, when there is nothing. A `DELETE` answering
 * 204 has no body, and files under `/uploads/` are files: neither is wrapped.
 *
 * `registerEnvelopeCheck` catches a route that forgets: outside production
 * the reply fails loudly (so a test or a developer sees it at once); in
 * production it is logged and sent as it is, so a shop never loses a screen
 * over it.
 */

import { FastifyInstance } from "fastify";
import type { ApiPage, ApiSuccess } from "@fitfirst/types";
import { isProduction } from "./config";

/** A successful reply. `undefined` becomes `null` so `data` is always there. */
export function ok<T>(data: T): ApiSuccess<T> {
  return { success: true, data: data === undefined ? (null as T) : data };
}

/** One page of a list, with the total across every page and the cursor for the next. */
export function paged<T>(items: T[], total: number, nextCursor?: string): ApiPage<T> {
  return { success: true, data: items, meta: { total, nextCursor: nextCursor ?? null } };
}

function isEnveloped(payload: unknown): boolean {
  return typeof payload === "object" && payload !== null && typeof (payload as { success?: unknown }).success === "boolean";
}

export function registerEnvelopeCheck(app: FastifyInstance) {
  // Runs for every object a route sends (not for files, streams, strings or an empty 204).
  app.addHook("preSerialization", async (request, reply, payload) => {
    if (isEnveloped(payload)) return payload;
    const where = `${request.method} ${request.routeOptions?.url ?? request.url}`;
    if (isProduction()) {
      request.log.error({ route: where }, "Response sent without the { success, data } envelope (DEC-53)");
      return payload;
    }
    throw new Error(`${where} sent a response without the { success, data } envelope (DEC-53). Return ok(data) or paged(...).`);
  });
}
