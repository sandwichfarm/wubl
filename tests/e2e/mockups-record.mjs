// Mockups for the RECORD view (better sampling), drawn into real studio screenshots (headless; never opens a window).
// The studio is set up for real; the centre pane's body is replaced with a drawn RECORD view in the studio's style.
//
//   node tests/e2e/mockups-record.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4319';
const BASE = `http://127.0.0.1:${PORT}`;
const out = join(root, 'docs/record');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

const CSS = `
.rv { position: absolute; inset: 0; display: grid; grid-template-rows: auto auto 1fr auto; background: var(--ground); font-family: var(--mono); color: var(--text); z-index: 50; }
.rv .bar { display: flex; align-items: center; gap: 14px; padding: 7px 10px; border-bottom: 1px solid var(--line); background: var(--panel); flex-wrap: nowrap; }
.rv .lab { font: 700 9px var(--mono); letter-spacing: .12em; color: var(--muted); text-transform: uppercase; }
.rv .grp { display: flex; align-items: center; gap: 6px; }
.rv .chs { display: flex; gap: 2px; }
.rv .chs span, .rv .sel { height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); background: var(--cell); border-radius: 2px; font: 700 10px var(--mono); color: var(--soft); padding: 0 6px; white-space: nowrap; }
.rv .chs span.on { background: var(--text); color: var(--ground); }
.rv .chs span.dis { opacity: .35; }
.rv .sel { color: var(--text); gap: 6px; }
.rv .sel::after { content: '▾'; color: var(--muted); }
.rv .meter { width: 220px; height: 10px; background: var(--cell); border: 1px solid var(--line2); position: relative; }
.rv .meter i { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, var(--green) 0 70%, var(--yellow) 70% 88%, var(--pink) 88%); }
.rv .meter b { position: absolute; top: -2px; bottom: -2px; width: 2px; background: var(--text); }
.rv .db { font: 700 11px var(--mono); min-width: 52px; }
.rv .stage { position: relative; overflow: hidden; border-bottom: 1px solid var(--line); }
.rv .stage .scope { position: absolute; left: 0; top: 0; bottom: 0; right: 224px; }
.rv .stage .scope svg { width: 100%; height: 100%; display: block; }
.rv .side { background: var(--ground); }
.rv .side { position: absolute; right: 14px; top: 14px; bottom: 14px; width: 190px; display: flex; flex-direction: column; gap: 10px; align-items: stretch; }
.rv .big { height: 64px; border-radius: 4px; display: flex; align-items: center; justify-content: center; gap: 10px; font: 800 18px var(--mono); letter-spacing: .1em; border: 2px solid var(--pink); color: var(--pink); background: #FF3DA814; }
.rv .big.on { background: var(--pink); color: #000; }
.rv .big.dim { border-color: var(--line2); color: var(--muted); background: var(--cell); }
.rv .clock { font: 800 34px var(--mono); text-align: right; letter-spacing: .02em; }
.rv .clock small { display: block; font: 700 10px var(--mono); color: var(--muted); letter-spacing: .12em; }
.rv .hint { font: 600 10px var(--mono); color: var(--muted); line-height: 1.5; text-align: right; }
.rv .hint b { color: var(--text); }
.rv .card { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 440px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.6); padding: 16px 18px; display: flex; flex-direction: column; gap: 10px; }
.rv .card h3 { margin: 0; font: 800 13px var(--mono); letter-spacing: .1em; }
.rv .card p { margin: 0; font: 500 12px var(--sans); color: var(--soft); line-height: 1.45; }
.rv .btn { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 10px var(--mono); letter-spacing: .06em; color: var(--text); white-space: nowrap; }
.rv .btn.hot { background: var(--orange); color: #000; border-color: var(--orange); }
.rv .btn.pink { background: var(--pink); color: #000; border-color: var(--pink); }
.rv .btn.ghost { color: var(--muted); }
.rv .takes { display: flex; gap: 8px; padding: 8px 10px; background: var(--panel); align-items: stretch; min-height: 74px; }
.rv .take { width: 170px; border: 1px solid var(--line2); background: var(--cell); border-radius: 3px; padding: 5px 7px; display: flex; flex-direction: column; gap: 3px; }
.rv .take.on { border-color: var(--pink); }
.rv .take .n { font: 700 10px var(--mono); display: flex; justify-content: space-between; }
.rv .take .w { font: 600 9px var(--mono); color: var(--muted); }
.rv .take svg { height: 22px; width: 100%; }
.rv .into { font: 600 10px var(--mono); color: var(--muted); }
.rv .into b { color: var(--yellow); }
.rv .count { position: absolute; left: 40%; top: 50%; transform: translate(-50%, -50%); text-align: center; }
.rv .count .num { font: 800 120px var(--mono); color: var(--text); line-height: 1; }
.rv .count .dots { display: flex; gap: 14px; justify-content: center; margin-top: 10px; }
.rv .count .dots i { width: 16px; height: 16px; border-radius: 50%; background: var(--line2); }
.rv .count .dots i.on { background: var(--yellow); }
.rv .count .sub { font: 700 11px var(--mono); color: var(--muted); letter-spacing: .1em; margin-top: 12px; }
.rv .acts { display: flex; flex-direction: column; gap: 6px; }
.rv .acts .btn { justify-content: center; height: 28px; }
.mk { position: fixed; z-index: 6000; font-family: var(--mono); color: var(--text); }
.mk.note { background: #FFD21F; color: #000; font: 700 11px var(--mono); padding: 6px 9px; border-radius: 3px; max-width: 340px; line-height: 1.35; box-shadow: 0 6px 18px rgba(0,0,0,.5); }
.mk.note::before { content: 'NEW  '; letter-spacing: .1em; font-size: 9px; }
.mk.ring { border: 2px dashed #FFD21F; border-radius: 4px; pointer-events: none; }
.mk.chip { background: var(--pink); color: #000; font: 800 11px var(--mono); letter-spacing: .06em; padding: 0 9px; height: 22px; display: flex; align-items: center; gap: 6px; border-radius: 2px; }
.mk.panel { background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.6); padding: 3px; }
.mk .i { display: flex; align-items: center; gap: 8px; padding: 5px 9px; border-radius: 2px; font: 600 11px var(--mono); white-space: nowrap; }
.mk .i.h { background: var(--line2); color: var(--pink); }
.mk .k { color: var(--muted); margin-left: auto; }
.mk .s { height: 1px; background: var(--line2); margin: 3px 4px; }
`;

