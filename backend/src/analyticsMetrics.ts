/**
 * The pilot metrics, worked out from totals the database has already added up
 * (D-26, DEC-50). Before 29 Nov 2026 these functions took every purchase row
 * and every baseline day and summed them here, so `/analytics/summary` loaded
 * the whole history on each page view. The arithmetic is unchanged; only the
 * summing moved into the database.
 */

/** Counts and sums over every purchase event. */
export interface PurchaseTotals {
  /** Sessions with at least one purchase. */
  purchasingSessions: number;
  /** Sessions with at least one purchase of a recommended product. */
  recommendedSessions: number;
  totalRevenue: number;
  recommendedRevenue: number;
}

export function purchaseMetrics(totals: PurchaseTotals, totalSessions: number) {
  const { purchasingSessions, recommendedSessions, totalRevenue, recommendedRevenue } = totals;
  return {
    purchasingSessions, recommendedSessions, totalRevenue, recommendedRevenue,
    recommendedPurchaseRate: totalSessions ? recommendedSessions / totalSessions : 0,
    spendPerPurchasingSession: purchasingSessions ? totalRevenue / purchasingSessions : 0,
  };
}

/** Sums over the pre-kiosk baseline days. */
export interface BaselineTotals {
  transactions: number;
  revenue: number;
  /** Σ (avgUnitsPerCustomer × totalTransactions), so the average is weighted by day size. */
  weightedUnits: number;
}

export function baselineMetrics({ transactions, revenue, weightedUnits }: BaselineTotals) {
  return {
    avgBasket: transactions ? revenue / transactions : 0,
    avgUnits: transactions ? weightedUnits / transactions : 0,
  };
}
