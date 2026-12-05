/**
 * What each endpoint puts in `data` (S7-02). These describe the JSON a client
 * receives, so every date is an ISO string. Endpoints are listed in
 * `docs/S7-02_TYPES_AUDIT.md` §2.
 */

import type {
  BodyShapeBucket, Category, ColorFamily, FitType, Gender, Pattern, SkinToneBucket,
} from "./enums";

/** An ISO 8601 date-time as JSON carries it, e.g. `2026-12-01T09:30:00.000Z`. */
export type IsoDateTime = string;

// ── Auth and health ────────────────────────────────────────────────────────

/** `POST /auth/login`, `GET /auth/session`, `POST /auth/logout`. */
export interface AuthStatus {
  authenticated: boolean;
}

/** `GET /health`. */
export interface Health {
  status: "ok";
  timestamp: IsoDateTime;
}

// ── Products ───────────────────────────────────────────────────────────────

/** A catalogue row: `GET /products` (a page), and every product write. */
export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  category: Category;
  gender: Gender;
  colorFamily: ColorFamily;
  pattern: Pattern;
  fitType: FitType;
  sizeRange: string[];
  /** Whole rupees. */
  price: number;
  stockQty: number;
  daysInStock: number;
  imageUrl: string | null;
  isActive: boolean;
  aiTagged: boolean;
  aiEngine: string | null;
  aiConfidence: Record<string, number> | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** `GET /products/:id`: the product plus how often it was recommended and sold. */
export interface ProductDetail extends Product {
  _count: { recommendations: number; purchaseEvents: number };
}

/** `POST /products/bulk`. */
export interface BulkImportResult {
  createdCount: number;
  updatedCount: number;
}

/** `POST /upload`. */
export interface UploadResult {
  /** Served by the backend, e.g. `/uploads/garment_….jpg`. */
  url: string;
  filename: string;
  mimetype: string;
}

// ── Kiosk sessions and recommendations ─────────────────────────────────────

/** `POST /sessions`, `PUT /sessions/:id/answers`. */
export interface SessionRef {
  id: string;
}

export interface ScoreBreakdown {
  colorScore: number;
  fitScore: number;
  preferenceBoost: number;
  agingBoost: number;
}

/** One pick in a recommendation snapshot. The product is copied at the time, so later catalogue edits do not change it. */
export interface RecommendedItem {
  rank: number;
  score: number;
  scoreBreakdown: ScoreBreakdown;
  /** Plain-language reasons shown to the shopper. */
  reasons: string[];
  product: {
    id: string;
    sku: string;
    name: string;
    description: string | null;
    category: Category;
    gender: Gender;
    colorFamily: ColorFamily;
    pattern: Pattern;
    fitType: FitType;
    price: number;
    imageUrl: string | null;
    stockQty: number;
    sizeRange: string[];
    /** The size of this product that matched the shopper, if any. */
    sizeMatched?: string;
  };
}

/** `GET /sessions/:id/recommendations`: worked out once, then returned the same every time. */
export interface RecommendationSnapshot {
  sessionId: string;
  count: number;
  /** True when nothing fitted the shopper's size and the next sizes were used. */
  isSizeRelaxed: boolean;
  originalSize: string;
  generatedAt: IsoDateTime;
  recommendations: RecommendedItem[];
}

/** The answers stored on a session. */
export interface SessionAnswers {
  skinToneBucket: SkinToneBucket;
  bodyShapeBucket: BodyShapeBucket;
  gender: Gender;
  sizeInput: string;
  preferenceTags: string[];
}

/** One row of `GET /sessions` (the staff list, newest 100). */
export interface SessionSummary extends SessionAnswers {
  id: string;
  requestKey: string | null;
  createdAt: IsoDateTime;
  recommendationSnapshot: RecommendationSnapshot | null;
  recommendations: {
    rank: number;
    score: number;
    productId: string;
    product: { name: string; sku: string; price: number };
  }[];
  purchaseEvents: { wasRecommended: boolean; amount: number; productId: string }[];
}

/** A stored sale. */
export interface PurchaseEvent {
  id: string;
  requestKey: string | null;
  sessionId: string;
  productId: string;
  /** Worked out by the server: was this product in the session's recommendations? */
  wasRecommended: boolean;
  amount: number;
  staffId: string | null;
  createdAt: IsoDateTime;
}

/** `GET /sessions/:id`: one session with its picks and sales. */
export interface SessionDetail extends SessionAnswers {
  id: string;
  requestKey: string | null;
  createdAt: IsoDateTime;
  recommendationSnapshot: RecommendationSnapshot | null;
  recommendations: {
    id: string;
    sessionId: string;
    productId: string;
    score: number;
    rank: number;
    createdAt: IsoDateTime;
    product: Product;
  }[];
  purchaseEvents: (PurchaseEvent & { product: Product })[];
}

