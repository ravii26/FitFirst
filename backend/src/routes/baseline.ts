import { FastifyInstance } from "fastify";
import { PrismaClient } from "@prisma/client";
import { BaselineCreateSchema } from "@fitfirst/types/schemas";
import { parseBody, parseQuery } from "../lib/validate";
import { ok, paged } from "../lib/envelope";
import { isoDate, pageOf, pageQuery, toIsoDate } from "../lib/pagination";

/** One row per calendar day (`date` is unique), so 366 is a year at most. */
const BaselineListQuery = pageQuery({ defaultLimit: 30, maxLimit: 366, cursor: isoDate });

export async function baselineRoutes(app: FastifyInstance) {
  const prisma: PrismaClient = (app as any).prisma;

  // POST /api/baseline — log a daily sales entry (staff manual entry)
  app.post("/baseline", async (request, reply) => {
    const { date, totalTransactions, totalRevenue, avgUnitsPerCustomer, isKioskActive, notes } =
      parseBody(BaselineCreateSchema, request);

    const parsedDate = new Date(date);
    const avgBasketValue = totalRevenue / totalTransactions;

    const entry = await prisma.dailyBaseline.upsert({
      where: { date: parsedDate },
      update: { totalTransactions, totalRevenue, avgBasketValue, avgUnitsPerCustomer, isKioskActive, notes },
      create: { date: parsedDate, totalTransactions, totalRevenue, avgBasketValue, avgUnitsPerCustomer, isKioskActive, notes },
    });

    return reply.code(201).send(ok(entry));
  });

  // GET /api/baseline — the most recent baseline days, a page at a time
  // (D-26, DEC-51). Each page is the newest `limit` days older than `cursor`,
  // returned oldest first as before; `meta.nextCursor` is the oldest date on
  // the page, so passing it back loads the days before it (DEC-53).
  app.get("/baseline", async (request) => {
    const { limit, cursor } = parseQuery(BaselineListQuery, request);
    const [rows, total] = await Promise.all([
      prisma.dailyBaseline.findMany({
        where: cursor ? { date: { lt: new Date(cursor) } } : {},
        orderBy: { date: "desc" },
        take: limit + 1,
      }),
      prisma.dailyBaseline.count(),
    ]);
    const page = pageOf(rows, limit, (day) => toIsoDate(day.date));
    return paged(page.items.reverse(), total, page.nextCursor);
  });

  // GET /api/baseline/kill-threshold — current kill threshold; `data: null` until one is set
  app.get("/baseline/kill-threshold", async () => {
    return ok(await prisma.killThreshold.findFirst({ orderBy: { createdAt: "desc" } }));
  });
}

