// Mockups for connections, key protection and saved conversations in the AGENT view (headless; never opens a
// window). Each board lays four AGENT views side by side, at the sidebar's real width (299 px), over the studio.
//
//   node tests/e2e/mockups-agent.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const out = join(root, 'docs/agent-sessions');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

const CSS = `
.mx-dim { position: fixed; inset: 0; z-index: 4000; background: rgba(5,5,7,.93); }
.mx-cap { position: fixed; z-index: 4001; width: 299px; font-family: var(--mono); }
.mx-cap .n { display: inline-block; background: #FFD21F; color: #000; font: 800 10px var(--mono); padding: 2px 6px; border-radius: 2px; letter-spacing: .08em; }
.mx-cap .h { margin-top: 5px; font: 700 13px var(--sans); color: var(--text); }
.mx-cap .d { margin-top: 3px; font: 500 10px/1.4 var(--mono); color: var(--muted); }
.mx { position: fixed; z-index: 4001; width: 299px; height: 758px; background: var(--panel); border: 1px solid var(--line2); display: flex; flex-direction: column; font: 11px var(--mono); color: var(--text); box-shadow: 0 14px 40px rgba(0,0,0,.7); overflow: hidden; }
.mx * { box-sizing: border-box; }
.mx .tabs { height: 24px; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 0 8px; border-bottom: 1px solid var(--line); font: 700 9px var(--mono); letter-spacing: .1em; color: var(--muted); }
.mx .tabs .on { background: var(--text); color: var(--ground); padding: 2px 5px; border-radius: 2px; }
.mx .tabs .pin { margin-left: auto; color: var(--text); }
.mx .cbar { height: 30px; flex-shrink: 0; display: flex; align-items: center; gap: 6px; padding: 0 6px 0 8px; border-bottom: 1px solid var(--line); }
.mx .cbar .list { width: 22px; height: 20px; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--line2); border-radius: 2px; color: var(--soft); font-size: 11px; }
.mx .cbar .list.on { background: var(--text); color: var(--ground); border-color: var(--text); }
.mx .cbar .ti { flex: 1; min-width: 0; font: 700 11px var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mx .cbar .ti i { font-style: normal; color: var(--muted); font-weight: 500; }
.mx .btn { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 2px; background: var(--cell); font: 700 9.5px var(--mono); letter-spacing: .05em; color: var(--soft); white-space: nowrap; }
.mx .btn.hot { background: var(--orange); border-color: var(--orange); color: #000; }
.mx .btn.wh { background: var(--text); border-color: var(--text); color: var(--ground); }
.mx .btn.danger { border-color: color-mix(in srgb, var(--pink) 60%, transparent); color: var(--pink); }
.mx .btn.dim { opacity: .45; }
.mx .lock { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 6px; border-radius: 2px; font: 700 9px var(--mono); letter-spacing: .06em; }
.mx .lock.open { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); }
.mx .lock.shut { color: #000; background: var(--yellow); }
.mx .log { flex: 1; min-height: 0; overflow: hidden; padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.mx .u { align-self: flex-end; max-width: 90%; background: #1C1C22; border-radius: 6px 6px 1px 6px; padding: 5px 8px; }
.mx .t { line-height: 1.5; color: #D6D6DE; font: 12px/1.5 var(--sans); }
.mx .tool { border-left: 2px solid var(--green); background: #0B0B0E; padding: 3px 6px; color: var(--soft); font-size: 10.5px; display: flex; gap: 6px; }
.mx .tool b { color: var(--green); width: 12px; }
.mx .div { display: flex; align-items: center; gap: 6px; color: var(--muted); font: 700 8.5px var(--mono); letter-spacing: .1em; margin: 4px 0; }
.mx .div::before, .mx .div::after { content: ''; flex: 1; height: 1px; background: var(--line2); }
.mx .div.y { color: var(--yellow); }
.mx .div.b { color: var(--blue); }
.mx .compose { flex-shrink: 0; border-top: 1px solid var(--line); padding: 6px 8px; display: flex; flex-direction: column; gap: 5px; }
.mx .compose .ta { display: flex; gap: 4px; }
.mx .compose .box { flex: 1; height: 50px; background: var(--ground); border: 1px solid var(--line2); border-radius: 3px; padding: 5px 6px; color: var(--muted); }
.mx .compose .box.focus { outline: 2px solid var(--orange); }
.mx .compose .go { width: 46px; border-radius: 3px; background: var(--text); color: var(--ground); font: 800 10px var(--mono); display: flex; align-items: center; justify-content: center; }
.mx .compose .go.off { background: #4A4A55; }
.mx .chip { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 11px; background: var(--card); font: 700 10px var(--mono); max-width: 100%; }
.mx .chip.open { border-color: var(--text); }
.mx .chip .m { color: var(--muted); font-weight: 500; }
.mx .chip .v { color: var(--muted); }
.mx .dot { width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0; display: inline-block; }
.mx .crow { display: flex; align-items: center; gap: 6px; }
.mx .crow .ctx { margin-left: auto; color: var(--muted); font-size: 9px; }
.mx .set { flex-shrink: 0; border-top: 1px solid var(--line); height: 24px; display: flex; align-items: center; gap: 6px; padding: 0 8px; font-size: 9px; letter-spacing: .12em; color: var(--muted); }
.mx .set .st { margin-left: auto; letter-spacing: 0; color: var(--green); }
.mx .set .st.y { color: var(--yellow); }
.mx .pop { position: absolute; left: 8px; right: 8px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.7); padding: 3px; z-index: 2; }
.mx .ph { display: flex; justify-content: space-between; padding: 6px 7px 4px; font: 700 8.5px var(--mono); letter-spacing: .12em; color: var(--muted); }
.mx .pi { display: flex; align-items: center; gap: 7px; padding: 5px 7px; border-radius: 2px; font: 600 10.5px var(--mono); white-space: nowrap; }
.mx .pi.h { background: var(--line2); }
.mx .pi .sub { color: var(--muted); font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
.mx .pi .k { margin-left: auto; color: var(--muted); font-size: 9.5px; }
.mx .pi.dim { opacity: .5; }
.mx .sep { height: 1px; background: var(--line2); margin: 3px 4px; }
.mx .tag { font: 700 8px var(--mono); letter-spacing: .08em; padding: 1px 4px; border-radius: 2px; }
.mx .tag.g { color: var(--green); border: 1px solid color-mix(in srgb, var(--green) 45%, transparent); }
.mx .tag.y { color: #000; background: var(--yellow); }
.mx .tag.p { color: var(--pink); border: 1px solid color-mix(in srgb, var(--pink) 50%, transparent); }
.mx .tag.b { color: var(--blue); border: 1px solid color-mix(in srgb, var(--blue) 50%, transparent); }
.mx .tag.m { color: var(--muted); border: 1px solid var(--line2); }
.mx .page { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
.mx .ptop { height: 30px; flex-shrink: 0; display: flex; align-items: center; gap: 8px; padding: 0 8px; border-bottom: 1px solid var(--line); font: 700 10px var(--mono); letter-spacing: .1em; }
.mx .ptop .bk { color: var(--muted); }
.mx .ptop .r { margin-left: auto; }
.mx .card { margin: 6px 8px 0; border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 7px 8px; display: flex; flex-direction: column; gap: 4px; }
.mx .card.sel { border-color: var(--text); }
.mx .card .l1 { display: flex; align-items: center; gap: 6px; font: 700 11px var(--mono); }
.mx .card .l1 .r { margin-left: auto; display: flex; gap: 4px; align-items: center; color: var(--muted); }
.mx .card .l2 { color: var(--muted); font-size: 10px; padding-left: 13px; }
.mx .sec { padding: 6px 8px; display: flex; flex-direction: column; gap: 5px; }
.mx .kv { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; }
.mx .kv > span:first-child { color: var(--muted); font-size: 10px; }
.mx .in { width: 160px; height: 22px; white-space: nowrap; overflow: hidden; background: var(--ground); border: 1px solid var(--line2); border-radius: 2px; padding: 0 6px; display: flex; align-items: center; font: 600 10.5px var(--mono); color: var(--text); gap: 4px; }
.mx .in.wide { width: 100%; }
.mx .in.ph { color: var(--muted); font-weight: 500; }
.mx .in.focus { outline: 2px solid var(--orange); }
.mx .in .end { margin-left: auto; color: var(--muted); font-size: 9px; }
.mx .seg { display: flex; gap: 1px; }
.mx .seg span { padding: 3px 5px; background: #1C1C22; color: var(--muted); font: 700 9px var(--mono); border-radius: 2px; }
.mx .seg span.on { background: var(--text); color: var(--ground); }
.mx .note { color: var(--muted); font-size: 9.5px; line-height: 1.45; margin: 0; }
.mx .note b { color: var(--soft); }
.mx .ok { color: var(--green); font-size: 10px; }
.mx .warn { border: 1px solid color-mix(in srgb, var(--yellow) 50%, transparent); background: color-mix(in srgb, var(--yellow) 8%, transparent); border-radius: 3px; padding: 7px 8px; font-size: 10px; line-height: 1.45; color: var(--text); }
.mx .warn.p { border-color: color-mix(in srgb, var(--pink) 55%, transparent); background: color-mix(in srgb, var(--pink) 8%, transparent); }
.mx .warn.g { border-color: color-mix(in srgb, var(--green) 45%, transparent); background: color-mix(in srgb, var(--green) 7%, transparent); }
.mx .h2 { font: 700 13px var(--sans); color: var(--text); }
.mx .search { margin: 6px 8px 2px; }
.mx .grp { padding: 8px 8px 3px; font: 700 8.5px var(--mono); letter-spacing: .12em; color: var(--muted); display: flex; justify-content: space-between; }
.mx .cv { padding: 5px 8px 6px; display: flex; flex-direction: column; gap: 2px; border-left: 2px solid transparent; }
.mx .cv.cur { border-left-color: var(--orange); background: #15151A; }
.mx .cv.gone { opacity: .45; }
.mx .cv .a { display: flex; align-items: center; gap: 6px; font: 600 11px var(--mono); }
.mx .cv .a .ttl { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx .cv .a .w { color: var(--muted); font-size: 9.5px; font-weight: 500; }
.mx .cv .b { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 9.5px; padding-left: 0; }
.mx .meter { height: 6px; border-radius: 3px; background: #1C1C22; overflow: hidden; display: flex; }
.mx .meter i { display: block; height: 100%; }
.mx .foot { flex-shrink: 0; margin-top: auto; border-top: 1px solid var(--line); padding: 7px 8px; display: flex; flex-direction: column; gap: 5px; font-size: 9.5px; color: var(--muted); }
.mx .foot .r { display: flex; justify-content: space-between; }
.mx .menu { position: absolute; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0,0,0,.7); padding: 3px; z-index: 3; width: 190px; }
.mx-arrow { position: fixed; z-index: 4002; background: #FFD21F; color: #000; font: 700 10px/1.35 var(--mono); padding: 5px 8px; border-radius: 3px; max-width: 230px; box-shadow: 0 6px 18px rgba(0,0,0,.5); }
`;

