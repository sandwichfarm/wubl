import { C, FONT, big, clamp01, hash01, lerp, pct, rrect, type Screen } from '../kit.ts';

const CAB = '#5A2E4A'; // cabinet outline, plug and feet
const PANEL = '#1B222C';
const GRILLE = '#E2362A';
const KNOB = [C.blueHi, C.ochre, C.gray, C.red] as const;
const KX = [196, 226, 257, 288] as const;
const NAMES = ['VOL', 'COMP', 'TONE', 'DRIVE'] as const;

/** A chicken-head style knob: coloured ring with a tab toward the pointer, dark gap, coloured cap, white tick. */
function knob(g: CanvasRenderingContext2D, x: number, y: number, v: number, color: string): void {
  const a = lerp(Math.PI * 0.75, Math.PI * 2.25, clamp01(v)); // 7:30 → 4:30
  const ca = Math.cos(a); const sa = Math.sin(a);
  // ring with a pointed tab
  g.fillStyle = color; g.beginPath(); g.arc(x, y, 10, a + 0.7, a - 0.7 + Math.PI * 2);
  g.lineTo(x + ca * 14, y + sa * 14); g.closePath(); g.fill();
  g.fillStyle = PANEL; g.beginPath(); g.arc(x, y, 7.5, 0, Math.PI * 2); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(x, y, 5.5, 0, Math.PI * 2); g.fill();
  g.fillStyle = C.white; g.save(); g.translate(x + ca * 11.5, y + sa * 11.5); g.rotate(a); g.fillRect(-1.8, -1.8, 3.6, 3.6); g.restore();
}

/** amp: a guitar combo amp (wubl: an effect on the track input) with VOL COMP TONE DRIVE knobs and a value read-out. */
export const screen: Screen = {
  id: 'amp', title: 'amp', kind: 'fx',
  labels: ['volume', 'compressor', 'tone', 'overdrive'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240); g.lineCap = 'round'; g.lineJoin = 'round';
    const v = s.v;
    const sel = s.touched !== undefined && s.touched >= 0 ? s.touched : 0;
    const lvl = clamp01(s.level);

    // coiled cable from the lower left into the input jack
    g.strokeStyle = C.red; g.lineWidth = 2;
    for (let i = 0; i < 19; i++) {
      const u = i / 18;
      const cx = lerp(19, 86, u) + Math.sin(s.t * 3 + i) * lvl * 0.6;
      const cy = lerp(112, 64, u) + u * u * 2 - 4 * Math.sin(u * Math.PI) ;
      g.beginPath(); g.moveTo(cx - 1.5, cy + 4); g.lineTo(cx + 2, cy - 4); g.stroke();
    }
    g.lineWidth = 1.5; g.beginPath(); g.moveTo(86, 62); g.quadraticCurveTo(92, 68, 97, 66); g.quadraticCurveTo(102, 64, 106, 65); g.stroke();
    // plug: purple sleeve, red tip with black rings, jack hole
    g.fillStyle = CAB;
    g.beginPath(); g.moveTo(105, 63); g.lineTo(115, 61); g.lineTo(144, 61); g.lineTo(144, 70); g.lineTo(115, 70); g.lineTo(105, 67); g.closePath(); g.fill();
    g.fillStyle = C.red; g.fillRect(144, 63, 22, 5);
    g.fillStyle = '#000'; g.fillRect(151, 63, 1.5, 5); g.fillRect(157, 63, 1.5, 5); g.fillRect(162, 63, 1.5, 5);

    // cabinet: handle, body outline, feet
    g.strokeStyle = CAB; g.lineWidth = 2;
    g.beginPath(); g.moveTo(195, 31); g.lineTo(196, 26); g.quadraticCurveTo(240, 18, 284, 26); g.lineTo(286, 31); g.stroke();
    rrect(g, 154, 31, 175, 179, 4); g.stroke();
    g.fillStyle = CAB; g.fillRect(170, 214, 16, 7); g.fillRect(297, 214, 16, 7);
    // labels: the selected one is bright and bold
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const lx = [184, 219, 256, 296] as const;
    for (let i = 0; i < 4; i++) {
      g.font = `${i === sel ? 600 : 400} 11px ${FONT}`; g.fillStyle = i === sel ? C.white : '#5E636B';
      g.fillText(NAMES[i]!, lx[i]!, 47);
    }
    // control strip with the input jack, four knobs, three status lamps
    g.fillStyle = PANEL; g.fillRect(159, 51, 165, 28);
    g.fillStyle = '#000'; g.beginPath(); g.arc(171, 65, 5, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 4; i++) knob(g, KX[i]!, 65, v[i]!, KNOB[i]!);
    // lamps: top one lights red with the signal, the others with drive
    g.fillStyle = lvl > 0.2 ? C.red : '#8E8E8E'; g.beginPath(); g.arc(312, 57, 2.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = v[3]! > 0.5 ? C.red : '#8E8E8E'; g.beginPath(); g.arc(312, 64, 2.6, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#8E8E8E'; g.beginPath(); g.arc(312, 71, 2.6, 0, Math.PI * 2); g.fill();

    // speaker grille: 12 x 9 squares; a soft pulse from the centre with level x volume
    const pump = lvl * clamp01(v[0]!);
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 12; col++) {
        const x = 160 + col * 14.1; const y = 83 + row * 14.1;
        const d = Math.hypot(col - 5.5, row - 4) / 7;
        const k = 10 + Math.max(0, 1 - d) * pump * 1.6 - (hash01(row * 12 + col) < v[3]! * 0.15 ? 1 : 0);
        g.fillStyle = GRILLE; g.fillRect(x + (10 - k) / 2, y + (10 - k) / 2, k, k);
      }
    }

    // the touched encoder's value
    big(g, s.text?.[sel] ?? pct(v[sel]!), 400, 166, C.white, 46, 'center');

    // jack icon, top right
    g.fillStyle = '#6E6E6E'; g.fillRect(446, 21, 2, 6);
    g.fillStyle = '#3A3A3A'; g.fillRect(444, 27, 6, 12);
    g.fillStyle = C.red; g.fillRect(444, 39, 6, 2);
    g.fillStyle = '#3A3A3A'; g.fillRect(444, 41, 6, 6);
    g.fillStyle = '#2A2A2A'; g.fillRect(445, 47, 4, 13);
  },
};
