# SP-08 plan: measured garment colour from product photos

> **Status: draft, 6 December 2026 — waiting on the owners.** Task: SP-08 in [END_TO_END_CHECKLIST.md](../END_TO_END_CHECKLIST.md), assigned to Het (DEC-41), tier **standard**. Spec: [PERCEPTION_PLAN.md](../PERCEPTION_PLAN.md) §5.1. Does the work of **S5-03**. Feeds SP-09; does not wait on SP-01 or SP-05.

## In plain words

- **Kind of change:** new feature in the Python AI service, plus one small database change. **Staff side only** — it never sees a shopper, a camera or a kiosk.
- **Which photos:** the ones a store manager uploads. Two paths, both staff: **Add Product** (the photo goes to `/upload`, then `/scan-garment` tags it) and the **bulk CSV**'s `imageurl` column. Nothing a shopper uploads; shoppers upload nothing.
- **The problem:** a garment's colour today is one of seven coarse labels (`ColorFamily`: `JEWEL_TONES`, `WHITE`, `PASTELS`…), chosen by staff or guessed by CLIP. A deep teal and a bright turquoise are both `JEWEL_TONES`, so the scoring engine cannot tell them apart. The whole colour match is one table lookup at `backend/src/scoring/engine.ts:104`.
- **Before:** `colorFamily: "JEWEL_TONES"`. One word, no number, no confidence.
- **After:** the same label (kept, nothing breaks) **plus a measurement**:
  `{lab: {L: 38.2, a: -18.4, b: -6.1}, accent: {L: 72.0, a: 4.1, b: 48.9} | null, coverage: 0.71, confidence: 0.74, method: "segformer-b2-clothes+pillow", source: "measured", reasons: [...]}`.
  When the photo is too poor to measure, it returns **"not sure"** with the reason and the product keeps its label, exactly as today.
- **Why three numbers:** they are what the stylist rules need. **L\*** gives *depth*, **a\*/b\*** give *undertone* (warm ↔ cool), and the garment's L\* against the shopper's skin L\* gives *contrast*. That is the `depth × undertone × contrast` scoring SP-04's tables and SP-09 are built around.
- **What will not change:** no kiosk change, no shopper-visible change, no change to how staff add a product, and `ColorFamily` stays exactly as it is. Scoring still uses the label until SP-09 switches it over. If SP-08's measurement is missing or unsure, everything behaves as it does today.

## Why this is not a job for an LLM

Asked in review on 5 Dec: why not send the photo to GPT and ask what colour it is?

The task splits into two halves, and they want opposite tools:

| | Find the garment in the photo | Measure the colour |
|---|---|---|
| Vision LLM (GPT, etc.) | genuinely good | **guesses**; reported returning `#ced5dd` for black |
| Local segmentation model | genuinely good, free after download | does not do it |
| Pillow | poor | **exact, by definition** |

An LLM *describes* a picture; it does not *read* the file. For the measuring half that matters three ways:

1. **Repeatability.** PERCEPTION_PLAN §1 sets repeatability bars and SP-10 tests them per skin-depth group. A value that drifts between identical calls fails that by construction. Pillow computes `L*` from the bytes: same photo, same answer, always.
2. **Cost and dependency.** An API is rented per image, forever, and needs the internet. A downloaded model is fetched once and then runs offline in the shop.
3. **Fairness.** DEC-37 and SP-04 require every skin depth to get an equally wide range, and SP-10 checks each depth group on its own. A model's colour *naming* carries its training bias; a measured Lab value does not.

So a model **is** the right answer for the hard half — finding the garment — but a downloaded one, not a rented one. This is what the rest of the industry does: Zalando's visual-search pipeline segments clothing with Mask-RCNN and then clusters the colours; the academic standard is CIELAB → k-means → merge perceptually-close clusters with CIEDE2000. Zalando's production *LLM* system suggests attribute **labels** for a human copywriter to approve (~75% accuracy) — a labelling assistant, not a measuring instrument.

## Step 0 first: a photo spike (half a day)

**Nothing else in this plan is safe to commit to until this is done.**

There is **no single best model** — a second research pass (8 Dec) showed the right choice depends entirely on what the shop's photos look like, and on two traps that are easy to walk into.

**Trap 1 — licences.** The most-recommended background removers are not free for commercial use. **BRIA RMBG-1.4 and RMBG-2.0 are CC BY-NC**: commercial use needs an agreement with BRIA. **SAM 3.1** weights are gated under the SAM licence with use restrictions. And `segformer_b2_clothes` says MIT in its metadata but links NVIDIA's SegFormer licence in the body. A pilot that goes commercial on a non-commercial model is a problem discovered late. **Every candidate below must have its LICENSE file read before it is used, not its model card.**

**Trap 2 — speed, because of the CSV.** One 200-product-photo test measured **BiRefNet at about 15 s per image against about 0.44 s for u2net** — roughly 35×. For one Add Product that is invisible; for a bulk CSV of a few thousand products it is the difference between minutes and most of a day. The same test found u2net fine on white backgrounds and noticeably worse on busy ones. So quality and speed pull in opposite directions, and which matters depends on the catalogue.

