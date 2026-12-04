/**
 * @fitfirst/types — what crosses the wire between the backend, dashboard and
 * kiosk (S7-02, DEC-52). No logic and no run-time dependency here; the zod
 * request schemas live in `@fitfirst/types/schemas`.
 */

export * from "./enums";
export * from "./errors";
export * from "./envelope";
export * from "./responses";

import type { z } from "zod";
import type {
  BaselineCreateSchema, BulkImportSchema, ImageUpdateSchema, LoginSchema, ProductCreateSchema,
  ProductUpdateSchema, PurchaseEventCreateSchema, SessionAnswersSchema, SessionCreateSchema, StockUpdateSchema,
} from "./schemas";

// Request bodies, as a client sends them (fields with a default may be left out).
export type SessionCreateInput = z.input<typeof SessionCreateSchema>;
export type SessionAnswersInput = z.input<typeof SessionAnswersSchema>;
export type LoginInput = z.input<typeof LoginSchema>;
export type PurchaseEventCreateInput = z.input<typeof PurchaseEventCreateSchema>;
export type ProductCreateInput = z.input<typeof ProductCreateSchema>;
export type ProductUpdateInput = z.input<typeof ProductUpdateSchema>;
export type StockUpdateInput = z.input<typeof StockUpdateSchema>;
export type ImageUpdateInput = z.input<typeof ImageUpdateSchema>;
export type BulkImportInput = z.input<typeof BulkImportSchema>;
export type BaselineCreateInput = z.input<typeof BaselineCreateSchema>;
