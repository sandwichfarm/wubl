import { C, ENC, big, clamp01, pct, popup, type Screen } from '../kit.ts';

/** fm: four wireframe operator cubes; TOPOLOGY (E) rearranges them, each shows its value; side pop-up. */
const EDGE = '#2F5080';
const INNER = '#4A4C56';
const S = 46; // cube edge length (hex is 2S tall)
const CX = 250; const CY = 123;
const POP = ['fm amt.', 'freq', 'topology', 'detune'] as const;
const INK = ['#3A5F95', C.ochre, '#E8E8E8', '#E3262C'] as const;
/**
 * Cube centres per topology, as offsets from (CX, CY), in Q W E R order
 * (blue, ochre, white, red). Topology 3 is the guide's picture.
 */
const LAYOUTS: readonly (readonly [number, number])[][] = [
  [[-80, 0], [80, 0], [0, -46], [0, 46]],
  [[-95, 45], [32, -14], [-32, 14], [95, -45]],
  [[-70, 35], [70, -35], [0, 0], [-70, -35]],
  [[-70, 33], [70, -33], [0, 0], [-66, -41]],
  [[-108, 0], [36, 0], [-36, 0], [104, 0]],
  [[-40, 46], [40, -46], [40, 46], [-40, -46]],
  [[0, 60], [70, -10], [0, 0], [-70, -10]],
  [[-35, 38], [35, -38], [35, 38], [-35, -38]],
];

function cube(g: CanvasRenderingContext2D, x: number, y: number): void {
  const dx = S * 0.866; const dy = S * 0.5;
  // hidden-and-front "Y"s first, the outline over them
  g.strokeStyle = INNER; g.lineWidth = 1.1; g.beginPath();
  g.moveTo(x, y); g.lineTo(x, y - S); g.moveTo(x, y); g.lineTo(x - dx, y + dy); g.moveTo(x, y); g.lineTo(x + dx, y + dy);
  g.moveTo(x, y); g.lineTo(x - dx, y - dy); g.moveTo(x, y); g.lineTo(x + dx, y - dy); g.moveTo(x, y); g.lineTo(x, y + S);
  g.stroke();
  g.strokeStyle = EDGE; g.lineWidth = 1.3; g.beginPath();
  g.moveTo(x, y - S); g.lineTo(x + dx, y - dy); g.lineTo(x + dx, y + dy); g.lineTo(x, y + S);
  g.lineTo(x - dx, y + dy); g.lineTo(x - dx, y - dy); g.closePath(); g.stroke();
}

export const screen: Screen = {
  id: 'fm', title: 'fm', kind: 'synth',
  labels: ['fm amount', 'frequency', 'topology', 'detune'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    const lay = LAYOUTS[Math.min(LAYOUTS.length - 1, Math.floor(clamp01(e) * LAYOUTS.length))]!;
    const pos = lay.map(([ox, oy], i) => [CX + ox, CY + oy + Math.sin(s.t * 2 + i * 1.6) * s.level * 1.2] as const);
    for (const [x, y] of pos) cube(g, x, y);
    const text = [
      s.text?.[0] ?? Math.round(clamp01(q) * 15).toString(16).toUpperCase(),
      s.text?.[1] ?? String(Math.round(clamp01(w) * 9)),
      s.text?.[2] ?? pct(e),
      s.text?.[3] ?? String(Math.round(clamp01(r) * 9)),
    ];
    pos.forEach(([x, y], i) => big(g, text[i]!, x, y + 14, INK[i]!, 42, 'center'));
    const k = s.touched !== undefined && s.touched >= 0 ? s.touched : 0;
    popup(g, 396, 17, POP[k]!, s.text?.[k] ?? pct(s.v[k]!), ENC[k]!);
  },
};