// ---------------------------------------------------------------- pieces
const C = { claude: '#FF6B1A', or: '#3D7BFF', gem: '#1FD18A', oll: '#B4B4BE', gpt: '#FF3DA8' };
const tabs = `<div class="tabs"><span>PARAMS</span><span>INSPECT</span><span>SURFACE</span><span class="on">AGENT</span><span class="pin">● PIN</span></div>`;
const cbar = ({ title = 'Bassline in A minor', list = false, lock = 'open', extra = '' } = {}) =>
  `<div class="cbar"><span class="list ${list ? 'on' : ''}" title="Conversations">☰</span><span class="ti">${title}</span>${extra}${lock === 'open' ? '<span class="lock open">🔓</span>' : lock === 'shut' ? '<span class="lock shut">🔒 LOCKED</span>' : ''}<span class="btn">+ NEW</span></div>`;
const chip = ({ name = 'claude · work', model = 'opus-5-5', color = C.claude, open = false, locked = false } = {}) =>
  `<span class="chip ${open ? 'open' : ''}"><span class="dot" style="background:${color}"></span>${name}<span class="m">${model}</span>${locked ? '<span class="tag y">🔒</span>' : ''}<span class="v">${open ? '▴' : '▾'}</span></span>`;
const compose = ({ chipHtml = chip(), text = 'Ask the agent…  (⏎ send · ⇧⏎ new line)', focus = false, off = false, ctx = '12k / 200k' } = {}) =>
  `<div class="compose"><div class="ta"><div class="box ${focus ? 'focus' : ''}">${text}</div><div class="go ${off ? 'off' : ''}">SEND</div></div><div class="crow">${chipHtml}<span class="ctx" title="Context used">${ctx}</span></div></div>`;
