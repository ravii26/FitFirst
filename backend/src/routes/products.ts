import { normalizeSize } from "../scoring/sizes";
import { FastifyInstance } from "fastify";
import { z } from "zod";
import { PrismaClient } from "@prisma/client";
import { CATEGORIES, COLOR_FAMILIES, FIT_TYPES, GENDERS, PATTERNS } from "@fitfirst/types";
import {
  BulkImportSchema, ImageUpdateSchema, ProductCreateSchema as SharedProductCreateSchema, StockUpdateSchema,
} from "@fitfirst/types/schemas";
import { badRequest, type FieldIssue } from "../lib/errors";
import { booleanParam, id as idSchema, parseBody, parseIdParams, parseQuery } from "../lib/validate";
import { ok, paged } from "../lib/envelope";
import { pageOf, pageQuery } from "../lib/pagination";

/**
 * The shared product schema (`@fitfirst/types`, S7-02), plus the one piece of
 * logic that stays here: sizes are normalised as they arrive (XXL → 2XL).
 */
const ProductCreateSchema = SharedProductCreateSchema.extend({
  sizeRange: z.array(z.string().trim().min(1).max(20).transform(normalizeSize)).min(1).max(40),
});

const ProductUpdateSchema = ProductCreateSchema.partial();

/**
 * The catalogue filters. Every value arrives as text, and an unknown enum used
 * to reach Prisma and surface as a 500; now it is a 400 naming the filter.
 */
const ProductFilterSchema = z.object({
  category: z.enum(CATEGORIES).optional(),
  gender: z.enum(GENDERS).optional(),
  isActive: booleanParam.optional(),
  search: z.string().trim().max(200).optional(),
});

/**
 * The catalogue list, a page at a time (D-26, DEC-51). The dashboard asks for
 * up to 500 so its screens behave as before; the Stage 2 screens will page.
 */
const ProductListQuery = ProductFilterSchema.merge(pageQuery({ defaultLimit: 50, maxLimit: 500, cursor: idSchema }));