// Deterministic noise.
let seed = 11;
const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
/** A waveform as mirrored bars: `env(x)` 0..1 for x in 0..1, n bars across w×h. */
function wave(w, h, n, env, color, x0 = 0) {
  let d = '';
  const bw = w / n;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0.01, env(i / n) * (0.55 + 0.45 * Math.abs(noise())));
    const y = (h / 2) * a;
    d += `<rect x="${(x0 + i * bw).toFixed(1)}" y="${(h / 2 - y).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${(2 * y).toFixed(1)}"/>`;
  }
  return `<g fill="${color}">${d}</g>`;
}
// A spoken / sung phrase: syllables with gaps.
const voice = (x) => { const s = Math.sin(x * Math.PI * 9) ** 2; const g = (x > 0.42 && x < 0.5) || x > 0.93 ? 0.04 : 1; return Math.min(1, s * g * 0.9 + 0.05); };
const room = () => 0.05;

function bars(W, H, n, from = 0) {
  let g = '';
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * W;
    g += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#2A2A32" stroke-width="1"/><text x="${x + 4}" y="12" fill="#9A9AA6" font-size="9" font-family="JetBrains Mono" font-weight="700">${from + i}</text>`;
  }
  return g;
}

const inputBar = ({ level = 0.62, db = '-12 dB', live = 'LIVE', liveColor = 'var(--green)', monitor = 'OFF' } = {}) => `
  <div class="bar">
    <span class="grp"><span class="lab">Input</span><span class="sel">MacBook Pro Microphone</span></span>
    <span class="grp"><span class="chs"><span class="on">MONO</span></span></span>
    <span class="grp"><span class="lab" style="color:${liveColor}">● ${live}</span><span class="meter"><i style="width:${level * 100}%"></i><b style="left:${Math.min(99, level * 100 + 8)}%"></b></span><span class="db">${db}</span></span>
    <span class="grp"><span class="lab">Monitor</span><span class="chs"><span class="${monitor === 'OFF' ? 'on' : ''}">OFF</span><span class="${monitor === 'ON' ? 'on' : ''}">ON</span></span></span>
  </div>`;
