/**
 * Runs a skin tone v2 scan frame by frame (SP-05). The caller owns the camera
 * and the two MediaPipe models (Face Landmarker and selfie multiclass
 * segmenter); this file never loads the pose model.
 *
 * Per frame: face gates first; only a frame that passes is segmented and its
 * mask read back from the GPU (SP-01: the read-back costs 50–60 ms), then the
 * patches are sampled. Nothing is stored or sent: pixels live only inside one
 * call of step().
 */
import type { FaceLandmarker, ImageSegmenter } from '@mediapipe/tasks-vision';
import { median } from './color';
import { estimateSkin } from './estimate';
import { nextExposure, settled, type ExposureRange } from './exposure';
import { checkFace, type Pose } from './quality';
import {
  cheeksL,
  facePatches,
  patchesRect,
  sampleFrame,
  type FrameSample,
  type Patches,
} from './sample';
import type { SkinSettings } from './settings';
import type { ReasonCode, SkinResult } from './types';

/** How the scanner changes the camera's exposure (the lab page wraps the track). */
export type ExposureControl = {
  range: ExposureRange;
  get(): number | null;
  set(value: number): Promise<void>;
  unlock(): Promise<void>;
};

export type StepInfo = {
  phase: 'exposing' | 'settling' | 'scanning' | 'done';
  /** While exposing: the cheeks' L* and the exposure time now. */
  exposure: { faceL: number | null; time: number | null } | null;
  goodFrames: number;
  framesTried: number;
  /** Latest gate or sampling problem, for the on-screen hint. Null when the frame was good. */
  hint: ReasonCode | null;
  pose: Pose | null;
  patches: Patches | null;
  cardSeen: boolean | null;
  /** Card ticked, but none usable in the first 10 good frames: the operator should hold it in the box or untick it. */
  cardMissing: boolean;
};

export class SkinScan {
  private samples: FrameSample[] = [];
  private tried = 0;
  private fails: Partial<Record<ReasonCode, number>> = {};
  private poses: Pose[] = [];
  private cardsUsable = 0;
  private readonly t0: number;
  private sampleStart: number;
  private exposing: boolean;
  private settling = false;
  private settleStart = 0;
  private settleLs: { t: number; L: number }[] = [];
  private exposeSteps = 0;
  private settleUntil = 0;
  private extra: ReasonCode[] = [];
  private ctx2d: CanvasRenderingContext2D;
  result: SkinResult | null = null;

  constructor(
    private face: FaceLandmarker,
    private seg: ImageSegmenter,
    private s: SkinSettings,
    private opts: { locked: boolean; cardExpected: boolean },
    now: number,
    private exposure: ExposureControl | null = null,
  ) {
    this.t0 = now;
    this.sampleStart = now;
    // Only a locked camera needs (and allows) its exposure set by hand.
    this.exposing = !!exposure && opts.locked;
    // An unlocked camera may still be adjusting (just unlocked, or the shopper just arrived): wait for it to settle.
    this.settling = !opts.locked;
    this.settleStart = now;
    const c = document.createElement('canvas');
    this.ctx2d = c.getContext('2d', { willReadFrequently: true })!;
  }

  get done() {
    return this.result !== null;
  }

  private fail(r: ReasonCode) {
    this.fails[r] = (this.fails[r] ?? 0) + 1;
  }

  private finish(now: number, timedOut: boolean) {
    this.result = estimateSkin(
      this.samples,
      {
        framesTried: this.tried,
        gateFails: this.fails,
        locked: this.opts.locked,
        cardExpected: this.opts.cardExpected,
        elapsedMs: now - this.t0,
        timedOut,
        extraReasons: this.extra,
        exposureTime: this.exposure && this.opts.locked ? this.exposure.get() : null,
        poseMedian: this.poses.length
          ? {
              yawDeg: Math.round(median(this.poses.map((p) => p.yawDeg)) * 10) / 10,
              pitchDeg: Math.round(median(this.poses.map((p) => p.pitchDeg)) * 10) / 10,
              faceWidth: Math.round(median(this.poses.map((p) => p.faceWidth)) * 1000) / 1000,
            }
          : null,
      },
      this.s,
    );
  }

  private startSampling(now: number) {
    this.exposing = false;
    this.settling = false;
    this.sampleStart = now;
  }

