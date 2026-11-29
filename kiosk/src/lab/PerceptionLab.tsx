import { useCallback, useEffect, useRef, useState } from "react";
import {
  DrawingUtils,
  FaceLandmarker,
  FilesetResolver,
  ImageSegmenter,
  PoseLandmarker,
} from "@mediapipe/tasks-vision";
import {
  cameraErrorMessage,
  readCapabilities,
  lockExposureOnly,
  tryLock,
  unlock,
  webglAvailable,
  type CamCaps,
  type LockResult,
} from "./capabilities";
import { Rolling, SEG_CLASSES, SEG_COLORS } from "./metrics";
import SkinPanel, { drawSkinOverlay } from "./SkinPanel";
import { SkinScan, type ExposureControl, type StepInfo } from "../perception/skin/scanner";
import { SKIN_SETTINGS } from "../perception/skin/settings";
import type { SkinResult } from "../perception/skin/types";

type Delegate = "GPU" | "CPU";
type ModelKey = "face" | "pose" | "seg";
type Live = {
  fps: number;
  faces: number;
  poses: number;
  infer: Record<ModelKey, { avg: number; p95: number }>;
  share: { hair: number; faceSkin: number; bodySkin: number; clothes: number };
  luma: number;
  frameMs: { avg: number; p95: number };
  readbackMs: { avg: number; p95: number };
};

const WASM = "/mediapipe/wasm";
const MODEL = (n: string) => `/models/${n}`;
const SCAN_FRAMES = 25;
const KEYS: ModelKey[] = ["face", "pose", "seg"];
const emptyLive: Live = {
  fps: 0,
  faces: 0,
  poses: 0,
  infer: { face: { avg: 0, p95: 0 }, pose: { avg: 0, p95: 0 }, seg: { avg: 0, p95: 0 } },
  share: { hair: 0, faceSkin: 0, bodySkin: 0, clothes: 0 },
  luma: 0,
  frameMs: { avg: 0, p95: 0 },
  readbackMs: { avg: 0, p95: 0 },
};

const box: React.CSSProperties = { border: "1px solid #444", borderRadius: 6, padding: 10, marginBottom: 10 };
const btn: React.CSSProperties = { padding: "6px 12px", marginRight: 8, marginBottom: 4, cursor: "pointer" };

