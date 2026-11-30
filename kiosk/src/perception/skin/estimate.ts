/**
 * From good frames to a result (MASTER_PLAN §5.3 steps 4–9): grey-card
 * correction, CIELAB, ITA° depth group, Monk swatches, undertone, contrast,
 * confidence, and "not sure" instead of a guess. Pure; no browser APIs.
 */
import {
  angleStdDev,
  deltaE00,
  hueAngle,
  ita,
  linearToLab,
  medianRgb,
  stdDev,
  type Lab,
  type RGB,
} from './color';
import { widen } from './monk';
import type { FrameSample } from './sample';
import type { SkinSettings } from './settings';
import type { Contrast, DepthGroup, ReasonCode, SkinDebug, SkinResult, Undertone } from './types';

export const METHOD = 'face-seg-v1';

export type ScanContext = {
  framesTried: number;
  gateFails: Partial<Record<ReasonCode, number>>;
  locked: boolean;
  cardExpected: boolean;
  elapsedMs: number;
  timedOut: boolean;
  poseMedian?: SkinDebug['poseMedian'];
  /** Reasons the scanner found before sampling (for example 'exposure-unset'). */
  extraReasons?: ReasonCode[];
  /** Exposure time the scan sampled with, if it was set. */
  exposureTime?: number | null;
};

export function depthGroupFromIta(angle: number, s: SkinSettings): DepthGroup {
  const b = s.itaBands;
  if (angle > b.D1) return 'D1';
  if (angle > b.D2) return 'D2';
  if (angle > b.D3) return 'D3';
  if (angle > b.D4) return 'D4';
  return 'D5';
}

/** Undertone relative to the depth group's median hue and a* (MASTER_PLAN §5.3 step 6). Olive is checked first. */
export function undertoneFor(lab: Lab, group: DepthGroup, s: SkinSettings): Undertone {
  const dh = hueAngle(lab) - s.huePrior[group];
  const da = lab.a - s.aPrior[group];
  if (dh >= s.oliveMinDh && da <= s.oliveMaxDa) return 'olive';
  if (dh >= s.warmMinDh) return 'warm';
  if (dh <= s.coolMaxDh) return 'cool';
  return 'neutral';
}

export function contrastFor(
  skinL: number,
  hairL: number,
  s: SkinSettings,
): Exclude<Contrast, 'unknown'> {
  const d = Math.abs(skinL - hairL);
  if (d >= s.contrastHigh) return 'HIGH';
  if (d >= s.contrastMedium) return 'MEDIUM';
  return 'LOW';
}

const mul = (v: RGB, g: RGB): RGB => [v[0] * g[0], v[1] * g[1], v[2] * g[2]];
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const roundLab = (l: Lab | null): Lab | null =>
  l ? { L: round(l.L), a: round(l.a), b: round(l.b) } : null;

function mostCommon(fails: Partial<Record<ReasonCode, number>>): ReasonCode | null {
  let best: ReasonCode | null = null;
  let n = 0;
  for (const [k, v] of Object.entries(fails) as [ReasonCode, number][])
    if (v > n) {
      best = k;
      n = v;
    }
  return best;
}

