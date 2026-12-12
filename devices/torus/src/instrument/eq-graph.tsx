import { useEffect, useMemo, useRef, useState } from "react";
import { EQ_LIMITS, eqResponseDbAt, type EqSettings } from "./audio";

const W = 360;
const H = 156;
const PAD_L = 30;
const PAD_R = 10;
const PAD_T = 14;
const PAD_B = 22;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;
const F_MIN = 20;
const F_MAX = 20000;
const LOG_SPAN = Math.log10(F_MAX / F_MIN);
const GRID_FREQS = [50, 100, 250, 500, 1000, 2000, 5000, 10000];
const GRID_DBS = [12, 6, 0, -6, -12];

type BandId = "low" | "mid" | "high";

function freqToX(hz: number): number {
  const clamped = Math.min(F_MAX, Math.max(F_MIN, hz));
  return PAD_L + (Math.log10(clamped / F_MIN) / LOG_SPAN) * PLOT_W;
}

function xToFreq(x: number): number {
  const t = Math.min(1, Math.max(0, (x - PAD_L) / PLOT_W));
  return F_MIN * Math.pow(F_MAX / F_MIN, t);
}

function dbToY(db: number): number {
  const clamped = Math.min(14, Math.max(-14, db));
  return PAD_T + ((12 - clamped) / 24) * PLOT_H;
}

function yToDb(y: number): number {
  const t = Math.min(1, Math.max(0, (y - PAD_T) / PLOT_H));
  return Math.round((12 - t * 24) * 2) / 2;
}