const sets = (conn = 'claude · work', state = '4') =>
  `<div class="set">▸ CONNECTIONS<span class="st">${state} · ${conn}</span></div><div class="set">▸ CONNECT AN AGENT<span class="st y">off</span></div>`;
const convo = `
  <div class="u">Make a four-bar bassline in A minor on track 2, slot 1</div>
  <div class="t">I'll read the session first, then write the clip on BASS.</div>
  <div class="tool"><b>✓</b>get session</div>
  <div class="tool"><b>✓</b>clip on track 2 slot 1 · 16 notes</div>
  <div class="t">Done: a root–fifth line with a walk-up into bar 4, 16 notes on BASS, slot 1.</div>
  <div class="u">Darker. Drop the fifth on bar 3 and add a slide.</div>
  <div class="tool"><b>✓</b>clip on track 2 slot 1 · 15 notes</div>
  <div class="tool"><b>✓</b>GLIDE = 0.35 (track 2)</div>
  <div class="t">Bar 3 now sits on the root and ♭6, and GLIDE is at 0.35 so the walk-up slides.</div>`;
const panel = (inner) => `${tabs}${inner}`;

// ---------------------------------------------------------------- boards
const BOARDS = [
  {
    file: 'agent-1-connections.png',
    frames: [
      { h: 'Active connection, always in view', d: 'The chip under the message box shows which connection the next message goes to. Each conversation keeps its own; a new one starts on the default (★).',
        html: panel(`${cbar()}<div class="log">${convo}</div>${compose()}${sets()}`) },
      { h: 'Switch in one click (or ⌥1–9)', d: 'The chip opens the picker: every connection with its model and whether it can be used right now. Switching mid-conversation keeps the whole context.',
        html: panel(`${cbar()}<div class="log" style="opacity:.35">${convo}</div>
          <div class="pop" style="bottom:110px">
            <div class="ph"><span>CONNECTIONS</span><span>⌥1–9 · FIND “connection”</span></div>
            <div class="pi h"><span class="dot" style="background:${C.claude}"></span>claude · work<span class="sub">opus-5-5</span><span class="k">★ ⌥1 ✓</span></div>
            <div class="pi"><span class="dot" style="background:${C.claude}"></span>claude · personal<span class="sub">sonnet-5-5</span><span class="k">⌥2</span></div>
            <div class="pi"><span class="dot" style="background:${C.or}"></span>openrouter<span class="sub">auto</span><span class="k">⌥3</span></div>
            <div class="pi"><span class="dot" style="background:${C.oll}"></span>ollama · studio pc<span class="sub">qwen3</span><span class="tag b">LOCAL</span><span class="k">⌥4</span></div>
            <div class="pi dim"><span class="dot" style="background:${C.gem}"></span>gemini<span class="sub">2.5-pro</span><span class="tag p">NO KEY</span><span class="k">⌥5</span></div>
            <div class="sep"></div>
            <div class="pi">+ New connection…</div>
            <div class="pi">⚙ Manage connections…</div>
          </div>
          ${compose({ chipHtml: chip({ open: true }) })}${sets()}`) },
      { h: 'Manage connections', d: 'Any number per provider: two Claude keys, two custom servers. Drag to reorder (that is the ⌥ order). ★ marks the default for new conversations.',
        html: panel(`${cbar()}<div class="page"><div class="ptop"><span class="bk">←</span>CONNECTIONS<span class="r btn">+ NEW</span></div>
          <div class="card sel"><div class="l1"><span class="dot" style="background:${C.claude}"></span>claude · work<span class="r">★ <span class="tag g">READY</span> ⋯</span></div><div class="l2">Claude · claude-opus-5-5 · effort medium</div></div>
          <div class="card"><div class="l1"><span class="dot" style="background:${C.claude}"></span>claude · personal<span class="r"><span class="tag g">READY</span> ⋯</span></div><div class="l2">Claude · claude-sonnet-5-5 · effort low</div></div>
          <div class="card"><div class="l1"><span class="dot" style="background:${C.or}"></span>openrouter<span class="r"><span class="tag g">READY</span> ⋯</span></div><div class="l2">OpenRouter · openrouter/auto</div></div>
          <div class="card"><div class="l1"><span class="dot" style="background:${C.oll}"></span>ollama · studio pc<span class="r"><span class="tag b">LOCAL</span> ⋯</span></div><div class="l2">Ollama · qwen3 · 192.168.1.20:11434</div></div>
          <div class="card"><div class="l1"><span class="dot" style="background:${C.gem}"></span>gemini<span class="r"><span class="tag p">NO KEY</span> ⋯</span></div><div class="l2">Gemini · gemini-2.5-pro</div></div>
          <div class="menu" style="right:14px;top:120px"><div class="pi">Edit</div><div class="pi">Make default ★</div><div class="pi">Duplicate</div><div class="pi">Test key</div><div class="sep"></div><div class="pi" style="color:var(--pink)">Delete…</div></div>
          <div class="foot"><div class="r"><span>KEYS · AES-256-GCM, unlocked for this session</span><span class="btn">LOCK NOW</span></div></div>
          </div>${sets()}`) },
      { h: 'Add or edit one', d: 'Name, provider, key, model, endpoint, effort. TEST checks the key by listing the models. The key field is write-only once saved: it shows •••• and can be replaced, never read back.',
        html: panel(`${cbar()}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION<span class="r tag m">claude · personal</span></div>
          <div class="sec">
            <div class="kv"><span>NAME</span><span class="in">claude · personal</span></div>
            <div class="kv"><span>PROVIDER</span><span class="in">Claude<span class="end">▾</span></span></div>
            <div class="kv"><span>API KEY</span><span class="in">•••••••••••• 8f3Q<span class="end">REPLACE</span></span></div>
            <div class="kv"><span>MODEL</span><span class="in">claude-sonnet-5-5<span class="end">12 ↻</span></span></div>
            <div class="kv"><span>EFFORT</span><span class="seg"><span class="on">LOW</span><span>MED</span><span>HIGH</span><span>XHIGH</span><span>MAX</span></span></div>
            <div class="kv"><span>ENDPOINT</span><span class="in ph">api.anthropic.com</span></div>
            <div class="kv"><span>COLOUR</span><span class="seg"><span class="on" style="background:${C.claude}">&nbsp;&nbsp;</span><span style="background:${C.or}">&nbsp;&nbsp;</span><span style="background:${C.gem}">&nbsp;&nbsp;</span><span style="background:${C.gpt}">&nbsp;&nbsp;</span><span style="background:${C.oll}">&nbsp;&nbsp;</span></span></div>
            <div class="kv"><span class="ok">✓ key works · 12 models</span><span class="btn">TEST</span></div>
            <p class="note">The key is encrypted in this browser's storage and sent only to <b>api.anthropic.com</b>. Requests are billed to it.</p>
            <div class="kv" style="margin-top:6px"><span class="btn danger">DELETE</span><span style="display:flex;gap:4px"><span class="btn">CANCEL</span><span class="btn wh">SAVE</span></span></div>
          </div></div>${sets()}`) },
    ],
  },
  {
    file: 'agent-2-keys.png',
    frames: [
      { h: 'Protect keys (first run, or keys from before)', d: 'A passphrase, and a passkey where the browser has one, encrypts every key. A key from the old single-key setup is moved into a connection and its plain copy deleted.',
        html: panel(`${cbar({ title: 'New conversation', lock: '' })}<div class="page"><div class="sec">
          <div class="h2">Protect your API keys</div>
          <div class="warn">Found <b>1 key</b> saved before connections (Claude). It becomes the connection <b>claude</b>, is encrypted now, and the plain copy is deleted.</div>
          <div class="kv"><span>PASSPHRASE</span><span class="in focus">•••••••••••••••</span></div>
          <div class="kv"><span>AGAIN</span><span class="in">•••••••••••••••</span></div>
          <div class="meter"><i style="width:72%;background:var(--green)"></i></div>
          <div class="kv"><span>PASSKEY</span><span class="seg"><span>OFF</span><span class="on">ALSO UNLOCK WITH PASSKEY</span></span></div>
          <div class="kv"><span>LOCK AFTER</span><span class="seg"><span class="on">TAB CLOSES</span><span>15 MIN</span><span>1 H</span></span></div>
          <div class="kv"><span></span><span class="btn hot">ENCRYPT KEYS</span></div>
          <p class="note">Without a passphrase the keys stay readable in this browser's storage, as today. <b>SKIP</b></p>
        </div></div>${compose({ off: true, chipHtml: chip({ name: 'claude', model: 'opus-5-5' }), ctx: '' })}${sets('claude', '1')}`) },
      { h: 'A new session starts locked', d: 'After the browser or app restarts, conversations are readable but nothing can be sent until the keys are unlocked. Local connections (no key) still work.',
        html: panel(`${cbar({ lock: 'shut' })}<div class="log">${convo}</div>
          <div class="compose"><div class="warn" style="display:flex;flex-direction:column;gap:5px"><span><b>🔒 Keys are locked.</b> Unlock to send with claude · work.</span>
          <div style="display:flex;gap:4px"><span class="in focus" style="flex:1;width:auto">passphrase</span><span class="btn wh">UNLOCK</span></div>
          <div style="display:flex;gap:4px;align-items:center"><span class="btn">🔑 USE PASSKEY</span><span class="note" style="margin-left:auto">or switch to ollama · studio pc</span></div></div>
          <div class="crow">${chip({ locked: true })}</div></div>${sets('claude · work', '4')}`) },
      { h: 'Unlocked: lock any time', d: 'The 🔓 badge opens the key menu. Locking wipes the decrypted keys from memory at once; a running turn is stopped first.',
        html: panel(`${cbar()}<div class="log">${convo}</div>
          <div class="menu" style="right:60px;top:52px;width:220px">
            <div class="ph"><span>KEYS · UNLOCKED</span><span>this session</span></div>
            <div class="pi h">🔒 Lock now<span class="k">⌘⇧L</span></div>
            <div class="pi">Lock after<span class="k">TAB CLOSES ▾</span></div>
            <div class="pi">Add a passkey…</div>
            <div class="pi">Change passphrase…</div>
            <div class="sep"></div>
            <div class="pi" style="color:var(--pink)">Forgot passphrase: reset keys…</div>
          </div>
          ${compose()}${sets()}`) },
      { h: 'How the keys are protected', d: 'Shown under CONNECTIONS › KEYS. Forgetting the passphrase only costs the keys: connections, models and conversations stay.',
        html: panel(`${cbar()}<div class="page"><div class="ptop"><span class="bk">←</span>KEYS</div><div class="sec">
          <div class="warn g"><b>Encrypted · unlocked for this session.</b> 5 keys, 1 passkey.</div>
          <p class="note"><b>Each key</b> is sealed with AES-256-GCM under a 256-bit vault key.</p>
          <p class="note"><b>The vault key</b> is unwrapped by your passphrase (Argon2id, 64 MiB) or your passkey (WebAuthn PRF → HKDF-SHA-256). Neither is stored.</p>
          <p class="note"><b>Quantum-resistant:</b> only symmetric 256-bit cryptography is involved (no RSA or elliptic curves), which keeps 128-bit strength against a quantum computer.</p>
          <p class="note"><b>Per session:</b> decrypted keys live in this tab's memory only, are read just before each request, and are wiped on lock or when the tab closes. They never go into projects, exports, history, conversations or tool results.</p>
          <p class="note"><b>Not covered:</b> code that runs in this page while it is unlocked (a malicious extension, say).</p>
          <div class="warn p" style="margin-top:4px"><b>Reset keys?</b> Deletes the 5 encrypted keys. Connections, models and conversations stay; you paste the keys again.<div style="display:flex;gap:4px;margin-top:6px;justify-content:flex-end"><span class="btn">CANCEL</span><span class="btn danger">RESET KEYS</span></div></div>
        </div></div>${sets()}`) },
    ],
  },
  {
    file: 'agent-3-conversations.png',
    frames: [
      { h: 'Every conversation is kept', d: '☰ lists them, newest first, with the connection, size and project. Search covers titles and messages. Titles come from the first message; double-click to rename.',
        html: panel(`${cbar({ list: true })}<div class="page">
          <div class="search"><span class="in wide ph">search conversations</span></div>
          <div class="kv" style="padding:0 8px"><span class="seg"><span class="on">THIS PROJECT</span><span>ALL</span></span><span class="note">late tram home</span></div>
          <div class="grp"><span>PINNED</span></div>
          <div class="cv"><div class="a"><span class="ttl">📌 Sound palette for the album</span><span class="w">3d</span></div><div class="b"><span class="dot" style="background:${C.claude}"></span>claude · work · 64 msgs · 410 KB</div></div>
          <div class="grp"><span>TODAY</span></div>
          <div class="cv cur"><div class="a"><span class="ttl">Bassline in A minor</span><span class="w">now</span></div><div class="b"><span class="dot" style="background:${C.claude}"></span>claude · work · 9 msgs · 38 KB</div></div>
          <div class="cv"><div class="a"><span class="ttl">Tape-stop effect for drums</span><span class="tag g">RUNNING</span></div><div class="b"><span class="dot" style="background:${C.or}"></span>openrouter · 22 msgs · 156 KB</div></div>
          <div class="grp"><span>YESTERDAY</span></div>
          <div class="cv"><div class="a"><span class="ttl">Soft bell instrument on track 6</span><span class="w">22:14</span></div><div class="b"><span class="dot" style="background:${C.claude}"></span>claude · personal · 31 msgs · 220 KB</div></div>
          <div class="cv"><div class="a"><span class="ttl">Arrange the outro</span><span class="w">18:02</span></div><div class="b"><span class="dot" style="background:${C.oll}"></span>ollama · studio pc · 12 msgs · 41 KB</div></div>
          <div class="grp"><span>EARLIER</span></div>
          <div class="cv"><div class="a"><span class="ttl">Chord stabs for the verse</span><span class="w">Dec 9</span></div><div class="b"><span class="dot" style="background:${C.gem}"></span>gemini · 6 msgs · 19 KB</div></div>
          <div class="menu" style="left:96px;top:296px"><div class="pi">Open</div><div class="pi">Rename</div><div class="pi">Pin 📌</div><div class="pi">Export as JSON</div><div class="sep"></div><div class="pi" style="color:var(--pink)">Delete</div></div>
          <div class="foot"><div class="r"><span>CONVERSATIONS · 884 KB of 50 MB</span><span>18 kept</span></div><div class="meter"><i style="width:2%;background:var(--orange)"></i></div></div>
        </div>${sets()}`) },
      { h: 'Resume with the context intact', d: 'Opening a conversation from yesterday (or last month) restores what the model saw, tool calls and results included, so the next message carries on.',
        html: panel(`${cbar({ title: 'Soft bell instrument on track 6' })}<div class="log">
          <div class="u">Write a soft bell instrument and put it on track 6</div>
          <div class="tool"><b>✓</b>write module BELL → track 6</div>
          <div class="tool"><b>✓</b>clip on track 6 slot 1 · 8 notes</div>
          <div class="t">BELL is on track 6 with a slow arpeggio in slot 1. Turn DECAY up for longer tails.</div>
          <div class="div">YESTERDAY 22:14 · RESUMED · 31 MESSAGES KEPT</div>
          <div class="u">Make it brighter and add a little chorus</div>
          <div class="tool"><b>✓</b>get session</div>
          <div class="tool"><b>✓</b>TONE = 0.72 (track 6)</div>
          <div class="tool"><b>✓</b>add chorus to track 6</div>
          <div class="t">BELL is brighter (TONE 0.72) and has chorus after it.</div>
        </div>${compose({ chipHtml: chip({ name: 'claude · personal', model: 'sonnet-5-5' }), ctx: '41k / 200k' })}${sets()}`) },
      { h: 'Change connection mid-conversation', d: 'Claude and OpenAI-style APIs store history differently; the conversation is kept in one form and converted for whichever connection is next. If its connection was deleted, pick another.',
        html: panel(`${cbar({ title: 'Arrange the outro' })}<div class="log">
          <div class="u">Thin out the last 8 bars</div>
          <div class="tool"><b>✓</b>arrange · 3 regions shortened</div>
          <div class="t">The outro now drops drums and bass for the last 8 bars.</div>
          <div class="div b">SWITCHED TO CLAUDE · WORK · CONTEXT CARRIED OVER</div>
          <div class="u">Now fade the pad out over those 8 bars</div>
          <div class="tool"><b>✓</b>automation · PAD volume, 4 points</div>
          <div class="t">PAD fades from −6 dB to silence across bars 73–80.</div>
          <div class="warn" style="margin-top:8px"><b>ollama · studio pc</b>, which this conversation used before, was deleted. It continues on the connection below.</div>
        </div>${compose({ chipHtml: chip(), ctx: '9k / 200k' })}${sets()}`) },
      { h: 'Storage and clearing', d: 'Conversations get a budget inside the browser’s storage for wubl. Past it, or when the browser is short of space, the oldest unpinned ones are cleared first. The open and pinned ones never are.',
        html: panel(`${cbar({ list: true })}<div class="page">
          <div class="sec">
            <div class="warn">Cleared <b>3 old conversations</b> (1.9 MB) to stay inside the budget. Oldest first; pinned ones are kept. <span class="btn" style="margin-top:4px">OK</span></div>
          </div>
          <div class="grp"><span>STORAGE</span></div>
          <div class="sec">
            <div class="kv"><span>CONVERSATIONS</span><span>48.6 MB of 50 MB</span></div>
            <div class="meter"><i style="width:97%;background:var(--orange)"></i></div>
            <div class="kv"><span>BUDGET</span><span class="seg"><span>10 MB</span><span class="on">50 MB</span><span>200 MB</span><span>AUTO</span></span></div>
            <div class="kv"><span>ALL OF WUBL</span><span>312 MB of 9.8 GB</span></div>
            <div class="meter"><i style="width:2%;background:var(--orange)"></i><i style="width:1%;background:var(--blue)"></i></div>
            <p class="note">Orange: conversations. Blue: modules, projects and samples, which are never cleared here.</p>
            <div class="kv"><span>KEEP STORAGE</span><span class="seg"><span class="on">ASKED ✓</span></span></div>
            <p class="note">The browser was asked not to clear wubl's data on its own (navigator.storage.persist).</p>
          </div>
          <div class="grp"><span>CLEARED</span></div>
          <div class="cv gone"><div class="a"><span class="ttl">Chord stabs for the verse</span><span class="w">Dec 9</span></div><div class="b">cleared today · 640 KB</div></div>
          <div class="cv gone"><div class="a"><span class="ttl">Try a dub delay on keys</span><span class="w">Dec 4</span></div><div class="b">cleared today · 820 KB</div></div>
          <div class="cv gone"><div class="a"><span class="ttl">First steps</span><span class="w">Dec 1</span></div><div class="b">cleared today · 470 KB</div></div>
        </div>${sets()}`) },
    ],
  },
];