### The shortlist to try in the spike

| Candidate | Built for | Licence | Notes |
|---|---|---|---|
| Plain background removal (threshold / flood fill) | flat-lays on white | none needed | If the photos are clean, no model is needed at all. Try this **first** |
| `u2net` / `isnet-general-use` via rembg | general objects | rembg code MIT; **weights unverified** | Fast (~0.4 s). The baseline |
| `u2net_cloth_seg` via rembg | **garments**, upper/lower/full | **unverified** | Garment-trained rather than person-trained |
| `BiRefNet` (or a lite variant) via rembg | high-resolution cut-outs | reported MIT, **verify the repo** | Best mask quality in open tests; ~15 s/image |
| `segformer_b2_clothes` | **people wearing clothes** (ATR dataset) | **ambiguous** (MIT vs NVIDIA) | 27.4M params, ~109 MB. Mean IoU 0.69. Only if photos have people |
| SAM 3 / Grounded-SAM (text prompt: "the garment") | anything, from a text prompt | SAM 3.1 **gated, restricted**; Grounded-SAM base Apache 2.0 | Heaviest. The fallback if everything else fails on cluttered shots |

**Avoid:** RMBG-1.4 / RMBG-2.0 — strong models, non-commercial licence.

### Mapping outcomes to choices

| What the photos turn out to be | Then |
|---|---|
| Clean flat-lays on white / plain backdrop | Plain background removal + Pillow. **Skip the model entirely** |
| Clothes on people | `segformer_b2_clothes` (licence permitting) or `u2net_cloth_seg` |
| Mannequins / hangers, plain background | `u2net_cloth_seg`, falling back to `isnet-general-use` |
| Busy, cluttered stockroom shots | BiRefNet for quality, if the per-image cost is acceptable for the catalogue size |
| Everything fails | The one case where a paid vision API earns its cost (DN-4) |

The spike's output is a short note in `SP-08_REPORT.md`: the photos tried, the masks produced, which option won, and the starting confidence numbers. **The owners pick the option from that evidence, not from this document.**

### One more thing the research settled

There are good **fashion tagging** models — `Marqo-FashionSigLIP` (Apache 2.0) is the current open baseline, trained on categories, styles, colours and materials, and a 2026 benchmark (MODA) puts it and its peers around 0.62–0.83 F1 depending on the track. These predict **labels**: "navy", "floral", "A-line".

That is a different job from SP-08. They could one day improve or check `ColorFamily`, `Pattern` and `FitType` — which is **S5-04's** territory, human review of uncertain tags — but they cannot produce the `L*, a*, b*` that SP-09 does arithmetic on. Worth noting so nobody later mistakes a tagging upgrade for this task.

## How it works (PERCEPTION_PLAN §5.1)

| Step | What the code does |
|---|---|
| 1. Get the photo | From `/upload`'s saved file, or fetched from the CSV's `imageurl`. Size and type limits as the upload route already enforces; a URL that fails to fetch is "not sure", never a crash |
| 2. Find the garment | The option chosen in step 0. Output is a mask: which pixels are cloth. Pixels outside it are never read, so a white backdrop cannot pull the measurement toward white |
| 3. Drop bad pixels | Clipped pixels (blown highlights, crushed shadows) and the mask's edge pixels, which blend with the background |
| 4. Cluster | k-means in CIELAB over the remaining pixels, then merge clusters closer than a ΔE00 threshold, so one fabric in two lights does not read as two colours |
| 5. Main and accent | Largest cluster by pixel share = the main colour. A second cluster above a share threshold and far enough in ΔE00 = the accent (see DN-1) |
| 6. Convert | sRGB → linear → XYZ → CIELAB (D65), properly gamma-decoded. Shared with the kiosk's maths in spirit, not in code (different language) |
| 7. Confidence | From mask coverage, how dominant the main cluster is, the share of clipped pixels, and the spread inside the cluster. Below the cut: "not sure" with a reason, and no measurement is stored |
| 8. Store | Saved against the product with `method` and `source`, so SP-09 and SP-10 can tell a measured value from a guessed one |

**Honest limitation, to be written into the output, not hidden:** product photos have **no illuminant reference**. SP-05 got a grey card; a catalogue photo has nothing — unknown white balance, unknown lighting. So `L*` here is **not absolute**. Confidence must reflect that, and SP-09 must not treat a garment L\* and a card-corrected skin L\* as if they were measured on the same ruler. Getting this wrong would quietly poison the scoring.

**Starting numbers that are guesses until the spike and SP-10:** the k-means cluster count, the ΔE00 merge threshold, the accent share threshold, the coverage floor and the confidence cut. All in one settings file, so evidence can replace them without code changes.

## Files

