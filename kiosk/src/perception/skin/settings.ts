/**
 * Every SP-05 threshold in one place (docs/perception/SP-05_PLAN.md).
 *
 * Numbers marked GUESS are starting values only; SP-10's 200-person
 * evaluation replaces them. Change them here, not in the code that uses them.
 */
import type { DepthGroup } from './types';

export const SKIN_SETTINGS = {
  /** Good frames to collect (MASTER_PLAN §5.3: 20–30; 15 if a phone needs to be under 3 s). */
  frames: 25,
  /** A scan that has not collected enough good frames by then ends with what it has. */
  timeoutMs: 8000,
  /** Fewer good frames than this means "not sure". */
  minGoodFrames: 10,

  // ── Face gates ──
  /** Face width (cheek edge to cheek edge) as a share of frame width. GUESS: about 80 cm on a typical webcam. */
  minFaceWidth: 0.15,
  /** Head turned left/right and tilted up/down, degrees (MASTER_PLAN §5.3). */
  maxYawDeg: 15,
  maxPitchDeg: 15,
  /** Tilt that a face looking straight ahead reads as (forehead and chin depth, plus the camera's height). 11 = Ravindra's laptop, 29 Nov (median 11.4°); the kiosk needs its own value. */
  pitchOffsetDeg: 11,
  /** Eye opening (height / width) below this counts as closed. GUESS. */
  minEyeOpen: 0.12,

  // ── Exposure for the face, before sampling (DEC-47) ──
  /** Cheeks' L* (before card correction) accepted as "exposed"; the scanner steps exposure toward `aim`. */
  exposureTarget: { low: 40, high: 70, aim: 55 },
  /** Longest exposure time allowed, in the browser's units (100 µs on Chrome/Windows): 666 = 66 ms, two frames at 30 fps (DEC-48: a dim room needed 62.5 ms on automatic). */
  exposureMaxTime: 666,
  /** Wait after each change before measuring again. */
  exposureSettleMs: 350,
  exposureMaxSteps: 8,
  /** After unlocking, wait until the cheeks hold steady within ±settleBandL for settleWindowMs (at most settleMaxMs) before sampling. */
  settleBandL: 2,
  settleWindowMs: 500,
  settleMaxMs: 2500,
  /** Give up setting the exposure after this long; the camera is then unlocked. */
  exposureTimeoutMs: 4000,

  // ── Sampling ──
  /** Forehead patch pulled in toward its centre by this share, clear of brows and hairline. */
  foreheadShrink: 0.25,
  /** Read every Nth pixel in each direction inside a patch. */
  pixelStep: 2,
  /** A patch with fewer usable pixels than this in a frame is skipped for that frame. */
  minPatchPixels: 30,
  /** Pixels with any channel at or above this byte are clipped highlights. */
  clipHigh: 250,
  /** Pixels with every channel at or below this byte are crushed shadows. */
  clipLow: 5,
  /** Brightest and darkest share of each patch dropped (MASTER_PLAN §5.3). */
  trimHigh: 0.05,
  trimLow: 0.1,
  /** More clipped pixels than this share in the skin patches rejects the frame ("light"). */
  maxClippedShare: 0.3,
  /** A frame whose skin (before card correction) reads darker or lighter than this L* is rejected (lab run, 29 Nov: a near-black frame was measured). */
  minSkinL: 20,
  maxSkinL: 90,
  /** Hair pixels needed in a frame for the contrast reading. */
  minHairPixels: 150,
  /** Hair pixels count only if every mask cell within this many cells (up, down, left, right) is also hair: skips the hair's edge, where the mask spills onto the background (lab run, 29 Nov: hair read L* 48–51). */
  hairErodeCells: 2,
  /** Hair colour is the median of the darker part: drop the darkest and brightest shares (shine from overhead light). */
  hairTrimLow: 0.05,
  hairTrimHigh: 0.5,
  /** A patch (forehead, cheeks, neck, hair) counts for the scan only if present in this share of good frames. */
  minPresentShare: 0.5,

  // ── Grey card (DEC-45: held in a marked box during development) ──
  /** Card box as a share of the frame (x, y, width, height), on the unmirrored camera image. */
  cardBox: { x: 0.74, y: 0.36, w: 0.16, h: 0.28 },
  /** The card's luminance after correction (an 18% grey card). */
  cardTargetY: 0.18,
  /** Card must be flat: luminance spread (std / mean) at most this. */
  cardMaxSpread: 0.08,
  /** Card's strongest / weakest linear channel at most this (a 2700 K bulb on a camera locked near 5000 K reads about 2–3). */
  cardMaxTint: 3.0,
  /** Card luminance (linear) must be inside this range. */
  cardMinY: 0.02,
  cardMaxY: 0.85,
  /** Card used only if found in at least this share of good frames. */
  cardMinShare: 0.6,

  // ── Depth (MASTER_PLAN §5.3: standard ITA bands) ──
  itaBands: { D1: 41, D2: 28, D3: 10, D4: -30 },
  /** Monk swatches shown for each depth group. GUESS until about 200 confirmed labels. */
  mstForGroup: {
    D1: [1, 2, 3],
    D2: [3, 4, 5],
    D3: [4, 5, 6],
    D4: [6, 7, 8],
    D5: [8, 9, 10],
  } as Record<DepthGroup, number[]>,

  // ── Undertone (MASTER_PLAN §5.3) ──
  /** Starting median hue angle per depth group, degrees. GUESS (Indian median about 61°, darker skin about 42–65°). */
  huePrior: { D1: 61, D2: 61, D3: 61, D4: 57, D5: 53 } as Record<DepthGroup, number>,
  /** Starting median a* per depth group. GUESS. */
  aPrior: { D1: 12, D2: 13, D3: 14, D4: 14, D5: 12 } as Record<DepthGroup, number>,
  warmMinDh: 3.5,
  coolMaxDh: -3.5,
  oliveMinDh: 2,
  oliveMaxDa: -2,
  /** Frame-to-frame hue spread above this means undertone "unknown". */
  maxHueSpreadDeg: 3,
  /** Frame-to-frame spread above these means "not sure", not just lower confidence. */
  notSureItaSpread: 10,
  notSureHueSpread: 20,

  // ── Contrast (skin L* minus hair L*) ──
  contrastHigh: 45,
  contrastMedium: 25,

  // ── Skin-colour check (DEC-49) ──
  /** Human skin always reads yellowish-red: b* above this and hue angle inside this range. Outside it, the light is tinting the picture. */
  minSkinB: 3,
  skinHueMin: 20,
  skinHueMax: 90,

  // ── Confidence ──
  /** Below this the result is "not sure". GUESS. */
  minConfidence: 0.5,
  /** Below this, 5 swatches are shown instead of 3. GUESS. */
  wideChoiceBelow: 0.7,
  /** Highest confidence possible without a grey card (DEC-45). */
  noCardCap: 0.6,
  penalty: {
    fewGoodFrames: 0.15, // good frames under half of the frames tried
    regionsDisagreeLarge: 0.15, // forehead vs cheeks ΔE00 above regionsLargeDE
    regionsDisagreeSmall: 0.05, // above regionsSmallDE
    foreheadMissing: 0.1,
    itaSpreadLarge: 0.15, // frame-to-frame ITA spread above itaLargeSpread
    itaSpreadSmall: 0.05, // above itaSmallSpread
    makeup: 0.1, // face vs neck colour (ΔE00, lightness ignored) above makeupDE
    notLocked: 0.05,
  },
  regionsLargeDE: 8,
  regionsSmallDE: 4,
  itaLargeSpread: 4,
  itaSmallSpread: 2,
  /** Face vs neck colour difference (ΔE00, lightness ignored; DEC-46) above this lowers confidence (MASTER_PLAN §5.3 makeup check). */
  makeupDE: 6,
};

export type SkinSettings = typeof SKIN_SETTINGS;
