/**
 * One way to page a list (D-26, DEC-50; ENGINEERING_STANDARDS §4 "queries that
 * serve a list have a limit", §7 "list endpoints paginated").
 *
 * A list endpoint reads `?limit=` and `?cursor=` and answers with the rows as a
 * plain JSON array, exactly as before, plus two headers:
 *
 *   x-total-count   how many rows match the filters, across every page
 *   x-next-cursor   pass back as `?cursor=` for the next page; absent on the last
 *
 * The body stays a bare array on purpose: the shared success shapes are S7-02's
 * decision, and keeping the body means no caller breaks. A cursor (keyset)
 * rather than an offset so a row added or removed between two requests does
 * not shift the next page by one.
 */

import { FastifyReply } from "fastify";
import { z, ZodTypeAny } from "zod";

export const TOTAL_COUNT_HEADER = "x-total-count";
export const NEXT_CURSOR_HEADER = "x-next-cursor";

/** Response headers a browser on another origin may read (see the CORS setup). */
export const PAGE_HEADERS = [TOTAL_COUNT_HEADER, NEXT_CURSOR_HEADER];

/**
 * The `limit` and `cursor` query fields, to merge into a route's filter schema.
 * `cursor` is the route's own cursor schema (an id, a date …).
 */
export function pageQuery<C extends ZodTypeAny>(options: { defaultLimit: number; maxLimit: number; cursor: C }) {
  return z.object({
    limit: z.coerce
      .number({ invalid_type_error: "must be a whole number" })
      .int("must be a whole number")
      .min(1, "must be at least 1")
      .max(options.maxLimit, `must be at most ${options.maxLimit}`)
      .default(options.defaultLimit),
    cursor: options.cursor.optional(),
  });
}

/**
 * Split the `limit + 1` rows a query fetched into this page and the cursor for
 * the next one. Fetching one extra row is how we know another page exists
 * without a second query.
 */
export function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => string): { items: T[]; nextCursor?: string } {
  if (rows.length <= limit) return { items: rows };
  const items = rows.slice(0, limit);
  return { items, nextCursor: cursorOf(items[items.length - 1]) };
}

/** Set the two paging headers on the reply. */
export function setPageHeaders(reply: FastifyReply, total: number, nextCursor?: string) {
  reply.header(TOTAL_COUNT_HEADER, String(total));
  if (nextCursor) reply.header(NEXT_CURSOR_HEADER, nextCursor);
}

/** A calendar date as `YYYY-MM-DD`, rejecting impossible ones such as 2026-02-30. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date as YYYY-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, "is not a real date");

/** `YYYY-MM-DD` of a stored `@db.Date` value (Prisma returns it at UTC midnight). */
export const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
