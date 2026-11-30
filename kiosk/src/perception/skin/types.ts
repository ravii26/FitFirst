/**
 * Skin tone v2 result: a local copy of the draft shared result format
 * (END_TO_END_CHECKLIST "Day 1"; PERCEPTION_PLAN §3). DEC-45: switch to
 * `packages/types` when Het's S7-02 lands. The six agreed fields are
 * depthGroup, mstPick, undertone, contrast, confidence and method; the rest are
 * optional extras that never break a reader.
 */
import type { Lab } from './color';

export type DepthGroup = 'D1' | 'D2' | 'D3' | 'D4' | 'D5';
export type Undertone = 'warm' | 'cool' | 'olive' | 'neutral' | 'unknown';
export type Contrast = 'HIGH' | 'MEDIUM' | 'LOW' | 'unknown';

/** Why a result is "not sure" or less confident. The lab page shows each as neutral text. */
export type ReasonCode =
  | 'too-few-frames'
  | 'no-face'
  | 'more-than-one-face'
  | 'face-too-small'
  | 'head-turned'
  | 'head-tilted'
  | 'eyes-closed'
  | 'light'
  | 'too-dark'
  | 'too-bright'
  | 'no-skin'
  | 'no-card'
  | 'card-unusable'
  | 'forehead-hidden'
  | 'cheeks-hidden'
  | 'regions-disagree'
  | 'unsteady'
  | 'colour-cast'
  | 'makeup-check'
  | 'neck-hidden'
  | 'hair-hidden'
  | 'hue-unsteady'
  | 'not-locked'
  | 'timeout'
  | 'exposure-unset'
  | 'low-confidence';

export type SkinResult = {
  /** "not-sure" means no depth group is given; the shopper picks by hand (SP-06). */
  status: 'ok' | 'not-sure';
  depthGroup: DepthGroup | 'unknown';
  /** Monk Skin Tone swatches (1–10) offered for the shopper to tap. Empty when not sure. */
  mstOptions: number[];
  /** The shopper's tap; null until they choose. This is the label. */
  mstPick: number | null;
  undertone: Undertone;
  contrast: Contrast;
  /** 0–1. */
  confidence: number;
  /** For example "face-seg-v1+card" or "face-seg-v1-no-card". */
  method: string;
  lab: Lab | null;
  ita: number | null;
  reasons: ReasonCode[];
  debug: SkinDebug;
};

export type SkinDebug = {
  goodFrames: number;
  framesTried: number;
  gateFails: Partial<Record<ReasonCode, number>>;
  cardFrames: number;
  cardGain: [number, number, number] | null;
  foreheadLab: Lab | null;
  cheeksLab: Lab | null;
  neckLab: Lab | null;
  hairLab: Lab | null;
  foreheadCheeksDE: number | null;
  /** Face vs neck ΔE00 with lightness ignored (colour only). */
  faceNeckDE: number | null;
  /** Face L* minus neck L* (shadow under the chin). */
  faceNeckDL: number | null;
  itaSpread: number | null;
  hueSpread: number | null;
  hue: number | null;
  /** Median over every frame with one face: turn, tilt (raw, before pitchOffsetDeg), face width share. */
  poseMedian: { yawDeg: number; pitchDeg: number; faceWidth: number } | null;
  /** Exposure time used for sampling, when the scanner set it (DEC-47). */
  exposureTime: number | null;
  locked: boolean;
  elapsedMs: number;
};
