# SP-05 plan: skin tone v2 on the kiosk

> **Status: approved by Ravindra, 29 Nov 2026 ("Yes, all recommended"; DEC-45). Built the same day; results and the small changes made while building are in [SP-05_REPORT.md](SP-05_REPORT.md).** Task: SP-05 in [END_TO_END_CHECKLIST.md](../END_TO_END_CHECKLIST.md), assigned to Ravindra (DEC-41), tier **deep**. Spec: [MASTER_PLAN.md](../MASTER_PLAN.md) §5.3 and [PERCEPTION_PLAN.md](../PERCEPTION_PLAN.md) §3. Built on what SP-01 measured ([SP-01_REPORT.md](SP-01_REPORT.md)).

## In plain words

- **Kind of change:** new feature, kiosk only. It lives in the hidden lab page and stays **off for shoppers** until SP-11.
- **The problem:** today's camera estimate (`kiosk/src/utils/visionAnalyzer.ts`) averages "reddish" pixels in a fixed box in the middle of the frame. It has no face detection, no light correction, no quality check and no confidence, and it always gives an answer, even from a wall or a beard.
- **Before:** stand anywhere and you get one of 4 buckets (Tone 1–4), whatever the light.
- **After:** the scan finds exactly one face looking at the camera, reads only forehead and upper-cheek skin (no hair, beard, eyebrows or clothes), corrects the light with a grey card when one is in view, and returns:
  `{depthGroup: "D3", mstOptions: [4,5,6], mstPick: null, undertone: "warm", contrast: "MEDIUM", lab: {L, a, b}, ita, confidence: 0.78, method: "face-seg-v1+card", reasons: [...]}`.
  If quality is poor it returns **"not sure"** with the reason (for example "face too far", "light too dark", "no grey card"), never a guess.
- **What will not change:** no backend or database change, no change to the shopper's screens, no image stored or sent. Today's `CameraScan.tsx` keeps working as it does now.

## How it works (MASTER_PLAN §5.3, steps 1–9)

| Step | What the code does | Detail taken from SP-01 |
|---|---|---|
| 1. Camera | Opens the front camera and tries to lock exposure and white balance (reuses `kiosk/src/lab/capabilities.ts`). If the lock fails, the scan still runs and records `locked: false` | Both test cameras locked with "manual mode plus a fixed value" |
| 2. Find the face | Face Landmarker. Gates: exactly one face; face width at least about 18% of the frame; head turned (yaw) and tilted (pitch) under 15°; eyes open | Far-away faces (face skin 1.5% of the frame) were sometimes missed, so a size gate is needed |
| 3. Find skin | Selfie multiclass segmenter, classes face-skin, body-skin, hair and clothes. Run **only on frames that pass the gates**, and read the mask back only then | Reading the mask back costs 50–60 ms each time, the largest single cost |
| 4. Sample | Forehead and two upper-cheek patches from fixed face-mesh points, kept only where the mask says face-skin. Drop the brightest 5% and darkest 10% by L\* | A head scarf was labelled clothes, not hair, so it is never sampled |
| 5. Frames | Collect up to **25 good frames** (setting; 15 if the phone needs it). Median in linear RGB | Phone 3.1 s at 25 frames, laptop 1.6 s |
| 6. Light | Grey card in a marked box on screen (see decision DN-3): scale each channel so the grey reads Y = 0.18. No card means the scan runs uncorrected, and confidence is capped | Grey card is part of the SP-02 kit |
| 7. Depth | CIELAB (D65) → ITA° → D1–D5 (D1 > 41°, D2 28–41°, D3 10–28°, D4 −30° to 10°, D5 < −30°) → **3 Monk swatches** to tap. Camera colour is never matched to swatch hex values | — |
| 8. Undertone and contrast | Undertone from hue relative to a starting median for the depth group: warm, cool, olive, neutral or **unknown** (hue spread over 3°). Contrast from face-skin vs hair L\*: HIGH ≥ 45, MEDIUM 25–45, LOW < 25, **unknown** when the hair is covered or too little of it is visible | — |
| 9. Confidence | Good-frame share, forehead/cheek agreement, card found and in range, frame-to-frame spread, makeup check (face vs neck ΔE00 over 6 lowers it). Below 0.5 means "not sure"; low confidence shows 5 swatches instead of 3 | — |

**Starting numbers that are guesses until SP-10:** the Monk swatches for each depth group (D1 → 1–3, D2 → 3–5, D3 → 4–6, D4 → 6–8, D5 → 8–10), the median hue for each group (starting at about 61°, from MASTER_PLAN §5.3), the 18% face-size gate and the 0.5 confidence cut. All of them are in one settings file, so SP-10's data can replace them without code changes.

## Files