/** One row of `GET /purchase-events` (newest 200). */
export interface PurchaseEventListItem extends PurchaseEvent {
  product: { name: string; sku: string; category: Category; price: number };
  session: { skinToneBucket: SkinToneBucket; bodyShapeBucket: BodyShapeBucket; gender: Gender };
}

// ── Baseline ───────────────────────────────────────────────────────────────

/** One logged day: `POST /baseline` and `GET /baseline` (a page). `date` is midnight UTC of that day. */
export interface BaselineDay {
  id: string;
  date: IsoDateTime;
  totalTransactions: number;
  totalRevenue: number;
  avgBasketValue: number;
  avgUnitsPerCustomer: number;
  notes: string | null;
  isKioskActive: boolean;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

/** `GET /baseline/kill-threshold`; `data` is `null` until one is set. */
export interface KillThreshold {
  id: string;
  minBasketValueLiftPct: number;
  minRecommendedPurchaseRate: number;
  minUsageRatePct: number;
  pilotWeeks: number;
  lockedAt: IsoDateTime;
  lockedBy: string;
  createdAt: IsoDateTime;
}

// ── Analytics ──────────────────────────────────────────────────────────────

/** `GET /analytics/summary`. */
export interface AnalyticsSummary {
  sessions: { total: number; withPurchase: number };
  conversions: {
    totalPurchases: number;
    recommendedSessions: number;
    recommendedPurchases: number;
    recommendedPurchaseRate: number;
    totalRevenue: number;
    recommendedRevenue: number;
  };
  basketValue: {
    kioskPeriod: number;
    baseline: number;
    /** Always null until POS / footfall data exists. */
    liftPct: number | null;
    label: string;
  };
  baseline: { avgUnitsPerCustomer: number; daysLogged: number };
  recommendations: { total: number };
  killThreshold: {
    minBasketValueLiftPct: number;
    minRecommendedPurchaseRate: number;
    minUsageRatePct: number;
    pilotWeeks: number;
    lockedAt: IsoDateTime;
  } | null;
  /** No pass/fail verdict is issued until pilot data exists. */
  pilotVerdict: "INSUFFICIENT_DATA";
}

/** One row of `GET /analytics/baseline-chart`. */
export interface BaselineChartRow {
  date: IsoDateTime;
  totalTransactions: number;
  totalRevenue: number;
  avgBasketValue: number;
  avgUnitsPerCustomer: number;
  isKioskActive: boolean;
}

/** One row of `GET /analytics/top-recommendations`. */
export interface TopRecommendation {
  /** Missing if the product was since deleted. */
  product?: { id: string; name: string; sku: string; category: Category; price: number };
  timesRecommended: number;
  avgScore: number;
  avgRank: number;
}

/** One row of `GET /analytics/slow-stock`. */
export interface SlowStockItem {
  id: string;
  sku: string;
  name: string;
  category: Category;
  daysInStock: number;
  stockQty: number;
  price: number;
  colorFamily: ColorFamily;
  fitType: FitType;
  _count: { recommendations: number; purchaseEvents: number };
}

// ── AI garment tagging ─────────────────────────────────────────────────────

/** "ok": the AI tagged it. "off": no AI key. "failed": the AI call failed. "not_tried": no scan yet. */
export type AiStatus = "ok" | "off" | "failed" | "not_tried";

/**
 * `GET /scan-garment/health`. The AI service's own health fields are passed
 * through. There is no "unavailable" shape: an unreachable tagger answers
 * 502 `AI_UNAVAILABLE` in the error envelope (S7-07, DEC-54), so reaching this
 * type at all means the service answered. `ai_status` still says whether the
 * service that answered is itself able to tag.
 */
export type ScanHealth = {
  aiServiceAvailable: true;
  ai_status?: AiStatus;
  last_ai_error?: string | null;
} & Record<string, unknown>;

export interface AttributePrediction {
  /** "" when the AI could not give an allowed value; then `needs_review` is true. */
  value: string;
  confidence: number;
  all_scores: Record<string, number>;
  engine: string;
  needs_review?: boolean;
}

export interface GarmentPredictions {
  category: AttributePrediction;
  colorFamily: AttributePrediction;
  pattern: AttributePrediction;
  fitType: AttributePrediction;
  gender: AttributePrediction;
  ai_status: Exclude<AiStatus, "not_tried">;
  ai_error?: string | null;
}

/** `POST /scan-garment`. An unreachable tagger is a 502 `AI_UNAVAILABLE`, not a result. */
export interface ScanResult {
  aiServiceAvailable: true;
  predictions: GarmentPredictions;
}
