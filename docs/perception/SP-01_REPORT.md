# SP-01 report: MediaPipe Tasks-Vision spike

> **Status: laptop and phone measured 29 Nov 2026. The candidate kiosk device and the remaining edge cases are deferred until a kiosk is available (Ravindra, 29 Nov 2026: "We don't have kiosk for now … we can do more after we get the kiosk").** Created 29 November 2026. Scope and decision: [PERCEPTION_PLAN.md](../PERCEPTION_PLAN.md) (SP-01) and [DECISIONS.md](../DECISIONS.md) (DEC-35, DEC-36, DEC-43).

## How to run

The lab page is hidden from shoppers. It is built and served only in lab mode.

1. Once, to download the model files (checked against SHA-256 in `kiosk/models.lock.json`, stored in the git-ignored `kiosk/lab-public/`):

   ```
   npm --prefix kiosk run models:fetch
   ```

2. Start the lab server:

   ```
   npm --prefix kiosk run lab
   ```

3. On the device, open `https://<laptop-ip>:5175/lab.html` and accept the self-signed certificate warning. Allow camera access when asked.

The shopper build (`npm --prefix kiosk run build`) does not contain this page or the models. The lab build is `npm --prefix kiosk run build:lab`, which writes to `kiosk/dist-lab`.

## What to record

For each device, run one session and note:

- Load time for each model.
- Inference average and 95th percentile (p95) for each model, and the frames per second (fps).
- The 25-frame scan time.
- Whether exposure and white balance can be locked (the "Try lock" button shows the result).
- Any warnings shown: people in frame, mask share, luminance.
- Click **Copy results** and paste the JSON into the device's notes below.

## Laptop

| Item | Value |
|---|---|
| Device and browser | Windows laptop, Chrome 158 (16 threads, 16 GB) |
| Camera | built-in, 1280×720 at 30 fps |
| Face Landmarker: delegate | GPU |
| Face Landmarker: load (ms) | 140 |
| Face Landmarker: inference avg / p95 (ms) | 20.3 / 29.3 |
| Pose model (lite or full) | lite |
| Pose model: delegate | GPU |
| Pose model: load (ms) | 171 |
| Pose model: inference avg / p95 (ms) | 28.1 / 39.1 |
| Selfie multiclass: delegate | GPU |
| Selfie multiclass: load (ms) | 197 |
| Selfie multiclass: inference avg / p95 (ms) | 1.6 / 2.2 |
| fps | 8.1 (all three models on) |
| Scan time, 25 frames (ms) | 2,800 (all three models on) |
| Exposure lock (yes/no) | no: camera lists manual, but after Try lock it stayed continuous |
| White-balance lock (yes/no) | no: same, stayed continuous |
| Notes | 29 Nov 2026, 05:57 UTC. Load times are with files already cached. fps is far below what the inference times allow (≈50 ms total ⇒ ≈20 fps), so drawing the mask overlay is likely the bottleneck, not the models. |

## Mid-range Android phone

| Item | Value |
|---|---|
| Device and browser | Android 10 phone, Chrome 156 (10 threads, 8 GB) |
| Camera | front, 720×1280 at 60 fps |
| Face Landmarker: delegate | GPU |
| Face Landmarker: load (ms) | 5,194 (first load over Wi-Fi) |
| Face Landmarker: inference avg / p95 (ms) | 38.4 / 58.2 |
| Pose model (lite or full) | lite |
| Pose model: delegate | GPU |
| Pose model: load (ms) | 5,650 (first load) |
| Pose model: inference avg / p95 (ms) | 44.7 / 72.4 |
| Selfie multiclass: delegate | GPU |
| Selfie multiclass: load (ms) | 8,464 (first load) |
| Selfie multiclass: inference avg / p95 (ms) | 2.1 / 3.4 |
| fps | 5 (all three models on) |
| Scan time, 25 frames (ms) | 4,010 (all three models on) |
| Exposure lock (yes/no) | no: setting reported as "none" after Try lock |
| White-balance lock (yes/no) | no: stayed continuous |
| Notes | 29 Nov 2026, 06:00 UTC. Load times include downloading ~35 MB from the laptop; a second load should be much faster (cached). Re-run with the files cached. |

## Candidate kiosk device

| Item | Value |
|---|---|
| Device and browser | deferred |
| Camera | deferred: no kiosk yet |
| Face Landmarker: delegate | deferred |
| Face Landmarker: load (ms) | deferred |
| Face Landmarker: inference avg / p95 (ms) | deferred |
| Pose model (lite or full) | deferred |
| Pose model: delegate | deferred |
| Pose model: load (ms) | deferred |
| Pose model: inference avg / p95 (ms) | deferred |
| Selfie multiclass: delegate | deferred |
| Selfie multiclass: load (ms) | deferred |
| Selfie multiclass: inference avg / p95 (ms) | deferred |
| fps | deferred |
| Scan time, 25 frames (ms) | deferred |
| Exposure lock (yes/no) | deferred |
| White-balance lock (yes/no) | deferred |
| Notes | Deferred: no kiosk device yet (29 Nov 2026). Run the lab page on it when one is available and paste the Copy results JSON here. |