New, under `kiosk/src/perception/skin/`. Each file holds pure functions, so it can be tested without a camera:
- `color.ts`: sRGB ↔ linear, XYZ, CIELAB, ITA°, hue angle, ΔE00
- `regions.ts`: forehead, cheek and neck patches from face-mesh points, combined with the mask
- `quality.ts`: face gates (count, size, yaw/pitch, eyes)
- `greyCard.ts`: reads the card box, checks it is grey and not clipped, gives the per-channel gain
- `estimate.ts`: frames → result (depth, swatches, undertone, contrast, confidence, "not sure" reasons)
- `settings.ts`: every threshold in one place
- `monk.ts`: the 10 Monk Skin Tone display colours (Google, CC BY 4.0; credit shown on the page)
- `scanner.ts`: loads the two models (no pose) and runs the frame loop
- `*.test.ts`: unit tests (decision DN-2)

Changed: `kiosk/src/lab/PerceptionLab.tsx` gets a "Skin scan v2" panel, `kiosk/package.json` (test script; vitest if DN-2 is A) and the docs. Not touched: `CameraScan.tsx`, `App.tsx`, the backend.

## Edge cases and how each is checked

| Case | Expected result | Check |
|---|---|---|
| No face, or the shopper walks away midway | Those frames are skipped. Too few good frames by about 8 s: "not sure: no face" | Lab, step away |
| Two people in frame | Frames skipped, with the warning "only one person please"; never measures the wrong face | Lab, two people (passed in SP-01's page) |
| Face too far / small | Gate fails, "please come closer" | Lab, 2 m away; unit test on the gate |
| Head turned or tilted, eyes closed | Frame skipped | Lab; unit tests |
| Fringe or scarf over the forehead | Cheeks only, confidence lower | Lab with a dupatta; unit test with an empty forehead patch |
| Beard or moustache | Not sampled (segmenter face-skin class excludes it) | Lab |
| Glasses | Patches sit below the eyebrows' outer points and above the cheekbones, away from the frames | Lab |
| Hair covered (hijab, dupatta, cap) | Contrast "unknown"; depth and undertone still given | Lab (SP-01 showed the scarf as clothes) |
| Heavy makeup | Face vs neck ΔE00 over 6 lowers confidence; neck hidden means no check, noted in `reasons` | Unit test; lab with a scarf over the neck |
| Very dark or very bright light, clipped pixels | Clipped pixels dropped; too few left means "not sure: light" | Lab with lights off / torch; unit test |
| No grey card, card tinted or clipped | Scan runs uncorrected; `method` says `no-card`; confidence at most 0.6 | Lab without a card; unit tests |
| Camera lock not supported or refused | Scan runs; `locked: false` recorded and confidence lowered a little | Laptop vs phone |
| No WebGL | Falls back to the CPU delegate, as on SP-01's page; too slow means "not available" | Lab with hardware acceleration off |
| Camera blocked / no permission | Clear message, no scan; the shopper can still pick by hand | Lab, block the camera |
| Models missing (first load offline) | "Scan not available" message, no crash | Lab with the network off before the first load |
| "Scan" pressed twice, or a second scan | The running scan is reused; the second press does nothing until it finishes | Lab |
| Page refreshed midway | Nothing saved, nothing sent; a fresh start | Lab |
| Privacy | No image or pixels leave the device | Lab with the network panel open: no requests during a scan |
| Light changes (daylight, LED, warm bulb) | Same depth group in at least 2 of 3 (an early check only; the real bar is SP-10) | Lab, three lights, same person |

## How it will be checked

1. `npm run test --workspace=kiosk` (unit tests for the colour maths, against known values, plus regions, gates, card, undertone, contrast, confidence and every "not sure" reason)
2. `npm run build --workspace=kiosk` and `npm run build:lab --workspace=kiosk` (the shopper build has no new code paths)
3. `npm run lint`
4. The lab page on the laptop and the phone: the edge-case table above, with the Copy-result JSON pasted into an `SP-05_REPORT.md`

SP-05 is "done" when it produces the result reliably and honestly. Whether it is *accurate* is SP-10's job, on 200 people with the SP-02 kit.

## Decisions needed before code

See the four `DECISION NEEDED` blocks in the chat of 29 Nov 2026. Their answers will be recorded in DECISIONS.md:
- **DN-1** Lab page only for now, or also wired into the shopper's camera screen behind a switch?
- **DN-2** Add vitest to the kiosk for unit tests?
- **DN-3** Where the grey card goes during development.
- **DN-4** Build against a local copy of the result format, or wait for the Day-1 agreement with Het?

Also: SP-05 work on a new branch `task/SP-05-skin-tone`, cut from `origin/architecture-changes` (DEC-42).
