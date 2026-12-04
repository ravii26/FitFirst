/**
 * Request schemas (S7-02, DEC-52): the backend validates every JSON body with
 * these, and the frontends get the body types from them (`index.ts`), so a
 * request a screen builds cannot drift from what the server accepts.
 *
 * Import from `@fitfirst/types/schemas`. This entry point needs zod at run
 * time; a frontend that only uses the types imports from `@fitfirst/types`
 * and ships no zod.
 *
 * Rules: shapes and limits only, no logic. Where the backend changes a value
 * (e.g. normalising sizes) it extends these schemas itself.
 */

import { z } from "zod";
import { BODY_SHAPE_BUCKETS, CATEGORIES, COLOR_FAMILIES, FIT_TYPES, GENDERS, PATTERNS, SKIN_TONE_BUCKETS } from "./enums";

/** The largest value a Postgres `Int` column holds. */
export const MAX_INT = 2147483647;

// ── Kiosk ──────────────────────────────────────────────────────────────────

/** A shopper's answers, used to edit a session (`PUT /sessions/:id/answers`). */
export const SessionAnswersSchema = z.object({
  skinToneBucket: z.enum(SKIN_TONE_BUCKETS).default("WHEATISH"),
  bodyShapeBucket: z.enum(BODY_SHAPE_BUCKETS).default("HOURGLASS"),
  gender: z.enum(GENDERS).default("WOMEN"),
  sizeInput: z.string().min(1).max(100).default("M"),
  preferenceTags: z.array(z.string().max(40)).max(30).default([]),
});

/** Start a kiosk session (`POST /sessions`). `requestKey` makes a retry safe. */
export const SessionCreateSchema = SessionAnswersSchema.extend({
  requestKey: z.string().uuid(),
});

// ── Staff dashboard ────────────────────────────────────────────────────────

/** `POST /auth/login`. A malformed PIN is treated as a wrong one (401), not a 400. */
export const LoginSchema = z.object({ pin: z.string().regex(/^\d{4}$/) });

/** Log a sale (`POST /purchase-events`). The server works out `wasRecommended` itself. */
export const PurchaseEventCreateSchema = z.object({
  requestKey: z.string().uuid(),
  sessionId: z.string().min(1),
  productId: z.string().min(1),
  amount: z.number().int().positive().max(MAX_INT),
});

/** The sizes of a product as sent. The backend also normalises them (XXL → 2XL). */
export const SizeRangeSchema = z.array(z.string().trim().min(1).max(20)).min(1).max(40);

/** Add a product (`POST /products`). */
export const ProductCreateSchema = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  category: z.enum(CATEGORIES),
  gender: z.enum(GENDERS),
  colorFamily: z.enum(COLOR_FAMILIES),
  pattern: z.enum(PATTERNS),
  fitType: z.enum(FIT_TYPES),
  sizeRange: SizeRangeSchema,
  price: z.number().int().positive().max(MAX_INT),
  stockQty: z.number().int().min(0).max(MAX_INT),
  daysInStock: z.number().int().min(0).max(MAX_INT).default(0),
  imageUrl: z.string().optional(),
  isActive: z.boolean().default(true),
  aiTagged: z.boolean().default(false),
  aiEngine: z.string().optional(),
  aiConfidence: z.record(z.number()).optional(),
});

/** Edit a product (`PUT /products/:id`): any subset of the fields above. */
export const ProductUpdateSchema = ProductCreateSchema.partial();

/** `PATCH /products/:id/stock`. */
export const StockUpdateSchema = z.object({ stockQty: z.number().int().min(0).max(MAX_INT) });

/** `PATCH /products/:id/image`. */
export const ImageUpdateSchema = z.object({ imageUrl: z.string().max(2000) });

/** `POST /products/bulk`: the CSV file's text. No size limit yet (a product limit, not a type check). */
export const BulkImportSchema = z.object({ csvText: z.string().min(1) });

/** Log a day's sales (`POST /baseline`). Saving a date again replaces that day. */
export const BaselineCreateSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
  totalTransactions: z.number().int().positive(),
  totalRevenue: z.number().int().positive(),
  avgUnitsPerCustomer: z.number().positive(),
  isKioskActive: z.boolean().default(false),
  notes: z.string().optional(),
});