const intoBar = ({ start = 'SONG', count = '1 BAR', length = 'OPEN', into = '<b>SAMPLE</b> · new track 5 · slot 5', why = 'KIT plays notes on its drums, so the take goes on a new track' } = {}) => `
  <div class="bar">
    <span class="grp"><span class="lab">Into</span><span class="sel">${into.replace(/<[^>]+>/g, '')}</span></span>
    <span class="into">${why}</span>
    <span style="flex:1"></span>
    <span class="grp"><span class="lab">Start</span><span class="chs"><span class="${start === 'NOW' ? 'on' : ''}">NOW</span><span class="${start === 'SONG' ? 'on' : ''}">WITH SONG</span></span></span>
    <span class="grp"><span class="lab">Count-in</span><span class="chs"><span class="${count === 'OFF' ? 'on' : ''}">OFF</span><span class="${count === '1 BAR' ? 'on' : ''}">1 BAR</span></span></span>
    <span class="grp"><span class="lab">Length</span><span class="chs">${['OPEN', '1', '2', '4', '8'].map((l) => `<span class="${length === l ? 'on' : ''}">${l}</span>`).join('')}</span></span>
  </div>`;
const takeCard = (n, dur, where, on = false, kept = true) => {
  seed = 100 + n;
  return `<div class="take${on ? ' on' : ''}"><span class="n"><span>TAKE ${n}</span><span>${dur}</span></span><svg viewBox="0 0 156 22" preserveAspectRatio="none">${wave(156, 22, 52, voice, on ? '#FF3DA8' : '#9A9AA6')}</svg><span class="w">${kept ? '→ ' + where : 'SAMPLES only'}</span></div>`;
};
const takes = (list = []) => `<div class="takes"><span class="lab" style="writing-mode:vertical-rl;transform:rotate(180deg);text-align:center">Takes</span>${list.length ? list.join('') : '<span class="into" style="align-self:center">No takes yet. Each take is saved in SAMPLES too, so nothing you record is lost.</span>'}</div>`;

/** The RECORD view in a given state. */
function view(state) {
  const W = 760, H = 250;
  seed = 3;
  if (state === 'asking' || state === 'denied') {
    const card = state === 'asking'
      ? `<div class="card"><h3>ALLOW THE MICROPHONE</h3><p>The browser is asking whether wubl may use your microphone. Answer its prompt near the address bar. Nothing is recorded until you press REC.</p><div style="display:flex;gap:8px"><span class="btn ghost">WAITING FOR THE BROWSER…</span></div></div>`
      : `<div class="card" style="border-color:var(--pink)"><h3 style="color:var(--pink)">MICROPHONE BLOCKED</h3><p>The browser said no. To record, allow the microphone for this site: click the icon at the left of the address bar, set Microphone to Allow, then try again.</p><p style="font:600 10px var(--mono);color:var(--muted)">In the desktop app: System Settings › Privacy &amp; Security › Microphone › wubl.</p><div style="display:flex;gap:8px"><span class="btn hot">TRY AGAIN</span><span class="btn">IMPORT A FILE INSTEAD</span></div></div>`;
    return `${inputBar({ level: 0, db: '—', live: state === 'asking' ? 'ASKING' : 'BLOCKED', liveColor: state === 'asking' ? 'var(--yellow)' : 'var(--pink)' })}${intoBar()}<div class="stage">${card}</div>${takes()}`;
  }
  if (state === 'ready') {
    const scope = `<div class="scope"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#2A2A32"/>${wave(W, H, 190, (x) => (x > 0.7 ? voice(x * 3) * 0.7 : room()), '#4A4A55')}</svg></div>`;
    return `${inputBar()}${intoBar()}<div class="stage">${scope}<div class="side"><div class="clock">0:00<small>READY</small></div><div class="big">● REC</div><div class="hint"><b>ENTER</b> record · <b>ENTER</b> again stops<br>input shows live before you record</div></div></div>${takes()}`;
  }
  if (state === 'count') {
    return `${inputBar({ level: 0.2, db: '-31 dB' })}${intoBar()}<div class="stage"><div class="count"><div class="num">3</div><div class="dots"><i class="on"></i><i class="on"></i><i class="on"></i><i></i></div><div class="sub">COUNT-IN · RECORDING STARTS AT BAR 5</div></div><div class="side"><div class="clock">−0:01<small>COUNT-IN</small></div><div class="big on">● ARMED</div><div class="hint"><b>ENTER</b> or <b>ESC</b> cancels</div></div></div>${takes([takeCard(1, '0:04', 'SAMPLE slot 4')])}`;
  }
  if (state === 'recording') {
    const svg = `<div class="scope"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bars(W, H, 4, 5)}<line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#2A2A32"/>${wave(W * 0.62, H, 120, voice, '#FF3DA8')}<line x1="${W * 0.62}" y1="0" x2="${W * 0.62}" y2="${H}" stroke="#FF3DA8" stroke-width="2"/></svg></div>`;
    return `${inputBar({ level: 0.78, db: '-6 dB' })}${intoBar()}<div class="stage">${svg}<div class="side"><div class="clock" style="color:var(--pink)">0:05.1<small>RECORDING · BAR 7.2</small></div><div class="big on">■ STOP</div><div class="hint">stops at the end of the bar<br><b>ENTER</b> twice stops at once · <b>ESC</b> throws it away</div></div></div>${takes([takeCard(1, '0:04', 'SAMPLE slot 4')])}`;
  }
  if (state === 'review') {
    const full = (x) => (x < 0.06 || x > 0.94 ? 0.03 : voice((x - 0.06) / 0.88));
    const svg = `<div class="scope"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${bars(W, H, 4, 5)}<rect x="0" y="0" width="${W * 0.06}" height="${H}" fill="#000" opacity=".55"/><rect x="${W * 0.94}" y="0" width="${W * 0.06}" height="${H}" fill="#000" opacity=".55"/><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#2A2A32"/>${wave(W, H, 190, full, '#EDEDF0')}<rect x="${W * 0.06 - 2}" y="0" width="3" height="${H}" fill="#FF6B1A"/><rect x="${W * 0.94}" y="0" width="3" height="${H}" fill="#FF6B1A"/><rect x="${W * 0.3}" y="0" width="2" height="${H}" fill="#1FD18A"/></svg></div>`;
    return `${inputBar({ level: 0.1, db: '-40 dB' })}${intoBar()}<div class="stage">${svg}<div class="side"><div class="clock">0:08.0<small>TAKE 2 · 4 BARS · KEPT</small></div><div class="acts"><span class="btn">▶ PLAY TAKE</span><span class="btn hot">✓ IN SAMPLE SLOT 5</span><span class="btn">OPEN IN WAVE</span><span class="btn">SLICE → STEPS</span><span class="btn ghost">✕ DISCARD</span></div><div class="big" style="height:44px;font-size:14px">● RECORD AGAIN</div></div></div>${takes([takeCard(1, '0:04', 'SAMPLE slot 4'), takeCard(2, '0:08', 'SAMPLE slot 5', true)])}`;
  }
  return '';
}

