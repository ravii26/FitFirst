/**
 * Expose for the face, then hold the lock (DEC-47). After the camera is locked
 * the face can be far too dark (lab run, 29 Nov 2026: skin L* 5, because the
 * camera's automatic gain stopped). Before sampling, the scanner steps the
 * exposure time until the cheeks read mid-range, using this pure function.
 */

export type ExposureRange = { min: number; max: number; step: number };

/** 'limit': the target cannot be reached inside the range. */
export type ExposureStep = { kind: 'ok' } | { kind: 'set'; value: number } | { kind: 'limit' };

/** CIE L* → relative luminance Y. */
export function lToY(L: number): number {
  const fy = (L + 16) / 116;
  return L > 8 ? fy * fy * fy : L / 903.3;
}

/**
 * Next exposure time from the cheeks' L*. Brightness is taken as proportional
 * to exposure time; each step changes it by at most ×4 or ÷2.
 */
export function nextExposure(
  current: number,
  faceL: number,
  range: ExposureRange,
  target: { low: number; high: number; aim: number },
): ExposureStep {
  if (faceL >= target.low && faceL <= target.high) return { kind: 'ok' };
  const factor = Math.min(4, Math.max(0.5, lToY(target.aim) / Math.max(lToY(faceL), 1e-4)));
  const step = range.step > 0 ? range.step : 1;
  let v = Math.round((current * factor) / step) * step;
  // Clamp to the range, staying on the camera's step.
  const hi = Math.floor(range.max / step) * step;
  const lo = Math.ceil(range.min / step) * step;
  v = Math.min(hi, Math.max(lo, v));
  if (Math.abs(v - current) < step / 2) return { kind: 'limit' };
  return { kind: 'set', value: v };
}

/**
 * True once the cheeks' L* readings over the last `windowMs` (at least 3 of
 * them, covering most of the window) stay within ±band (DEC-48).
 */
export function settled(
  readings: { t: number; L: number }[],
  now: number,
  band: number,
  windowMs: number,
): boolean {
  const recent = readings.filter((x) => now - x.t <= windowMs);
  if (recent.length < 3 || now - recent[0].t < windowMs * 0.9) return false;
  const Ls = recent.map((x) => x.L);
  return Math.max(...Ls) - Math.min(...Ls) <= 2 * band;
}
