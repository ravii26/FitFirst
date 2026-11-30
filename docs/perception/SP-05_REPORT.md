# SP-05 report: skin tone v2 on the lab page

> **Status: built 29 Nov 2026 on `task/SP-05-skin-tone`, not yet committed. Device runs pending (Ravindra).** Plan: [SP-05_PLAN.md](SP-05_PLAN.md). Decisions: DEC-45. This checks that the scan works and is honest. Whether it is *accurate* is SP-10's job, on 200 people with the SP-02 kit.

## How to run

1. `cd kiosk`, then `npm run models:fetch` (once) and `npm run lab`
2. Laptop: open `https://localhost:5175/lab.html`. Phone: open `https://<laptop-ip>:5175/lab.html` and accept the certificate warning
3. **Load models**, then **Start camera**, then **Try lock** (in "Camera capabilities")
4. In **Skin scan v2**, tick "Grey card in the box" if you are holding an 18% grey card inside the dashed box on the right of the picture (untick it if not), then **Start skin scan**
5. Tap the swatch you think is closest, then **Copy skin result** and paste the JSON under the run below

## What changed in the plan while building

- **Face-size gate is 15% of the frame width, not 18%.** At 80 cm (the far end of the planned 50–80 cm) a face is about 13–15% of a typical webcam frame, so 18% would refuse shoppers standing where we tell them to stand. Still a guess; set it from these runs.
- **Card tint limit is 3.0, not 2.0.** Under a warm bulb, with the camera locked near 5000 K, a grey card's red channel reads 2–3 times its blue. 2.0 refused it in the tests.
- **The operator says whether a card is in the box** (a checkbox). Without that, a plain wall behind the box would pass as a "card" and skew every colour.
- **Undertone is "unknown" without a usable card.** Without light correction, the camera's automatic white balance decides the hue, so an undertone would be a guess.
- **Tilt offset setting** (`pitchOffsetDeg`, now 0). The tilt is read from forehead-top vs chin depth, which may not be 0 for a face looking straight ahead. If frontal faces keep failing "head tilted up or down", set it from `debug.poseMedian.pitchDeg` in the result JSON.

## Automated checks (29 Nov 2026)

- `npm run test --workspace=kiosk`: 58 passed (82 after the fixes below) (colour maths against published values, including CIEDE2000 test pairs; face gates; patches, mask and trimming; grey card; depth groups D1–D5; undertone and contrast rules; every "not sure" path)
- `npm run build --workspace=kiosk`: passes, and the shopper bundle contains none of the scan code
- `npm run build:lab --workspace=kiosk`: passes
- `npm run lint`: 0 errors (69 warnings, as before)
- Browser: not checked from this session. The pane cannot open the lab page's self-signed HTTPS and has no camera

## First laptop runs (29 Nov 2026, Ravindra)

Three skin scans on the laptop (Chrome 158, GPU), **camera not locked** ("Try lock" not pressed) and "Grey card in the box" ticked with **no card held**:

| Run | Frames good / tried | Result | ITA° | Forehead L\*a\*b\* | Cheeks L\*a\*b\* | Neck L\* | Main reasons |
|---|---|---|---|---|---|---|---|
| 1 | 25 / 29 | D5, contrast LOW, confidence 0.55 (5 swatches) | −70.6 | 35.1 / 3.1 / 0.5 | 44.1 / 5.3 / 5.7 | 28.7 | regions disagree (ΔE00 9.3), unsteady, makeup check |
| 2 | 25 / 106 | not sure (0.40) | 7.0 | 45.3 / 3.7 / 2.0 | 55.5 / 5.6 / 9.3 | 38.5 | 81 frames "head turned", ITA spread 16.9 |
| 3 | 30 / 76 | not sure (0.40) | 19.7 | 45.3 / 4.8 / 2.1 | 57.4 / 5.5 / 8.0 | 39.3 | 46 frames "head turned" |

What it showed, and what was changed (Ravindra: "Yes, all four"):
1. **Forehead patch caught eyebrow or hair pixels.** The forehead read darker and greyer than the cheeks every time, close to the hair reading (L\* 27–35, a\* b\* about 0). The patch outline reached the inner brows. **Fix:** the brow points are dropped and the patch is pulled 25% in toward its centre (`foreheadShrink`)
2. **The neck is in the chin's shadow**, so the makeup check fired on every scan (ΔE00 10–13, mostly lightness). **Fix (DEC-46):** the check compares colour only; the lightness gap is kept as `faceNeckDL`
3. **Most frames failed "head turned"**, but the result could not say whether turn or tilt failed. **Fix:** separate reasons ("turned to the side" / "tilted up or down") and the median turn, tilt and face width saved in `debug.poseMedian`, to set `pitchOffsetDeg` from the next runs
4. **Scans ran unlocked**, and a ticked card with no card only showed at the end. **Fix:** Start skin scan locks the camera first; after 10 good frames with no usable card the panel says so

