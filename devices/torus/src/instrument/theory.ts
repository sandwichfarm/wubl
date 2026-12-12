/**
 * Star of the Secret Pattern of Music — reconstruction of the construction
 * in Áureo Puerta Carreño's preprint (DOI 10.5281/zenodo.24096984).
 *
 * One rule: number the cells of a hexagonal lattice in a spiral around an
 * empty centre and give each cell the next chromatic note. Ring m is the
 * hexagram outline and holds exactly 12m cells. Starting note s0 = 2 (D)
 * puts the D / A♭ mirror on the vertical axis used in the torus film.
 */

export const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

export const START_D = 2;

export function cellNumber(m: number, i: number): number {
  const span = 12 * m;
  const ii = ((i % span) + span) % span;
  return 6 * (m - 1) * m + ii + 1;
}

export function pitchClass(n: number, s0 = START_D): number {
  return (((s0 + n - 1) % 12) + 12) % 12;
}

/** Mother ray r at ring m: the cell that adds r semitones per ring. */
export function rayCell(r: number, m: number): number {
  return cellNumber(m, r * m);
}

export function rayPitch(r: number, m: number, s0 = START_D): number {
  return pitchClass(rayCell(r, m), s0);
}

export const TAU = Math.PI * 2;

/** Triangular tiling of the torus: 12 along the fifths, 6 around the tube, 2 per cell. */
export const TRI_U = 12;
export const TRI_V = 6;

export type TriId = { iu: number; iv: number; flip: 0 | 1 };

export type MergeCount = 1 | 2 | 3;

export function clampMerge(n: number): MergeCount {
  if (n >= 3) return 3;
  if (n >= 2) return 2;
  return 1;
}

export type TriGrid = { u: number; v: number };

/** Slider detail 4–36. The top is twice the old ceiling, so the ring can be split twice as fine. */
export function clampDetail(n: number): number {
  if (!Number.isFinite(n)) return 8;
  return Math.min(36, Math.max(4, Math.round(n)));
}

export function gridFromDetail(detail: number): TriGrid {
  const v = clampDetail(detail);
  return { u: v * 3, v };
}

export function triangleCount(detail: number): number {
  const grid = gridFromDetail(detail);
  return grid.u * grid.v * 2;
}

export function triKey(tri: TriId): string {
  return `${tri.iu}.${tri.iv}.${tri.flip}`;
}

