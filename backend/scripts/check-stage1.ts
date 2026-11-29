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
    await app.register(sensible); app.decorate("prisma", db);
    await app.register(sessionsRoutes); await app.register(recommendationsRoutes);
    await app.register(purchaseEventsRoutes); await app.register(productsRoutes); await app.register(analyticsRoutes);
    await app.register(baselineRoutes);
    const p = await db.product.create({ data: { sku: "TEST-M", name: "Test kurta", category: "KURTA", gender: "WOMEN", colorFamily: "WARM_EARTH", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["M"], price: 100, stockQty: 2 } });
    const input = { requestKey: randomUUID(), skinToneBucket: "WHEATISH", bodyShapeBucket: "RECTANGLE", gender: "WOMEN", sizeInput: "M", preferenceTags: ["KURTA"] };
    const starts = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/sessions", payload: input })));
    assert(starts.every(r => r.statusCode === 201), starts.map(r => r.body).join("\n"));
    assert.equal(starts[0].json().id, starts[1].json().id); assert.equal(await db.customerSession.count(), 1);
    const sessionId = starts[0].json().id;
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
    const recalculated = (await app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } })).json();
    assert.equal(recalculated.recommendations[0].product.name, "Changed name", "Recommendations must be recalculated after an edit");
    assert.deepEqual((await db.customerSession.findUniqueOrThrow({ where: { id: sessionId } })).preferenceTags, edited.preferenceTags);
    assert.equal((await app.inject({ method: "PUT", url: answersUrl, payload: edited, headers: { "x-kiosk-key": input.requestKey } })).statusCode, 200);
    assert.deepEqual((await app.inject({ url: `/sessions/${sessionId}/recommendations`, headers: { "x-kiosk-key": input.requestKey } })).json(), recalculated, "A repeated edit with the same answers must keep the snapshot");
    assert.equal(await db.recommendation.count(), 1);
    const sale = { requestKey: randomUUID(), sessionId, productId: p.id, amount: 100, wasRecommended: false };
    const repeated = await Promise.all([1, 2].map(() => app.inject({ method: "POST", url: "/purchase-events", payload: sale })));
    assert.deepEqual(repeated.map(r => r.statusCode).sort(), [200, 201]);
    assert.equal(await db.purchaseEvent.count(), 1); assert.equal((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockQty, 1);
    assert.equal(repeated[0].json().wasRecommended, true, "Attribution must be calculated by the server");
    assert.equal((await app.inject({ method: "POST", url: "/purchase-events", payload: { ...sale, amount: 999 } })).statusCode, 409);
    assert.equal((await app.inject({ method: "PUT", url: answersUrl, payload: answers, headers: { "x-kiosk-key": input.requestKey } })).statusCode, 409, "Answers must not change after a purchase");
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
    const summary = (await app.inject({ url: "/analytics/summary" })).json();
    assert.equal(summary.sessions.withPurchase, 1); assert.equal(summary.conversions.recommendedPurchaseRate, 1);
    assert.equal(summary.basketValue.kioskPeriod, 200); assert.equal(summary.basketValue.liftPct, null); assert.equal(summary.pilotVerdict, "INSUFFICIENT_DATA");
    // ── D-26 / DEC-45: the summary comes from database totals; lists are paged ──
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
      const s = (await app.inject({ url: "/analytics/summary" })).json();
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
        assert.equal(res.statusCode, 200, res.body); assert.equal(res.headers["x-total-count"], String(expected.length));
        seen.push(...res.json().map((x: { id: string }) => x.id));
        cursor = res.headers["x-next-cursor"] as string | undefined; pages++;
      } while (cursor && pages < 20);
      assert.deepEqual(seen, expected, "Paging must return every product exactly once, in order");
      assert.equal(pages, Math.ceil(expected.length / 3));
      assert.equal((await app.inject({ url: "/products" })).json().length, Math.min(50, expected.length), "Without a limit the first 50 come back");
      const men = await app.inject({ url: "/products?gender=MEN&limit=1" });
      assert.equal(men.headers["x-total-count"], "2", "The total counts only products matching the filters"); assert.equal(men.json().length, 1); assert(men.headers["x-next-cursor"]);
      const gone = await db.product.create({ data: { sku: "GONE", name: "Gone", category: "KURTA", gender: "WOMEN", colorFamily: "WARM_EARTH", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["M"], price: 100, stockQty: 1 } });
      await db.product.delete({ where: { id: gone.id } });
      const afterGone = await app.inject({ url: `/products?cursor=${gone.id}` });
      assert.equal(afterGone.statusCode, 200); assert.deepEqual(afterGone.json(), [], "A cursor whose product was deleted gives an empty page");
      assert.equal((await app.inject({ url: "/products?limit=501" })).statusCode, 400);
      assert.equal((await app.inject({ url: "/products?cursor=junk" })).statusCode, 400);
    }
    // Baseline list: newest days first, each page oldest-first; the cursor walks back.
    {
      const dates = (url: string) => app.inject({ url }).then(r => ({ r, d: r.json().map((x: { date: string }) => x.date.slice(0, 10)) }));
      const p1 = await dates("/baseline?limit=2");
      assert.deepEqual(p1.d, [isoDaysAgo(7), isoDaysAgo(6)]); assert.equal(p1.r.headers["x-total-count"], "5");
      const p2 = await dates(`/baseline?limit=2&cursor=${p1.r.headers["x-next-cursor"]}`);
      assert.deepEqual(p2.d, [isoDaysAgo(9), isoDaysAgo(8)]);
      const p3 = await dates(`/baseline?limit=2&cursor=${p2.r.headers["x-next-cursor"]}`);
      assert.deepEqual(p3.d, [isoDaysAgo(10)]); assert.equal(p3.r.headers["x-next-cursor"], undefined);
      assert.equal((await app.inject({ url: "/baseline?cursor=2026-02-30" })).statusCode, 400);
      // Chart: the last 366 days by default; an explicit range; a bad range is a 400.
      assert.equal((await app.inject({ url: "/analytics/baseline-chart" })).json().length, 5);
      assert.equal((await app.inject({ url: `/analytics/baseline-chart?from=${isoDaysAgo(9)}&to=${isoDaysAgo(7)}` })).json().length, 3);
      assert.equal((await app.inject({ url: `/analytics/baseline-chart?from=${isoDaysAgo(6)}&to=${isoDaysAgo(9)}` })).statusCode, 400);
    }
    console.log("Stage 1 PostgreSQL integration checks passed: migrations, session retry, snapshot consistency, answer edits, access control, purchase retry, last-unit concurrency, rollback, stock validation, metrics, list paging and the summary totals (DEC-45).");
  } finally {
    await app.close(); await db.$disconnect();
    await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await admin.$disconnect();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