Also seen: the old timing scan had face 84 ms and mask read 100 ms per frame, about double SP-01's numbers on the same laptop (was it on battery?).

**Next runs:** three scans, locked, no card ticked, same person and light. Expect forehead vs cheeks ΔE00 under about 8, most frames passing the head check, ITA within about 4° across the three. Paste each JSON below; note `debug.poseMedian.pitchDeg`.

## Second laptop run, locked (29 Nov 2026, Ravindra)

The lock worked (exposure 156.25 and white balance 4600 K, both manual), but **the picture went almost black**: cheeks L\* 5.5, neck 4.4, hair 3.3, ITA −90°, hue 158° (noise). Even so, the scan answered **D5 at confidence 0.6**, a bug: near-black pixels passed the clipping rule, the no-card limit hid the penalties, and a 53° ITA spread only cost 0.15. All 25 frames passed the head checks; the median turn was −2.6° and the median **tilt 11.4°** for a face looking straight at the laptop camera.

Fixed (Ravindra: "Yes, all five"; DEC-47):
1. Frames with skin below L\* 20 or above L\* 90 are rejected ("too dark" / "too bright")
2. An ITA spread over 10° or a hue spread over 20° means "not sure"
3. Without a card, confidence is 0.6 × (1 − penalties); a clean no-card scan stays at 0.6
4. `pitchOffsetDeg` = 11 for this laptop (the kiosk camera, at face height, needs its own value)
5. Before sampling, the scan sets the exposure time from the cheeks' brightness (target L\* 40–70, at most 33 ms), then holds it; if it cannot, it unlocks and says so. The result JSON keeps the exposure time used (`debug.exposureTime`)

**Next runs:** three scans, card box unticked, same person and light. The panel first shows "Setting the exposure for the face" with the cheeks' L\*, then counts frames. Expect skin around L\* 40–65 and ITA within about 4° across the three.

## Third laptop run, evening (29 Nov 2026, Ravindra)

Result "not sure" (confidence 0) with `exposure-unset`, `unsteady`; skin L\* 28, a\* 6.6, b\* 0.1, ITA −89.7°, hue spread 21.7°; 25 good frames of 138 tried (46 "come closer": median face width 15.3%, just over the 15% gate); median turn 9°, tilt 10.2°. "Grey card in the box" was still ticked with no card.

Ravindra's screenshot showed a normal, well-lit face with the patches in the right places. That picture was in **automatic mode, after** the scan had given up: automatic exposure had settled on **62.5 ms** (`exposureTime: 625`), four times the afternoon's 15.6 ms, because the room was dimmer in the evening. What happened during the scan: locked, the picture went dark (no automatic gain); the exposure step stopped at its 33 ms limit; the scan unlocked and **started sampling after only 0.35 s**, while the picture was still recovering. The 25 frames it measured were dark and changing, not the picture on screen. The "not sure" was honest; the timing was a bug.

Fixed (Ravindra: "Yes, all four"; DEC-48):
1. After unlocking, and at the start of any unlocked scan, the scan waits until the cheeks hold steady (±2 L\* for 0.5 s, at most 2.5 s). The panel shows "Waiting for the camera to settle"
2. Forehead, cheeks, neck and hair readings are kept in the result even when it says "not sure"
3. Exposure limit 66 ms (was 33 ms)
4. "Lock camera" checkbox in the panel (on by default)

**Next runs:** sit a little closer, untick "Grey card in the box". Three scans with "Lock camera" on, three with it off. Paste each JSON.

## Fourth laptop run, evening, locked (29 Nov 2026, Ravindra)

Three skin scans with "Lock camera" on (card still ticked, no card) and one timing scan.

| Run | Exposure | Result | Skin L\*a\*b\* | ITA° | Forehead vs cheeks ΔE00 | Face vs neck (colour) |
|---|---|---|---|---|---|---|
| 1 | 62.5 ms | D1, 0.51 | 67.2 / 5.5 / −1.6 | 95.3 | 15.4 | 3.9 |
| 2 | 125 ms | not sure, 0.48 | 56.9 / 7.6 / −5.1 | 126.4 | 2.1 | 0.8 |
| 3 | 125 ms | D1, 0.51 | 53.1 / 8.0 / −6.1 | 153.3 | 3.1 | 1.1 |

- **Working:** brightness now right (L\* 53–67); the forehead fix (ΔE00 2–3 in runs 2–3); the makeup check no longer fires on neck shadow; head checks pass with the 11° offset; the timing scan is back to SP-01 speed (face 46 ms, mask read 61 ms), so the earlier slow numbers were the laptop, not the code. The room is dim: automatic exposure settled at 125 ms (about 8 fps)
- **Wrong:** every reading is blue-purple (b\* below zero, hue 323–344°; hair b\* −14 to −16). The camera reports 4600 K in every reading, automatic mode included, so the white-balance lock froze a value that was not the room's. And the scan accepted it: ITA assumes b\* above zero, so it gave impossible angles (95–153°) and answered **D1** twice

