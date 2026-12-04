import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import sensible from "@fastify/sensible";
import { registerErrorHandling } from "./errors";
import { id, parseQuery } from "./validate";
import { isoDate, pageOf, pageQuery } from "./pagination";
import { paged } from "./envelope";
import { ChartRangeQuery } from "../routes/analytics";

const CUID = "clz9k2h4x0000qwerty123456";

/** A list of 7 fake rows served through the real helpers. */
async function buildApp() {
  const app = Fastify();
  await app.register(sensible);
  registerErrorHandling(app);
  const rows = Array.from({ length: 7 }, (_, i) => ({ id: `row${i}` }));
  app.get("/list", async (request) => {
    const { limit, cursor } = parseQuery(pageQuery({ defaultLimit: 3, maxLimit: 5, cursor: id }), request);
    const start = cursor ? rows.findIndex((r) => r.id === cursor) + 1 : 0;
    const page = pageOf(rows.slice(start, start + limit + 1), limit, (r) => r.id);
    return paged(page.items, rows.length, page.nextCursor);
  });
  return app;
}

describe("list paging", () => {
  it("uses the default limit and says where the next page starts", async () => {
    const app = await buildApp();
    const res = await app.inject({ url: "/list" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      data: [{ id: "row0" }, { id: "row1" }, { id: "row2" }],
      meta: { total: 7, nextCursor: "row2" },
    });
    // DEC-53 moved these into `meta`; the old headers are gone.
    expect(res.headers["x-total-count"]).toBeUndefined();
    expect(res.headers["x-next-cursor"]).toBeUndefined();
    await app.close();
  });

  it("says nextCursor: null, not a missing field, on the last page", () => {
    expect(paged([{ id: "row6" }], 7)).toEqual({ success: true, data: [{ id: "row6" }], meta: { total: 7, nextCursor: null } });
  });

  it.each(["0", "6", "abc", "1.5", "-1", ""])("rejects limit=%s with the one error shape, naming the field", async (limit) => {
    const app = await buildApp();
    const res = await app.inject({ url: `/list?limit=${limit}` });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("VALIDATION_FAILED");
    expect(res.json().error.details[0].path).toBe("limit");
    await app.close();
  });

  it("rejects a malformed cursor", async () => {
    const app = await buildApp();
    const res = await app.inject({ url: "/list?cursor=not-an-id" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].path).toBe("cursor");
    await app.close();
  });

  it("accepts a well-formed cursor", async () => {
    const app = await buildApp();
    expect((await app.inject({ url: `/list?cursor=${CUID}&limit=5` })).statusCode).toBe(200);
    await app.close();
  });
});

describe("pageOf", () => {
  it("has no next cursor on the last page, even when it is exactly full", () => {
    expect(pageOf([1, 2, 3], 3, String)).toEqual({ items: [1, 2, 3] });
    expect(pageOf([], 3, String)).toEqual({ items: [] });
  });
  it("drops the look-ahead row and points at the last row it keeps", () => {
    expect(pageOf([1, 2, 3, 4], 3, String)).toEqual({ items: [1, 2, 3], nextCursor: "3" });
  });
});

describe("isoDate", () => {
  it("accepts a real date and rejects impossible or badly written ones", () => {
    expect(isoDate.safeParse("2026-11-30").success).toBe(true);
    expect(isoDate.safeParse("2028-02-29").success).toBe(true);
    for (const bad of ["2026-02-30", "2026-13-01", "30-11-2026", "2026-1-5", "yesterday"])
      expect(isoDate.safeParse(bad).success, bad).toBe(false);
  });
});

describe("the baseline chart's date range", () => {
  it("allows no range, a range, and a range of exactly two years", () => {
    expect(ChartRangeQuery.safeParse({}).success).toBe(true);
    expect(ChartRangeQuery.safeParse({ from: "2026-01-01", to: "2026-06-30" }).success).toBe(true);
    expect(ChartRangeQuery.safeParse({ from: "2025-01-01", to: "2027-01-01" }).success).toBe(true); // 730 days
  });
  it("rejects from after to, and a range longer than two years", () => {
    expect(ChartRangeQuery.safeParse({ from: "2026-07-01", to: "2026-06-30" }).success).toBe(false);
    expect(ChartRangeQuery.safeParse({ from: "2024-01-01", to: "2026-06-30" }).success).toBe(false);
  });
  it("lets 'from' be today in India while UTC is still on yesterday, but not a later day", () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const later = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(ChartRangeQuery.safeParse({ from: tomorrow }).success).toBe(true);
    expect(ChartRangeQuery.safeParse({ from: later }).success).toBe(false);
  });
});
