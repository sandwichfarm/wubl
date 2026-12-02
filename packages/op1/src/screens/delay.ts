import { C, big, clear, label, levelBar, pct, rrect, type Screen } from '../kit.ts';

/** delay: echo rings on a dark-blue square, RANGE ms, SPEED, FEEDBACK, LEVEL bar. */
export const screen: Screen = {
  id: 'delay', title: 'delay', kind: 'fx',
  labels: ['range', 'speed', 'feedback', 'level'],
  draw(g, s) {
    clear(g);
    const [q, w, e, r] = s.v;
    const t = s.text;
    label(g, 'range', 30, 36, C.blue, 13);
    label(g, t?.[0] ?? `${Math.round(10 + q * 990)} ms`, 30, 50, C.blueHi, 13);
    label(g, 'speed', 30, 140, C.ochre, 13);
    big(g, t?.[1] ?? pct(w), 26, 186, C.white);
    label(g, 'feedback', 458, 36, C.gray, 13, 'right');
    big(g, t?.[2] ?? pct(e), 458, 82, C.white, 46, 'right');
    label(g, 'level', 458, 140, C.red, 13, 'right');
    levelBar(g, 430, 154, r, 12);
    // stage
    const sx = 148; const sy = 16; const sw = 200; const sh = 200;
    rrect(g, sx, sy, sw, sh, 4); g.fillStyle = '#0D1B2C'; g.fill();
    g.save(); rrect(g, sx, sy, sw, sh, 4); g.clip();
    const cx = sx + sw * 0.62; const cy = sy + sh * 0.62;
    // rings expand from the red dot; spacing follows RANGE, motion follows SPEED, count follows FEEDBACK
    const n = 3 + Math.round(e * 5);
    const step = 10 + q * 26;
    const phase = (s.t * (0.2 + w * 1.6)) % 1;
    for (let i = n - 1; i >= 0; i--) {
      const rad = 8 + (i + phase) * step;
      const off = (i + phase) * step * 0.35; // rings drift up-left as they grow
      g.strokeStyle = i === n - 2 ? C.blueHi : '#000'; g.lineWidth = 1.5;
      g.beginPath(); g.arc(cx - off, cy - off, rad, 0, Math.PI * 2); g.stroke();
    }
    g.restore();
    g.strokeStyle = '#000'; g.lineWidth = 1.5; g.beginPath(); g.arc(cx, cy, 11, 0, Math.PI * 2); g.stroke();
    g.fillStyle = C.red; g.beginPath(); g.arc(cx, cy, 5 + s.level * 3, 0, Math.PI * 2); g.fill();
  },
};