New, under `backend/ai-service/color/` — pure functions, testable without a photo:
- `convert.py`: sRGB ↔ linear, XYZ, CIELAB (D65), ΔE00
- `segment.py`: the chosen masking option behind one interface, so step 0's choice is swappable
- `cluster.py`: k-means in Lab, perceptual merge, main/accent selection
- `quality.py`: coverage, clipping, cluster spread → confidence and "not sure" reasons
- `settings.py`: every threshold in one place
- `measure.py`: photo → result
- `tests/`: unit tests, including known-colour swatches with an expected ΔE00 tolerance

Changed: `backend/ai-service/main.py` (a `/measure-colour` endpoint, or a field added to `/scan` — DN-3); `backend/ai-service/requirements.txt`; one Prisma migration (DN-2); `backend/src/routes/products.ts` and `scanGarment.ts` to carry the result through; `packages/types` for the new shape. **Not touched:** the kiosk, the scoring engine (that is SP-09), `ColorFamily`.

## Edge cases and how each is checked

| Case | Expected result | Check |
|---|---|---|
| Plain white or grey backdrop | Backdrop excluded by the mask; it cannot shift the measurement | Unit test with a synthetic image |
| Mannequin, hanger, human skin in frame | Not sampled; if too little cloth remains, "not sure: coverage" | Spike photos |
| Saree with a contrasting border | Main + accent, per DN-1 | Spike photos; synthetic two-colour test |
| Heavily patterned or printed fabric | Clusters merge or stay apart by ΔE00; wide spread lowers confidence | Synthetic test |
| Gold or silver zari, sequins | Specular pixels are clipped and dropped; they must not become the main colour | Synthetic test with blown highlights |
| Very dark or very bright photo | Clipped share high → confidence low or "not sure: exposure" | Unit test |
| Black and white garments | Near-neutral: `a*`/`b*` close to zero. Must not be reported as a confident undertone | Unit test; this is where a wrong answer is worst |
| Photo missing, URL dead, file not an image | "not sure" with the reason; the product still saves | Unit test; CSV with a bad URL |
| AI service stopped | Products save with no measurement, exactly as today — never blocks intake | Live, service stopped |
| Same photo measured twice | **Identical** values | Unit test — this is the repeatability bar |

## How it will be checked

1. `cd backend/ai-service && python -m pytest -q` — unit tests, including the known-swatch tolerances and the repeat-measurement test
2. `npm test` and `npm run test:integration --workspace=backend` — unchanged, plus the new field carried through
3. Live: add a product through the dashboard with a real photo and see the measurement stored; add one with the AI service stopped and see it save without one
4. The spike note and the measured values for the 20–30 photos, in `SP-08_REPORT.md`, for an owner to eyeball against the actual garments

## Decisions needed before code

**DN-1 — Multi-colour garments (a saree with a contrast border).** This shapes what SP-04's stylist can write rules about, so it is a product decision, not just a technical one.
- **A: main colour only.** Simplest; the border is ignored. Loses real information on exactly the garments this shop sells most.
- **B: main + optional accent** *(recommended)*. Two Lab values; SP-04 can write rules about either. Slightly more work in SP-09.
- **C: abstain when no colour dominates.** Safest, but likely to abstain on a large share of ethnic wear, which makes the feature much less useful.

**DN-2 — Where the measurement is stored.** Any option needs a Prisma migration, and D-20 (`orgId`/`storeId`) is still unanswered, so this is the moment to ask whether a Stage P migration is wanted at all.
- **A: new columns on `Product`** (`colorLab Json?`, `colorAccentLab Json?`, `colorConfidence Float?`, `colorSource String?`) *(recommended)*. Explicit, queryable, easy for SP-09 and SP-10 to read.
- **B: reuse the existing `aiConfidence Json?` blob.** No new columns, but it mixes a measurement into a provenance field and is awkward to query.
- **C: a separate `GarmentColour` table.** Cleanest if colour grows (several photos per product), heaviest now.

**DN-3 — When does the measurement run?**
- **A: inside the existing `/scan`**, so one upload does tagging and measurement together *(recommended)*. One call, one place to fail; slower scan.
- **B: a separate `/measure-colour` endpoint**, called after save. Keeps the scan fast and lets a backfill re-run it over existing products; two calls to keep in step.
- **C: a batch job** over the whole catalogue. Best for the CSV path and backfill, worst for immediate feedback at Add Product.

**DN-4 — Does the spike's answer change who decides?** If the spike shows the shop's photos only work with a paid vision API, that adds a per-product running cost and becomes a commercial decision for both owners. If a local model works, there is no cost and Het can simply proceed.

**DN-5 — Speed vs quality for the bulk CSV.** If the spike favours BiRefNet (~15 s/image) over u2net (~0.4 s), importing a few thousand products goes from minutes to many hours. Options: accept it as a one-off overnight import; use the fast model for bulk and the slow one for single Add Product; or make it a background job with progress (closest to DN-3 option C). Only becomes a real question if the spike picks the slow model.
