export type CamCaps = {
  supported: boolean;
  exposureMode?: unknown;
  whiteBalanceMode?: unknown;
  exposureCompensation?: unknown;
  exposureTime?: unknown;
  iso?: unknown;
  focusMode?: unknown;
  colorTemperature?: unknown;
  settings?: Record<string, unknown>;
};

export function readCapabilities(track: MediaStreamTrack): CamCaps {
  const t = track as unknown as { getCapabilities?: () => Record<string, unknown> };
  const settings = (track.getSettings?.() ?? {}) as Record<string, unknown>;
  if (typeof t.getCapabilities !== "function") return { supported: false, settings };
  const c = t.getCapabilities();
  return {
    supported: true,
    exposureMode: c.exposureMode,
    whiteBalanceMode: c.whiteBalanceMode,
    exposureCompensation: c.exposureCompensation,
    exposureTime: c.exposureTime,
    iso: c.iso,
    focusMode: c.focusMode,
    colorTemperature: c.colorTemperature,
    settings,
  };
}

export type LockAttempt = {
  attempt: string;
  requested: Record<string, unknown>;
  error?: string;
  modeAfter: unknown;
  valueAfter: unknown;
};
export type LockOutcome = {
  verdict: "locked" | "not locked";
  attemptUsed: string | null;
  requested: Record<string, unknown>;
  mode: unknown;
  value: unknown;
  stableCheck?: { first: unknown; second: unknown; stable: boolean };
  attempts: LockAttempt[];
};
export type LockResult = { exposure: LockOutcome; whiteBalance: LockOutcome };

type Range = { min?: number; max?: number; step?: number };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const getSet = (track: MediaStreamTrack) => track.getSettings() as Record<string, unknown>;
const getCaps = (track: MediaStreamTrack): Record<string, unknown> => {
  const t = track as unknown as { getCapabilities?: () => Record<string, unknown> };
  return typeof t.getCapabilities === "function" ? t.getCapabilities() : {};
};
const asRange = (v: unknown): Range | null => (v && typeof v === "object" ? (v as Range) : null);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

async function apply(track: MediaStreamTrack, c: Record<string, unknown>): Promise<string | undefined> {
  try {
    await track.applyConstraints(c as unknown as MediaTrackConstraints);
    return undefined;
  } catch (e) {
    return (e as Error).message || String(e);
  }
}

async function lockOne(track: MediaStreamTrack, kind: "exposure" | "wb"): Promise<LockOutcome> {
  const modeKey = kind === "exposure" ? "exposureMode" : "whiteBalanceMode";
  const valKey = kind === "exposure" ? "exposureTime" : "colorTemperature";
  const caps = getCaps(track);
  const settings = getSet(track);
  const range = asRange(caps[valKey]);

  let value = num(settings[valKey]);
  if (kind === "exposure") {
    if (value !== undefined && range) {
      if (range.min !== undefined) value = Math.max(range.min, value);
      if (range.max !== undefined) value = Math.min(range.max, value);
    }
  } else if (value === undefined || value <= 0) {
    value = undefined;
    if (range && range.min !== undefined && range.max !== undefined) {
      let mid = (range.min + range.max) / 2;
      if (range.step && range.step > 0) mid = range.min + Math.round((mid - range.min) / range.step) * range.step;
      value = mid;
    }
  }
  const withVal = (mode: string): Record<string, unknown> =>
    value === undefined ? { [modeKey]: mode } : { [modeKey]: mode, [valKey]: value };

  const modes = Array.isArray(caps[modeKey]) ? (caps[modeKey] as unknown[]) : [];
  const plan: { name: string; mode: string; advanced: boolean }[] = [
    { name: "advanced-manual", mode: "manual", advanced: true },
    { name: "top-level-manual", mode: "manual", advanced: false },
  ];
  // Some Android builds report 'none' once locked. Always try for exposure; for WB only if listed.
  if (kind === "exposure" || modes.includes("none")) plan.push({ name: "advanced-none", mode: "none", advanced: true });

  const attempts: LockAttempt[] = [];
  let outcome: LockOutcome | null = null;
  for (const p of plan) {
    const req = withVal(p.mode);
    const error = await apply(track, p.advanced ? { advanced: [req] } : req);
    await sleep(300);
    const s = getSet(track);
    attempts.push({ attempt: p.name, requested: req, ...(error ? { error } : {}), modeAfter: s[modeKey] ?? null, valueAfter: s[valKey] ?? null });
    const mode = s[modeKey];
    if (mode === "manual") {
      outcome = { verdict: "locked", attemptUsed: p.name, requested: req, mode, value: s[valKey] ?? null, attempts };
      break;
    }
    if (mode === "none" && s[valKey] !== undefined) {
      const first = s[valKey];
      await sleep(1000);
      const second = getSet(track)[valKey];
      const stable = first === second;
      outcome = {
        verdict: stable ? "locked" : "not locked",
        attemptUsed: p.name,
        requested: req,
        mode,
        value: second ?? null,
        stableCheck: { first: first ?? null, second: second ?? null, stable },
        attempts,
      };
      if (stable) break;
    }
  }
  if (outcome) return outcome;
  const last = attempts[attempts.length - 1];
  const s = getSet(track);
  return {
    verdict: "not locked",
    attemptUsed: null,
    requested: last ? last.requested : {},
    mode: s[modeKey] ?? null,
    value: s[valKey] ?? null,
    attempts,
  };
}

export async function tryLock(track: MediaStreamTrack): Promise<LockResult> {
  const exposure = await lockOne(track, "exposure");
  const whiteBalance = await lockOne(track, "wb");
  return { exposure, whiteBalance };
}

/**
 * Locks exposure only and leaves white balance automatic (DEC-49). Some cameras
 * report a fixed colour temperature (4600 K) even in automatic mode, so locking
 * white balance at that value tints the picture.
 */
export async function lockExposureOnly(track: MediaStreamTrack): Promise<LockResult> {
  const exposure = await lockOne(track, "exposure");
  const requested = { whiteBalanceMode: "continuous" };
  const error = await apply(track, { advanced: [requested] });
  await sleep(300);
  const s = getSet(track);
  const whiteBalance: LockOutcome = {
    verdict: "not locked",
    attemptUsed: null,
    requested,
    mode: s.whiteBalanceMode,
    value: s.colorTemperature,
    attempts: [{ attempt: "automatic (left unlocked)", requested, error, modeAfter: s.whiteBalanceMode, valueAfter: s.colorTemperature }],
  };
  return { exposure, whiteBalance };
}

export async function unlock(track: MediaStreamTrack): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const key of ["exposureMode", "whiteBalanceMode"]) {
    const error = await apply(track, { advanced: [{ [key]: "continuous" }] });
    await sleep(300);
    out[key] = error ? `failed: ${error}` : `now ${String(getSet(track)[key])}`;
  }
  return out;
}

export function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl2") || c.getContext("webgl"));
  } catch {
    return false;
  }
}

export function cameraErrorMessage(e: unknown): string {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    return "Insecure context: the camera needs HTTPS (or localhost). Open the https:// URL of this page.";
  }
  const name = (e as DOMException)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "Camera permission denied. Allow camera access in the browser and try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera found on this device.";
  if (name === "NotReadableError") return "Camera is in use by another app.";
  return `Camera error: ${(e as Error)?.message ?? String(e)}`;
}