try {
  const url = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(url)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  const browser = await chromium.launch({ headless: true, args: ['--headless=new', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(url);
  await page.evaluate(() => { localStorage.clear(); });
  await page.reload();
  await page.mouse.click(700, 450);
  await page.waitForFunction(() => window.__wubl?.devices.length >= 4, null, { timeout: 30000 });
  await page.evaluate(() => window.__wubl.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })));
  await page.addStyleTag({ content: CSS });
  for (const board of BOARDS) {
    await page.evaluate((frames) => {
      document.querySelectorAll('.mx-dim, .mx, .mx-cap').forEach((e) => e.remove());
      const dim = document.createElement('div'); dim.className = 'mx-dim'; document.body.append(dim);
      frames.forEach((f, i) => {
        const x = 24 + i * 355;
        const cap = document.createElement('div'); cap.className = 'mx-cap';
        Object.assign(cap.style, { left: `${x}px`, top: '12px' });
        cap.innerHTML = `<span class="n">${i + 1}</span><div class="h">${f.h}</div><div class="d">${f.d}</div>`;
        const fr = document.createElement('div'); fr.className = 'mx';
        Object.assign(fr.style, { left: `${x}px`, top: '134px' });
        fr.innerHTML = f.html;
        document.body.append(cap, fr);
      });
    }, board.frames);
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(out, board.file) });
    console.log('wrote', board.file);
  }
  await browser.close();
} finally {
  server.kill();
}