export function estimateSkin(
  samples: FrameSample[],
  ctx: ScanContext,
  s: SkinSettings,
): SkinResult {
  const reasons: ReasonCode[] = [];
  const add = (r: ReasonCode) => {
    if (!reasons.includes(r)) reasons.push(r);
  };
  const good = samples.length;
  const debug: SkinDebug = {
    goodFrames: good,
    framesTried: ctx.framesTried,
    gateFails: ctx.gateFails,
    cardFrames: 0,
    cardGain: null,
    foreheadLab: null,
    cheeksLab: null,
    neckLab: null,
    hairLab: null,
    foreheadCheeksDE: null,
    faceNeckDE: null,
    faceNeckDL: null,
    itaSpread: null,
    hueSpread: null,
    hue: null,
    poseMedian: ctx.poseMedian ?? null,
    exposureTime: ctx.exposureTime ?? null,
    locked: ctx.locked,
    elapsedMs: Math.round(ctx.elapsedMs),
  };
  for (const r of ctx.extraReasons ?? []) add(r);
  if (ctx.timedOut) add('timeout');
  if (!ctx.locked) add('not-locked');

  const notSure = (
    lab: Lab | null = null,
    angle: number | null = null,
    confidence = 0,
  ): SkinResult => ({
    status: 'not-sure',
    depthGroup: 'unknown',
    mstOptions: [],
    mstPick: null,
    undertone: 'unknown',
    contrast: 'unknown',
    confidence: round(confidence),
    method: `${METHOD}${debug.cardGain ? '+card' : '-no-card'}`,
    lab: roundLab(lab),
    ita: angle === null ? null : round(angle, 1),
    reasons,
    debug,
  });

  if (good < s.minGoodFrames) {
    add('too-few-frames');
    const top = mostCommon(ctx.gateFails);
    if (top) add(top);
    return notSure();
  }

  // ── Grey card → per-channel gains (grey reads Y = cardTargetY) ──
  let gain: RGB = [1, 1, 1];
  if (ctx.cardExpected) {
    const cards = samples
      .map((x) => x.card)
      .filter((c) => c?.usable && c.rgb)
      .map((c) => c!.rgb!) as RGB[];
    debug.cardFrames = cards.length;
    if (cards.length / good >= s.cardMinShare) {
      const m = medianRgb(cards);
      gain = [s.cardTargetY / m[0], s.cardTargetY / m[1], s.cardTargetY / m[2]];
      debug.cardGain = [round(gain[0], 3), round(gain[1], 3), round(gain[2], 3)];
    } else add('card-unusable');
  } else add('no-card');
  const hasCard = debug.cardGain !== null;

  // ── Patches across frames ──
  const present = (pick: (x: FrameSample) => RGB | null) =>
    samples
      .map(pick)
      .filter((v): v is RGB => v !== null)
      .map((v) => mul(v, gain));
  const fhs = present((x) => x.forehead);
  const chs = present((x) => x.cheeks);
  const necks = present((x) => x.neck);
  const hairs = present((x) => x.hair);
  // Each region's reading is kept even when the result ends "not sure" (lab run, 29 Nov: they showed as null).
  if (fhs.length) debug.foreheadLab = roundLab(linearToLab(medianRgb(fhs)));
  if (chs.length) debug.cheeksLab = roundLab(linearToLab(medianRgb(chs)));
  if (necks.length) debug.neckLab = roundLab(linearToLab(medianRgb(necks)));
  if (hairs.length) debug.hairLab = roundLab(linearToLab(medianRgb(hairs)));
  const useForehead = fhs.length / good >= s.minPresentShare;
  const useCheeks = chs.length / good >= s.minPresentShare;
  let penalty = 0;
  const P = s.penalty;
  if (!useForehead && !useCheeks) {
    add('no-skin');
    return notSure();
  }
  if (!useForehead) {
    penalty += P.foreheadMissing;
    add('forehead-hidden');
  }
  if (!useCheeks) {
    penalty += P.foreheadMissing;
    add('cheeks-hidden');
  }

  const perFrame: RGB[] = [];
  for (const x of samples) {
    const f = useForehead && x.forehead ? mul(x.forehead, gain) : null;
    const c = useCheeks && x.cheeks ? mul(x.cheeks, gain) : null;
    if (f && c) perFrame.push([(f[0] + c[0]) / 2, (f[1] + c[1]) / 2, (f[2] + c[2]) / 2]);
    else if (f || c) perFrame.push((f ?? c)!);
  }
  const skin = medianRgb(perFrame);
  const lab = linearToLab(skin);
  const angle = ita(lab);
  const group = depthGroupFromIta(angle, s);
  debug.hue = round(hueAngle(lab), 1);
  // No skin reads blue, purple or green: a reading outside the skin range means a colour cast, never an answer
  // (lab run, 29 Nov: white balance locked at a wrong 4600 K gave b* −1.6 to −6 and "D1").
  const hueNow = hueAngle(lab);
  if (lab.b < s.minSkinB || hueNow < s.skinHueMin || hueNow > s.skinHueMax) {
    add('colour-cast');
    return notSure(lab, angle);
  }

  // Frame-to-frame steadiness
  const frameLabs = perFrame.map(linearToLab);
  const itaSpread = stdDev(frameLabs.map(ita));
  const hueSpread = angleStdDev(frameLabs.map(hueAngle));
  debug.itaSpread = round(itaSpread);
  debug.hueSpread = round(hueSpread);
  if (itaSpread > s.notSureItaSpread || hueSpread > s.notSureHueSpread) {
    add('unsteady');
    return notSure(lab, angle);
  }
  if (itaSpread > s.itaLargeSpread) {
    penalty += P.itaSpreadLarge;
    add('unsteady');
  } else if (itaSpread > s.itaSmallSpread) penalty += P.itaSpreadSmall;

  // Forehead vs cheeks
  if (useForehead && useCheeks) {
    const de = deltaE00(linearToLab(medianRgb(fhs)), linearToLab(medianRgb(chs)));
    debug.foreheadCheeksDE = round(de);
    if (de > s.regionsLargeDE) {
      penalty += P.regionsDisagreeLarge;
      add('regions-disagree');
    } else if (de > s.regionsSmallDE) penalty += P.regionsDisagreeSmall;
  }

  // Makeup check: face vs neck
  if (necks.length / good >= s.minPresentShare) {
    const neckLab = linearToLab(medianRgb(necks));
    // Colour only: the neck sits in the chin's shadow, which changes lightness; makeup changes colour (DEC-46).
    const de = deltaE00(lab, { ...neckLab, L: lab.L });
    debug.faceNeckDE = round(de);
    debug.faceNeckDL = round(lab.L - neckLab.L);
    if (de > s.makeupDE) {
      penalty += P.makeup;
      add('makeup-check');
    }
  } else add('neck-hidden');

  // Contrast: skin vs hair lightness
  let contrast: Contrast = 'unknown';
  if (hairs.length / good >= s.minPresentShare) {
    const hairLab = linearToLab(medianRgb(hairs));
    contrast = contrastFor(lab.L, hairLab.L, s);
  } else add('hair-hidden');

  // Undertone needs a corrected white balance, so it is "unknown" without a usable card.
  let undertone: Undertone = 'unknown';
  if (!hasCard) {
    // reason already given (no-card / card-unusable)
  } else if (hueSpread > s.maxHueSpreadDeg) add('hue-unsteady');
  else undertone = undertoneFor(lab, group, s);

  if (ctx.framesTried > 0 && good / ctx.framesTried < 0.5) penalty += P.fewGoodFrames;
  if (!ctx.locked) penalty += P.notLocked;
  let confidence = Math.max(0, Math.min(1, 1 - penalty));
  // Scaled, not capped, so penalties still count without a card (lab run, 29 Nov).
  if (!hasCard) confidence *= s.noCardCap;

  if (confidence < s.minConfidence) {
    add('low-confidence');
    return notSure(lab, angle, confidence);
  }
  const base = s.mstForGroup[group];
  return {
    status: 'ok',
    depthGroup: group,
    mstOptions: confidence < s.wideChoiceBelow ? widen([...base], 5) : [...base],
    mstPick: null,
    undertone,
    contrast,
    confidence: round(confidence),
    method: `${METHOD}${hasCard ? '+card' : '-no-card'}`,
    lab: roundLab(lab),
    ita: round(angle, 1),
    reasons,
    debug,
  };
}
