import { C, FONT, clamp01, hash01, lerp, type Screen } from '../kit.ts';

/** dna: a strand of hex tiles hanging off a row of 4s; WAVE NUMBER reshuffles it, NOISE fills the red bar. */
const TILE = { blue: '#2E4D78', ochre: '#A3804F', gray: '#BDBDBD', red: '#EE3F28' } as const;
type Tone = keyof typeof TILE;
const COL0 = 122.5; const STEP = 18.8; const COLS = 13;
const TOP = 101; const ROW2 = 145; const ROW3 = 172; const HALF = 8;
/** The OP-1 font draws its hex 6 with a flat top, which reads as this glyph. */
const HEX = ['3', '4', '5', 'Б', 'D', 'E'] as const;

function tile(g: CanvasRenderingContext2D, x: number, y: number, tone: Tone, text: string, dark: boolean): void {
  g.fillStyle = TILE[tone]; g.fillRect(x - HALF, y - HALF, HALF * 2, HALF * 2);
  g.fillStyle = dark ? '#161616' : '#EDEDED'; g.font = `300 14px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x, y + 0.5); g.textBaseline = 'alphabetic';
}

/** Pick a tile colour; FILTER (Q) makes blue tiles more common. */
function tone(h: number, q: number): Tone {
  const pb = 0.12 + q * 0.55;
  if (h < pb) return 'blue';
  const u = (h - pb) / (1 - pb);
  return u < 0.42 ? 'ochre' : u < 0.72 ? 'red' : 'gray';
}

export const screen: Screen = {
  id: 'dna', title: 'dna', kind: 'synth',
  labels: ['filter', 'wave number', 'wave modifier', 'noise'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'butt';
    const [q, w, e, r] = s.v;
    g.font = `400 13px ${FONT}`; g.textAlign = 'center';
    g.fillStyle = '#4A4A4A'; g.fillText('CPU ID', 240, 50);
    g.fillStyle = '#3E6597'; g.textAlign = 'left'; g.fillText('FILTER', 36, 127);
    const n = Math.round(clamp01(w) * 99); // wave number seeds the strand
    const m = Math.round(clamp01(e) * 99); // wave modifier reseeds the hanging digits
    for (let i = 0; i < COLS; i++) {
      const x = COL0 + i * STEP;
      const hr = hash01(n * 131 + i * 7 + 1);
      const ty = TOP - (hr < 0.1 ? 13 : hr < 0.18 ? 9 : 0);
      const hk = hash01(m * 977 + n * 31 + i * 13 + 3);
      const kind = hk < 0.09 ? 'dot' : hk < 0.32 ? 'row3' : 'row2';
      const by = kind === 'dot' ? 122 : kind === 'row3' ? ROW3 : ROW2;
      g.strokeStyle = '#4C4C4C'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(x, ty + HALF); g.lineTo(x, kind === 'dot' ? by : by - HALF); g.stroke();
      const tt = tone(hash01(n * 17 + i * 29 + 11), q);
      tile(g, x, ty, tt, '4', tt === 'gray');
      if (kind === 'dot') {
        g.fillStyle = '#3A3A3E'; g.beginPath(); g.arc(x, by, 5, 0, Math.PI * 2); g.fill();
      } else {
        const bt = tone(hash01(m * 41 + n * 7 + i * 19 + 5), q);
        tile(g, x, by, bt, HEX[Math.floor(hash01(m * 59 + n * 3 + i * 23) * HEX.length)]!, false);
      }
    }
    // wave number / wave modifier markers
    g.fillStyle = C.ochre; g.beginPath(); g.arc(385, lerp(128, 70, w), 4.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#BDBDBD'; g.beginPath(); g.arc(385, lerp(176, 136, e), 4.5, 0, Math.PI * 2); g.fill();
    // noise bar: dim plum track, red from the bottom
    const y0 = 85; const y1 = 163; const ry = lerp(y1, y0, clamp01(r * (0.94 + 0.06 * s.level)));
    g.lineWidth = 2;
    g.strokeStyle = '#4A2236'; g.beginPath(); g.moveTo(435, y0); g.lineTo(435, ry); g.stroke();
    g.strokeStyle = C.red; g.beginPath(); g.moveTo(435, ry); g.lineTo(435, y1); g.stroke();
  },
};
