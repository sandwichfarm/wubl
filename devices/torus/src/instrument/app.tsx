import { changesBetween } from "../record";
import type { TorusPlayer } from "../player";
import type { SurfaceApi } from "@wubl/device";
import type { TorusScene, TorusSnapshot } from "../performance.ts";
import { session, stage } from "../device";
import { bindControls, readSetup, saveSetup } from "../session";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  clampEq,
  DEFAULT_EQ,
  EQ_CURVE_PRESETS,
  EQ_LIMITS,
  eqEquals,
  eqIsFlat,
  isCompactSpeakerDevice,
  isSpatialMode,
  SPATIAL_MODES,
  SpatialEngine,
  type EqSettings,
  type SpatialMode,
} from "./audio";
import type { CavityWorld } from "./cavity";
import { EqCurveGraph, formatDb, formatFreq } from "./eq-graph";
import { HandRig, liftFromDrag, rollFromTwist } from "./gestures";
import {
  angDiff,
  blendSpin,
  cavityAnchor,
  coastPose,
  composePose,
  defaultShelf,
  deviceGravity,
  flickVelocity,
  gravityToTiltOffset,
  LEVEL_TOWARD,
  normalizeVec3,
  pointToTorus,
  scaleSpin,
  screenDragInRoll,
  stepPatternPose,
  topSpawnUv,
  TUMBLE,
  tumble,
  wrap,
  wrapPi,
  type Drive,
  type MotionPattern,
  type PatternBase,
  type ProbeBody,
  type ShelfSpot,
  type TorusPose,
  type Vec3,
} from "./motion";
import {
  buildCustomPreset,
  findPreset,
  isBuiltinPresetId,
  MAX_CUSTOM_PRESETS,
  PRESET_TIER_LABELS,
  PRESET_TIERS,
  PRESETS,
  rankedPopularPresets,
  resolvePresetProbes,
  type CustomPreset,
  type LiveSetupSnapshot,
  type PresetPlayCounts,
  type PresetTier,
  type TorusPreset,
} from "./presets";
import {
  fullscreenActive,
  heldAngle,
  homePoseForViewport,
  isMobileLandscapePlay,
  isPhoneLayout,
  orientationMode,
} from "./stage";
import {
  centsBetweenHz,
  clampA4Hz,
  clampDetail,
  clampMerge,
  DEFAULT_A4_HZ,
  gridFromDetail,
  MAX_A4_HZ,
  mergedNotes,
  midiLabel,
  MIN_A4_HZ,
  TUNING_PRESETS,
  type MergeCount,
  type TriId,
} from "./theory";
import {
  clampScale,
  clampVolume,
  instrumentFor,
  instrumentHex,
  INSTRUMENTS,
  isInstrument,
  isShape,
  MAX_SHAPES,
  shapeRadius,
  SHAPES,
  type InstrumentId,
  type ProbeSpec,
  type ShapeId,
} from "./types";
import type { TorusView } from "./view";
import { Xero } from "./xero";

const GRAVITY_MAG = 9.2;

type GyroState = "unavailable" | "prompt" | "on" | "off" | "denied";

type TorusHandle = {
  ready: boolean;
  setDrive: (x: number, y: number) => void;
  getBodies: () => ProbeBody[];
  getNotes: () => number[][];
  getMerge: () => MergeCount;
  setMerge: (n: number) => void;
  selectShape: (slot: number, shape: ShapeId) => void;
  setScale: (slot: number, scale: number) => void;
  addType: (shape: ShapeId) => void;
  addLike: (index: number) => void;
  removeAt: (index: number) => void;
  unpinAt: (index: number) => void;
  setInstrument: (index: number, instrument: InstrumentId) => void;
  insert: () => void;
  lift: () => void;
  openInfo: () => void;
  getPose: () => { yaw: number; pitch: number };
  getSpin: () => { yaw: number; pitch: number; vy: number; vp: number };
  getGravity: () => Vec3;
  getGyroState: () => GyroState;
  setTilt: (yaw: number, pitch: number, roll?: number) => void;
  applyOrient: (beta: number, gamma: number, angle: number) => void;
  recenter: () => void;
  fitView: () => void;
  zoomBy: (delta: number) => void;
  shellAt: (x: number, y: number) => boolean;
  getZoom: () => number;
  getFitZoom: () => number;
  getBounds: () => { left: number; right: number; top: number; bottom: number; width: number; height: number } | null;
  getPan: () => number;
  getRoll: () => number;
  getShelves: () => Array<{ x: number; y: number }>;
  probeScreen: () => Array<{ x: number; y: number }>;
  containment: () => Array<{ tube: number; reach: number; inside: boolean }>;
  toggleGyro?: () => void;
  previewVoice?: (instrument: InstrumentId) => void;
  setSpatialMode?: (mode: SpatialMode) => void;
  getSpatialMode?: () => SpatialMode;
  setHoldZoom?: (dir: -1 | 0 | 1) => void;
  applyPreset?: (presetOrId: string | TorusPreset) => void;
  stepPreset?: (dir: -1 | 1) => void;
  snapshotSetup?: () => LiveSetupSnapshot | null;
  getPattern?: () => MotionPattern;
  getSceneGain?: () => number;
  getA4Hz?: () => number;
  setA4Hz?: (hz: number) => void;
  getEq?: () => EqSettings;
  setEq?: (patch: Partial<EqSettings>) => void;
  getSpectrum?: (out: Uint8Array<ArrayBuffer>) => boolean;
  getSampleRate?: () => number;
  markModified?: () => void;
};

declare global {
  interface Window {
    __torus?: TorusHandle;
  }
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(-1, n));
}

function shapeName(shape: ShapeId | undefined): string {
  if (shape === "box") return "Cube";
  if (shape === "triangle") return "Prism";
  return "Sphere";
}

const VOICE_LABELS: Record<InstrumentId, string> = {
  glass: "Glass",
  mallet: "Mallet",
  air: "Air",
  bell: "Bell",
  string: "String",
  organ: "Organ",
  synth: "Synth",
  bass: "Bass",
  harp: "Harp",
  brass: "Brass",
  reed: "Reed",
  choir: "Choir",
  kalimba: "Kalimba",
  pad: "Pad",
  pulse: "Pulse",
};

function voiceName(id: InstrumentId): string {
  return VOICE_LABELS[id] ?? "Glass";
}

function shapeGlyph(shape: ShapeId) {
  const name = shape === "box" ? "ice" : shape === "triangle" ? "red-triangle-pointed-up" : "crystal-ball";
  return <Xero name={name} />;
}

function MergeMark({ count }: { count: MergeCount }) {
  return <Xero name={count === 1 ? "keycap-1" : count === 2 ? "keycap-2" : "keycap-3"} />;
}

function VoiceIcon({ id }: { id: InstrumentId }) {
  if (id === "glass") return <Xero name="wine-glass" />;
  if (id === "mallet") return <Xero name="hammer" />;
  if (id === "air") return <Xero name="flute" />;
  if (id === "bell") return <Xero name="bell" />;
  if (id === "string") return <Xero name="violin" />;
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "ui-ico voice-ico",
    "aria-hidden": true,
  };
  switch (id) {
    case "organ":
      return (
        <svg {...common}>
          <path d="M5 20V8M9.5 20V4M14.5 20V6M19 20v-9M3.5 20h17" />
        </svg>
      );
    case "synth":
      return (
        <svg {...common}>
          <path d="M3 16 10 7v10l7-9v8l4-4" />
        </svg>
      );
    case "bass":
      return (
        <svg {...common}>
          <rect x="4.5" y="3" width="15" height="18" rx="3" />
          <circle cx="12" cy="14" r="3.6" />
          <circle cx="12" cy="7.3" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "harp":
      return (
        <svg {...common}>
          <path d="M6 20V4c4 0 6 4 12 4l-6 12H6Z" />
          <path d="M9.2 6.8V20M12.2 8.2v9.2M15 8.5v5.1" strokeWidth="1.5" />
        </svg>
      );
    case "brass":
      return (
        <svg {...common}>
          <path d="M3 13h9l7.5-5v10L12 13" />
          <path d="M7.5 13v3a2 2 0 0 0 4 0v-3" />
        </svg>
      );
    case "reed":
      return (
        <svg {...common}>
          <path d="M7 4h3l1.5 11a2.5 2.5 0 0 0 5 .4l.7-3.4H20" />
          <circle cx="10.2" cy="9" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="10.8" cy="12.5" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case "choir":
      return (
        <svg {...common}>
          <ellipse cx="12" cy="6.2" rx="5.5" ry="2.2" />
          <path d="M6.5 14c1.6-2 3.5-3 5.5-3s3.9 1 5.5 3" />
          <path d="M4.5 18.5c2.2-2.2 4.8-3.2 7.5-3.2s5.3 1 7.5 3.2" />
        </svg>
      );
    case "kalimba":
      return (
        <svg {...common}>
          <rect x="5" y="4" width="14" height="16" rx="4" />
          <path d="M8.5 4v7.5M10.8 4v9.5M13.2 4v9.5M15.5 4v7.5" strokeWidth="1.6" />
          <circle cx="12" cy="16.2" r="1.4" />
        </svg>
      );
    case "pad":
      return (
        <svg {...common}>
          <path d="M3 12c2.5-4.5 5.5-4.5 9 0s6.5 4.5 9 0" />
          <path d="M3 17c2.5-3.5 5.5-3.5 9 0s6.5 3.5 9 0" opacity="0.65" />
          <path d="M3 7c2.5-3.5 5.5-3.5 9 0s6.5 3.5 9 0" opacity="0.65" />
        </svg>
      );
    case "pulse":
      return (
        <svg {...common}>
          <path d="M3 16h3.5V8H12v8h5.5V8H21" />
        </svg>
      );
  }
}

function TiltIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <rect x="7.5" y="3.5" width="9" height="17" rx="2" transform="rotate(-14 12 12)" />
      <path d="M4.2 14.5a8.5 8.5 0 0 1 1.1-6.9" />
      <path d="M19.8 9.5a8.5 8.5 0 0 1-1.1 6.9" />
    </svg>
  );
}

function RecenterIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <circle cx="12" cy="12" r="5.5" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SpatialIcon({ mode }: { mode: SpatialMode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
      {mode === "off" ? (
        <path d="M4.5 4.5 19.5 19.5" opacity="0.75" />
      ) : mode === "inside" ? (
        <>
          <circle cx="12" cy="12" r="5.8" strokeDasharray="3 2.6" />
          <circle cx="12" cy="12" r="9.3" />
        </>
      ) : (
        <>
          <path d="M8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8" />
          <path d="M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6" />
        </>
      )}
    </svg>
  );
}

function FullscreenIcon({ active }: { active: boolean }) {
  return active ? (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
    </svg>
  ) : (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </svg>
  );
}

function DropFreeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      <path d="M12 4v12" />
      <path d="m7.5 11.5 4.5 4.5 4.5-4.5" />
      <path d="M6 20h12" />
    </svg>
  );
}

function ChevronIcon({ dir }: { dir: "left" | "right" }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="ui-ico" aria-hidden="true">
      {dir === "right" ? <path d="m7.5 4.5 5.5 5.5-5.5 5.5" /> : <path d="m12.5 4.5-5.5 5.5 5.5 5.5" />}
    </svg>
  );
}

function ScrollStrip({
  watch,
  moreLabel = "Scroll to more controls",
  wrapClass,
  testId,
  ariaLabel,
  onOverflowChange,
  children,
}: {
  watch: string;
  moreLabel?: string;
  wrapClass?: string;
  testId?: string;
  ariaLabel?: string;
  onOverflowChange?: (overflows: boolean) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sync = () => {
      const left = el.scrollLeft > 4;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
      onOverflowChange?.(left || right);
    };
    sync();
    const rafId = window.requestAnimationFrame(sync);
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    window.addEventListener("resize", sync);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [watch]);

  const nudge = (dir: -1 | 1) => {
    const el = ref.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(180, Math.round(el.clientWidth * 0.72)), behavior: "smooth" });
  };

  return (
    <div
      data-testid={testId ? `${testId}-wrap` : undefined}
      data-fade-left={edges.left ? "true" : "false"}
      data-fade-right={edges.right ? "true" : "false"}
      className={
        "dock-strip-wrap" +
        (wrapClass ? ` ${wrapClass}` : "") +
        (edges.left ? " has-fade-left" : "") +
        (edges.right ? " has-fade-right" : "")
      }
    >
      <div
        ref={ref}
        data-testid={testId}
        role={ariaLabel ? "group" : undefined}
        aria-label={ariaLabel}
        className="dock-strip"
        onScroll={(event) => {
          const el = event.currentTarget;
          const left = el.scrollLeft > 4;
          const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
          setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
        }}
      >
        {children}
      </div>
      {edges.left ? (
        <button
          type="button"
          data-testid={testId ? `${testId}-left` : "strip-more-left"}
          aria-label="Scroll to previous controls"
          onClick={() => nudge(-1)}
          className="strip-cue is-left"
        >
          <ChevronIcon dir="left" />
        </button>
      ) : null}
      {edges.right ? (
        <button
          type="button"
          data-testid={testId ? `${testId}-right` : "strip-more-right"}
          aria-label={moreLabel}
          onClick={() => nudge(1)}
          className="strip-cue is-right"
        >
          <ChevronIcon dir="right" />
        </button>
      ) : null}
    </div>
  );
}

type NeonHue = "cyan" | "magenta" | "lime" | "amber" | "violet";

function groupStyle(color: string): CSSProperties {
  return { "--group": color } as CSSProperties;
}

function keyStyle(color: string): CSSProperties {
  return { "--key": color } as CSSProperties;
}

