import { FastifyInstance } from "fastify";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { parseBody, parseQuery } from "../lib/validate";
import { isoDate, pageOf, pageQuery, setPageHeaders, toIsoDate } from "../lib/pagination";

/** One row per calendar day (`date` is unique), so 366 is a year at most. */
const BaselineListQuery = pageQuery({ defaultLimit: 30, maxLimit: 366, cursor: isoDate });

const BaselineSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  totalTransactions: z.number().int().positive(),
  totalRevenue: z.number().int().positive(),
  avgUnitsPerCustomer: z.number().positive(),
  isKioskActive: z.boolean().default(false),
  notes: z.string().optional(),
});

export async function baselineRoutes(app: FastifyInstance) {
  const prisma: PrismaClient = (app as any).prisma;

  // POST /api/baseline — log a daily sales entry (staff manual entry)
  app.post("/baseline", async (request, reply) => {
    const { date, totalTransactions, totalRevenue, avgUnitsPerCustomer, isKioskActive, notes } =
      parseBody(BaselineSchema, request);

    const parsedDate = new Date(date);
    const avgBasketValue = totalRevenue / totalTransactions;

    const entry = await prisma.dailyBaseline.upsert({
      where: { date: parsedDate },
      update: { totalTransactions, totalRevenue, avgBasketValue, avgUnitsPerCustomer, isKioskActive, notes },
      create: { date: parsedDate, totalTransactions, totalRevenue, avgBasketValue, avgUnitsPerCustomer, isKioskActive, notes },
    });

    return reply.code(201).send(entry);
  });

  // GET /api/baseline — the most recent baseline days, a page at a time
  // (D-26, DEC-50). Each page is the newest `limit` days older than `cursor`,
  // returned oldest first as before; `x-next-cursor` is the oldest date on the
  // page, so passing it back loads the days before it.
  app.get("/baseline", async (request, reply) => {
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
    setPageHeaders(reply, total, page.nextCursor);
    return page.items.reverse();
  });

  // GET /api/baseline/kill-threshold — current kill threshold
  app.get("/baseline/kill-threshold", async () => {
    return prisma.killThreshold.findFirst({ orderBy: { createdAt: "desc" } });
  });
}