export async function productsRoutes(app: FastifyInstance) {
  const prisma: PrismaClient = (app as any).prisma;

  // GET /api/products — list products, a page at a time (see lib/pagination.ts)
  app.get("/products", async (request) => {
    const { category, gender, isActive, search, limit, cursor } = parseQuery(ProductListQuery, request);
    const where = {
      ...(category && { category }),
      ...(gender && { gender }),
      ...(isActive !== undefined && { isActive }),
      ...(search && { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { sku: { contains: search, mode: "insensitive" as const } }] }),
    };
    const [rows, total] = await Promise.all([
      prisma.product.findMany({
        where,
        // Slowest-moving stock first, as before; the id breaks ties so a page
        // boundary never skips or repeats a product with the same daysInStock.
        orderBy: [{ daysInStock: "desc" }, { id: "asc" }],
        take: limit + 1,
        // A cursor whose product was deleted gives an empty page, not an error.
        ...(cursor && { cursor: { id: cursor }, skip: 1 }),
      }),
      prisma.product.count({ where }),
    ]);
    const page = pageOf(rows, limit, (product) => product.id);
    return paged(page.items, total, page.nextCursor);
  });

  // GET /api/products/:id
  app.get<{ Params: { id: string } }>("/products/:id", async (request, reply) => {
    const { id } = parseIdParams(request, "Product not found");
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        _count: { select: { recommendations: true, purchaseEvents: true } },
      },
    });
    if (!product) return reply.notFound("Product not found");
    return ok(product);
  });

  // POST /api/products — create new product
  app.post("/products", async (request, reply) => {
    const data = parseBody(ProductCreateSchema, request);
    const product = await prisma.product.create({ data: data as any });
    return reply.code(201).send(ok(product));
  });

  // PUT /api/products/:id — update product details
  app.put<{ Params: { id: string } }>("/products/:id", async (request) => {
    const data = parseBody(ProductUpdateSchema, request);
    const { id } = parseIdParams(request, "Product not found");
    // A missing id surfaces as Prisma P2025, which the error handler maps to NOT_FOUND.
    return ok(await prisma.product.update({
      where: { id },
      data: data as any,
    }));
  });

  // PATCH /api/products/:id/image — update product image URL
  app.patch<{ Params: { id: string } }>("/products/:id/image", async (request, reply) => {
    const { imageUrl } = parseBody(
      ImageUpdateSchema,
      request,
      "A valid image URL is required",
    );
    const { id } = parseIdParams(request, "Product not found");
    try {
      return ok(await prisma.product.update({
        where: { id },
        data: { imageUrl },
      }));
    } catch (error) {
      throw error;
    }
  });

  // PATCH /api/products/:id/stock — quick stock update
  app.patch<{ Params: { id: string } }>("/products/:id/stock", async (request, reply) => {
    const { stockQty } = parseBody(
      StockUpdateSchema,
      request,
      "Stock must be a nonnegative whole number",
    );
    const { id } = parseIdParams(request, "Product not found");
    try {
      return ok(await prisma.product.update({
        where: { id },
        data: { stockQty },
      }));
    } catch (error) {
      throw error;
    }
  });

  // DELETE /api/products/:id — soft delete (sets isActive = false)
  app.delete<{ Params: { id: string } }>("/products/:id", async (request, reply) => {
    const { id } = parseIdParams(request, "Product not found");
    try {
      await prisma.product.update({
        where: { id },
        data: { isActive: false },
      });
      // 204 has no body, so there is nothing to wrap (DEC-53).
      return reply.code(204).send();
    } catch (error) {
      throw error;
    }
  });

  // POST /api/products/bulk — bulk import products via CSV text
  app.post("/products/bulk", async (request, reply) => {
    // Was `request.body as { csvText: string }`: a non-string csvText reached
    // `.split()` and became a 500. No maximum length is set here — that is a
    // product limit, not a type check (see the import limits note in S7-04).
    const { csvText } = parseBody(
      BulkImportSchema,
      request,
      "csvText is required in body",
    );

    const lines = csvText.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length < 2) {
      return reply.badRequest("CSV must contain at least a header and one product row");
    }

    const headers = lines[0].split(",").map(h => h.trim().toLowerCase());
    
    // Validate required headers
    const required = ["sku", "name", "category", "gender", "colorfamily", "pattern", "fittype", "sizerange", "price", "stockqty"];
    for (const req of required) {
      if (!headers.includes(req)) {
        return reply.badRequest(`Missing required CSV header column: '${req}'`);
      }
    }

    // Helper to parse CSV row (handles quotes)
    const parseRow = (rowText: string): string[] => {
      const result: string[] = [];
      let current = "";
      let inQuotes = false;
      for (let i = 0; i < rowText.length; i++) {
        const char = rowText[i];
        if (char === '"') {
          inQuotes = !inQuotes;
        } else if (char === ',' && !inQuotes) {
          result.push(current.trim());
          current = "";
        } else {
          current += char;
        }
      }
      result.push(current.trim());
      return result;
    };

    const productsToCreate: any[] = [];
    // `FieldIssue[]`, the same `{ path, message }` every other validation error
    // sends (S7-07, DEC-54). `path` is `row.<line>.<column>`, or `row.<line>`
    // when the whole row is wrong, so a screen can point at the cell.
    const errors: FieldIssue[] = [];
    const rowIssue = (line: number, column: string | null, message: string) =>
      errors.push({ path: column ? `row.${line}.${column}` : `row.${line}`, message });

    // Valid values: the shared lists (`@fitfirst/types`, S7-02), not copies.
    const categories = new Set<string>(CATEGORIES);
    const genders = new Set<string>(GENDERS);
    const colors = new Set<string>(COLOR_FAMILIES);
    const patterns = new Set<string>(PATTERNS);
    const fits = new Set<string>(FIT_TYPES);

    for (let idx = 1; idx < lines.length; idx++) {
      const row = parseRow(lines[idx]);
      if (row.length < required.length) {
        rowIssue(idx + 1, null, `Expected at least ${required.length} columns, found ${row.length}`);
        continue;
      }

      const getVal = (colName: string): string => {
        const i = headers.indexOf(colName);
        return i !== -1 && row[i] ? row[i].replace(/^"|"$/g, "") : "";
      };

      const sku = getVal("sku");
      const name = getVal("name");
      const category = getVal("category").toUpperCase();
      const gender = getVal("gender").toUpperCase();
      const colorFamily = getVal("colorfamily").toUpperCase();
      const pattern = getVal("pattern").toUpperCase();
      const fitType = getVal("fittype").toUpperCase();
      const sizeRangeRaw = getVal("sizerange");
      const priceRaw = getVal("price");
      const stockQtyRaw = getVal("stockqty");
      const daysInStockRaw = getVal("daysinstock") || "0";
      const imageUrl = getVal("imageurl");

      if (!sku) rowIssue(idx + 1, "sku", "SKU is required");
      if (!name) rowIssue(idx + 1, "name", "Name is required");

      if (!categories.has(category)) {
        rowIssue(idx + 1, "category", `Invalid category '${category}'.`);
      }
      if (!genders.has(gender)) {
        rowIssue(idx + 1, "gender", `Invalid gender '${gender}'.`);
      }
      if (!colors.has(colorFamily)) {
        rowIssue(idx + 1, "colorFamily", `Invalid colorFamily '${colorFamily}'.`);
      }
      if (!patterns.has(pattern)) {
        rowIssue(idx + 1, "pattern", `Invalid pattern '${pattern}'.`);
      }
      if (!fits.has(fitType)) {
        rowIssue(idx + 1, "fitType", `Invalid fitType '${fitType}'.`);
      }

      const price = Number(priceRaw);
      if (!Number.isInteger(price) || price <= 0 || price > 2147483647) {
        rowIssue(idx + 1, "price", `Invalid price '${priceRaw}'. Must be a positive integer`);
      }

      const stockQty = Number(stockQtyRaw);
      if (!Number.isInteger(stockQty) || !stockQtyRaw.trim() || stockQty < 0 || stockQty > 2147483647) {
        rowIssue(idx + 1, "stockQty", `Invalid stockQty '${stockQtyRaw}'. Must be a non-negative integer`);
      }

      const daysInStock = Number(daysInStockRaw);
      if (!Number.isInteger(daysInStock) || daysInStock < 0 || daysInStock > 2147483647) {
        rowIssue(idx + 1, "daysInStock", `Invalid daysInStock '${daysInStockRaw}'. Must be a non-negative integer`);
      }

      const sizeRange = sizeRangeRaw.split(";").map(s => s.trim()).filter(s => s.length > 0);
      if (sizeRange.length === 0) {
        rowIssue(idx + 1, "sizeRange", "sizeRange must contain at least one size separated by semicolons (e.g. S;M;L)");
      }

      if (errors.length === 0) {
        productsToCreate.push({
          sku,
          name,
          category,
          gender,
          colorFamily,
          pattern,
          fitType,
          sizeRange,
          price,
          stockQty,
          daysInStock,
          imageUrl: imageUrl || null,
          isActive: true,
        });
      }
    }

    if (errors.length > 0) {
      throw badRequest("CSV validation failed", errors.slice(0, 100));
    }

    let createdCount = 0;
    let updatedCount = 0;

    await prisma.$transaction(async (tx) => {
      for (const p of productsToCreate) {
        const existing = await tx.product.findUnique({ where: { sku: p.sku } });
        if (existing) {
          await tx.product.update({
            where: { sku: p.sku },
            data: p,
          });
          updatedCount++;
        } else {
          await tx.product.create({
            data: p,
          });
          createdCount++;
        }
      }
    });

    // Was { success, message, createdCount, updatedCount }; the dashboard writes its own sentence.
    return ok({ createdCount, updatedCount });
  });
}