function NeonKey({
  id,
  label,
  title,
  hue,
  color,
  on,
  selected,
  disabled,
  pulse,
  extraClass,
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  children,
}: {
  id?: string;
  label: string;
  title?: string;
  hue?: NeonHue;
  color?: string;
  on?: boolean;
  selected?: boolean;
  disabled?: boolean;
  pulse?: boolean;
  extraClass?: string;
  onClick?: () => void;
  onPointerDown?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (event: React.PointerEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-testid={id}
      data-selected={selected === undefined ? undefined : selected ? "true" : "false"}
      aria-label={label}
      title={title ?? label}
      aria-pressed={selected ?? on}
      disabled={disabled}
      style={color ? keyStyle(color) : undefined}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      className={`neon-key${hue ? ` neon-${hue}` : ""}${on ? " is-on" : ""}${selected ? " is-selected" : ""}${pulse ? " is-empty" : ""}${extraClass ? ` ${extraClass}` : ""}`}
    >
      {children}
    </button>
  );
}

function supportsElementFullscreen(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & { fullscreenEnabled?: boolean; webkitFullscreenEnabled?: boolean };
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  return Boolean((doc.fullscreenEnabled && el.requestFullscreen) || (doc.webkitFullscreenEnabled && el.webkitRequestFullscreen));
}

export function InstrumentApp({ api }: { api: SurfaceApi }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lightRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const noteRef = useRef<HTMLDivElement>(null);
  const [specs, setSpecs] = useState<ProbeSpec[]>([]);
  const [pinnedFlags, setPinnedFlags] = useState<boolean[]>([]);
  const [merge, setMerge] = useState<MergeCount>(1);
  const [detail, setDetail] = useState(6);
  const [slot, setSlot] = useState(0);
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoTab, setInfoTab] = useState<"presets" | "advanced" | "guide">("presets");
  const [presetTier, setPresetTier] = useState<"all" | PresetTier>("all");
  const [morePopular, setMorePopular] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const activePresetIdRef = useRef<string | null>(null);
  activePresetIdRef.current = activePresetId;
  const [a4Hz, setA4Hz] = useState<number>(DEFAULT_A4_HZ);
  const a4HzRef = useRef<number>(DEFAULT_A4_HZ);
  const [eq, setEq] = useState<EqSettings>(() => ({ ...DEFAULT_EQ }));
  const eqRef = useRef<EqSettings>({ ...DEFAULT_EQ });
  const [presetCounts, setPresetCounts] = useState<PresetPlayCounts>({});
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const customPresetsRef = useRef<CustomPreset[]>(customPresets);
  customPresetsRef.current = customPresets;
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveDesc, setSaveDesc] = useState("");
  const [audioLocked, setAudioLocked] = useState(false);
  const [voicesOverflow, setVoicesOverflow] = useState(false);
  const [fsOn, setFsOn] = useState(false);
  const [canFs, setCanFs] = useState(false);
  const [handheld, setHandheld] = useState(false);
  const [compactSpeaker, setCompactSpeaker] = useState(false);
  const [chromeHidden, setChromeHidden] = useState(false);
  const chromeHiddenRef = useRef(false);
  const [landscapeHint, setLandscapeHint] = useState(false);
  const landscapeHintTimer = useRef<number | null>(null);
  const [spatial, setSpatial] = useState<SpatialMode>("wide");
  const spatialRef = useRef<SpatialMode>("wide");
  const spatialSavedRef = useRef(false);
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [gyroState, setGyroState] = useState<GyroState>("unavailable");
  const [tiltNotice, setTiltNotice] = useState("");
  const [booted, setBooted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [spinLocked, setSpinLocked] = useState(false);
  const [voiceMenu, setVoiceMenu] = useState<{ index: number; x: number; y: number } | null>(null);
  const [voicePick, setVoicePick] = useState<InstrumentId | null>(null);
  const [volPop, setVolPop] = useState<{ index: number; x: number; y: number; below: boolean } | null>(null);
  const volHold = useRef(false);
  const volTimer = useRef<number | null>(null);
  const menuDrag = useRef<{ index: number; x: number; y: number; pulled: boolean } | null>(null);
  const muteRef = useRef(false);
  const spinLockRef = useRef(false);
  const handheldRef = useRef(false);
  const voicePickRef = useRef<InstrumentId | null>(null);
  const unlockRef = useRef<(askMotion?: boolean) => void>(() => {});
  const specsRef = useRef(specs);
  const mergeRef = useRef(merge);
  const detailRef = useRef(6);
  const slotRef = useRef(0);
  specsRef.current = specs;
  mergeRef.current = merge;
  detailRef.current = detail;
  slotRef.current = slot;
  voicePickRef.current = voicePick;

  const openVolAt = (index: number, rect: DOMRect) => {
    const x = Math.min(window.innerWidth - 30, Math.max(30, rect.left + rect.width / 2));
    const below = rect.top < 176;
    const y = below ? Math.min(window.innerHeight - 170, rect.bottom) : rect.top;
    setVolPop({ index, x, y, below });
  };

  useEffect(() => {
    const viewport = {
      coarse: window.matchMedia("(pointer: coarse)").matches,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    const phone = isPhoneLayout(viewport);
    const compact = isCompactSpeakerDevice(viewport);
    const initialSpatial = compact ? "off" : "wide";
    spatialRef.current = initialSpatial;
    setSpatial(initialSpatial);
    setCompactSpeaker(compact);
    window.__torus?.setSpatialMode?.(initialSpatial);
    handheldRef.current = phone;
    setHandheld(phone);
    setOrientation(orientationMode(window.innerWidth, window.innerHeight));
    setCanFs(supportsElementFullscreen());
  }, []);

  useEffect(() => {
    const sync = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitCurrentFullScreenElement?: Element | null;
      };
      setFsOn(fullscreenActive(doc));
      const viewport = {
        coarse: window.matchMedia("(pointer: coarse)").matches,
        maxTouchPoints: navigator.maxTouchPoints || 0,
        width: window.innerWidth,
        height: window.innerHeight,
      };
      const phone = isPhoneLayout(viewport);
      const compact = isCompactSpeakerDevice(viewport);
      const hideChrome = isMobileLandscapePlay(viewport);
      handheldRef.current = phone;
      setHandheld(phone);
      setCompactSpeaker(compact);
      if (hideChrome !== chromeHiddenRef.current) {
        chromeHiddenRef.current = hideChrome;
        setChromeHidden(hideChrome);
        if (landscapeHintTimer.current !== null) {
          window.clearTimeout(landscapeHintTimer.current);
          landscapeHintTimer.current = null;
        }
        if (hideChrome) {
          setVoiceMenu(null);
          setVolPop(null);
          setLandscapeHint(true);
          landscapeHintTimer.current = window.setTimeout(() => {
            landscapeHintTimer.current = null;
            setLandscapeHint(false);
          }, 2400);
        } else {
          setLandscapeHint(false);
        }
      }
      if (!spatialSavedRef.current) {
        const autoMode: SpatialMode = compact ? "off" : "wide";
        if (spatialRef.current !== autoMode) {
          spatialRef.current = autoMode;
          setSpatial(autoMode);
          window.__torus?.setSpatialMode?.(autoMode);
        }
      }
      setOrientation(orientationMode(window.innerWidth, window.innerHeight));
    };
    sync();
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", sync);
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      if (landscapeHintTimer.current !== null) {
        window.clearTimeout(landscapeHintTimer.current);
        landscapeHintTimer.current = null;
      }
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", sync);
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);

  useEffect(() => {
    if (!tiltNotice) return;
    const id = window.setTimeout(() => setTiltNotice(""), 4200);
    return () => window.clearTimeout(id);
  }, [tiltNotice]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const currentHome = () => homePoseForViewport(window.innerWidth, window.innerHeight);
    let home = currentHome();
    let lastPortrait = orientationMode(window.innerWidth, window.innerHeight) === "portrait";
    let userTurned = false;

    const shelves: ShelfSpot[] = [0, 1, 2].map((i) => defaultShelf(i));
    const bodies: ProbeBody[] = specsRef.current.map((_, i) => ({
      ...topSpawnUv(home, i),
      vu: 0,
      vv: 0,
    }));
    const parked: (Vec3 | null)[] = bodies.map(() => null);
    const stuckNotes: number[][] = bodies.map(() => []);
    const drive: Drive = { screenX: 0, screenY: 0 };
    const orbit: TorusPose & { roll: number } = {
      yaw: home.yaw,
      pitch: home.pitch,
      vy: 0,
      vp: 0,
      roll: home.roll,
    };
    const spin: TorusPose = { yaw: home.yaw, pitch: home.pitch, vy: 0, vp: 0 };
    let activePattern: MotionPattern = "steady";
    let patternBase: PatternBase = { vy: 0, vp: 0, roll: home.roll };
    let patternElapsed = 0;
    let userRoll = home.roll;
    let lift = 0;
    let zoomTarget: number | null = null;
    let presetZoomRatio: number | null = null;
    let holdZoomDir: -1 | 0 | 1 = 0;
    const gyroOff = { yaw: 0, pitch: 0, roll: 0 };
    const gyro = {
      live: false,
      target: { yaw: 0, pitch: 0, roll: 0 },
    };
    let neutralGravity: Vec3 = deviceGravity(LEVEL_TOWARD, 0, 0, 1);
    let lastRawGravity: Vec3 | null = null;
    const defaultDown: Vec3 = { x: 0, y: -GRAVITY_MAG, z: 0 };
    const targetGravity: Vec3 = { ...defaultDown };
    const liveGravity: Vec3 = { ...defaultDown };

    const heldSpin = { vy: 0, vp: 0 };
    const flickTrail: { t: number; dx: number; dy: number }[] = [];
    let homing = false;
    let orbiting = false;
    const keys = { x: 0, y: 0 };
    const external = { x: 0, y: 0 };
    let held: number | null = null;
    let last = performance.now();
    let raf = 0;
    let timer = 0;
    let visible = true;
    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
      if (!visible && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
        frame(performance.now());
      }
    });
    visibility.observe(canvas);
    let disposed = false;
    let lastAudioLocked = false;
    const audio = new SpatialEngine((output) => stage.connect(output));
    audio.setSpatialMode(spatialRef.current);
    let view: TorusView | null = null;
    let cavity: CavityWorld | null = null;
    const notes: number[][] = [];
    let dragLocal: Vec3 | null = null;
    let extracting = false;
    let lastPinnedSig = "";

    const syncPinned = () => {
      const flags = parked.map((p) => p !== null);
      const sig = flags.map((f) => (f ? "1" : "0")).join("");
      if (sig === lastPinnedSig) return;
      lastPinnedSig = sig;
      setPinnedFlags(flags);
    };

    const applySpecs = (next: ProbeSpec[]) => {
      specsRef.current = next;
      setSpecs(next);
    };
    const applyMerge = (next: MergeCount) => {
      mergeRef.current = next;
      setMerge(next);
    };
    const applyDetail = (next: number) => {
      const clamped = clampDetail(next);
      detailRef.current = clamped;
      setDetail(clamped);
    };

    const showSpin = () => {
      const shown = composePose(spin, gyroOff);
      orbit.yaw = shown.yaw;
      orbit.pitch = shown.pitch;
      orbit.roll = wrapPi(userRoll + gyroOff.roll);
      orbit.vy = spin.vy;
      orbit.vp = spin.vp;
    };

    const orientCtor =
      typeof DeviceOrientationEvent !== "undefined"
        ? (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })
        : undefined;
    const motionCtor =
      typeof DeviceMotionEvent !== "undefined"
        ? (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
        : undefined;
    const needsMotionPerm = typeof orientCtor?.requestPermission === "function";
    const sensorSupported = needsMotionPerm || "ondeviceorientation" in window;
    let gyroEnabled = true;
    let gyroStateLocal: GyroState = "unavailable";
    let permGranted = !needsMotionPerm;
    let permInFlight = false;
    let orientOn = false;
    let lastRelOrientAt = 0;
    let lastOrientAt = 0;

    const updateGyroState = (next: GyroState) => {
      if (gyroStateLocal === next) return;
      gyroStateLocal = next;
      setGyroState(next);
    };

    const takeOrient = (beta: number, gamma: number, angle: number, immediate = false) => {
      if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      const raw = deviceGravity(beta, gamma, angle, GRAVITY_MAG);
      lastRawGravity = raw;
      targetGravity.x = raw.x;
      targetGravity.y = raw.y;
      targetGravity.z = raw.z;
      const offset = gravityToTiltOffset(
        raw,
        neutralGravity,
        { yawGain: 0.52, pitchGain: 0.62, rollGain: 0.34, maxAngle: 0.75 },
      );
      gyro.target.yaw = offset.yaw;
      gyro.target.pitch = offset.pitch;
      gyro.target.roll = offset.roll;
      gyro.live = true;
      if (immediate) {
        gyroEnabled = true;
        if (gyroStateLocal !== "on") updateGyroState("on");
        const snap = 0.62;
        gyroOff.yaw = wrapPi(gyroOff.yaw + angDiff(offset.yaw, gyroOff.yaw) * snap);
        gyroOff.pitch = wrapPi(gyroOff.pitch + angDiff(offset.pitch, gyroOff.pitch) * snap);
        gyroOff.roll = wrapPi(gyroOff.roll + angDiff(offset.roll, gyroOff.roll) * snap);
        liveGravity.x += (raw.x - liveGravity.x) * snap;
        liveGravity.y += (raw.y - liveGravity.y) * snap;
        liveGravity.z += (raw.z - liveGravity.z) * snap;
        showSpin();
        view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
        cavity?.setPose(orbit, liveGravity);
      }
    };

    const onOrientRelative = (event: DeviceOrientationEvent) => {
      if (!handheldRef.current || !gyroEnabled) return;
      if (event.beta == null || event.gamma == null) return;
      const now = performance.now();
      lastRelOrientAt = now;
      lastOrientAt = now;
      const angle = heldAngle(screen.orientation?.angle, window.innerWidth, window.innerHeight);
      takeOrient(event.beta, event.gamma, angle);
    };

    const onOrientAbsolute = (event: DeviceOrientationEvent) => {
      if (!handheldRef.current || !gyroEnabled) return;
      const now = performance.now();
      if (now - lastRelOrientAt < 250) return;
      if (event.beta == null || event.gamma == null) return;
      lastOrientAt = now;
      const angle = heldAngle(screen.orientation?.angle, window.innerWidth, window.innerHeight);
      takeOrient(event.beta, event.gamma, angle);
    };

    const isAppleTouch =
      typeof navigator !== "undefined" &&
      (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === "MacIntel" && (navigator.maxTouchPoints || 0) > 1));

    const onMotion = (event: DeviceMotionEvent) => {
      if (!handheldRef.current || !gyroEnabled) return;
      if (performance.now() - lastOrientAt < 250) return;
      const g = event.accelerationIncludingGravity;
      if (!g || g.x == null || g.y == null || g.z == null) return;
      // W3C accelerometers report upward reaction force (+g), whereas iOS Safari historically negates it.
      const sign = isAppleTouch ? -1 : 1;
      const gx = g.x * sign;
      const gy = g.y * sign;
      const gz = g.z * sign;
      const beta = (Math.atan2(gy, gz) * 180) / Math.PI;
      const gamma = (Math.atan2(-gx, Math.hypot(gy, gz)) * 180) / Math.PI;
      const angle = heldAngle(screen.orientation?.angle, window.innerWidth, window.innerHeight);
      takeOrient(beta, gamma, angle);
    };

    const stopOrient = () => {
      if (!orientOn) return;
      orientOn = false;
      window.removeEventListener("deviceorientation", onOrientRelative);
      window.removeEventListener("deviceorientationabsolute", onOrientAbsolute as EventListener, true);
      window.removeEventListener("devicemotion", onMotion);
    };

    const listenOrient = () => {
      if (orientOn || !sensorSupported) return;
      orientOn = true;
      window.addEventListener("deviceorientation", onOrientRelative);
      window.addEventListener("deviceorientationabsolute", onOrientAbsolute as EventListener, true);
      window.addEventListener("devicemotion", onMotion);
    };

    const initHandheld = isPhoneLayout({
      coarse: window.matchMedia("(pointer: coarse)").matches,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      width: window.innerWidth,
      height: window.innerHeight,
    });
    if (initHandheld) {
      handheldRef.current = true;
      if (needsMotionPerm) {
        updateGyroState("prompt");
      } else if (sensorSupported) {
        updateGyroState("on");
        listenOrient();
      }
    }

    const unlock = (askMotion = false, explicit = false) => {
      stage.wake();
      void audio.unlock();
      if (!sensorSupported) return;
      if (!needsMotionPerm) {
        if (handheldRef.current && gyroEnabled) {
          listenOrient();
          updateGyroState("on");
        }
        return;
      }
      if (permGranted) {
        if (gyroEnabled) {
          listenOrient();
          updateGyroState("on");
        }
        return;
      }
      if (!askMotion || permInFlight || !handheldRef.current) return;
      permInFlight = true;
      const asks: Promise<string>[] = [];
      try {
        if (orientCtor?.requestPermission) asks.push(orientCtor.requestPermission());
        if (motionCtor?.requestPermission) asks.push(motionCtor.requestPermission());
      } catch {
        permInFlight = false;
        return;
      }
      if (!asks.length) {
        permInFlight = false;
        return;
      }
      void Promise.allSettled(asks).then((results) => {
        permInFlight = false;
        if (disposed) return;
        const states = results
          .filter((r): r is PromiseFulfilledResult<string> => r.status === "fulfilled")
          .map((r) => r.value);
        if (states.includes("granted")) {
          permGranted = true;
          gyroEnabled = true;
          setTiltNotice("");
          listenOrient();
          updateGyroState("on");
        } else if (states.includes("denied")) {
          gyroEnabled = false;
          stopOrient();
          updateGyroState("denied");
          if (explicit) setTiltNotice("Motion access is turned off in your browser settings.");
        }
        // If rejected without a decision (e.g. gesture type not accepted by iOS), stay in "prompt".
      });
    };
    unlockRef.current = (askMotion = false) => unlock(askMotion, false);

    const setGyroEnabled = (
      enabled: boolean,
      opts: { requestPerm?: boolean; handheldOnly?: boolean } = {},
    ) => {
      if (!enabled) {
        gyroEnabled = false;
        stopOrient();
        gyro.live = false;
        gyro.target.yaw = 0;
        gyro.target.pitch = 0;
        gyro.target.roll = 0;
        gyroOff.yaw = 0;
        gyroOff.pitch = 0;
        gyroOff.roll = 0;
        targetGravity.x = defaultDown.x;
        targetGravity.y = defaultDown.y;
        targetGravity.z = defaultDown.z;
        liveGravity.x = defaultDown.x;
        liveGravity.y = defaultDown.y;
        liveGravity.z = defaultDown.z;
        if (gyroStateLocal === "on" || (sensorSupported && handheldRef.current)) {
          updateGyroState("off");
        }
        return;
      }
      if (!sensorSupported) return;
      if (opts.handheldOnly && !handheldRef.current) return;
      if (needsMotionPerm && !permGranted) {
        if (opts.requestPerm) {
          gyroEnabled = true;
          unlock(true, false);
        }
        return;
      }
      gyroEnabled = true;
      if (lastRawGravity) neutralGravity = normalizeVec3(lastRawGravity);
      listenOrient();
      updateGyroState("on");
    };

    const toggleGyro = () => {
      stage.wake();
      void audio.unlock();
      if (!sensorSupported) {
        setTiltNotice("Motion sensor isn’t available on this device.");
        return;
      }
      if (needsMotionPerm && !permGranted) {
        unlock(true, true);
        return;
      }
      setGyroEnabled(!gyroEnabled, { requestPerm: true });
    };

    const recenter = () => {
      stage.wake();
      void audio.unlock();
      home = currentHome();
      if (lastRawGravity) neutralGravity = normalizeVec3(lastRawGravity);
      gyro.target.yaw = 0;
      gyro.target.pitch = 0;
      gyro.target.roll = 0;
      userTurned = false;
      orbiting = false;
      homing = true;
      activePattern = "steady";
      presetZoomRatio = null;
      spin.vy = 0;
      spin.vp = 0;
      if (view) zoomTarget = view.fitDistance(home);
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setInfoOpen(false);
        setVoiceMenu(null);
        setVolPop(null);
        return;
      }
      const targetEl = event.target instanceof Element ? event.target : null;
      if (targetEl?.closest("input, textarea")) return;
      const downKey = event.type === "keydown";
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        if (!downKey) return;
        event.preventDefault();
        const next = scaleSpin(spin.vy, spin.vp, event.key === "ArrowRight" ? 1.01 : 0.99);
        spin.vy = next.vy;
        spin.vp = next.vp;
        userTurned = true;
        moved = true;
        markModified();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        if (!downKey) return;
        event.preventDefault();
        zoomTarget = null;
        view?.zoomBy(0.24);
        moved = true;
        markModified();
        return;
      }
      if (event.key === "-" || event.key === "_") {
        if (!downKey) return;
        event.preventDefault();
        zoomTarget = null;
        view?.zoomBy(-0.24);
        moved = true;
        markModified();
        return;
      }
      if (event.key === "0" && downKey) {
        event.preventDefault();
        recenter();
        return;
      }
      if ((event.key === "[" || event.key === "]") && downKey) {
        event.preventDefault();
        stepPreset(event.key === "]" ? 1 : -1);
        return;
      }
      if (event.key === "ArrowUp") keys.y = downKey ? 1 : keys.y > 0 ? 0 : keys.y;
      if (event.key === "ArrowDown") keys.y = downKey ? -1 : keys.y < 0 ? 0 : keys.y;
      if (downKey && (event.key === "Delete" || event.key === "Backspace")) {
        event.preventDefault();
        const index = slotRef.current;
        if (specsRef.current[index]) removeAt(index);
      }
    };

    const paintLights = (pcs: Set<number>) => {
      for (let k = 0; k < 12; k++) {
        const el = lightRefs.current[k];
        if (!el) continue;
        const pc = (2 + 7 * k) % 12;
        const on = pcs.has(pc);
        el.style.opacity = on ? "1" : "0.28";
        el.style.transform = on ? "scale(1.4)" : "scale(1)";
      }
    };

    const controls = bindControls(api, (id, value) => {
      if (id === "a4") applyA4Hz(value, false);
      if (id === "chord") applyMerge(clampMerge(value));
      if (id === "grid") applyDetail(value);
      if (id === "space") {
        const mode = SPATIAL_MODES[value];
        if (mode) window.__torus?.setSpatialMode?.(mode);
      }
      if (id === "lowGain" || id === "midGain" || id === "highGain") applyEq({ [id]: value }, false);
      if (id === "voice") {
        const instrument = INSTRUMENTS[value];
        if (!instrument) return;
        if (specsRef.current.length) {
          applySpecs(specsRef.current.map((spec, i) => i === slotRef.current ? { ...spec, instrument } : spec));
        } else {
          voicePickRef.current = instrument;
          setVoicePick(instrument);
        }
      }
    });

    // Slots survive roster compaction. Rendering a scheduled action updates
    // the visible controls without echoing that action back into REC or undo.
    let ids: number[] = [];
    let lastTake: TorusSnapshot | undefined;
    let following = false;
    let revision = -1;
    let lastMotion = 0;
    let moved = false;
    let loaded = false;
    const capture = (): TorusSnapshot => {
      const current = session.player;
      const fit = view?.fitDistance(orbit) ?? 12;
      const scene: TorusScene = {
        yaw: orbit.yaw, pitch: orbit.pitch, roll: orbit.roll, vy: spin.vy, vp: spin.vp,
        locked: spinLockRef.current, pattern: activePattern,
        gx: liveGravity.x, gy: liveGravity.y, gz: liveGravity.z,
        grid: detailRef.current, chord: mergeRef.current, space: spatialRef.current, a4: a4HzRef.current,
        zoom: (zoomTarget ?? view?.distance() ?? fit) / fit, muted: muteRef.current, ...eqRef.current,
      };
      const sequence = current?.active && !loaded ? current.snapshot() : null;
      const local = sequence ? [] : cavity?.locals() ?? [];
      return { action: "snapshot", scene, bodies: specsRef.current.map((spec, i) => {
        if (ids[i] == null) {
          let id = sequence ? current!.nextSlot(ids) : 0;
          while (ids.includes(id)) id++;
          ids[i] = id;
        }
        const uv = bodies[i] ?? topSpawnUv(orbit, i);
        const vel = sequence ? undefined : cavity?.velocity(i);
        const replay = sequence?.bodies.find(b => b.slot === ids[i]);
        const position = replay?.position ?? local[i];
        return { ...spec, slot: ids[i]!, ...(position && { position }), pinned: !!parked[i], u: uv.u, v: uv.v,
          vx: replay?.vx ?? vel?.x ?? 0, vy: replay?.vy ?? vel?.y ?? 0, vz: replay?.vz ?? vel?.z ?? 0 };
      }) };
    };
    session.capture = () => session.player?.active ? session.player.snapshot() : capture();

    const follow = (player: TorusPlayer) => {
      const s = player.scene;
      if (revision !== player.revision) {
        revision = player.revision;
        const selected = ids[slotRef.current];
        ids = player.bodies.map(b => b.slot);
        slotRef.current = Math.max(0, ids.indexOf(selected ?? -1));
        setSlot(slotRef.current);
        applySpecs(player.bodies.map(({ shape, instrument, scale, volume, on }) => ({ shape, instrument, scale, volume, on })));
        bodies.length = parked.length = stuckNotes.length = 0;
        for (const b of player.bodies) {
          bodies.push({ u: b.u, v: b.v, vu: 0, vv: 0 });
          parked.push(b.pinned ? cavityAnchor(b.u, b.v, shapeRadius(b.shape, b.scale)) : null);
          stuckNotes.push([]);
        }
        syncPinned();
        applyMerge(clampMerge(s.chord));
        applyDetail(s.grid);
        applyA4Hz(s.a4, false);
        applyEq(s, false);
        spinLockRef.current = s.locked;
        setSpinLocked(s.locked);
        activePattern = s.pattern;
        spatialRef.current = s.space;
        setSpatial(s.space);
        muteRef.current = s.muted;
        setMuted(s.muted);
        view?.setDistance(view.fitDistance(s) * s.zoom, true);
        zoomTarget = null;
        setAudioLocked(false);
        lastAudioLocked = false;
      }
      if (!orbiting && !homing) {
        spin.yaw = s.yaw;
        spin.pitch = s.pitch;
        spin.vy = s.vy;
        spin.vp = s.vp;
        userRoll = s.roll;
        orbit.yaw = s.yaw;
        orbit.pitch = s.pitch;
        orbit.roll = s.roll;
      }
      for (let i = 0; i < bodies.length; i++) {
        const b = player.bodies[i];
        if (b && i !== held) { bodies[i]!.u = b.u; bodies[i]!.v = b.v; }
      }
    };

    const frame = (now: number) => {
      if (disposed) return;
      const player = session.player?.active && !session.offline ? session.player : null;
      if (following && !player) {
        session.restore ??= session.saved ?? "";
        revision = -1;
        ids = [];
        muteRef.current = false;
        setMuted(false);
        cavity?.reset();
        stage.panic();
      }
      if (!following && player) {
        audio.sync([], [], []);
        setVoicePick(null);
        voicePickRef.current = null;
      }
      following = !!player;
      const restoring = session.restore !== undefined;
      if (session.restore !== undefined) {
        const state = readSetup(session.restore);
        session.restore = undefined;
        if (state) {
          setCustomPresets(state.presets);
          if (state.setup) {
            applyPreset(state.setup, { immediate: true, skipCount: true });
            slotRef.current = Math.max(0, Math.min(state.slot, bodies.length - 1));
            setSlot(slotRef.current);
          } else {
            while (bodies.length) removeAt(bodies.length - 1);
          }
          activePresetIdRef.current = state.active;
          setActivePresetId(state.active);
          dirty = false;
        }
      }
      const instrument = specsRef.current[slotRef.current]?.instrument ?? voicePickRef.current ?? "glass";
      const { lowGain, midGain, highGain } = eqRef.current;
      if (!player) controls({
        voice: INSTRUMENTS.indexOf(instrument), a4: a4HzRef.current,
        grid: detailRef.current, chord: mergeRef.current,
        space: SPATIAL_MODES.indexOf(spatialRef.current), lowGain, midGain, highGain,
      }, restoring);
      const sampling = (orbiting || (held !== null && dragLocal) || gyro.live || holdZoomDir !== 0) && now - lastMotion >= 80;
      if ((dirty || sampling) && !restoring && (session.recording || player)) {
        const before = lastTake ?? player?.snapshot();
        const after = capture();
        if (before) {
          const changes = loaded ? [after] : changesBetween(before, after, moved || (!!sampling && held === null));
          if (session.recording && changes.length) api.gesture({ before, changes });
          if (player) for (const change of changes) player.command(change);
        }
        lastMotion = now;
      }
      if (dirty && !player) {
        session.saved = saveSetup(snapshotSetup(), customPresetsRef.current, activePresetIdRef.current, slotRef.current);
        api.saveState(session.saved);
      }
      dirty = moved = loaded = false;
      if (player && held === null && !orbiting) follow(player);
      lastTake = player ? player.snapshot() : session.recording ? capture() : undefined;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      if (holdZoomDir !== 0 && view) {
        zoomTarget = null;
        view.zoomBy(holdZoomDir * dt * 1.45);
      } else if (zoomTarget !== null && view) {
        const cur = view.distance();
        const step = cur + (zoomTarget - cur) * (1 - Math.exp(-9.5 * dt));
        if (Math.abs(step - zoomTarget) < 0.03) {
          view.setDistance(zoomTarget, Math.abs(zoomTarget - view.fitDistance(home)) > 0.35);
          zoomTarget = null;
        } else {
          view.setDistance(step, true);
        }
      }

      let display: Vec3[] | null = null;
      const tiltEase = 1 - Math.exp(-7.5 * dt);
      const gravEase = 1 - Math.exp(-10 * dt);
      if (gyro.live && gyroEnabled) {
        gyroOff.yaw = wrapPi(gyroOff.yaw + angDiff(gyro.target.yaw, gyroOff.yaw) * tiltEase);
        gyroOff.pitch = wrapPi(gyroOff.pitch + angDiff(gyro.target.pitch, gyroOff.pitch) * tiltEase);
        gyroOff.roll = wrapPi(gyroOff.roll + angDiff(gyro.target.roll, gyroOff.roll) * tiltEase);
        const gx = liveGravity.x + (targetGravity.x - liveGravity.x) * gravEase;
        const gy = liveGravity.y + (targetGravity.y - liveGravity.y) * gravEase;
        const gz = liveGravity.z + (targetGravity.z - liveGravity.z) * gravEase;
        const gNorm = normalizeVec3({ x: gx, y: gy, z: gz });
        liveGravity.x = gNorm.x * GRAVITY_MAG;
        liveGravity.y = gNorm.y * GRAVITY_MAG;
        liveGravity.z = gNorm.z * GRAVITY_MAG;
      } else {
        gyroOff.yaw *= 1 - tiltEase;
        gyroOff.pitch *= 1 - tiltEase;
        gyroOff.roll *= 1 - tiltEase;
        liveGravity.x += (defaultDown.x - liveGravity.x) * gravEase;
        liveGravity.y += (defaultDown.y - liveGravity.y) * gravEase;
        liveGravity.z += (defaultDown.z - liveGravity.z) * gravEase;
      }

      if (orbiting) {
        spin.vy = 0;
        spin.vp = 0;
      } else if (homing) {
        const ease = 1 - Math.exp(-6.5 * dt);
        spin.yaw = wrapPi(spin.yaw + angDiff(home.yaw, spin.yaw) * ease);
        spin.pitch = wrapPi(spin.pitch + angDiff(home.pitch, spin.pitch) * ease);
        userRoll = wrapPi(userRoll + angDiff(home.roll, userRoll) * ease);
        spin.vy = 0;
        spin.vp = 0;
        const angleHome =
          Math.abs(angDiff(home.yaw, spin.yaw)) < 0.01 &&
          Math.abs(angDiff(home.pitch, spin.pitch)) < 0.01 &&
          Math.abs(angDiff(home.roll, userRoll)) < 0.01;
        if (angleHome) {
          spin.yaw = home.yaw;
          spin.pitch = home.pitch;
          userRoll = home.roll;
        }
        lift += (0 - lift) * ease;
        if (Math.abs(lift) < 0.01) lift = 0;
        view?.setLift(lift);
        if (angleHome && lift === 0) {
          moved = true;
          homing = false;
          if (bodies.length) markModified();
        }
      } else if (!player && spinLockRef.current && activePattern !== "steady") {
        patternElapsed += dt;
        const stepped = stepPatternPose(activePattern, patternBase, patternElapsed, dt, {
          yaw: spin.yaw,
          pitch: spin.pitch,
          vy: spin.vy,
          vp: spin.vp,
          roll: userRoll,
        });
        spin.yaw = stepped.yaw;
        spin.pitch = stepped.pitch;
        spin.vy = stepped.vy;
        spin.vp = stepped.vp;
        userRoll = stepped.roll;
      } else if (!player) {
        if (!spinLockRef.current && activePattern !== "steady") {
          activePattern = "steady";
        }
        const stepped = coastPose(spin, dt, spinLockRef.current);
        spin.yaw = stepped.yaw;
        spin.pitch = stepped.pitch;
        spin.vy = stepped.vy;
        spin.vp = stepped.vp;
      }
      showSpin();

      drive.screenX = clamp01(external.x + keys.x);
      drive.screenY = clamp01(external.y + keys.y);
      const specs = specsRef.current;
      while (bodies.length < specs.length) {
        bodies.push({
          ...topSpawnUv(orbit, bodies.length),
          vu: 0,
          vv: 0,
        });
      }
      while (bodies.length > specs.length) bodies.pop();
      while (parked.length < bodies.length) {
        parked.push(null);
        stuckNotes.push([]);
      }
      while (parked.length > bodies.length) {
        parked.pop();
        stuckNotes.pop();
      }
      const poses = bodies.map((body, i) =>
        cavityAnchor(body.u, body.v, shapeRadius(specs[i]?.shape ?? "sphere", specs[i]?.scale ?? 1)),
      );
      if (player) {
        display = player.positions.slice();
        if (held !== null && dragLocal) display[held] = dragLocal;
      } else if (cavity) {
        cavity.setPose(orbit, liveGravity);
        cavity.setGlass(detailRef.current);
        cavity.sync(specs, poses);
        if (held !== null && dragLocal) cavity.hold(held, dragLocal);
        else cavity.release();
        for (let i = 0; i < bodies.length; i++) {
          if (held === i && dragLocal) cavity.unpin(i);
          else if (parked[i]) cavity.pin(i, parked[i]!);
          else cavity.unpin(i);
        }
        if (Math.hypot(drive.screenX, drive.screenY) > 0.08) cavity.nudge(drive);
        cavity.step(dt, specs, held);
        display = cavity.locals();
        display.forEach((point, i) => {
          const body = bodies[i];
          if (!body) return;
          const uv = pointToTorus(point);
          body.u = uv.u;
          body.v = uv.v;
        });
      } else {
        display = poses;
      }

      syncPinned();
      view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
      view?.setDetail(detailRef.current);
      view?.setSlot(slotRef.current);
      view?.setHeld(held);

      const pcs = new Set<number>();
      const voiced: TriId[] = [];
      const labels: string[] = [];
      const shapeNotes: string[] = [];
      const grid = gridFromDetail(detailRef.current);
      notes.length = bodies.length;
      for (let i = 0; i < bodies.length; i++) {
        const body = bodies[i];
        const spec = specsRef.current[i];
        if (!body) continue;
        if (!spec?.on) {
          notes[i] = [];
          shapeNotes[i] = "";
          continue;
        }
        const hit = mergedNotes(body.u, body.v, mergeRef.current, grid);
        let midis = [...new Set(hit.midis)];
        const placing = held === i && dragLocal != null;
        if (placing) stuckNotes[i] = midis;
        else if (parked[i]) {
          if (!stuckNotes[i]?.length) stuckNotes[i] = midis;
          midis = stuckNotes[i]!;
        } else {
          stuckNotes[i] = [];
        }
        notes[i] = midis;
        voiced.push(...hit.tris);
        for (const midi of midis) {
          labels.push(midiLabel(midi));
          pcs.add(((midi % 12) + 12) % 12);
        }
        shapeNotes[i] = placing || parked[i] ? midis.map((midi) => midiLabel(midi)).join(" ") : "";
      }
      if (noteRef.current) noteRef.current.textContent = [...new Set(labels)].join("  ");
      view?.setShapeNotes(shapeNotes);
      const placed = view?.place(bodies, specsRef.current, 1, shelves, display) ?? [];
      if (visible) {
        view?.highlight(voiced);
        view?.render();
      }
      if (!player) {
        const effectiveMute = muteRef.current;
        audio.setMuted(effectiveMute);
        audio.setQuality(true);
        if (audio.getSpatialMode() !== spatialRef.current) {
          audio.setSpatialMode(spatialRef.current);
        }
        if (view) {
          audio.setListenerDistance(view.distance(), view.fitDistance(home));
        }
        audio.setLevels(specsRef.current.map((spec) => (spec.on ? spec.volume : 0)));
        audio.sync(
          notes,
          placed.map((p) => p.world),
          specsRef.current.map((spec) => spec.instrument),
        );

        const nextAudioLocked =
          specsRef.current.length > 0 &&
          !effectiveMute &&
          !audio.isRunning();
        if (nextAudioLocked !== lastAudioLocked) {
          lastAudioLocked = nextAudioLocked;
          setAudioLocked(nextAudioLocked);
        }

      }
      paintLights(pcs);

      // A hidden iframe's animation clock may stop. Keep the physics and
      // spatial voices running while the player edits another track.
      if (visible) raf = requestAnimationFrame(frame);
      else timer = window.setTimeout(() => frame(performance.now()), 1000 / 30);
    };

    const snapshotSetup = (): LiveSetupSnapshot | null => {
      const list = specsRef.current;
      const fit = view ? view.fitDistance(orbit) : 12;
      const dist = zoomTarget ?? view?.distance() ?? fit;
      if (!list.length) return null;
      return {
        detail: detailRef.current,
        merge: mergeRef.current,
        spinLocked: spinLockRef.current,
        gyro: gyroEnabled && gyroStateLocal === "on",
        pattern: activePattern,
        pose: {
          yaw: spin.yaw,
          pitch: spin.pitch,
          roll: userRoll,
          lift,
          vy: activePattern !== "steady" ? patternBase.vy : spin.vy,
          vp: activePattern !== "steady" ? patternBase.vp : spin.vp,
        },
        zoomRatio: fit > 0 ? dist / fit : 1,
        spatial: spatialRef.current,
        a4Hz: a4HzRef.current,
        eq: { ...eqRef.current },
        probes: list.map((spec, i) => ({
          shape: spec.shape,
          instrument: spec.instrument,
          scale: spec.scale,
          volume: spec.volume,
          on: spec.on,
          pinned: parked[i] !== null && parked[i] !== undefined,
          u: bodies[i]?.u ?? Math.PI / 2,
          v: bodies[i]?.v ?? Math.PI / 2,
        })),
      };
    };

    let dirty = false;
    const markModified = () => { dirty = true; };

    const applyA4Hz = (hz: number, mark = true) => {
      const clean = clampA4Hz(hz);
      a4HzRef.current = clean;
      audio.setA4Hz(clean);
      setA4Hz(clean);
      if (mark) markModified();
    };

    const applyEq = (patch: Partial<EqSettings>, mark = true) => {
      const next = clampEq({ ...eqRef.current, ...patch });
      eqRef.current = next;
      audio.setEq(next);
      setEq(next);
      if (mark) markModified();
    };

    const addLike = (index: number) => {
      unlock(true);
      const src = specsRef.current[index];
      if (!src || specsRef.current.length >= MAX_SHAPES) return;
      const parent = bodies[index];
      bodies.push({
        u: wrap((parent?.u ?? topSpawnUv(orbit, bodies.length).u) + 0.34),
        v: parent?.v ?? Math.PI / 2,
        vu: 0,
        vv: 0,
      });
      parked.push(null);
      stuckNotes.push([]);
      const next = [...specsRef.current, { ...src, on: true }];
      specsRef.current = next;
      slotRef.current = next.length - 1;
      setSlot(next.length - 1);
      setSpecs(next);
      syncPinned();
      markModified();
    };

    const addType = (shape: ShapeId) => {
      unlock(true);
      if (!isShape(shape) || specsRef.current.length >= MAX_SHAPES) return;
      const spawn = topSpawnUv(orbit, specsRef.current.length);
      bodies.push({
        u: spawn.u,
        v: spawn.v,
        vu: 0,
        vv: 0,
      });
      parked.push(null);
      stuckNotes.push([]);
      const instrument = voicePickRef.current ?? instrumentFor(shape);
      voicePickRef.current = null;
      setVoicePick(null);
      const next = [
        ...specsRef.current,
        { shape, scale: 1, on: true, volume: 0.8, instrument },
      ];
      specsRef.current = next;
      slotRef.current = next.length - 1;
      setSlot(next.length - 1);
      setSpecs(next);
      syncPinned();
      markModified();
    };

    const unpinAt = (index: number) => {
      if (index < 0 || index >= parked.length) return;
      parked[index] = null;
      stuckNotes[index] = [];
      cavity?.unpin(index);
      syncPinned();
      markModified();
    };

    const removeAt = (index: number) => {
      if (index < 0 || index >= bodies.length) return;
      ids.splice(index, 1);
      cavity?.forget(index);
      bodies.splice(index, 1);
      parked.splice(index, 1);
      stuckNotes.splice(index, 1);
      const next = specsRef.current.filter((_, i) => i !== index);
      specsRef.current = next;
      if (slotRef.current >= next.length) {
        slotRef.current = Math.max(0, next.length - 1);
        setSlot(slotRef.current);
      } else if (slotRef.current > index) {
        slotRef.current -= 1;
        setSlot(slotRef.current);
      }
      setSpecs(next);
      syncPinned();
      markModified();
    };

    const readViewport = () => ({
      coarse: window.matchMedia("(pointer: coarse)").matches,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      width: window.innerWidth,
      height: window.innerHeight,
    });

    const applyPreset = (
      presetOrId: string | TorusPreset,
      opts: { immediate?: boolean; skipCount?: boolean } = {},
    ) => {
      const preset =
        typeof presetOrId === "string"
          ? findPreset(presetOrId) ?? customPresetsRef.current.find((p) => p.id === presetOrId)
          : presetOrId;
      if (!preset) return;
      if (!opts.immediate) unlock(false);
      setGyroEnabled(preset.gyro === true, {
        requestPerm: !opts.immediate && preset.gyro === true,
        handheldOnly: true,
      });
      setInfoOpen(false);
      setSaveOpen(false);
      setVoiceMenu(null);
      setVolPop(null);
      setVoicePick(null);
      voicePickRef.current = null;
      const builtin = isBuiltinPresetId(preset.id);
      activePresetIdRef.current = preset.id;
      setActivePresetId(preset.id);
      if (builtin && !opts.skipCount) {
        setPresetCounts((prev) => ({ ...prev, [preset.id]: (prev[preset.id] ?? 0) + 1 }));
      }

      const install = () => {
        if (disposed) return;
        const resolved = resolvePresetProbes(preset);
        ids = resolved.map((_, i) => i);
        loaded = !opts.immediate;
        cavity?.reset();
        bodies.length = 0;
        parked.length = 0;
        stuckNotes.length = 0;
        const nextSpecs: ProbeSpec[] = [];
        for (const item of resolved) {
          bodies.push({ u: item.u, v: item.v, vu: 0, vv: 0 });
          parked.push(item.pinned ? { ...item.local } : null);
          stuckNotes.push([]);
          nextSpecs.push(item.spec);
        }
        const detailNext = clampDetail(preset.detail);
        const mergeNext = clampMerge(preset.merge);
        applyDetail(detailNext);
        applyMerge(mergeNext);
        applySpecs(nextSpecs);
        slotRef.current = 0;
        setSlot(0);
        held = null;
        extracting = false;
        dragLocal = null;
        orbiting = false;
        homing = false;
        userTurned = true;

        spin.yaw = wrapPi(preset.pose.yaw);
        spin.pitch = wrapPi(preset.pose.pitch);
        spin.vy = preset.pose.vy;
        spin.vp = preset.pose.vp;
        userRoll = wrapPi(preset.pose.roll);
        lift = preset.pose.lift;
        view?.setLift(lift);

        spinLockRef.current = preset.spinLocked;
        setSpinLocked(preset.spinLocked);
        activePattern = preset.spinLocked ? preset.pattern : "steady";
        patternBase = {
          vy: preset.pose.vy,
          vp: preset.pose.vp,
          roll: userRoll,
        };
        patternElapsed = 0;
        if (!preset.gyro) setGyroEnabled(false);
        showSpin();
        view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
        view?.setDetail(detailNext);

        if (cavity) {
          cavity.setPose(orbit, liveGravity);
          cavity.setGlass(detailNext);
          cavity.sync(
            nextSpecs,
            resolved.map((item) => item.local),
          );
          for (let i = 0; i < resolved.length; i++) {
            if (parked[i]) cavity.pin(i, parked[i]!);
            else if (resolved[i]?.kick) cavity.setVelocity(i, resolved[i]!.kick!);
          }
        }
        syncPinned();

        applyA4Hz(preset.a4Hz ?? DEFAULT_A4_HZ, false);
        applyEq(preset.eq ?? DEFAULT_EQ, false);

        const compactNow = isCompactSpeakerDevice(readViewport());
        if (!compactNow || spatialRef.current !== "off") {
          spatialRef.current = preset.spatial;
          audio.setSpatialMode(preset.spatial);
          setSpatial(preset.spatial);
        }

        presetZoomRatio = preset.zoomRatio;
        if (view) {
          const targetFit = view.fitDistance(orbit);
          const dist = Math.min(
            view.farDistance(),
            Math.max(view.nearDistance() + 0.4, targetFit * preset.zoomRatio),
          );
          if (opts.immediate) {
            zoomTarget = null;
            view.setDistance(dist, Math.abs(preset.zoomRatio - 1) > 0.04);
          } else {
            zoomTarget = dist;
          }
        }
      };

      if (opts.immediate) install();
      else audio.fadeForPreset(() => { install(); markModified(); }, { outSec: 0.22, inSec: 0.85 });
    };

    const stepPreset = (dir: -1 | 1) => {
      const curIdx = activePresetIdRef.current
        ? PRESETS.findIndex((p) => p.id === activePresetIdRef.current)
        : -1;
      const nextIdx =
        curIdx < 0
          ? dir > 0
            ? 0
            : PRESETS.length - 1
          : (curIdx + dir + PRESETS.length) % PRESETS.length;
      const target = PRESETS[nextIdx];
      if (target) applyPreset(target);
    };

    window.__torus = {
      ready: false,
      setDrive: (x, y) => {
        external.x = clamp01(x);
        external.y = clamp01(y);
      },
      getBodies: () => bodies.map((b) => ({ ...b })),
      getNotes: () => notes.map((n) => [...n]),
      getMerge: () => mergeRef.current,
      setMerge: (n) => {
        applyMerge(clampMerge(n));
        markModified();
      },
      selectShape: (index, shape) => {
        if (!isShape(shape) || index < 0 || index >= specsRef.current.length) return;
        const next = specsRef.current.map((spec, i) => (i === index ? { ...spec, shape } : spec));
        applySpecs(next);
        markModified();
      },
      setScale: (index, scale) => {
        if (index < 0 || index >= specsRef.current.length) return;
        const next = specsRef.current.map((spec, i) =>
          i === index ? { ...spec, scale: clampScale(scale) } : spec,
        );
        applySpecs(next);
        markModified();
      },
      addType,
      addLike,
      removeAt,
      unpinAt,
      setInstrument: (index, instrument) => {
        if (!isInstrument(instrument) || index < 0 || index >= specsRef.current.length) return;
        const next = specsRef.current.map((spec, i) => (i === index ? { ...spec, instrument } : spec));
        applySpecs(next);
        markModified();
      },
      insert: () => {},
      lift: () => {},
      openInfo: () => setInfoOpen(true),
      getPose: () => ({ yaw: orbit.yaw, pitch: orbit.pitch }),
      getSpin: () => ({ yaw: spin.yaw, pitch: spin.pitch, vy: spin.vy, vp: spin.vp }),
      getGravity: () => ({ ...liveGravity }),
      getGyroState: () => gyroStateLocal,
      setTilt: (yaw, pitch, roll = gyroOff.roll) => {
        gyroOff.yaw = yaw;
        gyroOff.pitch = pitch;
        gyroOff.roll = roll;
        showSpin();
        view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
      },
      applyOrient: (beta, gamma, angle) => {
        takeOrient(beta, gamma, angle, true);
      },
      recenter,
      fitView: () => {
        zoomTarget = null;
        presetZoomRatio = null;
        view?.fitView(currentHome());
      },
      zoomBy: (delta) => {
        zoomTarget = null;
        presetZoomRatio = null;
        view?.zoomBy(delta);
        moved = true;
        markModified();
      },
      shellAt: (x, y) => view?.shellLocal(x, y) != null,
      getZoom: () => view?.distance() ?? 0,
      getFitZoom: () => view?.fitDistance(currentHome()) ?? 0,
      getBounds: () => view?.screenBounds() ?? null,
      getPan: () => lift,
      getRoll: () => orbit.roll,
      getShelves: () => shelves.map((spot) => ({ x: spot.x, y: spot.y })),
      probeScreen: () => view?.probeScreen() ?? [],
      containment: () => view?.containment() ?? [],
      toggleGyro,
      previewVoice: (instrument) => {
        if (muteRef.current) return;
        if (audio.isRunning()) {
          audio.preview(instrument);
          return;
        }
        void audio.unlock().then(() => {
          if (!disposed && !muteRef.current && audio.isRunning()) {
            audio.preview(instrument);
          }
        });
      },
      setSpatialMode: (mode) => {
        if (!isSpatialMode(mode)) return;
        spatialRef.current = mode;
        audio.setSpatialMode(mode);
        setSpatial(mode);
      },
      getSpatialMode: () => audio.getSpatialMode(),
      setHoldZoom: (dir) => {
        if (dir !== 0) presetZoomRatio = null;
        if (holdZoomDir !== 0 && dir === 0) { moved = true; markModified(); }
        holdZoomDir = dir;
      },
      applyPreset: (presetOrId) => applyPreset(presetOrId),
      stepPreset,
      snapshotSetup,
      getPattern: () => activePattern,
      getSceneGain: () => audio.getSceneGain(),
      getA4Hz: () => audio.getA4Hz(),
      setA4Hz: (hz) => applyA4Hz(hz, true),
      getEq: () => audio.getEq(),
      setEq: (patch) => applyEq(patch, true),
      getSpectrum: (out) => audio.getSpectrum(out),
      getSampleRate: () => audio.sampleRate || 48000,
      markModified,
    };

    const boot = async () => {
      const [{ TorusView }, cavityMod] = await Promise.all([import("./view"), import("./cavity")]);
      if (disposed || !canvas) return;
      try {
        view = new TorusView(canvas);
        view.setFullBleed(isMobileLandscapePlay(readViewport()));
        view.setPose(orbit.yaw, orbit.pitch, orbit.roll);
        view.resize();
      } catch {
        view = null;
      }
      try {
        cavity = await cavityMod.CavityWorld.create();
        cavity.setPose(orbit, liveGravity);
      } catch {
        cavity = null;
      }
      if (window.__torus) window.__torus.ready = true;
      setBooted(true);
      raf = requestAnimationFrame(frame);
    };
    void boot();

    const onResize = () => {
      home = currentHome();
      const nowPortrait = orientationMode(window.innerWidth, window.innerHeight) === "portrait";
      const fullBleed = isMobileLandscapePlay(readViewport());
      view?.setFullBleed(fullBleed);
      view?.resize();
      if (nowPortrait !== lastPortrait) {
        lastPortrait = nowPortrait;
        if (lastRawGravity) neutralGravity = normalizeVec3(lastRawGravity);
        const hasSetup =
          activePattern !== "steady" ||
          Math.hypot(spin.vy, spin.vp) > 0.02 ||
          specsRef.current.length > 0;
        if (!userTurned && !orbiting && !hasSetup) homing = true;
        if (presetZoomRatio !== null && view) {
          const baseFit = view.fitDistance(hasSetup ? orbit : home);
          zoomTarget = Math.min(
            view.farDistance(),
            Math.max(view.nearDistance() + 0.4, baseFit * presetZoomRatio),
          );
        }
      }
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(canvas);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);

    const root = canvas.parentElement;
    const hands = new HandRig();
    let holdTimer: number | null = null;
    const holdAt = { x: 0, y: 0, t: 0 };
    let lastTap = { x: 0, y: 0, t: 0 };
    let movedDrag = false;
    const clearHold = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    };
    let grabLocal: Vec3 | null = null;

    const beginOrbit = () => {
      if (orbiting) return;
      orbiting = true;
      homing = false;
      activePattern = "steady";
      heldSpin.vy = spin.vy;
      heldSpin.vp = spin.vp;
      spin.vy = 0;
      spin.vp = 0;
      flickTrail.length = 0;
      document.body.style.cursor = "grabbing";
    };

    const applyDrag = (dx: number, dy: number, recordFlick = true) => {
      if (dx === 0 && dy === 0) return;
      const aligned = screenDragInRoll(dx, dy, orbit.roll);
      const next = tumble(spin.yaw, spin.pitch, aligned.dx, aligned.dy);
      spin.yaw = next.yaw;
      spin.pitch = next.pitch;
      spin.vy = 0;
      spin.vp = 0;
      userTurned = true;
      if (recordFlick) {
        const now = performance.now();
        flickTrail.push({ t: now, dx: aligned.dx, dy: aligned.dy });
        const cutoff = now - 100;
        while (flickTrail.length && (flickTrail[0]?.t ?? 0) < cutoff) flickTrail.shift();
      }
      homing = false;
      showSpin();
      view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
    };

    const followRim = (x: number, y: number, stepDx: number, stepDy: number) => {
      if (!view || !grabLocal) return false;
      const next = view.pullTo(grabLocal, x, y);
      const nextSpinYaw = wrapPi(next.yaw - gyroOff.yaw);
      const nextSpinPitch = wrapPi(next.pitch - gyroOff.pitch);
      const dyaw = wrapPi(nextSpinYaw - spin.yaw);
      const dpitch = wrapPi(nextSpinPitch - spin.pitch);
      const movePx = Math.hypot(stepDx, stepDy);
      if (movePx > 2.5 && Math.hypot(dyaw, dpitch) < movePx * TUMBLE * 0.16) {
        grabLocal = null;
        return false;
      }
      spin.yaw = nextSpinYaw;
      spin.pitch = nextSpinPitch;
      spin.vy = 0;
      spin.vp = 0;
      userTurned = true;
      if (dyaw !== 0 || dpitch !== 0) {
        const now = performance.now();
        flickTrail.push({ t: now, dx: dyaw / TUMBLE, dy: dpitch / TUMBLE });
        const cutoff = now - 100;
        while (flickTrail.length && (flickTrail[0]?.t ?? 0) < cutoff) flickTrail.shift();
      }
      homing = false;
      showSpin();
      view.setPose(orbit.yaw, orbit.pitch, orbit.roll);
      return true;
    };

    const releaseSpin = () => {
      let dx = 0;
      let dy = 0;
      for (const sample of flickTrail) {
        dx += sample.dx;
        dy += sample.dy;
      }
      const first = flickTrail[0];
      const lastEv = flickTrail[flickTrail.length - 1];
      const dt = first && lastEv ? Math.max(0.016, (lastEv.t - first.t) / 1000) : 0.016;
      const flick = flickVelocity(dx, dy, dt);
      const blended = blendSpin(heldSpin, flick, Math.hypot(dx, dy) < 8);
      spin.vy = blended.vy;
      spin.vp = blended.vp;
      flickTrail.length = 0;
      showSpin();
    };

    const endOrbit = (coast = true) => {
      if (!orbiting) return;
      orbiting = false;
      grabLocal = null;
      document.body.style.cursor = "";
      if (coast) {
        releaseSpin();
        moved = true;
        markModified();
      } else {
        flickTrail.length = 0;
        spin.vy = heldSpin.vy;
        spin.vp = heldSpin.vp;
      }
    };

    const down = (event: PointerEvent) => {
      const targetEl = event.target as HTMLElement | null;
      if (!targetEl?.closest("[role='menu']")) setVoiceMenu(null);
      if (!targetEl?.closest("[data-vol], [data-vol-hold]")) setVolPop(null);
      if (
        targetEl?.closest("button, a, input, textarea, aside, [role='dialog'], [role='menu'], [data-dock], [data-vol]")
      ) {
        return;
      }
      unlock(false);
      const phase = hands.down(event.pointerId, event.clientX, event.clientY);
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        /* synthetic events have nothing to capture */
      }
      if (phase === "two") {
        clearHold();
        held = null;
        extracting = false;
        dragLocal = null;
        grabLocal = null;
        zoomTarget = null;
        cavity?.release();
        beginOrbit();
        return;
      }
      holdAt.x = event.clientX;
      holdAt.y = event.clientY;
      holdAt.t = performance.now();
      movedDrag = false;
      const plus = view?.pickPlus(event.clientX, event.clientY) ?? null;
      if (plus !== null) {
        addLike(plus);
        held = null;
        extracting = false;
        dragLocal = null;
        return;
      }
      const hit = view?.pick(event.clientX, event.clientY) ?? null;
      held = hit;
      extracting = false;
      dragLocal = null;
      if (hit !== null) {
        if (slotRef.current !== hit) markModified();
        slotRef.current = hit;
        setSlot(hit);
        clearHold();
        if (!chromeHiddenRef.current) {
          const index = hit;
          holdTimer = window.setTimeout(() => {
            holdTimer = null;
            if (chromeHiddenRef.current) return;
            const menuWidth = parked[index] ? 296 : 256;
            const x = Math.min(window.innerWidth - menuWidth, Math.max(12, holdAt.x - menuWidth / 2));
            const y = Math.min(window.innerHeight - 96, Math.max(64, holdAt.y - 68));
            const open = () => setVoiceMenu({ index, x, y });
            try {
              flushSync(open);
            } catch {
              open();
            }
            held = null;
            extracting = false;
            dragLocal = null;
            cavity?.release();
          }, 420);
        }
        return;
      }
      const skin = view?.shellLocal(event.clientX, event.clientY) ?? null;
      grabLocal = skin;
      beginOrbit();
    };

    const move = (event: PointerEvent) => {
      const step = hands.move(event.pointerId, event.clientX, event.clientY);
      if (step.kind === "two") {
        clearHold();
        grabLocal = null;
        movedDrag = true;
        if (!orbiting) beginOrbit();
        applyDrag(step.dx, 0, false);
        lift = liftFromDrag(lift, step.dy);
        userTurned = true;
        view?.setLift(lift);
        if (step.zoom) {
          zoomTarget = null;
          presetZoomRatio = null;
          view?.zoomBy(step.zoom * 1.15);
        }
        if (step.twist) {
          userRoll = rollFromTwist(userRoll, step.twist);
          userTurned = true;
          showSpin();
          view?.setPose(orbit.yaw, orbit.pitch, orbit.roll);
        }
        return;
      }
      if (step.kind !== "one") return;
      const distMoved = Math.hypot(event.clientX - holdAt.x, event.clientY - holdAt.y);
      if (distMoved > 8) {
        movedDrag = true;
        clearHold();
      }
      if (held !== null) {
        const body = bodies[held];
        const spec = specsRef.current[held];
        if (!body || !spec) return;
        if (distMoved <= 8) return;
        if (parked[held]) {
          parked[held] = null;
          stuckNotes[held] = [];
          cavity?.unpin(held);
        }
        const under = document.elementFromPoint(event.clientX, event.clientY);
        const overMenu = under instanceof Element && !!under.closest("[data-dock], [data-testid=add-tray]");
        const outside = overMenu || (view?.pastTheRing(event.clientX, event.clientY) ?? false);
        const hitUv = outside ? null : (view?.surfaceAt(event.clientX, event.clientY) ?? null);
        if (hitUv) {
          extracting = false;
          body.u = hitUv.u;
          body.v = hitUv.v;
          body.vu = 0;
          body.vv = 0;
          dragLocal = cavityAnchor(body.u, body.v, shapeRadius(spec.shape, spec.scale));
          parked[held] = { x: dragLocal.x, y: dragLocal.y, z: dragLocal.z };
          cavity?.hold(held, dragLocal);
        } else if (outside) {
          extracting = true;
          dragLocal = null;
          parked[held] = null;
        }
        return;
      }
      if (!orbiting) return;
      if (grabLocal && followRim(event.clientX, event.clientY, step.dx, step.dy)) return;
      applyDrag(step.dx, step.dy, true);
    };

    const up = (event: PointerEvent) => {
      clearHold();
      const phase = hands.up(event.pointerId);
      if (phase === "end-two") {
        held = null;
        extracting = false;
        dragLocal = null;
        cavity?.release();
        endOrbit(false);
        markModified();
        moved = true;
        return;
      }
      if (phase !== "end-one") return;
      const now = performance.now();
      const isTap = !movedDrag && now - holdAt.t < 380;
      if (extracting && held !== null) {
        removeAt(held);
      } else if (held !== null && dragLocal) {
        parked[held] = { x: dragLocal.x, y: dragLocal.y, z: dragLocal.z };
        syncPinned();
        markModified();
      } else if (held !== null && isTap && parked[held]) {
        unpinAt(held);
      } else if (held === null && isTap && view) {
        if (now - lastTap.t < 290 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 28) {
          const fit = view.fitDistance(home);
          presetZoomRatio = null;
          zoomTarget = view.distance() < fit * 0.72 ? fit : Math.max(view.nearDistance() + 1.6, fit * 0.42);
          moved = true;
          markModified();
          lastTap = { x: 0, y: 0, t: 0 };
        } else {
          lastTap = { x: event.clientX, y: event.clientY, t: now };
        }
      }
      held = null;
      extracting = false;
      dragLocal = null;
      cavity?.release();
      endOrbit(!isTap);
    };

    const resetPointers = () => {
      hands.reset();
      clearHold();
      holdZoomDir = 0;
      held = null;
      extracting = false;
      dragLocal = null;
      cavity?.release();
      endOrbit(false);
    };

    const onVisibility = () => {
      if (document.hidden) resetPointers();
    };

    const wheel = (event: WheelEvent) => {
      const targetEl = event.target instanceof Element ? event.target : null;
      const hold = targetEl?.closest("[data-vol-hold]");
      if (hold) {
        event.preventDefault();
        const index = Number(hold.getAttribute("data-vol-hold"));
        if (!Number.isFinite(index)) return;
        const dir = event.deltaY > 0 ? -0.05 : 0.05;
        setSpecs((prev) => {
          const next = prev.map((spec, i) =>
            i === index ? { ...spec, volume: clampVolume(spec.volume + dir) } : spec,
          );
          specsRef.current = next;
          return next;
        });
        markModified();
        openVolAt(index, hold.getBoundingClientRect());
        return;
      }
      if (targetEl?.closest("input, textarea, [data-vol], [role='dialog']")) return;
      event.preventDefault();
      let dy = event.deltaY;
      if (event.deltaMode === 1) dy *= 40;
      else if (event.deltaMode === 2) dy *= window.innerHeight || 800;
      zoomTarget = null;
      presetZoomRatio = null;
      view?.zoomBy(-dy * 0.00125);
      moved = true;
      markModified();
    };

    const eatEvent = (event: Event) => event.preventDefault();
    const wakeAudio = () => {
      stage.wake();
      void audio.unlock().then(() => {
        if (!disposed && audio.isRunning() && lastAudioLocked) {
          lastAudioLocked = false;
          setAudioLocked(false);
        }
      });
    };

    root?.addEventListener("pointerdown", down);
    root?.addEventListener("gesturestart", eatEvent, { passive: false } as AddEventListenerOptions);
    root?.addEventListener("gesturechange", eatEvent, { passive: false } as AddEventListenerOptions);
    root?.addEventListener("gestureend", eatEvent, { passive: false } as AddEventListenerOptions);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", resetPointers);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("click", wakeAudio, true);
    canvas.addEventListener("contextmenu", eatEvent);
    window.addEventListener("wheel", wheel, { passive: false });

    return () => {
      disposed = true;
      session.capture = undefined;
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      visibility.disconnect();
      observer.disconnect();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      stopOrient();
      root?.removeEventListener("pointerdown", down);
      root?.removeEventListener("gesturestart", eatEvent);
      root?.removeEventListener("gesturechange", eatEvent);
      root?.removeEventListener("gestureend", eatEvent);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", resetPointers);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("click", wakeAudio, true);
      window.removeEventListener("wheel", wheel);
      canvas.removeEventListener("contextmenu", eatEvent);
      clearHold();
      document.body.style.cursor = "";
      view?.dispose();
      cavity?.dispose();
      audio.dispose();
      delete window.__torus;
    };
  }, []);

  const onShape = (index: number) => {
    unlockRef.current(false);
    if (volHold.current) {
      volHold.current = false;
      return;
    }
    const already = slot === index;
    setVoicePick(null);
    voicePickRef.current = null;
    slotRef.current = index;
    setSlot(index);
    window.__torus?.markModified?.();
    if (!already) return;
    setSpecs((prev) => {
      const next = prev.map((spec, i) => (i === index ? { ...spec, on: !spec.on } : spec));
      specsRef.current = next;
      return next;
    });
  };

  useEffect(() => {
    if (specs.length === 0) return;
    const strip = document.querySelector('[data-testid="voice-strip"]');
    const active = strip?.querySelector('[data-voice-active="true"]');
    if (!(strip instanceof HTMLElement) || !(active instanceof HTMLElement)) return;
    const maxScroll = strip.scrollWidth - strip.clientWidth;
    if (maxScroll <= 4) return;
    const stripRect = strip.getBoundingClientRect();
    const btnRect = active.getBoundingClientRect();
    const leftInStrip = btnRect.left - stripRect.left + strip.scrollLeft;
    const rightInStrip = leftInStrip + btnRect.width;
    let nextLeft: number;
    if (leftInStrip < 72) nextLeft = 0;
    else if (strip.scrollWidth - rightInStrip < 72) nextLeft = maxScroll;
    else nextLeft = Math.max(0, Math.min(maxScroll, leftInStrip - (strip.clientWidth - btnRect.width) / 2));
    strip.scrollTo({ left: nextLeft, behavior: "smooth" });
  }, [slot, specs.length]);

  const setVolume = (index: number, volume: number) => {
    setSpecs((prev) => {
      const next = prev.map((spec, i) =>
        i === index ? { ...spec, volume: clampVolume(volume) } : spec,
      );
      specsRef.current = next;
      return next;
    });
    window.__torus?.markModified?.();
  };

  const setVoice = (instrument: InstrumentId) => {
    unlockRef.current(false);
    if (volHold.current) {
      volHold.current = false;
      return;
    }
    if (specsRef.current.length === 0) {
      setVoicePick(instrument);
      voicePickRef.current = instrument;
      window.__torus?.previewVoice?.(instrument);
      return;
    }
    setVoicePick(null);
    voicePickRef.current = null;
    const targetIndex = slotRef.current;
    setSpecs((prev) => {
      const next = prev.map((spec, i) => (i === targetIndex ? { ...spec, instrument, on: true } : spec));
      specsRef.current = next;
      return next;
    });
    window.__torus?.markModified?.();
  };

  const armVol = (index: number) => (event: { currentTarget: HTMLElement }) => {
    if (!specsRef.current[index]) return;
    const el = event.currentTarget;
    if (volTimer.current) window.clearTimeout(volTimer.current);
    volHold.current = false;
    volTimer.current = window.setTimeout(() => {
      volTimer.current = null;
      volHold.current = true;
      openVolAt(index, el.getBoundingClientRect());
    }, 320);
  };

  const clearVolArm = () => {
    if (volTimer.current) {
      window.clearTimeout(volTimer.current);
      volTimer.current = null;
    }
  };

  const beginMenuDrag = (index: number) => (event: React.PointerEvent<HTMLButtonElement>) => {
    armVol(index)(event);
    menuDrag.current = { index, x: event.clientX, y: event.clientY, pulled: false };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };

  const moveMenuDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = menuDrag.current;
    if (!drag || drag.pulled) return;
    if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 28) return;
    drag.pulled = true;
    clearVolArm();
    setVolPop(null);
    volHold.current = true;
  };

  const endMenuDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = menuDrag.current;
    menuDrag.current = null;
    clearVolArm();
    if (!drag?.pulled) return;
    volHold.current = true;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const homeEl = hit instanceof Element && hit.closest("[data-shape-row], [data-vol], [data-vol-hold]");
    if (!homeEl) window.__torus?.removeAt(drag.index);
  };

  const toggleMute = () => {
    unlockRef.current(false);
    muteRef.current = !muteRef.current;
    setMuted(muteRef.current);
    window.__torus?.markModified?.();
  };

  const toggleLock = () => {
    unlockRef.current(false);
    spinLockRef.current = !spinLockRef.current;
    setSpinLocked(spinLockRef.current);
    window.__torus?.markModified?.();
  };

  const toggleFullscreen = () => {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitCurrentFullScreenElement?: Element | null;
      webkitExitFullscreen?: () => void;
    };
    if (fullscreenActive(doc)) {
      if (document.exitFullscreen) void document.exitFullscreen().catch(() => undefined);
      else doc.webkitExitFullscreen?.();
      return;
    }
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    if (el.requestFullscreen) void el.requestFullscreen({ navigationUI: "hide" }).catch(() => undefined);
    else el.webkitRequestFullscreen?.();
  };

  const holdZoomProps = (dir: -1 | 1) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      window.__torus?.zoomBy(dir * 0.24);
      window.__torus?.setHoldZoom?.(dir);
    },
    onPointerUp: () => window.__torus?.setHoldZoom?.(0),
    onPointerCancel: () => window.__torus?.setHoldZoom?.(0),
    onLostPointerCapture: () => window.__torus?.setHoldZoom?.(0),
    onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        window.__torus?.zoomBy(dir * 0.28);
      }
    },
  });

  const renderTiltButton = () => {
    const text =
      gyroState === "on"
        ? "Tilt on"
        : gyroState === "denied"
          ? "No tilt"
          : "Tilt off";
    const aria =
      gyroState === "prompt"
        ? "Tilt off — tap to enable tilt gyroscope"
        : gyroState === "on"
          ? "Tilt on — tap to turn off"
          : gyroState === "denied"
            ? "Motion access blocked in browser settings"
            : gyroState === "unavailable"
              ? "Tilt off — motion sensor unavailable on this device"
              : "Tilt off — tap to turn on";
    return (
      <button
        type="button"
        data-testid="gyro-toggle"
        aria-pressed={gyroState === "on"}
        aria-label={aria}
        onClick={() => window.__torus?.toggleGyro?.()}
        className={`sub-pill tilt-pill is-${gyroState}`}
      >
        <TiltIcon />
        <span>{text}</span>
      </button>
    );
  };

  const selectSpatial = (next: SpatialMode) => {
    unlockRef.current(false);
    spatialSavedRef.current = true;
    spatialRef.current = next;
    setSpatial(next);
    window.__torus?.setSpatialMode?.(next);
    window.__torus?.markModified?.();
  };

  const cycleSpatial = () => {
    const idx = SPATIAL_MODES.indexOf(spatialRef.current);
    selectSpatial(SPATIAL_MODES[(idx + 1) % SPATIAL_MODES.length] ?? "wide");
  };

  const renderSpatialButton = () => {
    if (compactSpeaker) return null;
    const label = spatial === "inside" ? "3D Inside" : spatial === "wide" ? "3D Wide" : "3D Off";
    const title =
      spatial === "inside"
        ? "3D Inside — 360° HRTF surround centered inside the ring (best on headphones). Click to turn off."
        : spatial === "wide"
          ? "3D Wide — wide HRTF stage tied to zoom with glass-hall reverb. Click for 360° Inside."
          : "3D Off — dry centered stereo. Click for 3D Wide spatial audio.";
    return (
      <button
        type="button"
        data-testid="spatial-toggle"
        data-mode={spatial}
        aria-label={title}
        title={title}
        aria-pressed={spatial !== "off"}
        onClick={cycleSpatial}
        className={`sub-pill spatial-pill is-${spatial}`}
      >
        <SpatialIcon mode={spatial} />
        <span>{label}</span>
      </button>
    );
  };

  const renderTopChrome = () => (
    <header data-dock aria-hidden={chromeHidden || undefined} className="chrome-header">
      <div className="chrome-bar" data-testid="top-bar">
        <div className="chrome-left">
          <NeonKey id="info" label="About & controls" hue="violet" extraClass="top-btn" onClick={() => setInfoOpen(true)}>
            <Xero name="information" />
          </NeonKey>
        </div>

        <div className="chrome-center">
        </div>

        <div className="chrome-right">
          <button
            type="button"
            data-testid="spin-lock"
            aria-pressed={spinLocked}
            aria-label={spinLocked ? "Unlock the spin" : "Lock the spin"}
            title={spinLocked ? "Unlock spin" : "Lock current spin"}
            onClick={toggleLock}
            className={"spin-lock" + (spinLocked ? " is-on" : "")}
          >
            {spinLocked ? <Xero name="locked" /> : <Xero name="unlocked" />}
          </button>
          <button
            type="button"
            data-testid="mute"
            aria-pressed={muted}
            aria-label={muted ? "Sound off — tap to unmute" : "Sound on — tap to mute"}
            title={muted ? "Unmute" : "Mute"}
            onClick={toggleMute}
            className={"spin-lock is-sound" + (muted ? " is-on" : "")}
          >
            {muted ? <Xero name="muted-speaker" /> : <Xero name="speaker-high-volume" />}
          </button>
          {canFs ? (
            <button
              type="button"
              data-testid="fullscreen-toggle"
              aria-pressed={fsOn}
              aria-label={fsOn ? "Exit fullscreen" : "Enter fullscreen"}
              title={fsOn ? "Exit fullscreen" : "Fullscreen"}
              onClick={toggleFullscreen}
              className="spin-lock is-subtle hidden md:flex"
            >
              <FullscreenIcon active={fsOn} />
            </button>
          ) : null}
        </div>
      </div>

      <div className="chrome-sub-row" data-testid="top-sub-bar">
        <button
          type="button"
          data-testid="recenter"
          aria-label="Fit ring and recenter tilt"
          title="Recenter & recalibrate tilt (0)"
          onClick={() => window.__torus?.recenter()}
          className="sub-pill recenter-pill"
        >
          <RecenterIcon />
          <span>Recenter</span>
        </button>
        {renderTiltButton()}
        {renderSpatialButton()}
        <div className="preset-stepper" data-testid="preset-stepper" role="group" aria-label="Preset switcher">
          <button
            type="button"
            data-testid="preset-prev"
            aria-label="Previous preset"
            title="Previous preset ([)"
            onClick={() => window.__torus?.stepPreset?.(-1)}
            className="preset-step-btn"
          >
            <ChevronIcon dir="left" />
          </button>
          <button
            type="button"
            data-testid="preset-current"
            aria-label="Open presets menu"
            title="Browse all 20 presets"
            onClick={() => {
              setInfoTab("presets");
              setInfoOpen(true);
            }}
            className="preset-step-name"
          >
            {activeBuiltin ? (
              <>
                <span className="preset-step-num">{String(activeBuiltin.number).padStart(2, "0")}</span>
                <span className="preset-step-label">{activeBuiltin.name}</span>
              </>
            ) : activeCustom ? (
              <>
                <span className="preset-step-num">★</span>
                <span className="preset-step-label">{activeCustom.name}</span>
              </>
            ) : (
              <span className="preset-step-label">Presets</span>
            )}
          </button>
          <button
            type="button"
            data-testid="preset-next"
            aria-label="Next preset"
            title="Next preset (])"
            onClick={() => window.__torus?.stepPreset?.(1)}
            className="preset-step-btn"
          >
            <ChevronIcon dir="right" />
          </button>
        </div>
      </div>

      {audioLocked ? (
        <div className="chrome-notice-row">
          <button
            type="button"
            data-testid="enable-sound"
            onClick={() => unlockRef.current(false)}
            className="pointer-events-auto inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-lime/70 bg-ink/90 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-lime shadow-[0_0_16px_rgba(214,255,58,0.28)]"
          >
            <Xero name="speaker-high-volume" />
            Tap to enable sound
          </button>
        </div>
      ) : null}
      {tiltNotice ? (
        <div className="chrome-notice-row">
          <p role="status" className="inline-block rounded-full border border-amber/60 bg-ink/90 px-3.5 py-1 text-xs text-amber">
            {tiltNotice}
          </p>
        </div>
      ) : null}
    </header>
  );

  const renderAdds = () => (
    <div className="dock-group add-group" style={groupStyle("#3dfff2")}>
      {SHAPES.map((shape) => {
        const color = instrumentHex(voicePick ?? instrumentFor(shape));
        return (
          <NeonKey
            key={shape}
            id={`add-${shape}`}
            label={`Drop a ${shapeName(shape)} inside the torus`}
            color={color}
            disabled={specs.length >= MAX_SHAPES}
            extraClass="add-btn"
            onClick={() => window.__torus?.addType(shape)}
          >
            <span className="add-plus" aria-hidden="true">+</span>
            {shapeGlyph(shape)}
            <span className="add-label" aria-hidden="true">{shapeName(shape)}</span>
          </NeonKey>
        );
      })}
    </div>
  );

  const renderObjectRow = () => {
    if (specs.length === 0) return null;
    const activeSpec = specs[slot];
    const activePinned = Boolean(pinnedFlags[slot]);
    const activeColor = activeSpec ? instrumentHex(activeSpec.instrument) : "#ff2bd6";
    return (
      <ScrollStrip
        watch={`obj:${specs.length}:${slot}:${activeSpec?.instrument ?? ""}:${activePinned ? 1 : 0}:${orientation}`}
        moreLabel="Scroll to more placed objects"
        testId="object-strip"
        ariaLabel="Placed objects — tap to select, tap selected to mute"
      >
        <div className="dock-group object-group" data-shape-row style={groupStyle(activeColor)}>
          <span className="dock-tag" style={{ "--tag": activeColor } as CSSProperties}>Select</span>
          {specs.map((spec, index) => {
            const isSelected = slot === index;
            const color = instrumentHex(spec.instrument);
            return (
              <span key={`${index}-${spec.shape}`} className="contents" data-vol-hold={index}>
                <NeonKey
                  id={`power-${index}`}
                  label={
                    isSelected
                      ? `${shapeName(spec.shape)} ${index + 1} selected (${voiceName(spec.instrument)}). Tap again to ${spec.on ? "mute" : "unmute"}, hold for volume, or drag off to remove.`
                      : `Select ${shapeName(spec.shape)} ${index + 1} (${voiceName(spec.instrument)}) to change its voice, size, or volume.`
                  }
                  color={color}
                  on={isSelected && spec.on}
                  selected={isSelected}
                  extraClass={"shape-btn" + (spec.on ? "" : " is-muted")}
                  onClick={() => onShape(index)}
                  onPointerDown={beginMenuDrag(index)}
                  onPointerMove={moveMenuDrag}
                  onPointerUp={endMenuDrag}
                  onPointerCancel={endMenuDrag}
                >
                  <span className="shape-index" aria-hidden="true">{index + 1}</span>
                  <span className={spec.on ? "shape-glyph" : "shape-glyph opacity-35"}>{shapeGlyph(spec.shape)}</span>
                  {isSelected ? (
                    <span className="shape-voice-tag" aria-hidden="true">
                      {spec.on ? voiceName(spec.instrument) : "Off"}
                    </span>
                  ) : null}
                  {pinnedFlags[index] ? <span className="pin-dot" aria-hidden="true" /> : null}
                </NeonKey>
              </span>
            );
          })}
          {activePinned ? (
            <button
              type="button"
              data-testid="unpin-selected"
              aria-label={`Release pinned ${shapeName(activeSpec?.shape)} ${slot + 1}`}
              onClick={() => window.__torus?.unpinAt(slot)}
              className="chip-pill neon-amber"
            >
              Drop
            </button>
          ) : null}
          <NeonKey
            id="remove-selected"
            label={`Remove selected ${shapeName(activeSpec?.shape)} ${slot + 1}`}
            hue="magenta"
            onClick={() => window.__torus?.removeAt(slot)}
          >
            <Xero name="cross-mark" />
          </NeonKey>
        </div>
      </ScrollStrip>
    );
  };

  const renderVoiceRow = () => {
    const activeSpec = specs[slot];
    const currentVoice = activeSpec ? activeSpec.instrument : voicePick;
    const accent = currentVoice ? instrumentHex(currentVoice) : "#c084fc";
    return (
      <div className="voice-section" data-testid="voice-section">
        <div className="voice-row-head" data-testid="voice-target">
          <span className="voice-target-main">
            <span className="voice-target-dot" style={{ background: accent, boxShadow: `0 0 8px ${accent}` }} aria-hidden="true" />
            {activeSpec ? (
              <>
                Sound for <strong>{shapeName(activeSpec.shape)} #{slot + 1}</strong>
                <span className="voice-target-sep" aria-hidden="true">·</span>
                <span className="voice-target-name" style={{ color: accent }}>{voiceName(activeSpec.instrument)}</span>
              </>
            ) : currentVoice ? (
              <>
                Next object sound
                <span className="voice-target-sep" aria-hidden="true">·</span>
                <span className="voice-target-name" style={{ color: accent }}>{voiceName(currentVoice)}</span>
              </>
            ) : (
              <>Choose a sound <span className="voice-target-sep" aria-hidden="true">·</span> <span className="opacity-80">15 voices</span></>
            )}
          </span>
          <span className="voice-row-hint" aria-hidden="true">
            {activeSpec && specs.length > 1 ? "Tap object above to switch" : voicesOverflow ? "Swipe for more" : ""}
          </span>
        </div>
        <ScrollStrip
          watch={`voices:${INSTRUMENTS.length}:${slot}:${specs.length}:${orientation}`}
          moreLabel="Scroll to more voices"
          wrapClass="voice-strip-wrap"
          testId="voice-strip"
          onOverflowChange={setVoicesOverflow}
          ariaLabel={
            activeSpec
              ? `Voice for ${shapeName(activeSpec.shape)} ${slot + 1} (${INSTRUMENTS.length} sounds)`
              : `Voice for the next dropped object (${INSTRUMENTS.length} sounds)`
          }
        >
          <div className="dock-group voice-group" style={groupStyle(accent)}>
            {INSTRUMENTS.map((id) => {
              const active = currentVoice === id;
              const color = instrumentHex(id);
              return (
                <span
                  key={id}
                  className="contents"
                  data-vol-hold={activeSpec ? slot : undefined}
                  onPointerDown={activeSpec ? armVol(slot) : undefined}
                  onPointerUp={activeSpec ? clearVolArm : undefined}
                  onPointerCancel={activeSpec ? clearVolArm : undefined}
                >
                  <button
                    type="button"
                    data-testid={`voice-${id}`}
                    data-voice-active={active ? "true" : "false"}
                    aria-label={
                      activeSpec
                        ? `Set ${shapeName(activeSpec.shape)} ${slot + 1} voice to ${voiceName(id)}`
                        : `Pre-select ${voiceName(id)} voice`
                    }
                    title={voiceName(id)}
                    aria-pressed={active}
                    style={keyStyle(color)}
                    onClick={() => setVoice(id)}
                    className={"neon-key voice-btn" + (active ? " is-on" : "")}
                  >
                    <VoiceIcon id={id} />
                    <span className="voice-label">{voiceName(id)}</span>
                  </button>
                </span>
              );
            })}
          </div>
        </ScrollStrip>
      </div>
    );
  };

  const renderSizeVolRow = () => {
    if (specs.length === 0) return null;
    const activeSpec = specs[slot];
    return (
      <ScrollStrip
        watch={`sv:${specs.length}:${slot}:${orientation}`}
        moreLabel="Scroll to volume controls"
        testId="size-vol-row"
        ariaLabel={`Size and volume for ${shapeName(activeSpec?.shape)} ${slot + 1}`}
      >
        <div className="size-vol-pair">
          <div className="dock-group" data-testid="size-group" style={groupStyle("#d6ff3a")}>
            <span className="dock-tag" style={{ "--tag": "#d6ff3a" } as CSSProperties}>Size</span>
            <NeonKey
              id="size-down"
              label={`Shrink the ${shapeName(activeSpec?.shape)} ${slot + 1}`}
              hue="lime"
              onClick={() => window.__torus?.setScale(slot, (activeSpec?.scale ?? 1) - 0.15)}
            >
              <Xero name="minus" />
            </NeonKey>
            <NeonKey
              id="size-up"
              label={`Grow the ${shapeName(activeSpec?.shape)} ${slot + 1}`}
              hue="lime"
              onClick={() => window.__torus?.setScale(slot, (activeSpec?.scale ?? 1) + 0.15)}
            >
              <Xero name="plus" />
            </NeonKey>
          </div>

          <div className="dock-group" data-testid="vol-group" style={groupStyle("#ffe14a")}>
            <span className="dock-tag" style={{ "--tag": "#ffe14a" } as CSSProperties}>Vol</span>
            <NeonKey
              id={`volume-down-${slot}`}
              label={`${shapeName(activeSpec?.shape)} ${slot + 1} quieter`}
              hue="amber"
              onClick={() => setVolume(slot, (activeSpec?.volume ?? 0.8) - 0.15)}
            >
              <Xero name="minus" />
            </NeonKey>
            <span className="dock-meter" aria-hidden="true">
              {[0.2, 0.4, 0.6, 0.8, 1].map((mark) => (
                <span
                  key={mark}
                  className={
                    "h-0.5 w-full rounded-sm " +
                    ((activeSpec?.volume ?? 0) >= mark - 0.01 ? "bg-amber shadow-[0_0_6px_#ffe14a]" : "bg-bone/20")
                  }
                />
              ))}
            </span>
            <NeonKey
              id={`volume-up-${slot}`}
              label={`${shapeName(activeSpec?.shape)} ${slot + 1} louder`}
              hue="amber"
              onClick={() => setVolume(slot, (activeSpec?.volume ?? 0.8) + 0.15)}
            >
              <Xero name="plus" />
            </NeonKey>
          </div>
        </div>
      </ScrollStrip>
    );
  };

  const renderGridControls = () => (
    <div className="dock-group grid-group" data-testid="grid-group" style={groupStyle("#c084fc")}>
      {booted ? (
        <label className="res-slider-wrap">
          <span className="dock-tag" style={{ "--tag": "#c084fc" } as CSSProperties}>
            △{detail}
          </span>
          <input
            data-testid="triangles"
            aria-label="Number of triangles"
            type="range"
            min={4}
            max={36}
            step={1}
            value={detail}
            onChange={(event) => {
              const next = clampDetail(Number(event.target.value));
              detailRef.current = next;
              setDetail(next);
              window.__torus?.markModified?.();
            }}
            className="torus-slider"
          />
        </label>
      ) : null}
      <div className="flex flex-none items-center gap-1" role="group" aria-label="Triangles to merge">
        <span className="dock-tag hidden sm:inline" style={{ "--tag": "#c084fc" } as CSSProperties}>Chord</span>
        {([1, 2, 3] as const).map((count) => (
          <NeonKey
            key={count}
            id={`merge-${count}`}
            label={
              count === 1
                ? "Single note (one triangle)"
                : count === 2
                  ? "Minor third (two triangles)"
                  : "Minor triad (three triangles)"
            }
            hue="violet"
            on={merge === count}
            onClick={() => {
              setMerge(count);
              window.__torus?.markModified?.();
            }}
          >
            <MergeMark count={count} />
          </NeonKey>
        ))}
      </div>
    </div>
  );

  const popularRanked = rankedPopularPresets(presetCounts);
  const topPopular = popularRanked.slice(0, 3);
  const extraPopular = popularRanked.slice(3, 8);
  const visiblePresets = presetTier === "all" ? PRESETS : PRESETS.filter((p) => p.tier === presetTier);

  const openSavePreset = () => {
    if (specs.length === 0) return;
    setSaveName(`My Setup #${customPresets.length + 1}`);
    setSaveDesc("");
    setSaveOpen(true);
  };

  const commitSavePreset = () => {
    const snap = window.__torus?.snapshotSetup?.();
    if (!snap || snap.probes.length === 0) return;
    const created = buildCustomPreset({
      name: saveName || `My Setup #${customPresets.length + 1}`,
      description: saveDesc,
      snapshot: snap,
    });
    setCustomPresets((prev) => [created, ...prev].slice(0, MAX_CUSTOM_PRESETS));
    window.__torus?.markModified?.();
    setActivePresetId(created.id);
    setSaveOpen(false);
    setSaveName("");
    setSaveDesc("");
  };

  const removeCustomPreset = (id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    window.__torus?.markModified?.();
    setActivePresetId((cur) => (cur === id ? null : cur));
  };

  const updateA4Hz = (hz: number) => {
    unlockRef.current(false);
    const clean = clampA4Hz(hz);
    if (window.__torus?.setA4Hz) {
      window.__torus.setA4Hz(clean);
    } else {
      a4HzRef.current = clean;
      setA4Hz(clean);
    }
  };

  const updateEq = (patch: Partial<EqSettings>) => {
    unlockRef.current(false);
    if (window.__torus?.setEq) {
      window.__torus.setEq(patch);
    } else {
      const next = clampEq({ ...eqRef.current, ...patch });
      eqRef.current = next;
      setEq(next);
    }
  };

  const resetTuning = () => updateA4Hz(DEFAULT_A4_HZ);
  const resetEq = () => updateEq({ ...DEFAULT_EQ });
  const resetAllAdvanced = () => {
    resetTuning();
    resetEq();
  };

  const tuningCents = centsBetweenHz(a4Hz, 440);
  const tuningCentsStr = `${tuningCents > 0.05 ? "+" : ""}${tuningCents.toFixed(1)}¢ vs 440`;
  const a4Short = Number.isInteger(a4Hz) ? `${a4Hz}` : a4Hz.toFixed(1);
  const isDefaultTuning = Math.abs(a4Hz - DEFAULT_A4_HZ) < 0.05;
  const isDefaultEq = eqEquals(eq, DEFAULT_EQ);
  const activeBuiltin = activePresetId && isBuiltinPresetId(activePresetId) ? findPreset(activePresetId) : null;
  const activeCustom =
    activePresetId && !activeBuiltin ? customPresets.find((p) => p.id === activePresetId) ?? null : null;

  const renderPresetCard = (preset: TorusPreset, opts: { rank?: number; testId?: string; featured?: boolean } = {}) => {
    const isActive = activePresetId === preset.id;
    const pinnedCount = preset.probes.filter((p) => p.pinned).length;
    const numStr = String(preset.number).padStart(2, "0");
    const plays = opts.featured ? (presetCounts[preset.id] ?? 0) : 0;
    return (
      <button
        key={opts.featured ? `pop-${preset.id}` : preset.id}
        type="button"
        data-testid={opts.testId ?? `preset-${preset.id}`}
        data-preset-id={preset.id}
        data-active={isActive ? "true" : "false"}
        onClick={() => window.__torus?.applyPreset?.(preset.id)}
        className={
          "preset-card" +
          (opts.featured ? " is-featured" : "") +
          (isActive ? " is-active" : "")
        }
      >
        <div className="preset-card-top">
          <div className="preset-card-title-wrap">
            {opts.rank !== undefined ? (
              <span className="preset-rank">#{opts.rank}</span>
            ) : (
              <span className="preset-num">{numStr}</span>
            )}
            <span className="preset-name">{preset.name}</span>
            {isActive ? <span className="preset-playing">Active</span> : null}
          </div>
          <span className="preset-dots" aria-hidden="true">
            {preset.probes.slice(0, 9).map((p, idx) => (
              <span
                key={idx}
                className={"preset-dot" + (p.pinned ? " is-pin" : "") + (p.on === false ? " is-standby" : "")}
                style={{ backgroundColor: instrumentHex(p.instrument) }}
              />
            ))}
          </span>
        </div>
        <p className="preset-tagline">{preset.tagline}</p>
        <p className="preset-desc">{preset.description}</p>
        <div className="preset-tags">
          {opts.rank !== undefined ? <span className="preset-tag is-num">#{numStr}</span> : null}
          {plays > 0 ? (
            <span className="preset-tag is-plays" data-testid={`plays-${preset.id}`}>
              {plays} {plays === 1 ? "play" : "plays"}
            </span>
          ) : null}
          {preset.tags.map((tag) => (
            <span
              key={tag}
              className={
                "preset-tag" +
                (tag.includes("Pinned") && pinnedCount > 0 ? " is-pin" : "") +
                (tag.includes("3D") ? " is-spatial" : "") +
                (tag === "Tilt On" ? " is-tilt" : "") +
                (tag.startsWith("Key:") ? " is-key" : "") +
                (tag.endsWith(" Hz") ? " is-hz" : "")
              }
            >
              {tag}
            </span>
          ))}
        </div>
      </button>
    );
  };

  return (
    <main
      data-fullscreen={fsOn ? "on" : "off"}
      data-dock-side="split"
      data-orientation={orientation}
      data-chrome-hidden={chromeHidden ? "true" : "false"}
      data-gyro={gyroState}
      className="stage-root bg-ink text-bone"
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full cursor-grab touch-none select-none"
      />

      {renderTopChrome()}

      <div
        data-testid="landscape-toast"
        role="status"
        aria-live="polite"
        className={"landscape-toast" + (landscapeHint ? " is-show" : "")}
      >
        Rotate upright for menu
      </div>

      <div className="pointer-events-none absolute top-1/2 right-2 z-10 flex -translate-y-1/2 flex-col gap-1" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <span
            key={i}
            ref={(el) => {
              lightRefs.current[i] = el;
            }}
            className="block size-1.5 rounded-full bg-cyan shadow-[0_0_10px_#3dfff2,0_0_16px_#ff2bd6] transition duration-150"
            style={{ opacity: 0.3 }}
          />
        ))}
      </div>
        <div
          ref={noteRef}
          data-testid="notes"
          className="note-readout pointer-events-none absolute inset-x-14 z-10 truncate text-center font-display text-2xl font-semibold tracking-wide sm:text-3xl"
        />

        <div className="zoom-rail" data-dock aria-hidden={chromeHidden || undefined} role="group" aria-label="Zoom">
          <button
            type="button"
            data-testid="zoom-out"
            aria-label="Zoom out"
            title="Zoom out (-)"
            className="rail-btn"
            {...holdZoomProps(-1)}
          >
            <Xero name="minus" />
          </button>
          <button
            type="button"
            data-testid="zoom-in"
            aria-label="Zoom in"
            title="Zoom in (+)"
            className="rail-btn"
            {...holdZoomProps(1)}
          >
            <Xero name="plus" />
          </button>
        </div>

        <footer data-dock aria-hidden={chromeHidden || undefined} className="chrome-bottom">
          {booted && specs.length === 0 ? (
            <p data-testid="stage-hint" className="stage-hint">
              {handheld
                ? "Drop a shape below · Tap it to assign any of the 15 voices"
                : "Drop a shape below · Select it to assign any of the 15 voices"}
            </p>
          ) : null}
          <div className="shape-meta-rows">
            {renderObjectRow()}
            {renderSizeVolRow()}
          </div>
          {renderVoiceRow()}
          <div className="dock-primary">
            {renderGridControls()}
            <div className={"add-corner" + (specs.length === 0 ? " is-inviting" : "")} data-testid="add-tray">
              {renderAdds()}
            </div>
          </div>
        </footer>

      {volPop && specs[volPop.index] ? (
        <div
          data-vol
          data-testid="volume-slider"
          className={"vol-pop" + (volPop.below ? " is-below" : "")}
          style={{ left: volPop.x, top: volPop.y }}
        >
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            aria-label={`Volume for the ${shapeName(specs[volPop.index]?.shape)}`}
            value={specs[volPop.index]?.volume ?? 0.8}
            onChange={(event) => setVolume(volPop.index, Number(event.target.value))}
          />
        </div>
      ) : null}

      {!booted ? (
        <div
          data-testid="boot"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
        >
          <Xero name="hourglass-not-done" className="is-boot animate-spin" />
        </div>
      ) : null}

      {voiceMenu ? (
        <div
          role="menu"
          data-testid="voice-menu"
          aria-label={`Options for the ${shapeName(specs[voiceMenu.index]?.shape)}`}
          className="voice-popover neon-panel"
          style={{ left: voiceMenu.x, top: voiceMenu.y, ...groupStyle("#c084fc") }}
        >
          {INSTRUMENTS.map((id) => (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={specs[voiceMenu.index]?.instrument === id}
              aria-label={voiceName(id)}
              data-testid={`voice-menu-${id}`}
              style={keyStyle(instrumentHex(id))}
              onClick={() => {
                window.__torus?.setInstrument(voiceMenu.index, id);
                setVoiceMenu(null);
              }}
              className={
                "neon-key voice-btn" +
                (specs[voiceMenu.index]?.instrument === id ? " is-on" : "")
              }
            >
              <VoiceIcon id={id} />
              <span className="voice-label">{voiceName(id)}</span>
            </button>
          ))}
          {pinnedFlags[voiceMenu.index] ? (
            <button
              type="button"
              role="menuitem"
              aria-label="Drop free"
              title="Drop free"
              onClick={() => {
                window.__torus?.unpinAt(voiceMenu.index);
                setVoiceMenu(null);
              }}
              className="neon-key neon-amber"
            >
              <DropFreeIcon />
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            aria-label="Remove shape"
            title="Remove shape"
            onClick={() => {
              window.__torus?.removeAt(voiceMenu.index);
              setVoiceMenu(null);
            }}
            className="neon-key neon-magenta"
          >
            <Xero name="cross-mark" />
          </button>
        </div>
      ) : null}

      {infoOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink/78 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setInfoOpen(false)}
        >
          <article
            role="dialog"
            aria-label="About Torus"
            className="info-sheet flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-gold/35 bg-ink-2 text-bone sm:max-w-xl sm:rounded-3xl"
            style={{ touchAction: "pan-y" }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="info-sheet-head">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-3xl leading-none font-semibold text-gold sm:text-4xl">Torus</h1>
                </div>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setInfoOpen(false)}
                  className="flex size-10 flex-none items-center justify-center rounded-full border border-bone/25 text-bone transition hover:border-gold/70"
                >
                  <Xero name="cross-mark" />
                </button>
              </div>
              <div role="tablist" aria-label="Info menu" className="info-tabs is-three">
                <button
                  type="button"
                  role="tab"
                  aria-selected={infoTab === "presets"}
                  data-testid="info-tab-presets"
                  onClick={() => setInfoTab("presets")}
                  className={"info-tab" + (infoTab === "presets" ? " is-active" : "")}
                >
                  <span>Presets</span>
                  <span className="info-tab-count">{PRESETS.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={infoTab === "advanced"}
                  aria-label="Advanced tuning and EQ"
                  data-testid="info-tab-advanced"
                  onClick={() => setInfoTab("advanced")}
                  className={"info-tab" + (infoTab === "advanced" ? " is-active" : "")}
                >
                  <span>Advanced</span>
                  <span className={"info-tab-pill" + (!isDefaultTuning || !eqIsFlat(eq) ? " is-hot" : "")}>
                    {a4Short}Hz
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={infoTab === "guide"}
                  aria-label="Settings and Guide"
                  data-testid="info-tab-guide"
                  onClick={() => setInfoTab("guide")}
                  className={"info-tab" + (infoTab === "guide" ? " is-active" : "")}
                >
                  <span>Settings</span>
                  <span className="info-tab-pill">
                    {spatial === "off" ? (compactSpeaker ? "Spk" : "Dry") : spatial === "inside" ? "3D In" : "3D"}
                  </span>
                </button>
              </div>
            </div>

            <div className="info-sheet-body">
              {infoTab === "presets" ? (
                <div data-testid="info-presets-panel" className="space-y-5">
                  <section data-testid="presets-popular" className="popular-box">
                    <div className="popular-head">
                      <div>
                        <h2 className="popular-title">
                          <span aria-hidden="true">★</span> Most Popular
                        </h2>
                        <p className="popular-sub">
                          Top 3 picks — tap any to crossfade in
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="presets-more-popular"
                        aria-expanded={morePopular}
                        onClick={() => setMorePopular((prev) => !prev)}
                        className={"more-pop-btn" + (morePopular ? " is-open" : "")}
                      >
                        {morePopular ? "Fewer" : "More popular"}
                      </button>
                    </div>
                    <div className="preset-list">
                      {topPopular.map((preset, idx) =>
                        renderPresetCard(preset, {
                          rank: idx + 1,
                          testId: `popular-preset-${idx}`,
                          featured: true,
                        }),
                      )}
                    </div>
                    {morePopular ? (
                      <div data-testid="presets-more-popular-list" className="more-popular-shelf">
                        <p className="more-popular-label">More popular favorites (#4–#8)</p>
                        <div className="preset-list">
                          {extraPopular.map((preset, idx) =>
                            renderPresetCard(preset, {
                              rank: idx + 4,
                              testId: `popular-preset-${idx + 3}`,
                              featured: true,
                            }),
                          )}
                        </div>
                      </div>
                    ) : null}
                  </section>

                  <section data-testid="presets-custom" className="custom-presets-box">
                    <div className="custom-presets-head">
                      <div>
                        <h2 className="custom-presets-title">
                          My Presets
                          {customPresets.length > 0 ? (
                            <span className="custom-count-pill">{customPresets.length}</span>
                          ) : null}
                        </h2>
                        <p className="popular-sub">
                          {specs.length > 0
                            ? "Save your current shapes, pins, grid & spin"
                            : "Drop or pick shapes first to save your own setup"}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="save-preset-open"
                        disabled={specs.length === 0 || customPresets.length >= MAX_CUSTOM_PRESETS}
                        onClick={() => (saveOpen ? setSaveOpen(false) : openSavePreset())}
                        className={"save-preset-btn" + (saveOpen ? " is-open" : "")}
                      >
                        {saveOpen ? "Cancel" : "+ Save current"}
                      </button>
                    </div>

                    {saveOpen && specs.length > 0 ? (
                      <div
                        data-testid="save-preset-form"
                        className="save-preset-form"
                        onKeyDown={(event) => { if (event.key === "Enter") commitSavePreset(); }}
                      >
                        <input
                          data-testid="save-preset-name"
                          type="text"
                          value={saveName}
                          maxLength={36}
                          required
                          placeholder="Preset name"
                          aria-label="Personal preset name"
                          onChange={(event) => setSaveName(event.target.value)}
                          className="save-preset-input"
                        />
                        <input
                          data-testid="save-preset-desc"
                          type="text"
                          value={saveDesc}
                          maxLength={110}
                          placeholder="Short note (optional)"
                          aria-label="Personal preset note"
                          onChange={(event) => setSaveDesc(event.target.value)}
                          className="save-preset-input is-sub"
                        />
                        <div className="save-preset-meta">
                          <span>
                            {specs.length} {specs.length === 1 ? "voice" : "voices"} ·{" "}
                            {pinnedFlags.filter(Boolean).length} pinned · △{detail}
                            {spinLocked ? " · Locked" : ""}
                          </span>
                          <button type="button" onClick={commitSavePreset} data-testid="save-preset-submit" className="save-preset-submit">
                            Save
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {customPresets.length > 0 ? (
                      <div className="preset-list">
                        {customPresets.map((preset) => {
                          const isActive = activePresetId === preset.id;
                          return (
                            <div
                              key={preset.id}
                              className={"custom-preset-row" + (isActive ? " is-active" : "")}
                            >
                              <button
                                type="button"
                                data-testid={`custom-preset-${preset.id}`}
                                data-preset-id={preset.id}
                                data-active={isActive ? "true" : "false"}
                                onClick={() => window.__torus?.applyPreset?.(preset)}
                                className="custom-preset-main"
                              >
                                <div className="preset-card-top">
                                  <div className="preset-card-title-wrap">
                                    <span className="preset-num is-mine">Mine</span>
                                    <span className="preset-name">{preset.name}</span>
                                    {isActive ? <span className="preset-playing">Active</span> : null}
                                  </div>
                                  <span className="preset-dots" aria-hidden="true">
                                    {preset.probes.slice(0, 9).map((p, idx) => (
                                      <span
                                        key={idx}
                                        className={
                                          "preset-dot" +
                                          (p.pinned ? " is-pin" : "") +
                                          (p.on === false ? " is-standby" : "")
                                        }
                                        style={{ backgroundColor: instrumentHex(p.instrument) }}
                                      />
                                    ))}
                                  </span>
                                </div>
                                <p className="preset-tagline">{preset.tagline}</p>
                                <p className="preset-desc">{preset.description}</p>
                                <div className="preset-tags">
                                  {preset.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className={
                                        "preset-tag" +
                                        (tag.includes("Pinned") ? " is-pin" : "") +
                                        (tag.includes("3D") ? " is-spatial" : "") +
                                        (tag === "Tilt On" ? " is-tilt" : "")
                                      }
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              </button>
                              <button
                                type="button"
                                data-testid={`delete-custom-preset-${preset.id}`}
                                aria-label={`Delete saved preset ${preset.name}`}
                                title="Delete saved preset"
                                onClick={() => removeCustomPreset(preset.id)}
                                className="custom-preset-del"
                              >
                                <Xero name="cross-mark" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : !saveOpen ? (
                      <p className="custom-presets-empty">
                        No personal presets saved yet — build or tweak a setup and save it here for instant recall.
                      </p>
                    ) : null}
                  </section>

                  <section data-testid="presets-catalog" className="space-y-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <h2 className="font-display text-lg font-semibold text-gold">All 20 Presets</h2>
                      <span className="text-[11px] font-semibold tracking-[0.08em] text-bone-dim uppercase">
                        01 Pure → 20 Master
                      </span>
                    </div>
                    <div role="group" aria-label="Filter presets by tier" className="tier-pills">
                      <button
                        type="button"
                        data-testid="preset-tier-all"
                        aria-pressed={presetTier === "all"}
                        onClick={() => setPresetTier("all")}
                        className={"tier-pill" + (presetTier === "all" ? " is-active" : "")}
                      >
                        All 20
                      </button>
                      {PRESET_TIERS.map((tier) => (
                        <button
                          key={tier}
                          type="button"
                          data-testid={`preset-tier-${tier}`}
                          aria-pressed={presetTier === tier}
                          onClick={() => setPresetTier(tier)}
                          className={"tier-pill" + (presetTier === tier ? " is-active" : "")}
                        >
                          {PRESET_TIER_LABELS[tier]}
                        </button>
                      ))}
                    </div>
                    <div className="preset-list">
                      {visiblePresets.map((preset) => renderPresetCard(preset))}
                    </div>
                  </section>

                  <div className="preset-audio-shortcut">
                    <span className="text-xs text-bone-dim">
                      Tuning <strong className="text-cyan">A={a4Short} Hz</strong> ·{" "}
                      <strong className="text-bone">
                        {eqIsFlat(eq) ? "Flat EQ" : "Custom EQ"}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setInfoTab("advanced")}
                      className="text-xs font-semibold tracking-[0.06em] text-cyan uppercase underline"
                    >
                      Tuning &amp; EQ →
                    </button>
                  </div>
                </div>
              ) : infoTab === "advanced" ? (
                <div data-testid="info-advanced-panel" className="space-y-4">
                  {/* ── Concert Pitch / Frequency Shift ── */}
                  <section data-testid="adv-tuning-section" className="adv-card is-tuning">
                    <div className="adv-head">
                      <div>
                        <h2 className="adv-title">Concert Pitch (A4)</h2>
                        <p className="adv-sub">
                          Smooth real-time frequency shift · Default 432 Hz
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="tuning-reset"
                        disabled={isDefaultTuning}
                        onClick={resetTuning}
                        className="adv-reset-btn"
                      >
                        Reset 432 Hz
                      </button>
                    </div>

                    <div className="tuning-hero">
                      <div className="tuning-readout-wrap">
                        <span data-testid="tuning-readout" className="tuning-hz">
                          {a4Hz.toFixed(1)}
                          <span className="tuning-unit"> Hz</span>
                        </span>
                        <span className="tuning-cents">{tuningCentsStr}</span>
                      </div>
                      <div className="tuning-nudges" role="group" aria-label="Fine tune frequency">
                        {([-1, -0.5, 0.5, 1] as const).map((delta) => (
                          <button
                            key={delta}
                            type="button"
                            data-testid={`tuning-nudge-${delta > 0 ? "p" : "m"}${String(Math.abs(delta)).replace(".", "_")}`}
                            onClick={() => updateA4Hz(a4Hz + delta)}
                            className="tuning-nudge-btn"
                          >
                            {delta > 0 ? `+${delta}` : delta}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="tuning-slider-wrap">
                      <input
                        data-testid="tuning-slider"
                        aria-label="Concert pitch A4 frequency in Hertz"
                        type="range"
                        min={MIN_A4_HZ}
                        max={MAX_A4_HZ}
                        step={0.5}
                        value={a4Hz}
                        onChange={(event) => updateA4Hz(Number(event.target.value))}
                        className="adv-slider is-cyan"
                      />
                      <div className="tuning-ticks" aria-hidden="true">
                        <span>392</span>
                        <span>415</span>
                        <span className="is-default">432</span>
                        <span>440</span>
                        <span>444</span>
                        <span>480 Hz</span>
                      </div>
                    </div>

                    <div className="adv-preset-row" role="group" aria-label="Concert pitch presets">
                      {TUNING_PRESETS.map((tp) => {
                        const active = Math.abs(a4Hz - tp.hz) < 0.08;
                        return (
                          <button
                            key={tp.hz}
                            type="button"
                            data-testid={`tuning-preset-${tp.hz}`}
                            aria-pressed={active}
                            onClick={() => updateA4Hz(tp.hz)}
                            className={"adv-chip" + (active ? " is-active" : "")}
                          >
                            <span className="adv-chip-main">{tp.label}</span>
                            <span className="adv-chip-sub">{tp.note}</span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* ── 3-Band Sweepable Parametric EQ ── */}
                  <section data-testid="adv-eq-section" className="adv-card is-eq">
                    <div className="adv-head">
                      <div>
                        <h2 className="adv-title">3-Band Parametric EQ</h2>
                        <p className="adv-sub">
                          Sweepable Low · Mid (Q) · High with live spectrum
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="eq-bypass"
                          aria-pressed={eq.enabled}
                          onClick={() => updateEq({ enabled: !eq.enabled })}
                          className={"adv-toggle-btn" + (eq.enabled ? " is-on" : "")}
                        >
                          {eq.enabled ? "EQ On" : "Bypassed"}
                        </button>
                        <button
                          type="button"
                          data-testid="eq-reset"
                          disabled={isDefaultEq}
                          onClick={resetEq}
                          className="adv-reset-btn"
                        >
                          Reset EQ
                        </button>
                      </div>
                    </div>

                    <EqCurveGraph
                      eq={eq}
                      active={infoOpen && infoTab === "advanced"}
                      onChange={updateEq}
                      getSpectrum={(out) => window.__torus?.getSpectrum?.(out) ?? false}
                      sampleRate={window.__torus?.getSampleRate?.() ?? 48000}
                    />

                    <div className="eq-presets-row" role="group" aria-label="EQ curve presets">
                      {EQ_CURVE_PRESETS.map((cp) => {
                        const active = eqEquals(eq, cp.eq);
                        return (
                          <button
                            key={cp.id}
                            type="button"
                            data-testid={`eq-preset-${cp.id}`}
                            aria-pressed={active}
                            onClick={() => updateEq(cp.eq)}
                            className={"eq-preset-pill" + (active ? " is-active" : "")}
                          >
                            {cp.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="eq-bands-grid">
                      {/* Low Shelf */}
                      <div className="eq-band-box is-low">
                        <div className="eq-band-head">
                          <span className="eq-band-name">Low Shelf</span>
                          <span data-testid="eq-low-val" className="eq-band-val">
                            {formatDb(eq.lowGain)} · {formatFreq(eq.lowFreq)} Hz
                          </span>
                        </div>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Gain</span>
                          <input
                            data-testid="eq-low-gain"
                            aria-label="Low band gain in dB"
                            type="range"
                            min={EQ_LIMITS.gainMin}
                            max={EQ_LIMITS.gainMax}
                            step={0.5}
                            value={eq.lowGain}
                            onChange={(e) => updateEq({ enabled: true, lowGain: Number(e.target.value) })}
                            className="adv-slider is-cyan"
                          />
                        </label>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Freq</span>
                          <input
                            data-testid="eq-low-freq"
                            aria-label="Low band frequency in Hz"
                            type="range"
                            min={EQ_LIMITS.lowFreqMin}
                            max={EQ_LIMITS.lowFreqMax}
                            step={2}
                            value={eq.lowFreq}
                            onChange={(e) => updateEq({ enabled: true, lowFreq: Number(e.target.value) })}
                            className="adv-slider is-cyan"
                          />
                        </label>
                      </div>

                      {/* Mid Peaking */}
                      <div className="eq-band-box is-mid">
                        <div className="eq-band-head">
                          <span className="eq-band-name">Mid Peak</span>
                          <span data-testid="eq-mid-val" className="eq-band-val">
                            {formatDb(eq.midGain)} · {formatFreq(eq.midFreq)} Hz · Q {eq.midQ.toFixed(2)}
                          </span>
                        </div>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Gain</span>
                          <input
                            data-testid="eq-mid-gain"
                            aria-label="Mid band gain in dB"
                            type="range"
                            min={EQ_LIMITS.gainMin}
                            max={EQ_LIMITS.gainMax}
                            step={0.5}
                            value={eq.midGain}
                            onChange={(e) => updateEq({ enabled: true, midGain: Number(e.target.value) })}
                            className="adv-slider is-lime"
                          />
                        </label>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Freq</span>
                          <input
                            data-testid="eq-mid-freq"
                            aria-label="Mid band frequency in Hz"
                            type="range"
                            min={EQ_LIMITS.midFreqMin}
                            max={EQ_LIMITS.midFreqMax}
                            step={10}
                            value={eq.midFreq}
                            onChange={(e) => updateEq({ enabled: true, midFreq: Number(e.target.value) })}
                            className="adv-slider is-lime"
                          />
                        </label>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Q</span>
                          <input
                            data-testid="eq-mid-q"
                            aria-label="Mid band Q width"
                            type="range"
                            min={EQ_LIMITS.midQMin}
                            max={EQ_LIMITS.midQMax}
                            step={0.05}
                            value={eq.midQ}
                            onChange={(e) => updateEq({ enabled: true, midQ: Number(e.target.value) })}
                            className="adv-slider is-lime"
                          />
                        </label>
                      </div>

                      {/* High Shelf */}
                      <div className="eq-band-box is-high">
                        <div className="eq-band-head">
                          <span className="eq-band-name">High Shelf</span>
                          <span data-testid="eq-high-val" className="eq-band-val">
                            {formatDb(eq.highGain)} · {formatFreq(eq.highFreq)} Hz
                          </span>
                        </div>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Gain</span>
                          <input
                            data-testid="eq-high-gain"
                            aria-label="High band gain in dB"
                            type="range"
                            min={EQ_LIMITS.gainMin}
                            max={EQ_LIMITS.gainMax}
                            step={0.5}
                            value={eq.highGain}
                            onChange={(e) => updateEq({ enabled: true, highGain: Number(e.target.value) })}
                            className="adv-slider is-magenta"
                          />
                        </label>
                        <label className="eq-param-row">
                          <span className="eq-param-lbl">Freq</span>
                          <input
                            data-testid="eq-high-freq"
                            aria-label="High band frequency in Hz"
                            type="range"
                            min={EQ_LIMITS.highFreqMin}
                            max={EQ_LIMITS.highFreqMax}
                            step={100}
                            value={eq.highFreq}
                            onChange={(e) => updateEq({ enabled: true, highFreq: Number(e.target.value) })}
                            className="adv-slider is-magenta"
                          />
                        </label>
                      </div>
                    </div>
                  </section>

                  <div className="adv-footer-row">
                    <button
                      type="button"
                      data-testid="adv-reset-all"
                      disabled={isDefaultTuning && isDefaultEq}
                      onClick={resetAllAdvanced}
                      className="adv-reset-btn"
                    >
                      Reset All
                    </button>
                  </div>
                </div>
              ) : (
                <div data-testid="info-guide-panel" className="space-y-5 text-sm leading-relaxed text-bone-dim">
                  <section
                    data-testid="info-spatial-section"
                    className="rounded-2xl border border-violet/45 bg-ink-2/90 p-3.5 shadow-[inset_0_0_16px_rgba(192,132,252,0.12)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-display text-base font-semibold tracking-wide text-bone">
                        Spatial Audio
                      </h2>
                      <span className="text-[11px] font-semibold tracking-[0.12em] text-violet uppercase">
                        {spatial === "off"
                          ? compactSpeaker
                            ? "Phone speaker"
                            : "Dry centered"
                          : compactSpeaker
                            ? "Earbuds · HRTF"
                            : "Binaural · HRTF"}
                      </span>
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Spatial audio mode"
                      className="mt-2.5 grid grid-cols-3 gap-2"
                    >
                      {(
                        [
                          { mode: "off", title: "Off", sub: compactSpeaker ? "Speaker" : "Dry" },
                          { mode: "wide", title: "3D Wide", sub: "Stage" },
                          { mode: "inside", title: "3D Inside", sub: "360° Ring" },
                        ] as const
                      ).map((opt) => {
                        const active = spatial === opt.mode;
                        const activeCls =
                          opt.mode === "inside"
                            ? "border-magenta bg-magenta/22 text-bone shadow-[0_0_16px_rgba(255,43,214,0.48)]"
                            : opt.mode === "wide"
                              ? "border-violet bg-violet/24 text-bone shadow-[0_0_14px_rgba(192,132,252,0.45)]"
                              : "border-cyan bg-cyan/18 text-bone shadow-[0_0_12px_rgba(61,255,242,0.35)]";
                        return (
                          <button
                            key={opt.mode}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            data-testid={`info-spatial-${opt.mode}`}
                            onClick={() => selectSpatial(opt.mode)}
                            className={
                              "flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-2 text-center transition " +
                              (active
                                ? activeCls
                                : "border-bone/18 bg-ink/70 text-bone-dim hover:border-bone/40 hover:text-bone")
                            }
                          >
                            <SpatialIcon mode={opt.mode} />
                            <span className="text-xs font-bold tracking-[0.05em] uppercase">{opt.title}</span>
                            <span className="text-[10px] leading-none opacity-80">{opt.sub}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-2.5 text-xs leading-snug text-bone-dim">
                      {compactSpeaker
                        ? "Off uses loud phone-speaker tuning. Switch to 3D Wide or 3D Inside with earbuds or headphones for full-range bass (28 Hz), binaural HRTF orbit, zoom depth, and glass-hall reverb."
                        : "Binaural HRTF widens the soundfield with zoom-linked depth and glass-hall reverb. For sharpest 3D Inside placement on earbuds, use regular stereo rather than OS Spatialize Stereo."}
                    </p>
                  </section>

                  <section>
                    <h2 className="font-display text-xl font-semibold text-gold">Start &amp; Presets</h2>
                    <p className="mt-1">
                      Open the Presets tab anytime to crossfade into 20 progressive starting scenes—from a single rolling crystal orb to nine-voice 3D spatial symphonies with pinned chords and choreographed spin patterns. Or tap Sphere, Prism, or Cube along the bottom row to build your own setup from scratch.
                    </p>
                  </section>
                  <section>
                    <h2 className="font-display text-xl font-semibold text-gold">Portrait, Landscape &amp; Tilt</h2>
                    <p className="mt-1">
                      In portrait mode on a phone, the ring opens standing vertical with full menus. Tilt your phone sideways to landscape to automatically hide the buttons and perform full-screen with your current setup—then rotate back upright whenever you want the menu items back. Tilting shifts real 3D Rapier gravity across the hollow glass tube.
                    </p>
                  </section>
                  <section>
                    <h2 className="font-display text-xl font-semibold text-gold">Thumbs &amp; Zoom</h2>
                    <p className="mt-1">
                      Drag anywhere on the screen with one finger or thumb to spin the torus; flick to keep it coasting, and tap the lock button to hold its speed. Use two fingers to pinch-zoom in and out, slide vertically, or twist to roll. You can also zoom one-handed with the + and − buttons (tap or hold), double-tap the background to jump between close-up and fit view, or use the scroll wheel / keyboard (+, −, 0, arrow keys).
                    </p>
                    <p className="mt-2">
                      Drag a shape onto a triangle and release to pin that note in place. Tap a pinned shape (or tap Drop) to release it back to gravity. Hold a shape for quick voice/remove options, drag it past the ring, or tap × in the bottom strip to remove it.
                    </p>
                  </section>
                  <section>
                    <h2 className="font-display text-xl font-semibold text-gold">Voices &amp; Grid</h2>
                    <p className="mt-1">
                      Choose from 15 colored voices along the scrollable voice strip: Glass, Mallet, Air, Bell, String, Organ, Synth, Bass, Harp, Brass, Reed, Choir, Kalimba, Pad, and Pulse. Tap a numbered chip in the Select row (or tap a shape in the ring) to select it without changing its voice, then tap any voice to assign it immediately. Tap the selected chip again to mute or wake it. Size and Vol sit side by side right above the voice strip (or press and hold a chip for a fine vertical fader). Use the △ slider (4–36) for triangle density and 1 / 2 / 3 for a single note, minor third, or minor triad.
                    </p>
                  </section>
                  <section>
                    <h2 className="font-display text-xl font-semibold text-gold">Credits</h2>
                    <p className="mt-1">
                      Torus by Max Infeld (maxi.grok.me). Musical tiling from Áureo Puerta Carreño’s preprint. Physics by Rapier. Xero Emoji by Max Infeld, CC BY 4.0.
                    </p>
                  </section>
                </div>
              )}
            </div>
          </article>
        </div>
      ) : null}
    </main>
  );
}
