import "dotenv/config";
/** Integration checks use an isolated, disposable PostgreSQL schema. */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import dotenv from "dotenv";
import Fastify from "fastify";
import sensible from "@fastify/sensible";
import { PrismaClient } from "@prisma/client";
import { sessionsRoutes } from "../src/routes/sessions";
import { recommendationsRoutes } from "../src/routes/recommendations";
import { purchaseEventsRoutes } from "../src/routes/purchaseEvents";
import { productsRoutes } from "../src/routes/products";
import { analyticsRoutes } from "../src/routes/analytics";
import { baselineRoutes } from "../src/routes/baseline";
import { registerErrorHandling } from "../src/lib/errors";
import { registerEnvelopeCheck } from "../src/lib/envelope";

dotenv.config();
async function main() {
  const baseUrl = process.env.DATABASE_URL;
  assert(baseUrl, "DATABASE_URL is required");
  const schema = `fitfirst_stage1_test_${randomUUID().replaceAll("-", "")}`;
  const admin = new PrismaClient();
  const url = new URL(baseUrl); url.searchParams.set("schema", schema);
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const app = Fastify();
  try {
    execFileSync(process.execPath, [path.resolve("../node_modules/prisma/build/index.js"), "migrate", "deploy", "--schema", "prisma/schema.prisma"], { env: { ...process.env, DATABASE_URL: url.toString() }, stdio: "inherit" });
    // Same error shape and envelope guard as production: a route that forgets ok() fails here (DEC-53).
    await app.register(sensible); registerErrorHandling(app); registerEnvelopeCheck(app); app.decorate("prisma", db);
    await app.register(sessionsRoutes); await app.register(recommendationsRoutes);
    await app.register(purchaseEventsRoutes); await app.register(productsRoutes); await app.register(analyticsRoutes);
    await app.register(baselineRoutes);
    const p = await db.product.create({ data: { sku: "TEST-M", name: "Test kurta", category: "KURTA", gender: "WOMEN", colorFamily: "WARM_EARTH", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["M"], price: 100, stockQty: 2 } });
    const input = { requestKey: randomUUID(), skinToneBucket: "WHEATISH", bodyShapeBucket: "RECTANGLE", gender: "WOMEN", sizeInput: "M", preferenceTags: ["KURTA"] };
    const starts = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/sessions", payload: input })));
    assert(starts.every(r => r.statusCode === 201), starts.map(r => r.body).join("\n"));
    assert.equal(starts[0].json().success, true, "Every reply carries the envelope (DEC-53)");
    assert.equal(starts[0].json().data.id, starts[1].json().data.id); assert.equal(await db.customerSession.count(), 1);
    const sessionId = starts[0].json().data.id;
    const denied = await app.inject({ url: `/sessions/${sessionId}/recommendations` });
    assert.deepEqual(denied.json(), { success: false, error: { code: "UNAUTHORIZED", message: "This kiosk session is unavailable. Please start again." } });
    assert.equal((await app.inject({ url: `/sessions/${sessionId}` })).statusCode, 401);
    assert.equal((await app.inject({ url: `/sessions/${sessionId}/recommendations` })).statusCode, 401);
    const recs = await Promise.all([1, 2].map(() => app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } })));
    assert(recs.every(r => r.statusCode === 200), recs.map(r => r.body).join("\n"));
    assert.deepEqual(recs[0].json(), recs[1].json()); assert.equal(await db.recommendation.count(), 1);
    await db.product.update({ where: { id: p.id }, data: { name: "Changed name" } });
    const refresh = await app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } });
    assert.deepEqual(refresh.json(), recs[0].json(), "Recommendation snapshots must survive catalogue changes");
    // Edit preferences updates the same session instead of creating a second one.
    const { requestKey: _key, ...answers } = input;
    const edited = { ...answers, preferenceTags: ["KURTA", "SOLID"] };
    const answersUrl = `/sessions/${sessionId}/answers`;
    assert.equal((await app.inject({ method: "PUT", url: answersUrl, payload: edited })).statusCode, 401);
    assert.equal((await app.inject({ method: "PUT", url: answersUrl, payload: edited, headers: { "x-kiosk-key": input.requestKey } })).statusCode, 200);
    assert.equal(await db.customerSession.count(), 1, "Editing answers must not create another session");
    assert.equal(await db.recommendation.count(), 0, "Editing answers must clear the old recommendations");
    const recalculated = (await app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } })).json().data;
    assert.equal(recalculated.recommendations[0].product.name, "Changed name", "Recommendations must be recalculated after an edit");
    assert.deepEqual((await db.customerSession.findUniqueOrThrow({ where: { id: sessionId } })).preferenceTags, edited.preferenceTags);
    assert.equal((await app.inject({ method: "PUT", url: answersUrl, payload: edited, headers: { "x-kiosk-key": input.requestKey } })).statusCode, 200);
    assert.deepEqual((await app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } })).json().data, recalculated, "A repeated edit with the same answers must keep the snapshot");
    assert.equal(await db.recommendation.count(), 1);
    const sale = { requestKey: randomUUID(), sessionId, productId: p.id, amount: 100, wasRecommended: false };
    const repeated = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/purchase-events", payload: sale })));
    assert.deepEqual(repeated.map(r => r.statusCode).sort(), [200, 201]);
    assert.equal(await db.purchaseEvent.count(), 1); assert.equal((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockQty, 1);
    assert.equal(repeated[0].json().data.wasRecommended, true, "Attribution must be calculated by the server");
    assert.equal((await app.inject({ method: "POST", url: "/purchase-events", payload: { ...sale, amount: 999 } })).statusCode, 409);
    const lockedAnswers = await app.inject({ method: "PUT", url: answersUrl, payload: answers, headers: { "x-kiosk-key": input.requestKey } });
    assert.equal(lockedAnswers.statusCode, 409, "Answers must not change after a purchase");
    assert.deepEqual(lockedAnswers.json(), { success: false, error: { code: "CONFLICT", message: "A purchase is already recorded for this visit. Please start again." } });
    const competing = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/purchase-events", payload: { ...sale, requestKey: randomUUID() } })));
    assert.deepEqual(competing.map(r => r.statusCode).sort(), [201, 409]);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockQty, 0); assert.equal(await db.purchaseEvent.count(), 2);
    assert.equal((await app.inject({ method: "PATCH", url: `/products/${p.id}/stock`, payload: { stockQty: -1 } })).statusCode, 400);
    assert.equal((await app.inject({ method: "PATCH", url: `/products/${p.id}/stock`, payload: { stockQty: 1.5 } })).statusCode, 400);
    // Force the final insert to fail after stock is decremented: the transaction must roll back.
    await db.product.update({ where: { id: p.id }, data: { stockQty: 1 } });
    await db.$executeRawUnsafe('ALTER TABLE "PurchaseEvent" ADD CONSTRAINT "test_reject_amount" CHECK (amount <> 9999)');
    const rejected = await app.inject({ method: "POST", url: "/purchase-events", payload: { ...sale, requestKey: randomUUID(), amount: 9999 } });
    assert.equal(rejected.statusCode, 500); assert.equal((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockQty, 1);
    const summary = (await app.inject({ url: "/analytics/summary" })).json().data;
    assert.equal(summary.sessions.withPurchase, 1); assert.equal(summary.conversions.recommendedPurchaseRate, 1);
    assert.equal(summary.basketValue.kioskPeriod, 200); assert.equal(summary.basketValue.liftPct, null); assert.equal(summary.pilotVerdict, "INSUFFICIENT_DATA");
    // ── D-26 / DEC-51: the summary comes from database totals; lists are paged ──
    // More sessions, sales (two near the Int limit, so the sum passes 2^31) and
    // baseline days; the summary must equal the old "load every row and add up" way.
    const isoDaysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const shopper = { skinToneBucket: "WHEATISH", bodyShapeBucket: "RECTANGLE", gender: "WOMEN", sizeInput: "M", preferenceTags: [] } as const;
    const more = await Promise.all([0, 1, 2].map(() => db.customerSession.create({ data: { ...shopper, preferenceTags: [] } })));
    await db.purchaseEvent.createMany({ data: [
      { sessionId: more[0].id, productId: p.id, amount: 1500, wasRecommended: true },
      { sessionId: more[0].id, productId: p.id, amount: 700, wasRecommended: false },
      { sessionId: more[1].id, productId: p.id, amount: 2_000_000_000, wasRecommended: false },
      { sessionId: more[1].id, productId: p.id, amount: 2_000_000_000, wasRecommended: true },
    ] });
    const baselineDays = [10, 9, 8, 7, 6].map((ago, i) => ({ date: new Date(isoDaysAgo(ago)), totalTransactions: 3 + i, totalRevenue: 900 + 137 * i, avgBasketValue: 0, avgUnitsPerCustomer: 1.3 + i / 7, isKioskActive: i >= 3 }));
    await db.dailyBaseline.createMany({ data: baselineDays });
    {
      const events = await db.purchaseEvent.findMany({ select: { sessionId: true, wasRecommended: true, amount: true } });
      const preKioskDays = (await db.dailyBaseline.findMany()).filter(d => !d.isKioskActive);
      const sessionTotal = await db.customerSession.count();
      const buying = new Set(events.map(e => e.sessionId)).size;
      const recSessions = new Set(events.filter(e => e.wasRecommended).map(e => e.sessionId)).size;
      const revenue = events.reduce((s, e) => s + e.amount, 0);
      const recRevenue = events.filter(e => e.wasRecommended).reduce((s, e) => s + e.amount, 0);
      const tx = preKioskDays.reduce((s, d) => s + d.totalTransactions, 0);
      const basket = preKioskDays.reduce((s, d) => s + d.totalRevenue, 0) / tx;
      const units = preKioskDays.reduce((s, d) => s + d.avgUnitsPerCustomer * d.totalTransactions, 0) / tx;
      const s = (await app.inject({ url: "/analytics/summary" })).json().data;
      assert(revenue > 2 ** 31, "the test must push the revenue sum past the 32-bit limit");
      assert.equal(s.sessions.total, sessionTotal); assert.equal(s.sessions.withPurchase, buying);
      assert.equal(s.conversions.totalPurchases, events.length); assert.equal(s.conversions.recommendedSessions, recSessions);
      assert.equal(s.conversions.recommendedPurchases, events.filter(e => e.wasRecommended).length);
      assert.equal(s.conversions.recommendedPurchaseRate, parseFloat((recSessions / sessionTotal).toFixed(4)));
      assert.equal(s.conversions.totalRevenue, revenue); assert.equal(s.conversions.recommendedRevenue, recRevenue);
      assert.equal(s.basketValue.kioskPeriod, parseFloat((revenue / buying).toFixed(2)));
      assert.equal(s.basketValue.baseline, parseFloat(basket.toFixed(2)));
      assert.equal(s.baseline.avgUnitsPerCustomer, parseFloat(units.toFixed(2)));
      assert.equal(s.baseline.daysLogged, preKioskDays.length);
    }
    // Products: page through with ties in daysInStock; every product once, in order.
    await db.product.createMany({ data: Array.from({ length: 7 }, (_, i) => ({ sku: `PAGE-${i}`, name: `Page ${i}`, category: "KURTA" as const, gender: i < 5 ? "WOMEN" as const : "MEN" as const, colorFamily: "WARM_EARTH" as const, pattern: "SOLID" as const, fitType: "REGULAR" as const, sizeRange: ["M"], price: 100, stockQty: 1, daysInStock: i < 5 ? 40 : 10 })) });
    {
      const expected = (await db.product.findMany({ orderBy: [{ daysInStock: "desc" }, { id: "asc" }], select: { id: true } })).map(x => x.id);
      const seen: string[] = []; let cursor: string | undefined; let pages = 0;
      do {
        const res = await app.inject({ url: `/products?limit=3${cursor ? `&cursor=${cursor}` : ""}` });
        assert.equal(res.statusCode, 200, res.body); assert.equal(res.json().meta.total, expected.length);
        seen.push(...res.json().data.map((x: { id: string }) => x.id));
        cursor = res.json().meta.nextCursor ?? undefined; pages++;
      } while (cursor && pages < 20);
      assert.deepEqual(seen, expected, "Paging must return every product exactly once, in order");
      assert.equal(pages, Math.ceil(expected.length / 3));
      assert.equal((await app.inject({ url: "/products" })).json().data.length, Math.min(50, expected.length), "Without a limit the first 50 come back");
      const men = await app.inject({ url: "/products?gender=MEN&limit=1" });
      assert.equal(men.json().meta.total, 2, "The total counts only products matching the filters"); assert.equal(men.json().data.length, 1); assert(men.json().meta.nextCursor);
      assert.equal(men.headers["x-total-count"], undefined, "Paging details moved from headers into meta (DEC-53)");
      const gone = await db.product.create({ data: { sku: "GONE", name: "Gone", category: "KURTA", gender: "WOMEN", colorFamily: "WARM_EARTH", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["M"], price: 100, stockQty: 1 } });
      await db.product.delete({ where: { id: gone.id } });
      const afterGone = await app.inject({ url: `/products?cursor=${gone.id}` });
      assert.equal(afterGone.statusCode, 200); assert.deepEqual(afterGone.json().data, [], "A cursor whose product was deleted gives an empty page");
      assert.equal(afterGone.json().meta.nextCursor, null, "The last page says nextCursor: null");
      assert.equal((await app.inject({ url: "/products?limit=501" })).statusCode, 400);
      assert.equal((await app.inject({ url: "/products?cursor=junk" })).statusCode, 400);
    }
    // Baseline list: newest days first, each page oldest-first; the cursor walks back.
    {
      const dates = (url: string) => app.inject({ url }).then(r => ({ meta: r.json().meta, d: r.json().data.map((x: { date: string }) => x.date.slice(0, 10)) }));
      const p1 = await dates("/baseline?limit=2");
      assert.deepEqual(p1.d, [isoDaysAgo(7), isoDaysAgo(6)]); assert.equal(p1.meta.total, 5);
      const p2 = await dates(`/baseline?limit=2&cursor=${p1.meta.nextCursor}`);
      assert.deepEqual(p2.d, [isoDaysAgo(9), isoDaysAgo(8)]);
      const p3 = await dates(`/baseline?limit=2&cursor=${p2.meta.nextCursor}`);
      assert.deepEqual(p3.d, [isoDaysAgo(10)]); assert.equal(p3.meta.nextCursor, null);
      assert.equal((await app.inject({ url: "/baseline?cursor=2026-02-30" })).statusCode, 400);
      // Chart: the last 366 days by default; an explicit range; a bad range is a 400.
      assert.equal((await app.inject({ url: "/analytics/baseline-chart" })).json().data.length, 5);
      assert.equal((await app.inject({ url: `/analytics/baseline-chart?from=${isoDaysAgo(9)}&to=${isoDaysAgo(7)}` })).json().data.length, 3);
      assert.equal((await app.inject({ url: `/analytics/baseline-chart?from=${isoDaysAgo(6)}&to=${isoDaysAgo(9)}` })).statusCode, 400);
    }
    // ── S7-02 / DEC-53: every remaining staff endpoint answers in the envelope ──
    {
      const get = (url: string) => app.inject({ url }).then(r => { assert.equal(r.statusCode, 200, `${url}: ${r.body}`); return r.json(); });
      assert.deepEqual(await get("/baseline/kill-threshold"), { success: true, data: null }, "No kill threshold yet is data: null, not []");
      assert(Array.isArray((await get("/analytics/top-recommendations")).data));
      assert(Array.isArray((await get("/analytics/slow-stock")).data));
      assert(Array.isArray((await get("/purchase-events")).data));
      assert.equal((await get(`/products/${p.id}`)).data.id, p.id);
      const day = await app.inject({ method: "POST", url: "/baseline", payload: { date: isoDaysAgo(1), totalTransactions: 2, totalRevenue: 500, avgUnitsPerCustomer: 1.5 } });
      assert.equal(day.statusCode, 201); assert.equal(day.json().data.avgBasketValue, 250);
      const created = await app.inject({ method: "POST", url: "/products", payload: { sku: "ENV-1", name: "Envelope", category: "KURTA", gender: "WOMEN", colorFamily: "WHITE", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["xxl"], price: 100, stockQty: 1 } });
      assert.equal(created.statusCode, 201, created.body); assert.deepEqual(created.json().data.sizeRange, ["2XL"], "Sizes are still normalised on the way in");
      const newId = created.json().data.id;
      assert.equal((await app.inject({ method: "PUT", url: `/products/${newId}`, payload: { name: "Envelope 2" } })).json().data.name, "Envelope 2");
      assert.equal((await app.inject({ method: "PATCH", url: `/products/${newId}/stock`, payload: { stockQty: 4 } })).json().data.stockQty, 4);
      assert.equal((await app.inject({ method: "PATCH", url: `/products/${newId}/image`, payload: { imageUrl: "/uploads/x.jpg" } })).json().data.imageUrl, "/uploads/x.jpg");
      const deleted = await app.inject({ method: "DELETE", url: `/products/${newId}` });
      assert.equal(deleted.statusCode, 204); assert.equal(deleted.body, "", "A 204 has no body");
      const csvText = "sku,name,category,gender,colorFamily,pattern,fitType,sizeRange,price,stockQty\nENV-1,Envelope,KURTA,WOMEN,WHITE,SOLID,REGULAR,S;M,100,1\nENV-2,Envelope two,SHIRT,MEN,WHITE,SOLID,SLIM,M,200,2";
      assert.deepEqual((await app.inject({ method: "POST", url: "/products/bulk", payload: { csvText } })).json(), { success: true, data: { createdCount: 1, updatedCount: 1 } });
      const badCsv = await app.inject({ method: "POST", url: "/products/bulk", payload: { csvText: csvText.replace("KURTA", "NOT_A_CATEGORY") } });
      assert.equal(badCsv.statusCode, 400); assert.equal(badCsv.json().success, false); assert.equal(badCsv.json().error.code, "VALIDATION_FAILED");
      // S7-07 / DEC-54: CSV row errors use the one `{ path, message }` shape,
      // with the row and column in `path`, so a screen can point at the cell.
      const csvIssues = badCsv.json().error.details;
      assert.ok(Array.isArray(csvIssues) && csvIssues.length > 0, "A broken CSV row names its issues");
      assert.deepEqual(Object.keys(csvIssues[0]).sort(), ["message", "path"], "CSV details are { path, message } (S7-07)");
      assert.equal(csvIssues[0].path, "row.2.category", "The path names the row and the column");
      assert.match(csvIssues[0].message, /NOT_A_CATEGORY/, "The message still names the bad value");
      // The same shape a form error uses, so one piece of UI renders both.
      const formIssues = (await app.inject({ method: "POST", url: "/products", payload: { sku: "", name: "x" } })).json().error.details;
      assert.deepEqual(Object.keys(formIssues[0]).sort(), ["message", "path"], "Form and CSV errors share one shape (S7-07)");
      const badProduct = await app.inject({ method: "POST", url: "/products", payload: { sku: "", name: "x" } });
      assert.equal(badProduct.statusCode, 400); assert.equal(badProduct.json().success, false);
      assert.equal((await app.inject({ url: "/products?category=NOT_A_CATEGORY" })).statusCode, 400);
    }
    console.log("Stage 1 PostgreSQL integration checks passed: migrations, session retry, snapshot consistency, answer edits, access control, purchase retry, last-unit concurrency, rollback, stock validation, metrics, list paging, the summary totals (DEC-51) and the response envelope on every endpoint (DEC-53) and the one { path, message } validation shape for CSV and form errors alike (S7-07).");
  } finally {
    await app.close(); await db.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
