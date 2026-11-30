import { MONK_CREDIT, MONK_HEX } from '../perception/skin/monk';
import { REASON_TEXT, type StepInfo } from '../perception/skin/scanner';
import type { Patches } from '../perception/skin/sample';
import type { SkinResult } from '../perception/skin/types';

const box: React.CSSProperties = {
  border: '1px solid #444',
  borderRadius: 6,
  padding: 10,
  marginBottom: 10,
};
const btn: React.CSSProperties = {
  padding: '6px 12px',
  marginRight: 8,
  marginBottom: 4,
  cursor: 'pointer',
};

/** Draws the grey-card box and, during a scan, the sampled patches. */
export function drawSkinOverlay(
  ctx: CanvasRenderingContext2D,
  card: Patches['card'] | null,
  patches: Patches | null,
  cardOk: boolean | null,
) {
  const poly = (pts: { x: number; y: number }[], color: string, dash = false) => {
    if (pts.length < 3) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    if (dash) ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };
  if (card) poly(card, cardOk === true ? '#3c3' : cardOk === false ? '#e55' : '#ccc', true);
  if (patches) {
    poly(patches.forehead, '#fc3');
    poly(patches.cheekA, '#fc3');
    poly(patches.cheekB, '#fc3');
    poly(patches.neck, '#f6c');
    poly(patches.hair, '#fa0', true);
  }
}

type Props = {
  ready: boolean;
  busy: boolean;
  scanning: boolean;
  frames: number;
  setFrames: (n: number) => void;
  cardExpected: boolean;
  setCardExpected: (v: boolean) => void;
  locked: boolean;
  lockForScan: boolean;
  setLockForScan: (v: boolean) => void;
  info: StepInfo | null;
  result: SkinResult | null;
  onStart: () => void;
  onCancel: () => void;
  onPick: (mst: number) => void;
  onCopy: () => void;
  json: string;
};

export default function SkinPanel(p: Props) {
  const r = p.result;
  const shown = r ? (r.status === 'ok' ? r.mstOptions : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) : [];
  return (
    <div style={{ ...box, borderColor: '#6af' }}>
      <h3 style={{ margin: '0 0 6px' }}>Skin scan v2 (SP-05, internal)</h3>
      <div style={{ color: '#aaa', fontSize: 13, marginBottom: 6 }}>
        Face model + skin mask only (no pose). If you have an 18% grey card, tick the box below and
        hold the card inside the dashed box on the right of the picture. Exposure lock:{' '}
        {p.locked ? 'locked' : 'not locked yet (Start skin scan tries to lock it first)'}. White
        balance always stays automatic; a grey card, when found, corrects the colour.
      </div>
      <label style={{ marginRight: 12 }}>
        <input
          type="checkbox"
          checked={p.cardExpected}
          disabled={p.scanning}
          onChange={(e) => p.setCardExpected(e.target.checked)}
        />{' '}
        Grey card in the box
      </label>
      <label style={{ marginRight: 12 }}>
        <input
          type="checkbox"
          checked={p.lockForScan}
          disabled={p.scanning}
          onChange={(e) => p.setLockForScan(e.target.checked)}
        />{' '}
        Lock camera (exposure and white balance)
      </label>
      <label style={{ marginRight: 12 }}>
        Frames{' '}
        <select
          value={p.frames}
          disabled={p.scanning}
          onChange={(e) => p.setFrames(Number(e.target.value))}
        >
          {[15, 20, 25, 30].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <div style={{ marginTop: 6 }}>
        <button style={btn} disabled={!p.ready || p.busy || p.scanning} onClick={p.onStart}>
          Start skin scan
        </button>
        <button style={btn} disabled={!p.scanning} onClick={p.onCancel}>
          Cancel
        </button>
        {!p.ready && <span style={{ color: '#aaa' }}>Load models and start the camera first.</span>}
      </div>

      {p.scanning && p.info && (
        <div style={{ marginTop: 6 }}>
          {p.info.phase === 'settling' ? (
            <span>
              Waiting for the camera to settle · cheeks L* {p.info.exposure?.faceL ?? '-'}
            </span>
          ) : p.info.phase === 'exposing' ? (
            <span>
              Setting the exposure for the face · cheeks L* {p.info.exposure?.faceL ?? '-'} ·
              exposure time {p.info.exposure?.time ?? '-'}
            </span>
          ) : (
            <span>
              Good frames {p.info.goodFrames} / {p.frames} (tried {p.info.framesTried})
            </span>
          )}
          {p.info.hint && <b style={{ color: '#fc3' }}> · {REASON_TEXT[p.info.hint]}</b>}
          {p.info.pose && (
            <span style={{ color: '#aaa' }}>
              {' '}
              · face width {Math.round(p.info.pose.faceWidth * 100)}%, turn{' '}
              {Math.round(p.info.pose.yawDeg)}°, tilt {Math.round(p.info.pose.pitchDeg)}°, eyes{' '}
              {p.info.pose.eyeOpen.toFixed(2)}
            </span>
          )}
          {p.cardExpected && p.info.cardSeen !== null && (
            <span> · card {p.info.cardSeen ? 'OK' : 'not usable'}</span>
          )}
          {p.info.cardMissing && (
            <div style={{ color: '#fc3' }}>
              No grey card found in the box yet. Hold it inside the dashed box, or cancel and untick
              "Grey card in the box".
            </div>
          )}
        </div>
      )}

      {r && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 18, marginBottom: 6 }}>
            {r.status === 'ok' ? (
              <>
                Depth group <b>{r.depthGroup}</b> · undertone <b>{r.undertone}</b> · contrast{' '}
                <b>{r.contrast}</b> · confidence <b>{r.confidence}</b>
              </>
            ) : (
              <b style={{ color: '#fc3' }}>Not sure. Choose from all ten swatches.</b>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
            {shown.map((n) => (
              <button
                key={n}
                onClick={() => p.onPick(n)}
                title={`Monk ${n}`}
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 8,
                  background: MONK_HEX[n],
                  border: r.mstPick === n ? '3px solid #6af' : '1px solid #888',
                  color: n >= 6 ? '#fff' : '#000',
                  cursor: 'pointer',
                }}
              >
                {n}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 13 }}>
            Picked: {r.mstPick ?? '-'} · method {r.method} · ITA {r.ita ?? '-'}° · L*a*b*{' '}
            {r.lab ? `${r.lab.L} / ${r.lab.a} / ${r.lab.b}` : '-'} · time {r.debug.elapsedMs} ms
          </div>
          {r.reasons.length > 0 && (
            <ul style={{ margin: '6px 0', paddingLeft: 18, fontSize: 13, color: '#ccc' }}>
              {r.reasons.map((x) => (
                <li key={x}>{REASON_TEXT[x]}</li>
              ))}
            </ul>
          )}
          <button style={btn} onClick={p.onCopy}>
            Copy skin result
          </button>
          {p.json && (
            <textarea
              readOnly
              value={p.json}
              style={{ width: '100%', height: 200 }}
              onFocus={(e) => e.target.select()}
            />
          )}
        </div>
      )}
      <div style={{ color: '#777', fontSize: 11, marginTop: 6 }}>Swatches: {MONK_CREDIT}</div>
    </div>
  );
}