export default function PerceptionLab() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<MediaStreamTrack | null>(null);
  const models = useRef<{ face?: FaceLandmarker; pose?: PoseLandmarker; seg?: ImageSegmenter }>({});
  const enabled = useRef<Record<ModelKey, boolean>>({ face: true, pose: true, seg: true });
  const rolls = useRef<Record<ModelKey, Rolling>>({ face: new Rolling(), pose: new Rolling(), seg: new Rolling() });
  const scan = useRef<{ active: boolean; start: number; count: number }>({ active: false, start: 0, count: 0 });
  const frameRoll = useRef(new Rolling());
  const readbackRoll = useRef(new Rolling());
  const overlaysRef = useRef(true);
  const maskEveryRef = useRef(5);
  const fullMeshRef = useRef(false);
  const maskCanvasRef = useRef<HTMLCanvasElement>(null);
  const raf = useRef(0);
  const skinRef = useRef<SkinScan | null>(null);
  const cardExpectedRef = useRef(true);

  const [useGpu, setUseGpu] = useState(true);
  const [poseModel, setPoseModel] = useState<"lite" | "full">("lite");
  const [on, setOn] = useState<Record<ModelKey, boolean>>({ face: true, pose: true, seg: true });
  const [delegates, setDelegates] = useState<Partial<Record<ModelKey, Delegate>>>({});
  const [loadMs, setLoadMs] = useState<Partial<Record<ModelKey, number>>>({});
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<string[]>([]);
  const [live, setLive] = useState<Live>(emptyLive);
  const [caps, setCaps] = useState<CamCaps | null>(null);
  const [lockResult, setLockResult] = useState<LockResult | Record<string, unknown> | null>(null);
  const [overlays, setOverlays] = useState(true);
  const [maskEvery, setMaskEvery] = useState(5);
  const [fullMesh, setFullMesh] = useState(false);
  const [scanMs, setScanMs] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [locking, setLocking] = useState(false);
  const [json, setJson] = useState("");
  const [skinFrames, setSkinFrames] = useState<number>(SKIN_SETTINGS.frames);
  const [cardExpected, setCardExpected] = useState(true);
  const [lockForScan, setLockForScan] = useState(true);
  const [skinScanning, setSkinScanning] = useState(false);
  const [skinInfo, setSkinInfo] = useState<StepInfo | null>(null);
  const [skinResult, setSkinResult] = useState<SkinResult | null>(null);
  const [skinJson, setSkinJson] = useState("");

  const toggle = (k: ModelKey) => {
    enabled.current[k] = !enabled.current[k];
    setOn({ ...enabled.current });
    if (k === "face" && !enabled.current.face && scan.current.active) {
      scan.current.active = false;
      setScanning(false);
    }
  };

  const closeModels = () => {
    for (const m of Object.values(models.current)) m?.close();
    models.current = {};
  };

  const loadModels = useCallback(async () => {
    setLoading(true);
    setError("");
    setNotes([]);
    setLoaded(false);
    closeModels();
    const nn: string[] = [];
    const dl: Partial<Record<ModelKey, Delegate>> = {};
    const lm: Partial<Record<ModelKey, number>> = {};
    try {
      const fileset = await FilesetResolver.forVisionTasks(WASM);
      const gpuOk = webglAvailable();
      if (useGpu && !gpuOk) nn.push("WebGL unavailable: using CPU.");
      const want: Delegate = useGpu && gpuOk ? "GPU" : "CPU";

      const build = async <T,>(key: ModelKey, make: (d: Delegate) => Promise<T>): Promise<T> => {
        const t0 = performance.now();
        let d = want;
        let m: T;
        try {
          m = await make(d);
        } catch (e) {
          if (d !== "GPU") throw e;
          nn.push(`${key}: GPU init failed (${(e as Error).message}); fell back to CPU.`);
          d = "CPU";
          m = await make(d);
        }
        lm[key] = Math.round(performance.now() - t0);
        dl[key] = d;
        return m;
      };

      models.current.face = await build("face", (d) =>
        FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL("face_landmarker.task"), delegate: d },
          runningMode: "VIDEO",
          numFaces: 2,
        }),
      );
      models.current.pose = await build("pose", (d) =>
        PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL(`pose_landmarker_${poseModel}.task`), delegate: d },
          runningMode: "VIDEO",
          numPoses: 2,
        }),
      );
      models.current.seg = await build("seg", (d) =>
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL("selfie_multiclass_256x256.tflite"), delegate: d },
          runningMode: "VIDEO",
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        }),
      );
      setLoaded(true);
    } catch (e) {
      setError(`Model load failed: ${(e as Error).message ?? e}. Did you run "npm run models:fetch" in kiosk/?`);
    }
    for (const k of KEYS) rolls.current[k] = new Rolling();
    frameRoll.current = new Rolling();
    readbackRoll.current = new Rolling();
    setNotes(nn);
    setDelegates(dl);
    setLoadMs(lm);
    setLoading(false);
  }, [useGpu, poseModel]);

  const startCamera = async () => {
    setError("");
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error("insecure");
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      trackRef.current = stream.getVideoTracks()[0];
      setCaps(readCapabilities(trackRef.current));
      setCamOn(true);
    } catch (e) {
      setError(cameraErrorMessage(e));
    }
  };

  const doLock = async () => {
    if (!trackRef.current) return;
    setLocking(true);
    try {
      setLockResult(await tryLock(trackRef.current));
      setCaps(readCapabilities(trackRef.current));
    } finally {
      setLocking(false);
    }
  };

  const doUnlock = async () => {
    if (!trackRef.current) return;
    setLocking(true);
    try {
      setLockResult({ unlock: await unlock(trackRef.current) });
      setCaps(readCapabilities(trackRef.current));
    } finally {
      setLocking(false);
    }
  };

  const cancelScan = () => {
    scan.current.active = false;
    setScanning(false);
  };

  const startScan = () => {
    scan.current = { active: true, start: performance.now(), count: 0 };
    setScanMs(null);
    setScanning(true);
  };

  const cameraLocked =
    !!lockResult &&
    "exposure" in lockResult &&
    (lockResult as LockResult).exposure.verdict === "locked" &&
    (lockResult as LockResult).whiteBalance.verdict === "locked";
  const exposureLocked =
    !!lockResult && "exposure" in lockResult && (lockResult as LockResult).exposure.verdict === "locked";

  // Lets the skin scan set the exposure time for the face before sampling (DEC-47).
  const exposureControl = (track: MediaStreamTrack): ExposureControl | null => {
    const t = track as unknown as { getCapabilities?: () => Record<string, unknown> };
    const r = (t.getCapabilities?.().exposureTime ?? null) as { min?: number; max?: number; step?: number } | null;
    if (!r || typeof r.min !== "number" || typeof r.max !== "number") return null;
    return {
      range: { min: r.min, max: r.max, step: r.step ?? 1 },
      get: () => {
        const v = (track.getSettings() as Record<string, unknown>).exposureTime;
        return typeof v === "number" ? v : null;
      },
      set: (value) =>
        track.applyConstraints({ advanced: [{ exposureMode: "manual", exposureTime: value }] } as unknown as MediaTrackConstraints),
      unlock: async () => {
        setLockResult({ unlock: await unlock(track) });
        setCaps(readCapabilities(track));
      },
    };
  };

  const startSkinScan = async () => {
    const { face, seg } = models.current;
    if (!face || !seg) {
      setError("Skin scan needs the face and segmenter models loaded.");
      return;
    }
    // "Lock camera" on: lock exposure first (lab run, 29 Nov: scans ran unlocked). White balance is locked only
    // with a grey card, which corrects colour itself; otherwise it stays automatic (DEC-49).
    // "Lock camera" off (DEC-48): unlock; the scan then waits for automatic exposure to settle.
    const lr = lockResult && "exposure" in lockResult ? (lockResult as LockResult) : null;
    let locked = lr?.exposure.verdict === "locked";
    const wbLocked = lr?.whiteBalance.verdict === "locked";
    const track = trackRef.current;
    const relock = async (fn: () => Promise<LockResult | null>) => {
      setLocking(true);
      try {
        const r = await fn();
        if (track) setCaps(readCapabilities(track));
        return r;
      } finally {
        setLocking(false);
      }
    };
    if (track && !lockForScan && (locked || wbLocked)) {
      await relock(async () => {
        setLockResult({ unlock: await unlock(track) });
        return null;
      });
      locked = false;
    } else if (track && lockForScan && cardExpected && !(locked && wbLocked)) {
      const r = await relock(() => tryLock(track));
      if (r) {
        setLockResult(r);
        locked = r.exposure.verdict === "locked";
      }
    } else if (track && lockForScan && !cardExpected && (!locked || wbLocked)) {
      const r = await relock(() => lockExposureOnly(track));
      if (r) {
        setLockResult(r);
        locked = r.exposure.verdict === "locked";
      }
    }
    skinRef.current = new SkinScan(
      face,
      seg,
      { ...SKIN_SETTINGS, frames: skinFrames },
      { locked, cardExpected },
      performance.now(),
      lockForScan && trackRef.current ? exposureControl(trackRef.current) : null,
    );
    setSkinResult(null);
    setSkinInfo(null);
    setSkinJson("");
    setSkinScanning(true);
  };

  const cancelSkinScan = () => {
    skinRef.current = null;
    setSkinScanning(false);
  };

  const copySkin = async () => {
    const text = JSON.stringify(
      {
        timestamp: new Date().toISOString(),
        userAgent: navigator.userAgent,
        delegate: delegates,
        frames: skinFrames,
        cardExpected,
        cameraLocked,
        exposureLocked,
        result: skinResult,
        capabilities: caps,
        lockResult,
      },
      null,
      2,
    );
    try {
      await navigator.clipboard.writeText(text);
      setSkinJson("");
      setNotes((n) => [...n.filter((x) => x !== "Skin result copied."), "Skin result copied."]);
    } catch {
      setSkinJson(text);
    }
  };

  // Main loop
  useEffect(() => {
    if (!camOn || !loaded) return;
    const video = videoRef.current!;
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    const du = new DrawingUtils(ctx);
    const small = document.createElement("canvas");
    small.width = 32;
    small.height = 18;
    const sctx = small.getContext("2d", { willReadFrequently: true })!;
    const maskCanvas = maskCanvasRef.current!;
    const mctx = maskCanvas.getContext("2d")!;
    let img: ImageData | null = null;
    let frameIdx = 0;
    let maskDrawn = false;
    let lastVideoTime = -1;
    let frames = 0;
    let fpsStart = performance.now();
    let lastUi = 0;
    let faces = 0;
    let poses = 0;
    let luma = 0;
    let share = { hair: 0, faceSkin: 0, bodySkin: 0, clothes: 0 };
    let fps = 0;
    let lastSkinUi = 0;

    const loop = () => {
      raf.current = requestAnimationFrame(loop);
      if (video.readyState < 2 || video.currentTime === lastVideoTime) return;
      lastVideoTime = video.currentTime;
      if (canvas.width !== video.videoWidth) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }
      const now = performance.now();
      const frameStart = now;
      const draw = overlaysRef.current;
      const idx = frameIdx++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!draw && maskDrawn) {
        mctx.clearRect(0, 0, maskCanvas.width, maskCanvas.height);
        maskDrawn = false;
      }
      const m = models.current;

      // Skin scan v2 takes the frame on its own (face + mask, no pose) while it runs.
      const cb = SKIN_SETTINGS.cardBox;
      const W = canvas.width;
      const H = canvas.height;
      const cardHull = [
        { x: cb.x * W, y: cb.y * H },
        { x: (cb.x + cb.w) * W, y: cb.y * H },
        { x: (cb.x + cb.w) * W, y: (cb.y + cb.h) * H },
        { x: cb.x * W, y: (cb.y + cb.h) * H },
      ];
      const sk = skinRef.current;
      const skinActive = !!sk;
      if (sk) {
        const info = sk.step(video, now);
        drawSkinOverlay(ctx, cardExpectedRef.current ? cardHull : null, info.patches, info.cardSeen);
        if (sk.done) {
          skinRef.current = null;
          setSkinInfo(info);
          setSkinResult(sk.result);
          setSkinScanning(false);
        } else if (now - lastSkinUi > 150) {
          lastSkinUi = now;
          setSkinInfo(info);
        }
      } else if (draw && cardExpectedRef.current) drawSkinOverlay(ctx, cardHull, null, null);

      // Luminance on a tiny copy of the frame
      sctx.drawImage(video, 0, 0, 32, 18);
      const px = sctx.getImageData(0, 0, 32, 18).data;
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      luma = sum / (px.length / 4);

      if (!skinActive && enabled.current.seg && m.seg) {
        const t0 = performance.now();
        const res = m.seg.segmentForVideo(video, now);
        rolls.current.seg.push(performance.now() - t0);
        const mask = res.categoryMask;
        if (mask) {
          const drawMask = draw && idx % maskEveryRef.current === 0;
          if (drawMask || idx % 5 === 0) {
            const r0 = performance.now();
            const data = mask.getAsUint8Array();
            readbackRoll.current.push(performance.now() - r0);
            const n = data.length;
            const counts = [0, 0, 0, 0, 0, 0];
            let buf: Uint8ClampedArray | null = null;
            if (drawMask) {
              if (!img || img.width !== mask.width || img.height !== mask.height) {
                img = mctx.createImageData(mask.width, mask.height);
                maskCanvas.width = mask.width;
                maskCanvas.height = mask.height;
              }
              buf = img.data;
            }
            for (let i = 0; i < n; i++) {
              const c = data[i] < 6 ? data[i] : 5;
              counts[c]++;
              if (buf) {
                const o = i * 4;
                if (c) {
                  const col = SEG_COLORS[c];
                  buf[o] = col[0];
                  buf[o + 1] = col[1];
                  buf[o + 2] = col[2];
                  buf[o + 3] = 110;
                } else buf[o + 3] = 0;
              }
            }
            if (drawMask && img) {
              mctx.putImageData(img, 0, 0);
              maskDrawn = true;
            }
            share = {
              hair: (counts[1] / n) * 100,
              bodySkin: (counts[2] / n) * 100,
              faceSkin: (counts[3] / n) * 100,
              clothes: (counts[4] / n) * 100,
            };
          }
          mask.close();
        }
        res.close();
      }
      if (!skinActive && enabled.current.face && m.face) {
        const t0 = performance.now();
        const res = m.face.detectForVideo(video, now);
        rolls.current.face.push(performance.now() - t0);
        faces = res.faceLandmarks.length;
        if (draw) {
          for (const lm of res.faceLandmarks) {
            if (fullMeshRef.current) {
              du.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_TESSELATION, { color: "#ffffff55", lineWidth: 0.5 });
            } else {
              const o = { color: "#ffffffaa", lineWidth: 1 };
              du.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, o);
              du.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, o);
              du.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, o);
              du.drawConnectors(lm, FaceLandmarker.FACE_LANDMARKS_LIPS, o);
            }
          }
        }
        const s = scan.current;
        if (s.active && faces === 1 && ++s.count >= SCAN_FRAMES) {
          s.active = false;
          setScanMs(Math.round(performance.now() - s.start));
          setScanning(false);
        }
      } else faces = 0;
      if (!skinActive && enabled.current.pose && m.pose) {
        const t0 = performance.now();
        const res = m.pose.detectForVideo(video, now);
        rolls.current.pose.push(performance.now() - t0);
        poses = res.landmarks.length;
        if (draw) {
          for (const lm of res.landmarks) {
            du.drawConnectors(lm, PoseLandmarker.POSE_CONNECTIONS, { color: "#00ffcc", lineWidth: 3 });
            du.drawLandmarks(lm, { color: "#ff3366", radius: 3 });
          }
        }
      } else poses = 0;

      frameRoll.current.push(performance.now() - frameStart);
      frames++;
      if (now - fpsStart >= 1000) {
        fps = (frames * 1000) / (now - fpsStart);
        frames = 0;
        fpsStart = now;
      }
      if (now - lastUi > 500) {
        lastUi = now;
        const r = rolls.current;
        setLive({
          fps,
          faces,
          poses,
          luma,
          share,
          frameMs: { avg: frameRoll.current.avg, p95: frameRoll.current.p95 },
          readbackMs: { avg: readbackRoll.current.avg, p95: readbackRoll.current.p95 },
          infer: {
            face: { avg: r.face.avg, p95: r.face.p95 },
            pose: { avg: r.pose.avg, p95: r.pose.p95 },
            seg: { avg: r.seg.avg, p95: r.seg.p95 },
          },
        });
      }
    };
    raf.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf.current);
  }, [camOn, loaded]);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      closeModels();
      trackRef.current?.stop();
    },
    [],
  );

  const delegateLabel = KEYS.filter((k) => delegates[k]).map((k) => `${k}: ${delegates[k]}`).join(", ") || "-";
  const r1 = (n: number) => Math.round(n * 10) / 10;

  const buildResults = () => {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const out = {
      timestamp: new Date().toISOString(),
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      deviceMemory: nav.deviceMemory ?? null,
      screen: { width: screen.width, height: screen.height, dpr: window.devicePixelRatio },
      delegate: delegates,
      poseModel,
      loadMs,
      inferenceMs: {
        face: { avg: r1(live.infer.face.avg), p95: r1(live.infer.face.p95) },
        pose: { avg: r1(live.infer.pose.avg), p95: r1(live.infer.pose.p95) },
        seg: { avg: r1(live.infer.seg.avg), p95: r1(live.infer.seg.p95) },
      },
      fps: r1(live.fps),
      frameMs: { avg: r1(live.frameMs.avg), p95: r1(live.frameMs.p95) },
      readbackMs: { avg: r1(live.readbackMs.avg), p95: r1(live.readbackMs.p95) },
      settings: { overlays, maskEvery, fullMesh, modelsEnabled: KEYS.filter((k) => on[k]) },
      scanMs,
      scanModelsEnabled: KEYS.filter((k) => on[k]),
      // Snapshot of what the page showed at copy time, so edge-case runs are recorded.
      scene: {
        faces: live.faces,
        poses: live.poses,
        maskSharePct: {
          hair: r1(live.share.hair),
          faceSkin: r1(live.share.faceSkin),
          bodySkin: r1(live.share.bodySkin),
          clothes: r1(live.share.clothes),
          backgroundAndOther: r1(Math.max(0, 100 - live.share.hair - live.share.faceSkin - live.share.bodySkin - live.share.clothes)),
        },
        luminance: Math.round(live.luma),
        warnings: [
          ...(live.faces >= 2 || live.poses >= 2 ? ["more than one person"] : []),
          ...(lumaWarn ? [lumaWarn] : []),
        ],
      },
      capabilities: caps,
      lockResult,
    };
    return JSON.stringify(out, null, 2);
  };

  const copyResults = async () => {
    const text = buildResults();
    try {
      await navigator.clipboard.writeText(text);
      setJson("");
      setNotes((n) => [...n.filter((x) => x !== "Copied to clipboard."), "Copied to clipboard."]);
    } catch {
      setJson(text);
    }
  };

  // camOn guard (not live.luma truthiness) so a fully black frame still warns.
  const lumaWarn = !camOn ? "" : live.luma < 50 ? "too dark" : live.luma > 205 ? "too bright" : "";

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", background: "#111", color: "#eee", minHeight: "100vh", padding: 12 }}>
      <h2 style={{ marginTop: 0 }}>FitFirst Perception Lab (internal)</h2>
      <p style={{ marginTop: 0, color: "#aaa" }}>Frames stay in this browser. Nothing is stored or sent.</p>
      {error && <div style={{ ...box, borderColor: "#e55", color: "#f99" }}>{error}</div>}
      {notes.map((n) => (
        <div key={n} style={{ ...box, borderColor: "#cc3" }}>
          {n}
        </div>
      ))}

      <div style={box}>
        <label style={{ marginRight: 12 }}>
          <input type="checkbox" checked={useGpu} disabled={loading} onChange={(e) => setUseGpu(e.target.checked)} /> GPU delegate
          (falls back to CPU)
        </label>
        <label style={{ marginRight: 12 }}>
          Pose model{" "}
          <select value={poseModel} disabled={loading} onChange={(e) => setPoseModel(e.target.value as "lite" | "full")}>
            <option value="lite">lite</option>
            <option value="full">full</option>
          </select>
        </label>
        <button style={btn} disabled={loading} onClick={loadModels}>
          {loading ? "Loading..." : loaded ? "Reload models" : "Load models"}
        </button>
        <button style={btn} disabled={camOn} onClick={startCamera}>
          Start camera
        </button>
        <div>
          <label style={{ marginRight: 12 }}>
            <input
              type="checkbox"
              checked={overlays}
              onChange={(e) => {
                overlaysRef.current = e.target.checked;
                setOverlays(e.target.checked);
              }}
            />{" "}
            Draw overlays
          </label>
          <label style={{ marginRight: 12 }}>
            Mask overlay every N frames{" "}
            <select
              value={maskEvery}
              onChange={(e) => {
                maskEveryRef.current = Number(e.target.value);
                setMaskEvery(Number(e.target.value));
              }}
            >
              {[1, 3, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label style={{ marginRight: 12 }}>
            <input
              type="checkbox"
              checked={fullMesh}
              onChange={(e) => {
                fullMeshRef.current = e.target.checked;
                setFullMesh(e.target.checked);
              }}
            />{" "}
            Full face mesh
          </label>
        </div>
        <div>Active delegate: {delegateLabel}</div>
        <div>
          {KEYS.map((k) => (
            <label key={k} style={{ marginRight: 12 }}>
              <input type="checkbox" checked={on[k]} onChange={() => toggle(k)} /> {k}
            </label>
          ))}
        </div>
        {!loaded && <div style={{ color: "#aaa" }}>Load models, then start the camera.</div>}
      </div>

      <div style={{ position: "relative", maxWidth: 960, background: "#000", marginBottom: 10 }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", display: "block" }} />
        <canvas ref={maskCanvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      </div>
      <div style={{ ...box, fontSize: 13 }}>
        Legend:{" "}
        {SEG_CLASSES.map((c, i) => (
          <span key={c} style={{ marginRight: 10 }}>
            <span
              style={{
                display: "inline-block",
                width: 10,
                height: 10,
                background: `rgb(${SEG_COLORS[i].join(",")})`,
                border: "1px solid #888",
                marginRight: 4,
              }}
            />
            {i} {c}
          </span>
        ))}
      </div>

      <div style={box}>
        <h3 style={{ margin: "0 0 6px" }}>Metrics</h3>
        <div>
          Load time (ms): face {loadMs.face ?? "-"}, pose {loadMs.pose ?? "-"}, seg {loadMs.seg ?? "-"}
        </div>
        {KEYS.map((k) => (
          <div key={k}>
            Inference {k}: avg {r1(live.infer[k].avg)} ms, p95 {r1(live.infer[k].p95)} ms
          </div>
        ))}
        <div>
          FPS: {r1(live.fps)} | Frame total avg / p95: {r1(live.frameMs.avg)} / {r1(live.frameMs.p95)} ms
        </div>
        <div>
          Mask readback avg: {r1(live.readbackMs.avg)} ms (p95 {r1(live.readbackMs.p95)} ms)
        </div>
        <div>
          People in frame: faces {live.faces}, poses {live.poses}
          {(live.faces >= 2 || live.poses >= 2) && <b style={{ color: "#fc3" }}> WARNING: more than one person</b>}
        </div>
        <div>
          Mask share: hair {r1(live.share.hair)}%, face-skin {r1(live.share.faceSkin)}%, body-skin {r1(live.share.bodySkin)}%,
          clothes {r1(live.share.clothes)}%
        </div>
        <div>
          Avg luminance: {Math.round(live.luma)} {lumaWarn && <b style={{ color: "#fc3" }}>WARNING: {lumaWarn}</b>}
        </div>
      </div>

      <div style={box}>
        <button style={btn} disabled={!camOn || !loaded || !on.face || scanning || skinScanning} onClick={startScan}>
          Scan ({SCAN_FRAMES} single-face frames)
        </button>
        <button style={btn} disabled={!scanning} onClick={cancelScan}>
          Cancel scan
        </button>
        {scanning ? "Scanning... keep exactly one face in frame" : scanMs !== null ? `Scan time: ${scanMs} ms` : ""}
      </div>

      <SkinPanel
        ready={camOn && loaded}
        busy={scanning || locking}
        scanning={skinScanning}
        frames={skinFrames}
        setFrames={setSkinFrames}
        cardExpected={cardExpected}
        setCardExpected={(v) => {
          cardExpectedRef.current = v;
          setCardExpected(v);
        }}
        locked={exposureLocked}
        lockForScan={lockForScan}
        setLockForScan={setLockForScan}
        info={skinInfo}
        result={skinResult}
        onStart={startSkinScan}
        onCancel={cancelSkinScan}
        onPick={(n) => setSkinResult((r) => (r ? { ...r, mstPick: n } : r))}
        onCopy={copySkin}
        json={skinJson}
      />

      <div style={box}>
        <h3 style={{ margin: "0 0 6px" }}>Camera capabilities</h3>
        {!caps && "Start the camera first."}
        {caps && !caps.supported && <div>track.getCapabilities() is not supported in this browser.</div>}
        {caps && <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontSize: 12 }}>{JSON.stringify(caps, null, 2)}</pre>}
        <button style={btn} disabled={!camOn || locking} onClick={doLock}>
          {locking ? "Working..." : "Try lock"}
        </button>
        <button style={btn} disabled={!camOn || locking} onClick={doUnlock}>
          Unlock (back to continuous)
        </button>
        {lockResult && <pre style={{ margin: 0, fontSize: 12 }}>{JSON.stringify(lockResult, null, 2)}</pre>}
      </div>

      <div style={box}>
        <button style={btn} onClick={copyResults}>
          Copy results
        </button>
        {json && <textarea readOnly value={json} style={{ width: "100%", height: 200 }} onFocus={(e) => e.target.select()} />}
      </div>
    </div>
  );
}