function wrapInt(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** Which triangle contains the surface point. The diagonal splits each cell. */
export function triangleAt(u: number, v: number, grid: TriGrid = { u: TRI_U, v: TRI_V }): TriId {
  const uu = ((u % TAU) + TAU) % TAU;
  const vv = ((v % TAU) + TAU) % TAU;
  const fu = (uu / TAU) * grid.u;
  const fv = (vv / TAU) * grid.v;
  let iu = Math.floor(fu);
  let iv = Math.floor(fv);
  let lu = fu - iu;
  let lv = fv - iv;
  if (iu >= grid.u) {
    iu = 0;
    lu = 0;
  }
  if (iv >= grid.v) {
    iv = 0;
    lv = 0;
  }
  const flip: 0 | 1 = lu + lv >= 1 ? 1 : 0;
  return { iu, iv, flip };
}

export function triangleCorners(
  tri: TriId,
  grid: TriGrid = { u: TRI_U, v: TRI_V },
): Array<[number, number]> {
  const du = TAU / grid.u;
  const dv = TAU / grid.v;
  const u0 = tri.iu * du;
  const v0 = tri.iv * dv;
  if (tri.flip === 0) {
    return [
      [u0, v0],
      [u0 + du, v0],
      [u0, v0 + dv],
    ];
  }
  return [
    [u0 + du, v0],
    [u0 + du, v0 + dv],
    [u0, v0 + dv],
  ];
}

/**
 * One note per triangle. The two triangles that share a cell's diagonal are a
 * minor third apart. The next cell along the ring is a fifth above the root,
 * so three connected triangles voice a minor triad.
 */
export function trianglePitch(tri: TriId, grid: TriGrid = { u: TRI_U, v: TRI_V }): { pc: number; midi: number } {
  const col = Math.floor((tri.iu * 12) / grid.u) % 12;
  const root = (START_D + 7 * col) % 12;
  const pc = (root + (tri.flip === 1 ? 3 : 0)) % 12;
  const octave = 3 + (tri.iv % 3);
  return { pc, midi: octave * 12 + pc };
}

/** The three triangles that share an edge with this one. */
export function connectedTriangles(tri: TriId, grid: TriGrid = { u: TRI_U, v: TRI_V }): TriId[] {
  const { iu, iv, flip } = tri;
  if (flip === 0) {
    return [
      { iu, iv, flip: 1 },
      { iu, iv: wrapInt(iv - 1, grid.v), flip: 1 },
      { iu: wrapInt(iu - 1, grid.u), iv, flip: 1 },
    ];
  }
  return [
    { iu, iv, flip: 0 },
    { iu: wrapInt(iu + 1, grid.u), iv, flip: 0 },
    { iu, iv: wrapInt(iv + 1, grid.v), flip: 0 },
  ];
}

/**
 * Notes that sound when an object touches `tri`.
 * 1 = that triangle only. 2 = it plus the triangle across the diagonal.
 * 3 = those two plus the next fifth column, still one note each.
 */
export function mergedTriangles(
  tri: TriId,
  count: MergeCount,
  grid: TriGrid = { u: TRI_U, v: TRI_V },
): TriId[] {
  const out: TriId[] = [tri];
  if (count === 1) return out;
  out.push({ iu: tri.iu, iv: tri.iv, flip: tri.flip === 0 ? 1 : 0 });
  if (count === 2) return out;
  const col = Math.floor((tri.iu * 12) / grid.u) % 12;
  const nextCol = (col + 1) % 12;
  const nextIu = Math.min(grid.u - 1, Math.floor((nextCol * grid.u) / 12));
  out.push({ iu: nextIu, iv: tri.iv, flip: 0 });
  return out;
}

export function mergedNotes(
  u: number,
  v: number,
  count: MergeCount,
  grid: TriGrid = { u: TRI_U, v: TRI_V },
): { tri: TriId; tris: TriId[]; midis: number[]; pcs: number[] } {
  const tri = triangleAt(u, v, grid);
  const tris = mergedTriangles(tri, count, grid);
  const pitches = tris.map((item) => trianglePitch(item, grid));
  return {
    tri,
    tris,
    midis: pitches.map((p) => p.midi),
    pcs: pitches.map((p) => p.pc),
  };
}

export function allTriangles(grid: TriGrid = { u: TRI_U, v: TRI_V }): TriId[] {
  const out: TriId[] = [];
  for (let iv = 0; iv < grid.v; iv++) {
    for (let iu = 0; iu < grid.u; iu++) {
      out.push({ iu, iv, flip: 0 }, { iu, iv, flip: 1 });
    }
  }
  return out;
}

/** Circle of fifths index around the torus, octave band around the tube. */
export function pitchAt(
  u: number,
  v: number,
  s0 = START_D,
): { fifth: number; pc: number; band: number; midi: number } {
  const uu = ((u % TAU) + TAU) % TAU;
  const vv = ((v % TAU) + TAU) % TAU;
  const fifth = Math.floor((uu / TAU) * 12) % 12;
  const pc = (s0 + 7 * fifth) % 12;
  const band = Math.floor((vv / TAU) * 5) % 5;
  const midi = (2 + band + 1) * 12 + pc;
  return { fifth, pc, band, midi };
}

export const DEFAULT_A4_HZ = 432;
export const STANDARD_A4_HZ = 440;
export const MIN_A4_HZ = 392;
export const MAX_A4_HZ = 480;

export const TUNING_PRESETS: ReadonlyArray<{ hz: number; label: string; note: string }> = [
  { hz: 415, label: "415 Hz", note: "Baroque" },
  { hz: 432, label: "432 Hz", note: "Verdi · Default" },
  { hz: 440, label: "440 Hz", note: "ISO Standard" },
  { hz: 444, label: "444 Hz", note: "C5 = 528 Hz" },
  { hz: 448, label: "448 Hz", note: "Symphonic" },
];

export function clampA4Hz(hz: number): number {
  if (!Number.isFinite(hz)) return DEFAULT_A4_HZ;
  const clamped = Math.min(MAX_A4_HZ, Math.max(MIN_A4_HZ, hz));
  return Math.round(clamped * 10) / 10;
}

export function centsBetweenHz(hz: number, refHz = STANDARD_A4_HZ): number {
  if (!Number.isFinite(hz) || hz <= 0 || !Number.isFinite(refHz) || refHz <= 0) return 0;
  return 1200 * Math.log2(hz / refHz);
}

export function midiToHz(midi: number, a4Hz = STANDARD_A4_HZ): number {
  const ref = Number.isFinite(a4Hz) && a4Hz > 0 ? a4Hz : STANDARD_A4_HZ;
  return ref * 2 ** ((midi - 69) / 12);
}

export function noteName(pc: number): string {
  return NOTE_NAMES[((pc % 12) + 12) % 12] ?? "C";
}

/** Hexagonal note cells: 12 fifths around the ring, 6 bands around the tube. */
export const HEX_U = 12;
export const HEX_V = 6;

export type HexId = { iu: number; iv: number };

export function hexAt(u: number, v: number): HexId {
  const uu = ((u % TAU) + TAU) % TAU;
  const vv = ((v % TAU) + TAU) % TAU;
  return {
    iu: Math.floor((uu / TAU) * HEX_U) % HEX_U,
    iv: Math.floor((vv / TAU) * HEX_V) % HEX_V,
  };
}

/** One note per hex. Columns step by fifths from D. Bands step the octave. */
export function hexPitch(hex: HexId): { pc: number; midi: number } {
  const pc = (START_D + 7 * hex.iu) % 12;
  const octave = 3 + (hex.iv % 3);
  return { pc, midi: octave * 12 + pc };
}

/**
 * 1 = the hex under the shape. 2 = that hex plus the next fifth.
 * 3 = the fourth, the note, and the fifth — three edge-connected hexes.
 */
export function mergedHexes(u: number, v: number, count: MergeCount): HexId[] {
  const hex = hexAt(u, v);
  if (count === 1) return [hex];
  const next = { iu: (hex.iu + 1) % HEX_U, iv: hex.iv };
  if (count === 2) return [hex, next];
  const prev = { iu: (hex.iu + HEX_U - 1) % HEX_U, iv: hex.iv };
  return [prev, hex, next];
}

export function midiLabel(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return `${noteName(pc)}${octave}`;
}
