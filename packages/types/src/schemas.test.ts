import { describe, it, expect } from "vitest";
import {
  BaselineCreateSchema, LoginSchema, ProductCreateSchema, PurchaseEventCreateSchema, SessionAnswersSchema,
  SessionCreateSchema, StockUpdateSchema,
} from "./schemas";

const SAMPLE_UUID = "3f0c4e2a-7b1d-4c8e-9a2b-5d6e7f801234";

describe("shared request schemas", () => {
  it("fills a session's unanswered questions with the defaults the kiosk relies on", () => {
    expect(SessionCreateSchema.parse({ requestKey: SAMPLE_UUID })).toEqual({
      requestKey: SAMPLE_UUID, skinToneBucket: "WHEATISH", bodyShapeBucket: "HOURGLASS", gender: "WOMEN", sizeInput: "M", preferenceTags: [],
    });
    expect(SessionAnswersSchema.safeParse({ gender: "ALIENS" }).success).toBe(false);
    expect(SessionAnswersSchema.safeParse({ sizeInput: "" }).success).toBe(false);
  });

  it("does not let a sale say whether it was recommended (the server works that out)", () => {
    const sale = PurchaseEventCreateSchema.parse({ requestKey: SAMPLE_UUID, sessionId: "s", productId: "p", amount: 100, wasRecommended: true });
    expect(sale).not.toHaveProperty("wasRecommended");
    expect(PurchaseEventCreateSchema.safeParse({ requestKey: SAMPLE_UUID, sessionId: "s", productId: "p", amount: 2147483648 }).success).toBe(false);
  });

  it("checks a product against the shared value lists", () => {
    const product = { sku: "K1", name: "Kurta", category: "KURTA", gender: "WOMEN", colorFamily: "WHITE", pattern: "SOLID", fitType: "REGULAR", sizeRange: ["M"], price: 100, stockQty: 0 };
    expect(ProductCreateSchema.parse(product)).toMatchObject({ daysInStock: 0, isActive: true, aiTagged: false });
    expect(ProductCreateSchema.safeParse({ ...product, category: "NOT_A_CATEGORY" }).success).toBe(false);
    expect(ProductCreateSchema.safeParse({ ...product, sizeRange: [] }).success).toBe(false);
  });

  it("refuses negative or fractional stock", () => {
    expect(StockUpdateSchema.safeParse({ stockQty: -1 }).success).toBe(false);
    expect(StockUpdateSchema.safeParse({ stockQty: 1.5 }).success).toBe(false);
    expect(StockUpdateSchema.safeParse({ stockQty: 0 }).success).toBe(true);
  });

  it("accepts a four-digit PIN only", () => {
    expect(LoginSchema.safeParse({ pin: "1234" }).success).toBe(true);
    expect(LoginSchema.safeParse({ pin: "12345" }).success).toBe(false);
  });

  it("wants a baseline date as YYYY-MM-DD", () => {
    const day = { date: "2026-12-01", totalTransactions: 3, totalRevenue: 900, avgUnitsPerCustomer: 1.5 };
    expect(BaselineCreateSchema.parse(day).isKioskActive).toBe(false);
    expect(BaselineCreateSchema.safeParse({ ...day, date: "01/12/2026" }).success).toBe(false);
  });
});