Fixed (Ravindra: "Yes, both"; DEC-49):
1. A skin reading with b\* under 3 or a hue outside 20–90° is "not sure" (`colour-cast`)
2. "Lock camera" locks **exposure only**; white balance stays automatic unless "Grey card in the box" is ticked

**Next runs:** daylight or a bright lamp facing you; card unticked. Three with "Lock camera" on, three with it off.

## Fifth laptop run, evening, card unticked (29 Nov 2026, Ravindra)

Exposure locked at 125 ms, white balance automatic (DEC-49), no card.

| Run | Pose | Result | Skin L\*a\*b\* | ITA° | ITA / hue spread | Notes |
|---|---|---|---|---|---|---|
| 1 | turned (median 17°; 70 of 96 frames failed) | not sure, 0.45 | 51.8 / 10.2 / 8.2 | 12.4 | 1.6 / 2.9 | Cheeks only (forehead rarely usable); correctly not an answer |
| 2 | facing (turn 5.7°, tilt 14°) | **D2**, 0.57, swatches 2–6 | 59.9 / 11.0 / 14.1 | 34.9 | 1.1 / 1.9 | First clean result: real skin colour (hue 52°), steady; forehead vs cheeks ΔE00 4.6; 2.3 s |

Still open: the **hair reads L\* 48–51** (black hair should be about 15–25), probably the bright wall at the hair's edge inside the hair mask, so contrast "LOW" is likely wrong; **fixed 29 Nov** (Ravindra: "fix the hair reading"): hair pixels count only when the mask is hair for 2 cells all round (`hairErodeCells`), skipping the edge where the mask spills onto the wall, and the hair colour is the median of the darker half (`hairTrimLow` 0.05, `hairTrimHigh` 0.5), skipping shine from the ceiling light. A test with a wall-coloured edge and 40% shine reads the true hair colour; with the fix switched off the same test reads the shine. Not yet checked on the camera: expect hair around L\* 15–30 and contrast MEDIUM or HIGH. Repeatability not yet shown: two more facing scans with the lock on, three with it off; Ravindra to tap his swatch.

## Sixth laptop run, afternoon (30 Nov 2026, Ravindra)

Exposure locked at 62.5 ms; "Grey card in the box" still ticked with no card, so white balance was locked at 4600 K again. Result "not sure" (`colour-cast`): cheeks L\* 47.4, a\* 4.1, b\* 0.9; forehead rarely usable (`forehead-hidden`). **Hair now reads L\* 16.5** (was 48–51): the hair fix works. Face model 79 ms and mask read 98 ms again (laptop busy or on battery).

Changed (Ravindra: "Yes, do both"; DEC-50): every scan locks exposure only and leaves white balance automatic, reading the camera's real modes first (it keeps manual settings across reloads); the card box starts unticked.

**What "all conditions" means here** (Ravindra asked): the scan must be *safe* in any light, answering correctly or saying "not sure" with a reason the shopper can act on. *Accuracy* across lights is a bar for the kiosk kit (SP-02), measured in SP-10 in daylight, shop LED and a warm bulb (PERCEPTION_PLAN §1, DEC-38).

## Device runs (to fill in)

| Run | Device | Card | Locked | Light | Result (group · undertone · contrast · confidence) | Your pick | Scan ms | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 | Laptop | no | yes | room | | | | |
| 2 | Laptop | yes | yes | room | | | | |
| 3 | Phone | no | yes | room | | | | |
| 4 | Phone | yes | yes | room | | | | |
| 5 | Laptop | yes | yes | daylight | | | | Same person as run 2 |
| 6 | Laptop | yes | yes | warm bulb | | | | Same person as run 2 |

## Edge cases (to fill in)

| Case | Expected | What happened | Pass / fail |
|---|---|---|---|
| Step out of frame during the scan | Hint "No face found"; ends "not sure" after about 8 s | | |
| Two people | Hint "Only one person…"; never measures either | | |
| Stand about 2 m away | Hint "Please come a little closer" | | |
| Turn the head / look down | Hint "Please look straight at the camera" | | |
| Eyes closed | Hint "Please keep your eyes open" | | |
| Dupatta over forehead and hair | Cheeks only; contrast unknown; lower confidence | | |
| Beard | Beard not inside the yellow patches' skin mask | | |
| Glasses | Patches clear of the frames | | |
| Lights off / torch at the face | "Not sure: light" or lower confidence | | |
| Card ticked but not held | "The grey card could not be read"; method `-no-card` | | |
| Start skin scan pressed twice | One scan only | | |
| Network panel open during a scan | No requests | | |
