import { purchaseMetrics, baselineMetrics } from "../analyticsMetrics";
import { FastifyInstance } from "fastify";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { parseQuery } from "../lib/validate";
import { isoDate } from "../lib/pagination";
import { ok } from "../lib/envelope";

const DAY_MS = 24 * 60 * 60 * 1000;
const CHART_DEFAULT_DAYS = 366;
const CHART_MAX_DAYS = 731;

/** The chart's optional date range: `from` ≤ `to`, at most two years apart. */
export const ChartRangeQuery = z
  .object({ from: isoDate.optional(), to: isoDate.optional() })
  .superRefine(({ from, to }, ctx) => {
    if (!from) return;
    const end = to ? new Date(to).getTime() : Date.now();
    const span = (end - new Date(from).getTime()) / DAY_MS;
    // Without `to`, allow one day of slack: "today" in India can be tomorrow in UTC.
    if (to ? span < 0 : span < -1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["from"], message: to ? "must be on or before `to`" : "must not be after today" });
    else if (span > CHART_MAX_DAYS) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["from"], message: `range must be at most ${CHART_MAX_DAYS} days` });
  });

export async function analyticsRoutes(app: FastifyInstance) {
  const prisma: PrismaClient = (app as any).prisma;

  // GET /api/analytics/summary — main dashboard metrics
  //
  // Every figure is a count or sum the database works out (D-26, DEC-51), so
  // the cost of this page does not grow with the number of sales or days
  // logged. Until 29 Nov 2026 it loaded every purchase and every baseline row.
  app.get("/analytics/summary", async () => {
    const [
      totalSessions,
      totalPurchaseEvents,
      purchasingSessions,
      recommendedSessions,
      allSales,
      recommendedSales,
      allRecommendations,
      [preKiosk],
      killThreshold,
    ] = await Promise.all([
      prisma.customerSession.count(),
      prisma.purchaseEvent.count(),
      prisma.customerSession.count({ where: { purchaseEvents: { some: {} } } }),
      prisma.customerSession.count({ where: { purchaseEvents: { some: { wasRecommended: true } } } }),
      prisma.purchaseEvent.aggregate({ _sum: { amount: true } }),
      prisma.purchaseEvent.aggregate({ where: { wasRecommended: true }, _sum: { amount: true }, _count: { _all: true } }),
      prisma.recommendation.count(),
      // A fixed query with no user input. Raw SQL only because Prisma cannot
      // sum a product of two columns, which the weighted units average needs.
      // float8 keeps every value a plain JS number (exact to 2^53).
      prisma.$queryRaw<{ days: number; transactions: number; revenue: number; weightedUnits: number }[]>`
        SELECT COUNT(*)::int AS "days",
               COALESCE(SUM("totalTransactions"), 0)::float8 AS "transactions",
               COALESCE(SUM("totalRevenue"), 0)::float8 AS "revenue",
               COALESCE(SUM("avgUnitsPerCustomer" * "totalTransactions"), 0)::float8 AS "weightedUnits"
        FROM "DailyBaseline" WHERE "isKioskActive" = false`,
      prisma.killThreshold.findFirst({ orderBy: { createdAt: "desc" } }),
    ]);

    const metrics = purchaseMetrics({
      purchasingSessions,
      recommendedSessions,
      totalRevenue: allSales._sum.amount ?? 0,
      recommendedRevenue: recommendedSales._sum.amount ?? 0,
    }, totalSessions);
    const { recommendedPurchaseRate, totalRevenue, recommendedRevenue } = metrics;
    const kioskAvgBasket = metrics.spendPerPurchasingSession;
    const { avgBasket: baselineAvgBasket, avgUnits: baselineAvgUnits } = baselineMetrics(preKiosk);
    // A session is not a receipt. Until POS/footfall/pilot-window data exists,
    // do not compare unlike denominators or issue a pass/fail verdict.
    const pilotVerdict = "INSUFFICIENT_DATA" as const;

    return ok({
      sessions: {
        total: totalSessions,
        withPurchase: metrics.purchasingSessions,
      },
      conversions: {
        totalPurchases: totalPurchaseEvents,
        recommendedSessions: metrics.recommendedSessions,
        recommendedPurchases: recommendedSales._count._all,
        recommendedPurchaseRate: parseFloat(recommendedPurchaseRate.toFixed(4)),
        totalRevenue,
        recommendedRevenue,
      },
      basketValue: {
        kioskPeriod: parseFloat(kioskAvgBasket.toFixed(2)),
        baseline: parseFloat(baselineAvgBasket.toFixed(2)),
        liftPct: null,
        label: "Spend per purchasing session",
      },
      baseline: {
        avgUnitsPerCustomer: parseFloat(baselineAvgUnits.toFixed(2)),
        daysLogged: preKiosk.days,
      },
      recommendations: {
        total: allRecommendations,
      },
      killThreshold: killThreshold
        ? {
            minBasketValueLiftPct: killThreshold.minBasketValueLiftPct,
            minRecommendedPurchaseRate: killThreshold.minRecommendedPurchaseRate,
            minUsageRatePct: killThreshold.minUsageRatePct,
            pilotWeeks: killThreshold.pilotWeeks,
            lockedAt: killThreshold.lockedAt,
          }
        : null,
      pilotVerdict,
    });
  });

  // GET /api/analytics/baseline-chart — daily baseline data for charts
  //
  // A date range rather than pages, since a chart needs a continuous span
  // (D-26, DEC-51). One row per day, so the range itself bounds the rows.
  // Without `from`, the last 366 days; with no `to`, no upper bound, so a day
  // already logged in India (ahead of UTC) is never cut off.
  app.get("/analytics/baseline-chart", async (request) => {
    const { from, to } = parseQuery(ChartRangeQuery, request);
    const end = to ? new Date(to).getTime() : Date.now();
    const start = from ? new Date(from) : new Date(end - CHART_DEFAULT_DAYS * DAY_MS);
    const data = await prisma.dailyBaseline.findMany({
      where: { date: { gte: start, ...(to && { lte: new Date(to) }) } },
      orderBy: { date: "asc" },
      select: {
        date: true,
        totalTransactions: true,
        totalRevenue: true,
        avgBasketValue: true,
        avgUnitsPerCustomer: true,
        isKioskActive: true,
      },
    });
    return ok(data);
  });

  // GET /api/analytics/top-recommendations — which products are recommended most
  app.get("/analytics/top-recommendations", async () => {
    const data = await prisma.recommendation.groupBy({
      by: ["productId"],
      _count: { productId: true },
      _avg: { score: true, rank: true },
      orderBy: { _count: { productId: "desc" } },
      take: 10,
    });

    const productIds = data.map((d) => d.productId);
    const products = await prisma.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, name: true, sku: true, category: true, price: true },
    });
    const productMap = new Map(products.map((p) => [p.id, p]));

    return ok(data.map((d) => ({
      product: productMap.get(d.productId),
      timesRecommended: d._count.productId,
      avgScore: parseFloat((d._avg.score ?? 0).toFixed(4)),
      avgRank: parseFloat((d._avg.rank ?? 0).toFixed(1)),
    })));
  });

  // GET /api/analytics/slow-stock — items with highest daysInStock that are recommended
  app.get("/analytics/slow-stock", async () => {
    return ok(await prisma.product.findMany({
      where: { isActive: true, stockQty: { gt: 0 }, daysInStock: { gt: 30 } },
      orderBy: { daysInStock: "desc" },
      take: 20,
      select: {
        id: true, sku: true, name: true, category: true,
        daysInStock: true, stockQty: true, price: true,
        colorFamily: true, fitType: true,
        _count: { select: { recommendations: true, purchaseEvents: true } },
      },
    }));
  });
}