## Edge cases

| Edge case | What happened | Device | Pass / fail |
|---|---|---|---|
| No WebGL | deferred: run on the kiosk once available | — | deferred |
| Camera blocked | deferred: run on the kiosk once available | — | deferred |
| First load offline | deferred: run on the kiosk once available | — | deferred |
| Two people in frame | Page showed the "more than one person" warning; the scan never finished (`scanMs: null`), as intended, since it needs exactly one face | Laptop, 29 Nov 06:22:58 | Pass (warning seen by Ravindra; not in the copied JSON) |
| Dupatta or hijab | Rumal (head scarf), seated close: face found, face skin 10.3 % of frame, scan 2.4 s with all models on. Ravindra saw the scarf drawn in the **clothes** colour, not hair (hair 6 %, clothes 9.5 %), so skin samples will not come from the scarf. Seated far away (face skin 1.5 %) the face was sometimes missed: SP-05 needs a minimum face size gate | Laptop, 29 Nov 06:37:36 | Pass |
| Very dark light | deferred: run on the kiosk once available | — | deferred |
| Very bright light | deferred: run on the kiosk once available | — | deferred |

## First reading (29 Nov 2026)

- **GPU works** on both devices for all three models; no CPU fallback was needed.
- **Scan time** was 2.8 s on the laptop and 4.0 s on the phone, but with all three models running every frame. A skin-tone scan (SP-05) needs only the face and segmenter models, so its real time should be lower. Re-measure with pose switched off before judging the 3 s trigger.
- **fps is limited by the page, not the models:** the inference times add up to about 50 ms (laptop) and 85 ms (phone), yet fps is 8 and 5. Drawing the mask overlay each frame is the likely cause.
- **Exposure and white-balance lock did not take effect** on either camera, even though both list "manual". The page only switches the mode; Chrome may also need a fixed exposure time and colour temperature set in the same request. The page should try that before we conclude the cameras cannot lock (this matters for SP-05's light correction, DEC-36).
- Deferred until a kiosk is available: the candidate kiosk device and the remaining edge cases (no WebGL, camera blocked, first load offline, very dark and very bright light).

## Second reading, after the page fixes (29 Nov 2026)

Page changes: mask drawn every 5th frame, simple face outline, "Draw overlays" switch, whole-frame and mask-readback timings, stronger camera lock.

| Run | Device | Models on | Overlays | fps | Frame avg / p95 (ms) | Mask readback avg (ms) | Scan, 25 frames |
|---|---|---|---|---|---|---|---|
| A | Laptop | face, pose, seg | on | 11.3 | 92 / 123 | 61 | 2.4 s |
| B | Laptop | face, seg | off | 15.4 | 63 / 88 | 60 | **1.6 s** |
| A | Phone | face, pose, seg | on | 5.5–5.8 | 158–191 / 212–237 | 50–51 | 4.2–4.8 s |
| B | Phone (3 runs, before and after lock) | face, seg | off | 7.8–8.4 | 104–136 / 150–160 | 50–53 | **3.1–3.2 s** |
| A (repeat) | Laptop | face, pose, seg | on | 9.3–9.4 | 101–104 / 134–141 | 61–63 | 2.5 s |

Camera lock (new method: manual mode plus a fixed value in one request):

| Device | Exposure | White balance |
|---|---|---|
| Laptop | **Locked** (manual, 156.25) | **Locked** (manual, 4,600 K) |
| Phone | **Probably locked**: reports mode "none" with a steady value (300.06) for 1 s; confirm by changing the light while locked | **Locked** (manual, asked 4,950 K, got 5,000 K) |

What this means:
- **The skin-tone setup (run B) passes the 3 s bar on the laptop at 1.6 s. The phone is just over it at 3.1–3.2 s**, the same with and without the camera lock. The 3 s bar is for the kiosk; on the phone, the shopper's face scan is optional, and body type (SP-07) uses a single photo, not 25 frames. The phone's time is dominated by the face model (61–73 ms per frame).
- **Ways to bring the phone under 3 s in SP-05, if needed:** fewer frames (for example 15 instead of 25), or reading the mask only on the sampled frames.
- **Reading the mask back from the GPU costs 50–60 ms each time**, the largest single cost. SP-05 should read the mask only on the frames it samples, not every frame.
- **Face time rose from 20 to 45 ms on the laptop** once the mask was read less often: GPU work is now waiting inside the face step instead. Per-model times on GPU are therefore approximate; frame total and scan time are the numbers to judge by.
- **Both cameras can be locked from the browser**, which SP-05's light correction needs (DEC-36).

**Decision trigger:** if a kiosk scan takes more than about 3 s, the kiosk-only shop server question reopens (DEC-35).