  private get phase(): StepInfo['phase'] {
    return this.done
      ? 'done'
      : this.exposing
        ? 'exposing'
        : this.settling
          ? 'settling'
          : 'scanning';
  }

  /** Cheeks' L* on this frame (no mask; fast). */
  private measureCheeks(video: HTMLVideoElement, p: Patches): number | null {
    const W = video.videoWidth;
    const H = video.videoHeight;
    const pts = [...p.cheekA, ...p.cheekB];
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map((q) => q.x))));
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((q) => q.y))));
    const x1 = Math.min(W, Math.ceil(Math.max(...pts.map((q) => q.x))));
    const y1 = Math.min(H, Math.ceil(Math.max(...pts.map((q) => q.y))));
    if (x1 <= x0 || y1 <= y0) return null;
    const cv = this.ctx2d.canvas;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    this.ctx2d.drawImage(video, 0, 0, W, H);
    const img = this.ctx2d.getImageData(x0, y0, x1 - x0, y1 - y0);
    return cheeksL(
      { data: img.data, x0, y0, w: x1 - x0, h: y1 - y0, frameW: W, frameH: H },
      p,
      this.s,
    );
  }

  /** After unlocking: sample only once automatic exposure has settled (lab run, 29 Nov: it sampled a dark, recovering picture). */
  private settleStep(video: HTMLVideoElement, info: StepInfo, now: number) {
    const L = info.patches ? this.measureCheeks(video, info.patches) : null;
    info.exposure = {
      faceL: L === null ? null : Math.round(L),
      time: this.exposure?.get() ?? null,
    };
    if (now - this.settleStart > this.s.settleMaxMs) return this.startSampling(now);
    if (L === null) return;
    this.settleLs.push({ t: now, L });
    this.settleLs = this.settleLs.filter((x) => now - x.t <= this.s.settleWindowMs);
    if (settled(this.settleLs, now, this.s.settleBandL, this.s.settleWindowMs))
      this.startSampling(now);
  }

  /** The exposure could not be set: unlock (automatic exposure) and sample anyway, saying so. */
  private giveUpExposure(now: number) {
    if (!this.exposing) return;
    this.extra.push('exposure-unset');
    this.opts = { ...this.opts, locked: false };
    void this.exposure?.unlock().catch(() => undefined);
    this.exposing = false;
    this.settling = true;
    this.settleStart = now;
    this.settleLs = [];
  }

  /** One exposure step on a frame that passed the face gates. */
  private exposeStep(video: HTMLVideoElement, info: StepInfo, now: number) {
    const ctl = this.exposure!;
    const time = ctl.get();
    if (now < this.settleUntil || !info.patches) {
      info.exposure = { faceL: null, time };
      return;
    }
    const L = this.measureCheeks(video, info.patches);
    info.exposure = { faceL: L === null ? null : Math.round(L), time };
    if (L === null || time === null) return;
    const range = { ...ctl.range, max: Math.min(ctl.range.max, this.s.exposureMaxTime) };
    const next = nextExposure(time, L, range, this.s.exposureTarget);
    if (next.kind === 'ok') return this.startSampling(now);
    if (next.kind === 'limit' || this.exposeSteps >= this.s.exposureMaxSteps) {
      return this.giveUpExposure(now);
    }
    this.exposeSteps++;
    this.settleUntil = now + this.s.exposureSettleMs;
    void ctl.set(next.value).catch(() => this.giveUpExposure(performance.now()));
  }

  /** Processes one new video frame. `now` must increase from call to call (MediaPipe VIDEO mode). */
  step(video: HTMLVideoElement, now: number): StepInfo {
    const info: StepInfo = {
      phase: this.phase,
      exposure: null,
      goodFrames: 0,
      framesTried: 0,
      hint: null,
      pose: null,
      patches: null,
      cardSeen: null,
      cardMissing: false,
    };
    if (this.done)
      return { ...info, phase: 'done', goodFrames: this.samples.length, framesTried: this.tried };
    const W = video.videoWidth;
    const H = video.videoHeight;
    this.tried++;

    const faces = this.face.detectForVideo(video, now).faceLandmarks;
    const gate = checkFace(faces, W, H, this.s);
    info.pose = gate.pose ?? null;
    if (gate.pose) this.poses.push(gate.pose);
    if (!gate.ok) {
      this.fail(gate.reason);
      info.hint = gate.reason;
    } else if (this.exposing) {
      info.patches = facePatches(faces[0], W, H, this.s);
      this.exposeStep(video, info, now);
    } else if (this.settling) {
      info.patches = facePatches(faces[0], W, H, this.s);
      this.settleStep(video, info, now);
    } else {
      const patches = facePatches(faces[0], W, H, this.s);
      info.patches = patches;
      const res = this.seg.segmentForVideo(video, now);
      const mask = res.categoryMask;
      try {
        if (!mask) {
          this.fail('no-skin');
          info.hint = 'no-skin';
        } else {
          const maskData = mask.getAsUint8Array();
          const r = patchesRect(patches, W, H);
          if (r.w > 0 && r.h > 0) {
            const cv = this.ctx2d.canvas;
            if (cv.width !== W || cv.height !== H) {
              cv.width = W;
              cv.height = H;
            }
            this.ctx2d.drawImage(video, 0, 0, W, H);
            const img = this.ctx2d.getImageData(r.x, r.y, r.w, r.h);
            const out = sampleFrame(
              { data: img.data, x0: r.x, y0: r.y, w: r.w, h: r.h, frameW: W, frameH: H },
              { data: maskData, width: mask.width, height: mask.height },
              patches,
              this.opts.cardExpected,
              this.s,
            );
            if (out.ok) {
              this.samples.push(out.sample);
              info.cardSeen = out.sample.card ? out.sample.card.usable : null;
              if (info.cardSeen) this.cardsUsable++;
            } else {
              this.fail(out.reason);
              info.hint = out.reason;
            }
          }
        }
      } finally {
        mask?.close();
        res.close();
      }
    }

    if (this.exposing && now - this.t0 > this.s.exposureTimeoutMs) this.giveUpExposure(now);
    if (this.samples.length >= this.s.frames) this.finish(now, false);
    else if (this.settling && now - this.settleStart > this.s.settleMaxMs) this.startSampling(now);
    else if (this.phase === 'scanning' && now - this.sampleStart > this.s.timeoutMs)
      this.finish(now, true);
    return {
      ...info,
      phase: this.phase,
      goodFrames: this.samples.length,
      framesTried: this.tried,
      cardMissing: this.opts.cardExpected && this.samples.length >= 10 && this.cardsUsable === 0,
    };
  }
}

