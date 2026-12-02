import { FONT, clamp01, hash01, type Screen } from '../kit.ts';

const WORDS = ['DO YOU', 'BELIEVE'] as const;

/**
 * One glitched line: before each letter a '?' may appear, and spaces may turn
 * into '?'. `frame` picks the pattern; `p` is the chance of a glitch per slot.
 */
function glitch(text: string, line: number, frame: number, p: number): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const h = hash01(frame * 131 + line * 37 + i * 7);
    if (ch === ' ') { out += h < p * 0.3 ? '?' : ' '; continue; }
    if (h < p * 0.6) out += '?';
    // some letters are eaten by a '?' outright
    out += hash01(frame * 59 + line * 11 + i * 13) < p * 0.4 ? '?' : ch;
    // a trailing '?' after the last letter of a line now and then
    if (i === text.length - 1 && hash01(frame * 17 + line * 5 + 99) < p) out += '?';
  }
  return out;
}

/** fazer: salmon glitch text on black that keeps asking "do you believe". */
export const screen: Screen = {
  id: 'fazer', title: 'fazer', kind: 'fx',
  labels: ['frequency', 'feedback', 'speed', 'depth'],
  draw(g, s) {
    g.fillStyle = '#000'; g.fillRect(0, 0, 480, 240);
    const [q, w, e, r] = s.v;
    // SPEED: how often the '?' pattern changes
    const frame = Math.floor(s.t * (0.6 + clamp01(e) * 12));
    // FREQUENCY: how many '?' (glitch density)
    const p = 0.2 + clamp01(q) * 0.45;
    // DEPTH: colour spread (red/blue split) and hue drift
    const spread = clamp01(r) * 2.5;
    const hue = 6 + Math.sin(s.t * (0.5 + e)) * 10 * clamp01(r);
    const lines = [glitch(WORDS[0], 0, frame, p), glitch(WORDS[1], 1, frame, p)];
    g.font = `300 16px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    const draw = (dx: number, dy: number, color: string): void => {
      g.fillStyle = color;
      lines.forEach((l, i) => g.fillText(l, 240 + dx, 115 + i * 20 + dy));
    };
    // FEEDBACK: fading echo copies trailing below-right, more with feedback
    const echoes = Math.round(clamp01(w) * 4);
    const ex = 2 + clamp01(w) * 2;
    for (let k = echoes; k >= 1; k--) {
      g.globalAlpha = 0.1 * (1 - k / (echoes + 1));
      draw(k * ex, k * 1.2, `hsl(${hue} 80% 62%)`);
    }
    // depth split
    if (spread > 0.2) {
      g.globalAlpha = 0.35; g.globalCompositeOperation = 'lighter';
      draw(-spread, 0, `hsl(${hue - 20} 90% 45%)`);
      draw(spread, 0, `hsl(${hue + 190} 60% 40%)`);
      g.globalCompositeOperation = 'source-over';
    }
    // the main text; jitters with the level on glitch frames
    const jit = (hash01(frame * 3 + 1) - 0.5) * 2 * clamp01(s.level);
    g.globalAlpha = 1;
    draw(jit, 0, `hsl(${hue} 82% 64%)`);
  },
};
