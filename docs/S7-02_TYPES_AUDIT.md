# S7-02 audit: shapes and values shared across the apps

> **Update, 1 December 2026: decided and built.** Het, with Ravindra's approval, chose decision 1 **A** (DEC-52), decision 2 **B adapted** — one `{ success, data, meta? }` envelope on every endpoint, error `code` kept, `data: null` not `[]`, paging in `meta` (DEC-53) — and decision 3 **A** (DEC-54, task S7-07). Steps 1–3 of §8 and mismatches 1–4 are done on `task/S7-02-shared-types`; step 4 waits for the Day-1 meeting. Evidence is on the S7-02 line of the checklist. The text below is the audit as written.
>
> **Status: audit only, 30 November 2026.** Read-only count of every request/response shape and fixed value list that crosses between the backend, dashboard and kiosk, as S7-02 asks ("first audit and count how many shapes are duplicated today"). No code was changed. Written by Claude for Het (S7-02 is Het's, DEC-41) and Ravindra (reviewer, DEC-42). Code read on `architecture-changes` (`d6efb04`) plus Het's pagination (`task/S7-04-d26`, DEC-51) and Ravindra's SP-05 draft skin result type, both merged on 30 Nov (PR #5, PR #4).

## Summary in plain words

- **Today nothing is shared.** Each app writes its own copy of what the data looks like. The backend's database schema (Prisma) and its request checks (zod) are the real source; the dashboard and kiosk copy them by hand.
- **Count:** 7 value lists copied **31 times** by hand, 1 error-code list copied twice, **10** response shapes typed by hand in the frontends, **11** responses read with no type at all, and **9** request bodies built by hand with no shared type.
- **Most copies still match.** The value lists agree with the database today. The real drift is small but real: **8 mismatches**, listed in §4. Three of them change what a user sees, so fixing them is a behaviour change, not a type change.
- **Success responses have no common structure** (bare lists, bare objects, `{ id }`, `{ success, message }`, `null`, empty); errors do. Choosing one rule is DECISION NEEDED 2 below.
- **The perception result format** has a draft for skin (Ravindra, `kiosk/src/perception/skin/types.ts`) and nothing yet for body.

## 1. Fixed value lists (enums)

The database defines 7 lists in `backend/prisma/schema.prisma`. Backend code that imports Prisma's generated enums (`z.nativeEnum(Category)` in `products.ts`, the scoring engine) is fine: it cannot drift. These are the **hand-written copies**:

| List (values) | Hand-written copies | Where |
|---|---|---|
| `Category` (18) | 3 | `dashboard/src/pages/Inventory.tsx` (`CATEGORIES`); `backend/src/routes/products.ts` bulk-CSV `Set`; `kiosk/src/screens/StylePreferences.tsx` (subset, as untyped tags) |
| `ColorFamily` (9) | 2 | Inventory (`COLOR_FAMILIES` + labels); bulk-CSV `Set` |
| `Pattern` (10) | 3 | Inventory (`PATTERNS` + labels); bulk-CSV `Set`; StylePreferences (subset) |
| `FitType` (8) | 2 | Inventory (`FIT_TYPES` + labels); bulk-CSV `Set` |
| `Gender` (4) | 11 | kiosk `App.tsx` (`KioskSession`), `GenderSelect.tsx`, `SizeEntry.tsx`, `StylePreferences.tsx` (twice, inline); backend `sessions.ts` zod, bulk-CSV `Set`; dashboard `Inventory.tsx` (badge colours and two `<option>` lists), `Sessions.tsx` (label map) |
| `SkinToneBucket` (4) | 5 | kiosk `App.tsx`, `utils/visionAnalyzer.ts`, `screens/AttributeEntry.tsx`; backend `sessions.ts` zod; dashboard `Sessions.tsx` (as label-map keys) |
| `BodyShapeBucket` (4) | 5 | kiosk `App.tsx`, `utils/visionAnalyzer.ts`, `screens/AttributeEntry.tsx` (type and options); backend `sessions.ts` zod; dashboard `Sessions.tsx` (label map) |
| **Total** | **31** | |

Also copied:
- **Error codes** (14): `backend/src/lib/errors.ts` and `dashboard/src/lib/api.ts`, kept in step by a comment ("Keep in step with ErrorCode"). The kiosk has none.
- **Display labels** are also written twice: the shopper tone labels ("Tone 1" … "Tone 4", DEC-24) in `kiosk/src/utils/toneLabels.ts` and again in `dashboard/src/pages/Sessions.tsx` (`formatTone`); body-shape and gender labels differ between the kiosk screens and the dashboard's `Sessions.tsx`. Whether labels belong in the shared package is part of DECISION NEEDED 1 (the standard says no logic; labels are text, not logic).
- **Answer defaults** (`WHEATISH`, `HOURGLASS`, `WOMEN`, `M`): in the backend's `SessionSchema` and again, twice, in `kiosk/src/screens/Recommendations.tsx`.
- **Preference tags** are `string[]` everywhere; the kiosk sends categories, patterns and one colour (`BRIGHT_WARM`) in the same list. The engine matches all four kinds, so it works, but no type says which values are allowed.

## 2. Responses: what each endpoint returns, and who types it

| Endpoint | Success body | Typed in a frontend? |
|---|---|---|
| `POST /auth/login`, `/auth/logout` | `{ authenticated }` | no |
| `GET /auth/session` | `{ authenticated: true }` | no |
| `POST /sessions` | `{ id }` | no (kiosk reads `s.id`) |
| `PUT /sessions/:id/answers` | `{ id }` | no |
| `GET /sessions/:id/recommendations` | snapshot `{ sessionId, count, isSizeRelaxed, originalSize, generatedAt, recommendations[] }` | partly: kiosk `RecommendedProduct` types one item; the wrapper is read untyped |
| `GET /sessions` | bare list, max 100 | yes: dashboard `Session`, `RecommendationItem` |
| `GET /sessions/:id` | bare object | no frontend reads it |
| `GET /products` | bare list (+ paging headers, DEC-51) | yes: dashboard `Product` (twice: Inventory, and the sale picker as `catalogue`) |
| `GET /products/:id` | bare object with `_count` | no frontend reads it |
| `POST /products`, `PUT /products/:id`, `PATCH …/image`, `PATCH …/stock` | bare product | no |
| `DELETE /products/:id` | empty, 204 | — |
| `POST /products/bulk` | `{ success, message, createdCount, updatedCount }` | no |
| `POST /baseline` | bare entry, 201 | no |
| `GET /baseline` | bare list (+ paging headers, DEC-51) | yes: dashboard `BaselineEntry` |
| `GET /baseline/kill-threshold` | object **or `null`** | no frontend reads it |
| `POST /purchase-events` | bare event, 201 or 200 on replay | no |
| `GET /purchase-events` | bare list, max 200 | no frontend reads it |
| `GET /analytics/summary` | nested object | yes: dashboard `Summary` |
| `GET /analytics/baseline-chart` | bare list | yes: `ChartEntry` |
| `GET /analytics/top-recommendations` | bare list | yes: `TopRecommendation` |
| `GET /analytics/slow-stock` | bare list | yes: `SlowStockItem` |
| `POST /upload` | `{ url, filename, mimetype }`, 201 | no |
| `GET /scan-garment/health`, `POST /scan-garment` | `{ aiServiceAvailable, … }`, **200 even when the AI is down** | no |
| any failure | `{ error: { code, message, details? } }` | dashboard yes (`ApiError`); **kiosk no** |

**Count:** 10 hand-written response types in the frontends (9 in the dashboard, 1 in the kiosk); **11 responses the frontends read with no type** (login, logout, session check, create session, edit answers, the recommendations wrapper, scan health, scan, upload, bulk, log a sale).

## 3. Requests built by hand

The backend checks each body with a zod schema; the frontend that sends it builds the object by hand with no shared type: create session and edit answers (kiosk), log a sale, add or edit a product, set stock, set image, bulk CSV, log a baseline day, sign in (dashboard). **9 request bodies.** If S7-02 shares the zod schemas, each frontend gets its type for free and the backend keeps checking with the same schema.

## 4. Mismatches found (drift)

| # | What | Effect today | Fix is |
|---|---|---|---|
| 1 | Dashboard `Summary.pilotVerdict` allows `"PASSING" \| "FAILING"`; the backend only ever sends `"INSUFFICIENT_DATA"` | None; misleading | type only |
| 2 | Dashboard `Summary` lacks `basketValue.label` and `killThreshold.lockedAt`, which the backend sends | None; unused | type only |
| 3 | The sale form sends `wasRecommended`; the backend's schema drops it and works it out itself (by design: "attribution must be calculated by the server") | None; dead field | type only |
| 4 | `Sessions.tsx` sale form: after `apiFetch` (which already throws on failure) an `if (!res.ok)` branch reads `err.message`, the wrong field for the error shape | None; dead code | type only |
| 5 | **The kiosk ignores the error shape.** It shows its own fixed English sentences and never reads `error.code` or `error.message`; only a 409 is special-cased | A shopper sees "Failed to fetch recommendations" whatever went wrong | **behaviour** |
| 6 | **AI down is a 200 success** with an `error` string inside (`/scan-garment`, `/scan-garment/health`); the `AI_UNAVAILABLE` error code (502) exists but nothing uses it | The dashboard handles it, but it is a second error format | **behaviour** |
| 7 | **`details` has two shapes**: validation errors send `[{ path, message }]`; the bulk CSV sends plain sentences (`string[]`) | The dashboard copes with each separately | **behaviour** (small) |
| 8 | The draft skin result (`SkinResult`) uses depth groups `D1`–`D5`; sessions, scoring and the dashboard still use the four tone buckets (`FAIR` … `DEEP`) | None yet: SP-05 is lab-only | a mapping decision for later (SP-09 / SP-11), not S7-02 |

## 5. Perception result format (the "Day 1" piece)

- **Skin:** drafted by Ravindra in `kiosk/src/perception/skin/types.ts` (merged, PR #4). It has the six agreed fields (`depthGroup`, `mstPick`, `undertone`, `contrast`, `confidence`, `method`) plus `status: 'ok' | 'not-sure'`, `mstOptions`, `lab`, `ita`, `reasons` (26 codes) and `debug`. Its own comment says to move to `packages/types` when S7-02 lands.
- **Body:** `{ shape, ratios, heightBand, confidence, method }` from PERCEPTION_PLAN §4; **no draft yet**. The shape names depend on DEC-39 / DEC-40 (five women's shapes, three men's).
- Questions for the meeting: which skin fields are part of the shared contract and which stay kiosk-only (`debug`, `lab`, `ita` look kiosk-only); whether `reasons` is shared so the dashboard can show why a scan was unsure; and a first body draft.

## 6. What a shared package has to work with

- The **backend** builds with `tsc` as CommonJS with `rootDir: ./src`, so it cannot compile `.ts` source from outside `src`. A shared package must therefore **build to its own output** (JavaScript + `.d.ts`), or be types-only and built the same way.
- The **dashboard and kiosk** build with Vite (`moduleResolution: bundler`); they can read either source or built output.
- **zod** is a backend dependency only. If the package holds zod schemas, a frontend that imports only types (`import type`) needs nothing at run time; one that wants to check data in the browser adds zod.
- `ENGINEERING_STANDARDS.md` §2 already names `packages/types` as the target ("request/response shapes, enums, error codes; no logic, no runtime dependencies beyond zod schemas if S7-02 adopts them").

## 7. Decisions needed before any code

**DECISION NEEDED 1 — add `packages/types`, and what goes in it** (DEC-19: every Stage 7 task that adds a package gets its own decision)
- **A (recommended).** A workspace package holding the **zod schemas** for requests and the result format, **types inferred from them** for responses, the value lists and the error codes; built with `tsc` to `dist/`. The backend validates with the same schemas it shares. *For:* one source; requests cannot drift; the standard already allows it. *Against:* a build step before the apps build; zod becomes a shared dependency.
- **B.** Types only (TypeScript `type`s, no zod), still a built package. *For:* smallest. *Against:* the backend keeps its own zod schemas, so requests can still drift from the shared types.
- **C.** No package; keep the copies and add a script that checks they match. *For:* no new structure. *Against:* does not meet the target in ENGINEERING_STANDARDS; copies keep multiplying (Stage 2 adds many shapes).
- Reversible: yes, until Stage 2 builds on it.

**DECISION NEEDED 2 — one rule for success responses**
- **A (recommended for now).** Keep today's bodies and **write the rule down**: a single item is the bare object; a list is a bare array with `x-total-count` / `x-next-cursor` headers (DEC-51); a create returns 201 with the new object; errors use the error shape. Type every response exactly as it is. *For:* no caller changes, fits Stage 7's "structure only, never behaviour" (DEC-19); this header style is a common, documented convention. *Against:* the odd ones out (`{ id }`, `{ success, message }`, `null`) stay until touched.
- **B.** An envelope everywhere: `{ data }` and `{ data, page: { total, nextCursor } }`. *For:* one structure, the count in the body. *Against:* every endpoint and every screen changes in one go; that is a behaviour change inside Stage 7.
- **C.** Rule A now, plus the envelope for the new Stage 2 (V2) API only. *For:* no rewrite now, a clean V2. *Against:* two styles until v1 retires.

**DECISION NEEDED 3 — what to do with mismatches 5–7 (behaviour changes)**
- **A (recommended).** S7-02 fixes only the type-level items (1–4). Items 5, 6 and 7 become one small separate task (kiosk reads the error shape; AI-down becomes a 502 `AI_UNAVAILABLE`; bulk `details` becomes `{ path: "row 3", message }`), with its own browser check.
- **B.** Fix all seven inside S7-02. *Against:* mixes behaviour changes into a structure task.
- **C.** Leave 5–7 for Stage 2.

**Joint (Het and Ravindra, the Day-1 meeting):** agree the shared skin fields from Ravindra's draft and a first body draft (§5).

## 8. Proposed order once decided

1. Create `packages/types` with the error codes and value lists; point the backend's bulk-CSV sets, the dashboard's lists and the kiosk's unions at it. *Check:* three builds, `npm test`, `npm run test:integration` unchanged.
2. Move the request schemas (session, answers, sale, product, stock, image, baseline, login) into it; backend validates with them; frontends use the inferred types.
3. Type every response in §2 (fixing mismatches 1–4); replace the 10 hand-written frontend types.
4. Add the agreed perception result format; the kiosk's draft `SkinResult` imports it.
5. Docs: DECISIONS, the S7-02 checklist line, PROJECT_STATUS, SESSION_LOG, and `PROJECT_CONTEXT.md` (repo map).

Nothing on any screen should change. *How to check:* every page in the dashboard and the kiosk flow look and behave as before; `git grep` finds no hand-written copy of a value list outside `packages/types` and Prisma.