/** Neutral, plain-language text for each reason (lab page; shopper copy comes with S3-04). */
export const REASON_TEXT: Record<ReasonCode, string> = {
  'too-few-frames': 'Not enough clear frames were captured.',
  'no-face': 'No face found. Please face the camera.',
  'more-than-one-face': 'Only one person in front of the camera, please.',
  'face-too-small': 'Please come a little closer.',
  'head-turned': 'Please face the camera (head turned to the side).',
  'head-tilted': 'Please look straight ahead (head tilted up or down).',
  'eyes-closed': 'Please keep your eyes open.',
  light: 'The light is too dark or too bright.',
  'too-dark': 'The face looks too dark: more light, please.',
  'too-bright': 'The face looks too bright: less direct light, please.',
  'no-skin': 'Could not see enough of the face.',
  'no-card': 'No grey card in use: colours are not light-corrected.',
  'card-unusable': 'The grey card could not be read (glare, shadow or out of the box).',
  'forehead-hidden': 'The forehead is covered; only the cheeks were used.',
  'cheeks-hidden': 'The cheeks are covered; only the forehead was used.',
  'regions-disagree': 'Forehead and cheeks read quite differently (uneven light?).',
  'colour-cast':
    'Not sure: the light is tinting the picture (skin does not read as a skin colour).',
  unsteady: 'The reading changed between frames (movement or flicker?).',
  'makeup-check': 'Face and neck read differently (makeup or shadow?).',
  'neck-hidden': 'The neck is covered; the makeup check was skipped.',
  'hair-hidden': 'The hair is covered or not visible; contrast is unknown.',
  'hue-unsteady': 'The colour shifted between frames; undertone is unknown.',
  'not-locked': "The camera's exposure and white balance are not locked.",
  timeout: 'The scan ran out of time.',
  'exposure-unset':
    'The exposure could not be set for the face, so the camera was unlocked (automatic exposure).',
  'low-confidence': 'Not sure: please choose your tone from the swatches.',
};
