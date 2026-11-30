import { it, expect } from "vitest";
import { purchaseMetrics, baselineMetrics } from "./analyticsMetrics";

it("counts one conversion for a three-item session and groups spend by purchasing session", () => {
  // One session bought three recommended items worth 100 + 200 + 300; two sessions in all.
  const result = purchaseMetrics({ purchasingSessions: 1, recommendedSessions: 1, totalRevenue: 600, recommendedRevenue: 600 }, 2);
  expect(result.purchasingSessions).toBe(1); expect(result.recommendedSessions).toBe(1);
  expect(result.recommendedPurchaseRate).toBe(0.5); expect(result.spendPerPurchasingSession).toBe(600);
  expect(result.recommendedRevenue).toBe(600);
});

it("weights daily baseline averages by transaction count", () => {
  // Day 1: 1 transaction, ₹100, 1 unit. Day 2: 9 transactions, ₹2700, 3 units each.
  const result = baselineMetrics({ transactions: 10, revenue: 2800, weightedUnits: 1 * 1 + 3 * 9 });
  expect(result.avgBasket).toBe(280); expect(result.avgUnits).toBe(2.8);
});

it("handles an empty reporting period", () => {
  const none = { purchasingSessions: 0, recommendedSessions: 0, totalRevenue: 0, recommendedRevenue: 0 };
  expect(purchaseMetrics(none, 0).recommendedPurchaseRate).toBe(0);
  expect(purchaseMetrics(none, 0).spendPerPurchasingSession).toBe(0);
  expect(baselineMetrics({ transactions: 0, revenue: 0, weightedUnits: 0 })).toEqual({ avgBasket: 0, avgUnits: 0 });
});
