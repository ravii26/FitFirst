import { describe, expect, it } from 'vitest';
import { checkFace, facePose } from './quality';
import { SKIN_SETTINGS as S } from './settings';
import { frontalFace, H, W } from './testScene';

describe('face gates', () => {
  it('a frontal, close, eyes-open face passes', () => {
    const g = checkFace([frontalFace()], W, H, S);
    expect(g.ok).toBe(true);
    const p = facePose(frontalFace(), W, H);
    expect(p.faceWidth).toBeCloseTo(0.24, 2);
    expect(Math.abs(p.yawDeg)).toBeLessThan(1);
    expect(Math.abs(p.pitchDeg)).toBeLessThan(1);
  });

  it('no face', () => {
    expect(checkFace([], W, H, S)).toEqual({ ok: false, reason: 'no-face' });
  });

  it('two faces are refused, never measured', () => {
    expect(checkFace([frontalFace(), frontalFace()], W, H, S)).toMatchObject({
      ok: false,
      reason: 'more-than-one-face',
    });
  });

  it('a face too far away', () => {
    expect(checkFace([frontalFace({ scale: 0.5 })], W, H, S)).toMatchObject({
      ok: false,
      reason: 'face-too-small',
    });
  });

  it('a head turned past 15°', () => {
    // Cheek edges 0.24 of the width apart; a depth difference of 0.1 is about 23°.
    expect(checkFace([frontalFace({ yawZ: 0.05 })], W, H, S)).toMatchObject({
      ok: false,
      reason: 'head-turned',
    });
    expect(checkFace([frontalFace({ yawZ: 0.01 })], W, H, S).ok).toBe(true);
  });

  it('a head tilted up or down past 15° is told apart from a turn', () => {
    // Forehead to chin is 240 px; a chin depth of 0.15 of the width (96 px) is about 22°.
    // With the 11° offset, -22° is 33° from straight ahead (fails) and +11° is straight ahead (passes).
    expect(checkFace([frontalFace({ pitchZ: -0.15 })], W, H, S)).toMatchObject({
      ok: false,
      reason: 'head-tilted',
    });
    expect(checkFace([frontalFace({ pitchZ: 0.05 })], W, H, S).ok).toBe(true);
  });

  it('eyes closed', () => {
    expect(checkFace([frontalFace({ eyesClosed: true })], W, H, S)).toMatchObject({
      ok: false,
      reason: 'eyes-closed',
    });
  });

  it('a truncated landmark list is treated as no face', () => {
    expect(checkFace([frontalFace().slice(0, 100)], W, H, S)).toMatchObject({
      ok: false,
      reason: 'no-face',
    });
  });
});