const shotPath = (n) => join(out, n);

try {
  for (let i = 0; i < 300; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${BASE}/?starter`);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 5, null, { timeout: 30000 });
  await page.addStyleTag({ content: CSS });
  await page.waitForTimeout(800);

  const clear = () => page.evaluate(() => { document.querySelectorAll('.mk, .rv').forEach((e) => e.remove()); document.querySelectorAll('[data-mk-tab]').forEach((e) => e.remove()); });
  /** A 5 RECORD tab in the header, after 4 TRACKER. */
  const tab = (on) => page.evaluate((on) => {
    const t = document.querySelector('[data-view-tab="tracker"]');
    if (!t) return;
    const b = t.cloneNode(true);
    b.setAttribute('data-mk-tab', '');
    b.removeAttribute('data-view-tab');
    b.innerHTML = '<span style="color:var(--muted)">5</span> RECORD';
    b.classList.toggle('on', on);
    if (on) document.querySelectorAll('[data-view-tab]').forEach((e) => e.classList.remove('on'));
    t.after(b);
  }, on);
  /** Replace the centre pane's body (and its tabs' state) with the RECORD view. */
  const centre = (html) => page.evaluate((html) => {
    const panes = [...document.querySelectorAll('.body')];
    const body = panes.find((b) => b.querySelector('[data-drop-cell]')) ?? panes[1];
    body.style.position = 'relative';
    const d = document.createElement('div');
    d.className = 'rv';
    d.innerHTML = html;
    body.appendChild(d);
    const bar = body.parentElement?.querySelector('.bar');
    if (bar) {
      const title = bar.querySelector('.title');
      if (title) title.textContent = 'RECORD';
      bar.querySelectorAll('[role=tab]').forEach((b) => b.classList.remove('on'));
    }
  }, html);
  const draw = (items) => page.evaluate((items) => {
    for (const it of items) {
      const d = document.createElement('div');
      d.className = 'mk ' + (it.cls ?? 'panel');
      Object.assign(d.style, { left: it.x + 'px', top: it.y + 'px' });
      if (it.w) d.style.width = it.w + 'px';
      if (it.h) d.style.height = it.h + 'px';
      d.innerHTML = it.html ?? '';
      document.body.appendChild(d);
    }
  }, items);
  const rect = (sel) => page.evaluate((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; }, sel);
  const shot = async (name) => { await page.mouse.move(1, 1); await page.waitForTimeout(250); await page.screenshot({ path: shotPath(name) }); console.log(name); await clear(); };

  // 1. Every way in opens the RECORD view; nothing starts by itself.
  await tab(false);
  const file = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent?.trim().startsWith('FILE')); const r = b?.getBoundingClientRect(); return r ? { x: r.x, y: r.y + r.height } : null; });
  const rec5 = await rect('[data-mk-tab]');
  await draw([
    { x: file.x - 150, y: file.y + 4, w: 240, html: `<div class="i">New project</div><div class="i">Projects…</div><div class="i">Import audio…<span class="k">⌘I</span></div><div class="i h">● Record…<span class="k">5</span></div><div class="i">Bounce to audio…<span class="k">⌘B</span></div><div class="s"></div><div class="i">Export…</div>` },
    { cls: 'ring', x: rec5.x - 3, y: rec5.y - 3, w: rec5.width + 6, h: rec5.height + 6 },
    { cls: 'note', x: rec5.x - 60, y: rec5.y + rec5.height + 10, html: 'A RECORD view (5). FILE › Record…, the ● button with nothing armed, and a cell\'s "Record a take here" all open it. Nothing records by itself: you see the input first, then press REC.' },
  ]);
  await shot('mock-1-entry.png');

  // 2-3. Asking for the mic, then blocked with a way out.
  await tab(true); await centre(view('asking'));
  await shot('mock-2-asking.png');
  await tab(true); await centre(view('denied'));
  await shot('mock-3-blocked.png');

  // 4. Ready: live input, where the take goes (decided before recording).
  await tab(true); await centre(view('ready'));
  const into = await page.evaluate(() => { const r = document.querySelector('.rv .into')?.getBoundingClientRect(); return r ? { x: r.x, y: r.y + r.height } : null; });
  await draw([{ cls: 'note', x: into.x, y: into.y + 8, html: 'Where the take goes is decided before you record, and shown here. INTO picks another track or slot. The input meter and scope run as soon as the view opens, so you can see the mic is working.' }]);
  await shot('mock-4-ready.png');

  // 5. Count-in.
  await tab(true); await centre(view('count'));
  await shot('mock-5-count-in.png');

  // 6. Recording.
  await tab(true); await centre(view('recording'));
  await shot('mock-6-recording.png');

  // 7. Review the take.
  await tab(true); await centre(view('review'));
  const acts = await rect('.rv .acts');
  await draw([{ cls: 'note', x: acts.x - 370, y: acts.y + 140, html: 'After a take: it is already in its slot (one undo step). Silence at each end is trimmed (orange handles, drag to change). PLAY auditions it, DISCARD removes the clip and the sample, ENTER records another. The take does not start looping by itself.' }]);
  await shot('mock-7-review.png');

  // 8. Recording seen from GROOVE: the cell that records is the one it lands in, and a chip shows it everywhere.
  await page.evaluate(() => { const t = [...document.querySelectorAll('.title')].find((e) => e.textContent === 'RECORD'); if (t) t.textContent = 'GROOVE'; const g = [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent === 'GROOVE'); g?.classList.add('on'); });
  await tab(false);
  const cell = await page.evaluate(() => {
    const s = window.__wubl;
    const c = document.querySelector('[data-drop-cell="4:4"]')?.getBoundingClientRect();
    const h = document.querySelectorAll('.tn')[4]?.getBoundingClientRect();
    return { c: c && { x: c.x, y: c.y, width: c.width, height: c.height }, h: h && { x: h.x, y: h.y }, n: s.project.tracks.length };
  });
  const pos = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent?.trim().startsWith('FILE')); const r = b?.getBoundingClientRect(); return { x: r.x - 330, y: r.y }; });
  if (cell.c) await draw([
    { cls: 'chip', x: cell.c.x, y: cell.c.y, w: cell.c.width, h: cell.c.height, html: '● REC 0:05' },
    { cls: 'chip', x: pos.x, y: pos.y, html: '● REC 0:05 · SAMPLE 5 <span style="opacity:.6">■</span>' },
    { cls: 'note', x: cell.c.x + cell.c.width + 12, y: cell.c.y - 10, html: 'Recording from any view: the take records in the cell it will land in (the new SAMPLE track exists from the start), and a REC chip in the header shows it everywhere. Click the chip to go back to RECORD, or ■ to stop.' },
  ]);
  await page.evaluate(() => { const t = document.querySelectorAll('.tn')[4]; if (t) t.textContent = 'SAMPLE'; });
  await shot('mock-8-elsewhere.png');

  await browser.close();
} finally { server.kill(); }
