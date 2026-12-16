// Renders a terminal recording (the raw bytes `script` captured, escape codes and all) as a PNG,
// headless. It understands what wubl-flash prints: colours (SGR 0/1, 38;2 and 38;5), carriage
// return, erase line / below, cursor up. Block and box glyphs are drawn as shapes, so they tile
// the way they do in a real terminal whatever fonts are installed.
//
//   node iso/test/terminal-shot.mjs flash.ansi out.png [--until TEXT [--nth N]] [--cols 84]
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: opt, positionals: [input, output] } = parseArgs({ allowPositionals: true, options: {
  until: { type: 'string' }, nth: { type: 'string', default: '1' }, cols: { type: 'string', default: '84' }, title: { type: 'string', default: 'wubl-flash' },
} });
let text = readFileSync(input, 'utf8').replace(/\r\n/g, '\n');
if (opt.until) {
  let at = -1;
  for (let i = 0; i < Number(opt.nth); i++) at = text.indexOf(opt.until, at + 1);
  if (at < 0) throw new Error(`"${opt.until}" not found`);
  text = text.slice(0, at + opt.until.length);
}

const palette256 = n => {
  const base = ['#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5', '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff'];
  if (n < 16) return base[n];
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  n -= 16; const s = [0, 95, 135, 175, 215, 255];
  return `rgb(${s[Math.floor(n / 36)]},${s[Math.floor(n / 6) % 6]},${s[n % 6]})`;
};
const DEFAULT = '#EDEDF0';
const lines = [[]];
let row = 0, col = 0, style = { fg: DEFAULT, bold: false };
const line = () => (lines[row] ??= []);
for (let i = 0; i < text.length; i++) {
  const ch = text[i];
  if (ch === '\x1b') {
    const m = /^\x1b\[([0-9;?]*)([A-Za-z])/.exec(text.slice(i, i + 32));
    if (!m) continue;
    i += m[0].length - 1;
    const [, params, cmd] = m;
    const n = params === '' ? 1 : Number(params.split(';')[0]);
    if (cmd === 'A') row = Math.max(0, row - n);
    else if (cmd === 'K') { lines[row] = []; }
    else if (cmd === 'J') { lines.length = row + 1; lines[row] = line().slice(0, col); }
    else if (cmd === 'm') {
      const p = (params || '0').split(';').map(Number);
      for (let k = 0; k < p.length; k++) {
        if (p[k] === 0) style = { fg: DEFAULT, bold: false };
        else if (p[k] === 1) style = { ...style, bold: true };
        else if (p[k] === 38 && p[k + 1] === 2) { style = { ...style, fg: `rgb(${p[k + 2]},${p[k + 3]},${p[k + 4]})` }; k += 4; }
        else if (p[k] === 38 && p[k + 1] === 5) { style = { ...style, fg: palette256(p[k + 2]) }; k += 2; }
      }
    }
    continue;
  }
  if (ch === '\r') { col = 0; continue; }
  if (ch === '\n') { row++; col = 0; line(); continue; }
  if (ch < ' ') continue;
  line()[col++] = { ch, ...style };
}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const shape = { '█': 'full', '▀': 'top', '▄': 'bottom', '░': 'shade', '─': 'h', '│': 'v', '┌': 'tl', '┐': 'tr', '└': 'bl', '┘': 'br', '■': 'square' };
const html = lines.map(l => {
  let out = '';
  for (let c = 0; c < l.length; c++) {
    const cell = l[c] ?? { ch: ' ', fg: DEFAULT };
    const k = shape[cell.ch];
    out += k ? `<i class="${k}" style="color:${cell.fg}"></i>`
      : `<span style="color:${cell.fg}${cell.bold ? ';font-weight:700' : ''}">${esc(cell.ch)}</span>`;
  }
  return `<div class="row">${out || '&nbsp;'}</div>`;
}).join('');
const font = new URL('../../apps/studio/node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', import.meta.url);
const bold = new URL('../../apps/studio/node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2', import.meta.url);
const page = `<!doctype html><style>
@font-face { font-family: JB; src: url(data:font/woff2;base64,${readFileSync(font).toString('base64')}); font-weight: 400 }
@font-face { font-family: JB; src: url(data:font/woff2;base64,${readFileSync(bold).toString('base64')}); font-weight: 700 }
body { margin: 0; background: #050507; padding: 28px; display: inline-block }
.win { background: #0A0A0C; border: 1px solid #22222A; border-radius: 10px; overflow: hidden; box-shadow: 0 20px 60px #0008 }
.bar { height: 30px; display: flex; align-items: center; gap: 8px; padding: 0 14px; background: #0F0F12; border-bottom: 1px solid #22222A; font: 12px JB; color: #9A9AA6 }
.bar b { width: 11px; height: 11px; border-radius: 50%; background: #2A2A32; display: inline-block }
.bar span { margin-left: 10px }
.term { padding: 14px 18px 18px; width: ${Number(opt.cols)}ch; font: 15px/22px JB, Menlo, 'DejaVu Sans Mono', monospace; white-space: pre }
.row { height: 22px }
i { display: inline-block; width: 1ch; height: 22px; vertical-align: top; position: relative }
i.full { background: currentColor } i.top { background: linear-gradient(currentColor 50%, transparent 50%) }
i.bottom { background: linear-gradient(transparent 50%, currentColor 50%) } i.shade { background: currentColor; opacity: .55 }
i.square::after { content: ''; position: absolute; left: 15%; right: 15%; top: 30%; bottom: 30%; background: currentColor }
i.h::after, i.tl::after, i.tr::after, i.bl::after, i.br::after { content: ''; position: absolute; top: 50%; height: 1px; background: currentColor; left: 0; right: 0 }
i.v::before, i.tl::before, i.tr::before, i.bl::before, i.br::before { content: ''; position: absolute; left: 50%; width: 1px; background: currentColor; top: 0; bottom: 0 }
i.tl::after, i.bl::after { left: 50% } i.tr::after, i.br::after { right: 50% }
i.tl::before, i.tr::before { top: 50% } i.bl::before, i.br::before { bottom: 50% }
</style><div class="win"><div class="bar"><b></b><b></b><b></b><span>${esc(opt.title)}</span></div><div class="term">${html}</div></div>`;

const browser = await chromium.launch({ headless: true });
const p = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1200, height: 800 } });
await p.setContent(page);
await p.evaluate(() => document.fonts.ready);
const box = await p.locator('body').boundingBox();
writeFileSync(output, await p.screenshot({ clip: { x: 0, y: 0, width: Math.ceil(box.width), height: Math.ceil(box.height) } }));
await browser.close();
console.log(output);