export function formatFreq(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${k >= 10 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${Math.round(hz)}`;
}

export function formatDb(db: number): string {
  const rounded = Math.round(db * 10) / 10;
  if (Math.abs(rounded) < 0.05) return "0.0 dB";
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)} dB`;
}

export function EqCurveGraph({
  eq,
  active,
  onChange,
  getSpectrum,
  sampleRate,
}: {
  eq: EqSettings;
  active: boolean;
  onChange: (patch: Partial<EqSettings>) => void;
  getSpectrum: (out: Uint8Array<ArrayBuffer>) => boolean;
  sampleRate: number;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragging, setDragging] = useState<BandId | null>(null);
  const dragBandRef = useRef<BandId | null>(null);

  const paths = useMemo(() => {
    const steps = 96;
    const totalPts: string[] = [];
    const lowPts: string[] = [];
    const midPts: string[] = [];
    const highPts: string[] = [];
    const sr = sampleRate > 8000 ? sampleRate : 48000;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const hz = F_MIN * Math.pow(F_MAX / F_MIN, t);
      const x = PAD_L + t * PLOT_W;
      const r = eqResponseDbAt(hz, eq, sr);
      const cmd = i === 0 ? "M" : "L";
      totalPts.push(`${cmd}${x.toFixed(1)},${dbToY(r.totalDb).toFixed(1)}`);
      lowPts.push(`${cmd}${x.toFixed(1)},${dbToY(r.lowDb).toFixed(1)}`);
      midPts.push(`${cmd}${x.toFixed(1)},${dbToY(r.midDb).toFixed(1)}`);
      highPts.push(`${cmd}${x.toFixed(1)},${dbToY(r.highDb).toFixed(1)}`);
    }
    const zeroY = dbToY(0).toFixed(1);
    const totalLine = totalPts.join(" ");
    const totalArea = `${totalLine} L${(PAD_L + PLOT_W).toFixed(1)},${zeroY} L${PAD_L.toFixed(1)},${zeroY} Z`;
    return {
      totalLine,
      totalArea,
      lowLine: lowPts.join(" "),
      midLine: midPts.join(" "),
      highLine: highPts.join(" "),
    };
  }, [eq, sampleRate]);

  // Live FFT spectrum canvas behind the EQ curve (runs only while Advanced tab is visible).
  useEffect(() => {
    if (!active) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const bins = new Uint8Array(512);
    let raf = 0;
    const draw = () => {
      const sr = sampleRate > 8000 ? sampleRate : 48000;
      const nyquist = sr / 2;
      ctx.clearRect(0, 0, W, H);
      if (getSpectrum(bins)) {
        const grad = ctx.createLinearGradient(PAD_L, PAD_T, PAD_L + PLOT_W, PAD_T);
        grad.addColorStop(0, "rgba(61, 255, 242, 0.22)");
        grad.addColorStop(0.5, "rgba(192, 132, 252, 0.2)");
        grad.addColorStop(1, "rgba(255, 43, 214, 0.22)");
        ctx.beginPath();
        const cols = 72;
        const base = PAD_T + PLOT_H;
        ctx.moveTo(PAD_L, base);
        for (let i = 0; i <= cols; i++) {
          const t = i / cols;
          const hz = F_MIN * Math.pow(F_MAX / F_MIN, t);
          const idx = Math.min(bins.length - 1, Math.max(0, Math.round((hz / nyquist) * bins.length)));
          const val = (bins[idx] ?? 0) / 255;
          const x = PAD_L + t * PLOT_W;
          const y = base - val * PLOT_H * 0.88;
          ctx.lineTo(x, y);
        }
        ctx.lineTo(PAD_L + PLOT_W, base);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [active, getSpectrum, sampleRate]);

  const applyPointer = (band: BandId, clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((clientX - rect.left) / rect.width) * W;
    const y = ((clientY - rect.top) / rect.height) * H;
    const freq = xToFreq(x);
    const db = Math.min(EQ_LIMITS.gainMax, Math.max(EQ_LIMITS.gainMin, yToDb(y)));
    if (band === "low") {
      onChange({
        enabled: true,
        lowFreq: Math.round(Math.min(EQ_LIMITS.lowFreqMax, Math.max(EQ_LIMITS.lowFreqMin, freq))),
        lowGain: db,
      });
    } else if (band === "mid") {
      onChange({
        enabled: true,
        midFreq: Math.round(Math.min(EQ_LIMITS.midFreqMax, Math.max(EQ_LIMITS.midFreqMin, freq))),
        midGain: db,
      });
    } else {
      onChange({
        enabled: true,
        highFreq: Math.round(Math.min(EQ_LIMITS.highFreqMax, Math.max(EQ_LIMITS.highFreqMin, freq))),
        highGain: db,
      });
    }
  };

  const handles: Array<{ id: BandId; label: string; freq: number; gain: number; color: string }> = [
    { id: "low", label: "L", freq: eq.lowFreq, gain: eq.enabled ? eq.lowGain : 0, color: "#3dfff2" },
    { id: "mid", label: "M", freq: eq.midFreq, gain: eq.enabled ? eq.midGain : 0, color: "#d6ff3a" },
    { id: "high", label: "H", freq: eq.highFreq, gain: eq.enabled ? eq.highGain : 0, color: "#ff2bd6" },
  ];

  const activeHandle = dragging ? handles.find((h) => h.id === dragging) : null;

  return (
    <div className={"eq-graph-wrap" + (!eq.enabled ? " is-bypassed" : "")} data-testid="eq-graph">
      <canvas ref={canvasRef} width={W} height={H} className="eq-spectrum-canvas" aria-hidden="true" />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="eq-graph-svg"
        role="img"
        aria-label="Interactive 3-band EQ frequency response curve. Drag Low, Mid, or High dots to shape frequency and gain."
        onPointerMove={(event) => {
          if (!dragBandRef.current) return;
          event.preventDefault();
          applyPointer(dragBandRef.current, event.clientX, event.clientY);
        }}
        onPointerUp={() => {
          dragBandRef.current = null;
          setDragging(null);
        }}
        onPointerCancel={() => {
          dragBandRef.current = null;
          setDragging(null);
        }}
      >
        <defs>
          <linearGradient id="eq-stroke-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#3dfff2" />
            <stop offset="50%" stopColor="#d6ff3a" />
            <stop offset="100%" stopColor="#ff2bd6" />
          </linearGradient>
          <linearGradient id="eq-fill-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="rgba(61, 255, 242, 0.22)" />
            <stop offset="50%" stopColor="rgba(214, 255, 58, 0.16)" />
            <stop offset="100%" stopColor="rgba(255, 43, 214, 0.22)" />
          </linearGradient>
        </defs>

        {/* Horizontal dB grid */}
        {GRID_DBS.map((db) => {
          const y = dbToY(db);
          return (
            <g key={db}>
              <line
                x1={PAD_L}
                x2={PAD_L + PLOT_W}
                y1={y}
                y2={y}
                stroke={db === 0 ? "rgba(244, 253, 255, 0.3)" : "rgba(158, 196, 212, 0.14)"}
                strokeWidth={db === 0 ? 1.1 : 0.75}
                strokeDasharray={db === 0 ? undefined : "2 3"}
              />
              <text x={PAD_L - 5} y={y + 3} textAnchor="end" className="eq-axis-text">
                {db > 0 ? `+${db}` : db}
              </text>
            </g>
          );
        })}

        {/* Vertical logarithmic Hz grid */}
        {GRID_FREQS.map((hz) => {
          const x = freqToX(hz);
          return (
            <g key={hz}>
              <line
                x1={x}
                x2={x}
                y1={PAD_T}
                y2={PAD_T + PLOT_H}
                stroke="rgba(158, 196, 212, 0.13)"
                strokeWidth={0.75}
              />
              <text x={x} y={H - 5} textAnchor="middle" className="eq-axis-text">
                {formatFreq(hz)}
              </text>
            </g>
          );
        })}

        {/* Individual subtle band previews */}
        {eq.enabled ? (
          <>
            <path d={paths.lowLine} fill="none" stroke="rgba(61, 255, 242, 0.34)" strokeWidth={1.1} />
            <path d={paths.midLine} fill="none" stroke="rgba(214, 255, 58, 0.34)" strokeWidth={1.1} />
            <path d={paths.highLine} fill="none" stroke="rgba(255, 43, 214, 0.34)" strokeWidth={1.1} />
            <path d={paths.totalArea} fill="url(#eq-fill-grad)" />
            <path d={paths.totalLine} fill="none" stroke="url(#eq-stroke-grad)" strokeWidth={2.4} strokeLinecap="round" />
          </>
        ) : (
          <text x={PAD_L + PLOT_W / 2} y={dbToY(0) - 8} textAnchor="middle" className="eq-bypass-label">
            EQ BYPASSED
          </text>
        )}

        {/* Draggable band control handles */}
        {handles.map((h) => {
          const cx = freqToX(h.freq);
          const cy = dbToY(h.gain);
          const isHot = dragging === h.id;
          return (
            <g
              key={h.id}
              data-testid={`eq-node-${h.id}`}
              className="eq-handle"
              onPointerDown={(event) => {
                event.stopPropagation();
                dragBandRef.current = h.id;
                setDragging(h.id);
                try {
                  svgRef.current?.setPointerCapture(event.pointerId);
                } catch {
                  /* ignore */
                }
                applyPointer(h.id, event.clientX, event.clientY);
              }}
              onDoubleClick={() => {
                if (h.id === "low") onChange({ lowGain: 0 });
                else if (h.id === "mid") onChange({ midGain: 0 });
                else onChange({ highGain: 0 });
              }}
            >
              <circle cx={cx} cy={cy} r={16} fill="transparent" />
              <circle
                cx={cx}
                cy={cy}
                r={isHot ? 9.5 : 7.2}
                fill="#05060a"
                stroke={h.color}
                strokeWidth={isHot ? 2.6 : 2}
              />
              <text x={cx} y={cy + 3.2} textAnchor="middle" fill={h.color} className="eq-node-text">
                {h.label}
              </text>
            </g>
          );
        })}
      </svg>

      {activeHandle ? (
        <div className="eq-drag-readout" style={{ borderColor: activeHandle.color, color: activeHandle.color }}>
          {activeHandle.id.toUpperCase()} · {formatFreq(activeHandle.freq)} Hz · {formatDb(activeHandle.gain)}
        </div>
      ) : (
        <div className="eq-drag-hint" aria-hidden="true">
          Drag L · M · H nodes · Double-tap node to zero
        </div>
      )}
    </div>
  );
}
