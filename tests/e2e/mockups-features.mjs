// Mockups for the feature pass, drawn over real studio screenshots (headless; never opens a window).
// Each one sets the studio up for real, then lays a drawn overlay on top in the studio's own style.
//
//   node tests/e2e/mockups-features.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const out = join(root, 'docs/features');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

const CSS = `
.mk { position: fixed; z-index: 5000; font-family: var(--mono); color: var(--text); }
.mk.panel { background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.6); padding: 3px; }
.mk .t { padding: 7px 9px 5px; font: 700 9px var(--mono); letter-spacing: .12em; color: var(--muted); text-transform: uppercase; display: flex; justify-content: space-between; gap: 12px; }
.mk .i { display: flex; align-items: center; gap: 8px; padding: 5px 9px; border-radius: 2px; font: 600 11px var(--mono); white-space: nowrap; }
.mk .i.h { background: var(--line2); }
.mk .i.dim { color: var(--muted); opacity: .55; }
.mk .i.on { color: var(--orange); }
.mk .k { color: var(--muted); margin-left: auto; }
.mk .s { height: 1px; background: var(--line2); margin: 3px 4px; }
.mk .b { font: 700 8px var(--mono); letter-spacing: .1em; padding: 2px 4px; border-radius: 2px; }
.mk .you { background: #2A2A32; color: var(--soft); }
.mk .ai { background: #1FD18A22; color: var(--green); border: 1px solid #1FD18A66; }
.mk .chs { display: flex; gap: 2px; }
.mk .chs span { min-width: 26px; height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); background: var(--cell); border-radius: 2px; font: 700 10px var(--mono); color: var(--soft); padding: 0 5px; }
.mk .chs span.on { background: var(--text); color: var(--ground); }
.mk .btn { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 10px var(--mono); letter-spacing: .06em; }
.mk .btn.hot { background: var(--orange); color: #000; border-color: var(--orange); }
.mk .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 9px; font: 600 11px var(--mono); }
.mk.note { background: #FFD21F; color: #000; font: 700 11px var(--mono); padding: 6px 9px; border-radius: 3px; max-width: 300px; line-height: 1.35; box-shadow: 0 6px 18px rgba(0,0,0,.5); }
.mk.note::before { content: 'NEW  '; letter-spacing: .1em; font-size: 9px; }
.mk.ring { border: 2px dashed #FFD21F; border-radius: 4px; pointer-events: none; }
.mk input { background: var(--ground); border: 1px solid var(--line2); color: var(--text); font: 600 11px var(--mono); padding: 4px 6px; border-radius: 2px; }
`;

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.evaluate(() => { indexedDB.deleteDatabase('wubl'); localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 4 && window.__wubl.devices.every((d) => d.status === 'streaming'), null, { timeout: 30000 });
  await page.addStyleTag({ content: CSS });
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const box = async (sel) => { const h = await page.$(sel); return h ? await h.boundingBox() : null; };
  const clear = () => ev(() => document.querySelectorAll('.mk').forEach((e) => e.remove()));
  /** Add overlay elements: [{ html, x, y, w?, h?, cls }] */
  const draw = (items) => ev((items) => {
    for (const it of items) {
      const d = document.createElement('div');
      d.className = `mk ${it.cls ?? 'panel'}`;
      Object.assign(d.style, { left: `${it.x}px`, top: `${it.y}px`, ...(it.w ? { width: `${it.w}px` } : {}), ...(it.h ? { height: `${it.h}px` } : {}), ...(it.style ?? {}) });
      d.innerHTML = it.html ?? '';
      document.body.append(d);
    }
  }, items);
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: join(out, name) }); await clear(); console.log('wrote', name); };

  // Make some real history: a few of yours, then an agent turn (one step per tool call).
  await ev(async () => {
    const s = window.__wubl;
    s.setBpm(126);
    s.editTrack(1, (t) => ({ ...t, volume: -8 }));
    s.editTrack(3, (t) => ({ ...t, mute: true }));
    s.editTrack(3, (t) => ({ ...t, mute: false }));
    s.renameScene(2, 'LIFT');
    await s.transact(writer => { writer.setSwing(0.12); }, { actor: 'agent' });
    await s.transact(writer => { writer.editTrack(4, (t) => ({ ...t, pan: -0.4 })); }, { actor: 'agent' });
    await s.transact(writer => { writer.setClipNotes(1, 0, (ns) => ns.slice(0, -2)); }, { actor: 'agent' });
    s.undo();
  });

  // ------------------------------------------------------------ 1. history browser
  {
    const u = await box('[aria-label=Undo]');
    const rows = await ev(() => window.__wubl.history.map((r) => ({ ...r })));
    const t0 = Date.now();
    const ago = (at) => { const s = Math.max(1, Math.round((t0 - at) / 1000)); return s < 60 ? `${s}s` : `${Math.round(s / 60)}m`; };
    const list = [
      `<div class="i dim"><span class="b you">OPEN</span>demo song<span class="k">start</span></div>`,
      ...rows.map((r) => `<div class="i ${r.state === 'current' ? 'h on' : r.state === 'future' ? 'dim' : ''}"><span class="b ${r.actor === 'agent' ? 'ai' : 'you'}">${r.actor === 'agent' ? 'AGENT' : 'YOU'}</span>${r.label}<span class="k">${r.state === 'current' ? '◀ NOW' : r.state === 'future' ? 'redo' : ago(r.at)}</span></div>`),
    ].join('');
    await draw([
      { cls: 'ring', x: u.x - 4, y: u.y - 3, w: 86, h: u.height + 6 },
      { x: u.x - 230, y: u.y + u.height + 8, w: 340, html: `<div class="t"><span>HISTORY · ${rows.length} steps</span><span>⌘⇧H</span></div>${list}<div class="s"></div><div class="row" style="color:var(--muted);font-size:10px">click a step to jump there · ⌘Z / ⌘⇧Z one step<span class="btn">CLEAR</span></div>` },
      { cls: 'note', x: u.x - 560, y: u.y + 70, html: 'A HISTORY button next to ↶ ↷ opens this list (also ⌘⇧H, the Finder and the agent). Every step is named and marked YOU or AGENT; one agent tool call is one step. Jumping replays only the net change into the modules.' },
    ]);
    await shot('mock-1-history.png');
  }

  // ------------------------------------------------------------ 2. timeline: tempo lane + automation lane
  {
    await ev(() => { window.__wubl.usePreset('ARRANGE'); window.__wubl.layout = { ...window.__wubl.layout, centre: { view: 'timeline' } }; });
    await page.waitForTimeout(300);
    const lane0 = await box('.lane, [data-lane="0"]');
    const ruler = await box('.ruler, .bars');
    const tl = await box('[data-view-tab=timeline]');
    // Coordinates from the real timeline: x for bar n.
    const geo = await ev(() => {
      const r = document.querySelector('.ruler') ?? document.querySelector('.bars');
      const lanes = [...document.querySelectorAll('.lane')].map((e) => e.getBoundingClientRect().toJSON());
      return { lanes, ruler: r?.getBoundingClientRect().toJSON() ?? null };
    });
    const L = geo.lanes[0] ?? { x: 430, y: 200, width: 980, height: 100 };
    const L1 = geo.lanes[1] ?? { x: L.x, y: L.y + L.height, width: L.width, height: L.height };
    const barX = (b) => L.x + ((b - 1) / 64) * L.width;
    const tempoY = L.y - 44;
    const pts = [[1, 0.7], [9, 0.7], [17, 0.25], [25, 0.25], [33, 0.85], [49, 0.4], [57, 0.4]];
    const svg = `<svg width="${L.width}" height="${L1.height}" style="position:absolute;left:0;top:0"><polyline fill="none" stroke="#FF6B1A" stroke-width="2" points="${pts.map(([b, v]) => `${barX(b) - L.x},${10 + (1 - v) * (L1.height - 26)}`).join(' ')}"/>${pts.map(([b, v]) => `<rect x="${barX(b) - L.x - 4}" y="${10 + (1 - v) * (L1.height - 26) - 4}" width="8" height="8" fill="#0A0A0C" stroke="#FF6B1A" stroke-width="2"/>`).join('')}</svg>`;
    await draw([
      // Tempo lane over the marker row.
      { cls: 'panel', x: L.x, y: tempoY, w: L.width, h: 20, style: { background: '#0F0F12', padding: '0', borderRadius: '0', boxShadow: 'none' }, html: `<div style="position:absolute;left:${barX(1) - L.x + 2}px;top:3px;font:700 10px var(--mono);color:var(--yellow)">♩ 124</div><div style="position:absolute;left:${barX(33) - L.x}px;top:0;height:20px;border-left:2px solid var(--yellow)"></div><div style="position:absolute;left:${barX(33) - L.x + 4}px;top:3px;font:700 10px var(--mono);color:var(--yellow)">♩ 132 · RAMP 4 BARS</div><div style="position:absolute;left:${barX(49) - L.x}px;top:0;height:20px;border-left:2px solid var(--yellow)"></div><div style="position:absolute;left:${barX(49) - L.x + 4}px;top:3px;font:700 10px var(--mono);color:var(--yellow)">♩ 118</div>` },
      { cls: 'panel', x: L.x - 210, y: tempoY, w: 206, h: 20, style: { background: '#0F0F12', borderRadius: '0', boxShadow: 'none', padding: '3px 8px', font: '700 10px var(--mono)', color: 'var(--yellow)', letterSpacing: '.1em' }, html: 'TEMPO' },
      // Automation lane, opened under KIT (drawn over the next lane).
      { cls: 'panel', x: L1.x, y: L1.y, w: L1.width, h: L1.height, style: { background: '#121216', padding: '0', borderRadius: '0', boxShadow: 'none', borderLeft: '0' }, html: svg },
      { cls: 'panel', x: L1.x - 210, y: L1.y, w: 206, h: L1.height, style: { background: '#0F0F12', borderRadius: '0', boxShadow: 'none', padding: '8px 10px' }, html: `<div style="font:700 10px var(--mono);color:var(--orange);letter-spacing:.1em">↳ DRUMS AUTOMATION</div><div style="margin-top:6px" class="chs"><span class="on">drums · TONE ▾</span></div><div style="margin-top:6px;font:600 9px var(--mono);color:var(--muted)">click add · drag move · ⌫ delete</div>` },
      { cls: 'note', x: L.x + L.width - 330, y: L1.y + L1.height + 12, html: 'Track header ▸ (or right-click › Show automation) opens a lane per parameter under the track. Points are on song ticks and ramp linearly; the scheduler sends them sample-exact, so export matches playback. The TEMPO row holds tempo changes (jump or ramp).' },
      { cls: 'ring', x: L.x - 212, y: tempoY - 2, w: L.width + 214, h: 24 },
    ]);
    await shot('mock-2-tempo-automation.png');
  }

  // ------------------------------------------------------------ 3. GROOVE: scene follow actions + quantise
  {
    await ev(() => window.__wubl.usePreset('COMPOSE'));
    await page.waitForTimeout(400);
    const scenes = await ev(() => [...document.querySelectorAll('button.scene')].map((e) => e.getBoundingClientRect().toJSON()));
    const s1 = scenes[1];
    const badges = scenes.slice(0, 4).map((r, i) => ({ cls: 'panel', x: r.x + r.width - 40, y: r.y + 3, w: 36, style: { padding: '1px 3px', background: '#0A0A0C', borderColor: 'var(--yellow)' }, html: `<span style="font:700 9px var(--mono);color:var(--yellow)">${['→4', '→4', '⤨2', '■'][i]}</span>` }));
    const q = await box('button[title^="Quantise"]');
    await draw([
      ...badges,
      { x: s1.x + s1.width + 6, y: s1.y, w: 270, html: `<div class="t"><span>SCENE 2 · FOLLOW</span></div><div class="row">AFTER<span class="chs"><span>1</span><span>2</span><span class="on">4</span><span>8</span><span>16</span> BARS</span></div><div class="row">THEN<span class="chs"><span class="on">NEXT</span><span>PREV</span><span>FIRST</span></span></div><div class="row"><span></span><span class="chs"><span>ANY</span><span>AGAIN</span><span>STOP</span><span>OFF</span></span></div><div class="s"></div><div class="row" style="color:var(--muted);font-size:10px">chance<span class="chs"><span>50%</span><span>75%</span><span class="on">100%</span></span></div>` },
      ...(q ? [{ x: q.x, y: q.y - 150, w: 250, html: `<div class="t"><span>QUANTISE</span><span>⌘U</span></div><div class="row">GRID<span class="chs"><span>1/4</span><span>1/8</span><span class="on">1/16</span><span>1/32</span><span>T</span></span></div><div class="row">STRENGTH<span class="chs"><span>50</span><span>75</span><span class="on">100</span></span></div><div class="row">ENDS<span class="chs"><span class="on">KEEP</span><span>SNAP</span></span></div><div class="s"></div><div class="row"><span></span><span class="btn hot">APPLY</span></div>` }] : []),
      { cls: 'note', x: s1.x - 320, y: s1.y + 300, html: 'Right-click a scene › FOLLOW: after N bars launch the next, previous, first, any or the same scene, or stop. The badge shows it. QUANT opens grid, strength and note ends instead of always 1/16.' },
    ]);
    await shot('mock-3-follow-quantise.png');
  }

  const STEMS = (await ev(() => window.__wubl.project.tracks.filter((t) => t.instrument).map((t) => [t.name, t.color]))).map(([n, c]) => `<div class="i" style="padding:3px 9px"><span style="color:${c}">■</span>${n}<span class="k">✓ post-fader</span></div>`).join('');
  // ------------------------------------------------------------ 4. projects + versions, stems export
  {
    await draw([
      { x: 300, y: 130, w: 520, html: `<div class="t"><span>PROJECTS</span><span>⌘O</span></div>
        <div class="row"><input value="search projects" style="flex:1;color:var(--muted)"><span class="btn hot">+ NEW</span></div>
        <div class="i h on">● late tram home<span class="k">open · 4 versions · 2m</span></div>
        <div class="i" style="padding-left:24px;color:var(--soft)">v4 · before the agent's drop<span class="k">10:21</span></div>
        <div class="i" style="padding-left:24px;color:var(--soft)">v3 · arrangement done<span class="k">yesterday</span></div>
        <div class="i" style="padding-left:24px;color:var(--soft)">v2 · first groove<span class="k">dec 12</span></div>
        <div class="i">starter groove<span class="k">1 version · dec 10</span></div>
        <div class="i">acid sketch<span class="k">3 versions · dec 9</span></div>
        <div class="s"></div>
        <div class="row"><span class="chs"><span>OPEN</span><span>SAVE VERSION</span><span>DUPLICATE</span><span>RENAME</span><span>DELETE</span></span><span class="chs"><span>FILE ⤓</span><span>SHARE</span></span></div>` },
      { x: 860, y: 130, w: 400, html: `<div class="t"><span>EXPORT</span><span>⌘E</span></div>
        <div class="row">WHAT<span class="chs"><span class="on">SONG</span><span>SCENE</span><span>LOOP</span></span></div>
        <div class="row">AS<span class="chs"><span>MIX</span><span class="on">STEMS</span><span>MIX + STEMS</span></span></div>
        <div class="row">TAIL<span class="chs"><span>0s</span><span class="on">2s</span><span>4s</span></span></div>
        <div class="s"></div>
        ${STEMS}
        <div class="s"></div>
        <div class="row" style="color:var(--muted);font-size:10px">one WAV per track, same length, start at bar 1<span class="btn hot">EXPORT</span></div>` },
      { cls: 'note', x: 300, y: 560, html: 'FILE › Projects… keeps every song in the studio with named versions (SAVE VERSION ⌘⇧S); DUPLICATE forks one; FILE ⤓ / SHARE give a .wubl file or a link. EXPORT asks what and how: one mix, or a stem per track.' },
    ]);
    await shot('mock-4-projects-stems.png');
  }

  // ------------------------------------------------------------ 5. sound discovery: search, presets, preview
  {
    await ev(() => { window.__wubl.track = 0; window.__wubl.usePreset('COMPOSE'); });
    await page.waitForTimeout(300);
    const br = await box('.br');
    const params = await box('.params .mh');
    await draw([
      { x: br.x + 4, y: br.y + 2, w: 300, style: { padding: '4px' }, html: `<input value="pad" style="width:100%"><div class="i" style="margin-top:4px">▶ <span style="color:var(--blue)">PO</span> poly<span class="k">instrument</span></div><div class="i">▶ <span style="color:var(--blue)">PO</span> poly › GLASS PAD<span class="k">preset</span></div><div class="i">▶ <span style="color:#9B5CFF">PR</span> prism › WIDE PAD<span class="k">preset</span></div><div class="i">▶ <span style="color:var(--green)">RE</span> reverb › HALL<span class="k">preset</span></div>` },
      ...(params ? [{ x: params.x + params.width - 260, y: params.y + params.height + 2, w: 256, html: `<div class="t"><span>PRESET · drums</span><span>◀ ▶</span></div><div class="i on">● INIT</div><div class="i">TIGHT 909</div><div class="i">DUSTY</div><div class="i">BOOM ROOM <span class="k">yours</span></div><div class="s"></div><div class="row"><span class="chs"><span>SAVE</span><span>SAVE AS</span><span>DELETE</span></span></div>` }] : []),
      { cls: 'note', x: br.x + br.width + 12, y: br.y + 220, html: 'The BROWSER gets a search field over modules and presets. ▶ previews a module or preset with a short phrase on a scratch voice without touching the song. PARAMS gets a PRESET picker per module: bundled presets plus yours.' },
    ]);
    await shot('mock-5-discovery.png');
  }

  // ------------------------------------------------------------ 6. MIDI controller mapping
  {
    const params = await box('.params');
    const hdr = await box('header');
    await draw([
      { cls: 'ring', x: params.x + 4, y: params.y + 40, w: params.width - 8, h: 26 },
      { x: hdr.x + 760, y: hdr.y + hdr.height + 6, w: 330, html: `<div class="t"><span>MIDI · LEARN</span><span style="color:var(--orange)">● LEARNING</span></div>
        <div class="row" style="color:var(--muted);font-size:10px">click a control, then move a knob or hit a pad</div>
        <div class="i">CC 21 · ch 1<span class="k">KIT › drums TONE</span></div>
        <div class="i">CC 22 · ch 1<span class="k">SUB volume</span></div>
        <div class="i">NOTE 36 · ch 10<span class="k">launch scene 1</span></div>
        <div class="i">NOTE 37 · ch 10<span class="k">launch scene 2</span></div>
        <div class="i on">CC 23 · ch 1<span class="k">waiting… KEYS cutoff</span></div>
        <div class="s"></div><div class="row"><span class="chs"><span>CLEAR</span><span class="on">DONE</span></span><span class="chs"><span>DEVICE: Launch Control XL</span></span></div>` },
      { cls: 'note', x: hdr.x + 760, y: hdr.y + 300, html: 'The MIDI chip opens MIDI LEARN: every encoder, fader, pad and transport button can be mapped to a CC or note. Mappings belong to you (like layouts) and are listed and cleared here.' },
    ]);
    await shot('mock-6-midi-learn.png');
  }

  // ------------------------------------------------------------ 7. agent panel: undo the agent's turn
  {
    await ev(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
    await page.waitForTimeout(400);
    const right = await box('.right, [data-pane=right]') ?? { x: 1110, y: 60, width: 320, height: 700 };
    await draw([
      { x: right.x + 10, y: right.y + 300, w: right.width - 20, html: `<div class="t"><span>AGENT · 3 tool calls</span><span class="ai b">3 STEPS</span></div><div class="i">set_track · pan PAD<span class="k">✓</span></div><div class="i">write_clip · SUB slot 1<span class="k">✓</span></div><div class="i">transport · swing 12%<span class="k">✓</span></div><div class="s"></div><div class="row"><span class="chs"><span>UNDO THIS TURN</span><span>HISTORY</span></span></div>` },
      { cls: 'note', x: right.x - 320, y: right.y + 300, html: 'After an agent turn that changed the song, the AGENT view offers UNDO THIS TURN (back to before it, in one jump) and opens HISTORY. The agent can also read history and undo/redo/jump itself.' },
    ]);
    await shot('mock-7-agent-undo.png');
  }

  await browser.close();
} finally {
  server.kill();
}
