import { ENC, lerp, pct, popup, type Screen } from '../kit.ts';

/** digital: a plum node graph whose points move with the params, plus the side pop-up. */
const EDGE = '#5A3652';
const NODE = { blue: '#3D6596', ochre: '#9A7444', white: '#E4E1D2', red: '#F0402A' } as const;
const POP = ['wave shaper', 'octave', 'detune', 'digital'] as const;

type P = [number, number];
const mix = (a: P, b: P, t: number): P => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

export const screen: Screen = {
  id: 'digital', title: 'digital', kind: 'synth',
  labels: ['wave shaper', 'octave', 'detune and ring modulation', 'digitalness'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const [q, w, e, r] = s.v;
    const wob = (i: number): P => [Math.sin(s.t * 2.1 + i * 1.9) * s.level * 1.5, Math.cos(s.t * 1.7 + i * 2.3) * s.level * 1.5];
    const at = (p: P, i: number): P => { const o = wob(i); return [p[0] + o[0], p[1] + o[1]]; };
    // Q folds the three blue points, W slides the ochre (octave) point, E the white one, R the red one
    const b1 = at([172, lerp(140, 64, q)], 0);
    const b2 = at([lerp(195, 150, q), 169], 1);
    const b3 = at([212, lerp(150, 212, q)], 2);
    const oc = at(mix([290, 140], [385, 20], w), 3);
    const wh = at(mix([160, 40], [212, 70], e), 4);
    const rd = at(mix([205, 160], [260, 100], r), 5);
    const edges: [P, P][] = [[wh, b1], [wh, rd], [b1, b2], [b2, b3], [b3, rd], [b2, oc], [rd, oc]];
    g.strokeStyle = EDGE; g.lineWidth = 1.2;
    for (const [a, b] of edges) { g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); }
    const dot = (p: P, c: string): void => { g.fillStyle = c; g.beginPath(); g.arc(p[0], p[1], 4.6, 0, Math.PI * 2); g.fill(); };
    dot(b1, NODE.blue); dot(b2, NODE.blue); dot(b3, NODE.blue);
    dot(oc, NODE.ochre); dot(wh, NODE.white); dot(rd, NODE.red);
    const k = s.touched !== undefined && s.touched >= 0 ? s.touched : 0;
    popup(g, 396, 17, POP[k]!, s.text?.[k] ?? pct(s.v[k]!), ENC[k]!);
  },
};
