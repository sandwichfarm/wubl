import { FONT, hash01, pct, type Screen } from '../kit.ts';

/** cluster: four speech-bubble dials (tail angle = value) over four flat lines whose bumps grow with each param. */
const DIAL = ['#2B4A76', '#A3804F', '#BDBDBD', '#DD262C'] as const;
const TEXT = ['#3D6597', '#A57E4C', '#D0D0D0', '#E2262C'] as const;
const LINE = ['#3B5F94', '#A3804F', '#C4C4C4', '#E0262B'] as const;
const NAMES = ['waves', 'wave env', 'spread', 'unitor'] as const;
const DX = [116, 199, 282, 365] as const;
const LY = [119, 132, 152, 176] as const;
/** Where each line's bumps live: they share a right edge and reach further left line by line. */
const SPAN = [55, 95, 135, 185] as const;
const RIGHT = 308;

function bubble(g: CanvasRenderingContext2D, x: number, y: number, v: number, text: string, fill: string, ink: string): void {
  const r = 12; const a = Math.PI / 2 + v * Math.PI * 2; // tail sweeps clockwise from the bottom
  g.fillStyle = fill; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  g.beginPath();
  g.moveTo(x + Math.cos(a - 0.42) * (r - 1), y + Math.sin(a - 0.42) * (r - 1));
  g.lineTo(x + Math.cos(a) * (r + 5), y + Math.sin(a) * (r + 5));
  g.lineTo(x + Math.cos(a + 0.42) * (r - 1), y + Math.sin(a + 0.42) * (r - 1));
  g.closePath(); g.fill();
  g.fillStyle = ink; g.font = `400 12px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5); g.textBaseline = 'alphabetic';
}

export const screen: Screen = {
  id: 'cluster', title: 'cluster', kind: 'synth',
  labels: ['wave number', 'wave envelope', 'spread', 'unitor'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = 0; i < 4; i++) {
      const v = s.v[i]!;
      bubble(g, DX[i]!, 53, v, s.text?.[i] ?? pct(v), DIAL[i]!, i === 2 ? '#1A1A1A' : '#E8E8E8');
      g.fillStyle = TEXT[i]!; g.font = `400 14px ${FONT}`; g.textAlign = 'center';
      g.fillText(NAMES[i]!.toUpperCase(), DX[i]!, 88);
    }
    // the lines: a flat trace with a run of smooth bumps; height follows the line's param,
    // the run widens a little with SPREAD and the bumps drift and breathe with the level
    const spread = 0.75 + s.v[2] * 0.5;
    for (let i = 0; i < 4; i++) {
      const amp = 1.5 + 11 * s.v[i]!;
      const span = SPAN[i]! * spread; const x0 = RIGHT - span;
      const n = 3 + (i >> 1) + (i === 3 ? 1 : 0);
      const bumps: [number, number, number][] = [];
      for (let k = 0; k < n; k++) {
        const h = hash01(i * 97 + k * 13 + 5);
        const c = x0 + span * ((k + 0.5) / n) + (h - 0.5) * span / n * 0.6 + Math.sin(s.t * 0.9 + k * 1.7 + i) * 2;
        const wdt = (span / n) * (0.28 + 0.2 * hash01(i * 31 + k * 7 + 2));
        const sign = k === 0 || hash01(i * 53 + k * 11) > 0.38 ? 1 : -0.7;
        bumps.push([c, wdt, sign * (0.6 + 0.4 * h)]);
      }
      const breathe = 0.8 + 0.2 * s.level;
      g.strokeStyle = LINE[i]!; g.lineWidth = 1.5; g.beginPath();
      for (let x = 15; x <= 468; x += 1.5) {
        let d = 0;
        for (const [c, wd, a] of bumps) { const u = (x - c) / wd; d += a * Math.exp(-u * u); }
        const y = LY[i]! - d * amp * breathe;
        x === 15 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
    }
  },
};
