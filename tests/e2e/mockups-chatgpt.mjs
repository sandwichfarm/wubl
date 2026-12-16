// Mockups for the ChatGPT plan connection (Sign in with ChatGPT, plan usage) in the AGENT view (headless; never
// opens a window). Each board lays four AGENT views side by side, at the sidebar's real width (299 px).
//
//   node tests/e2e/mockups-chatgpt.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4317';
const out = join(root, 'docs/chatgpt-plan');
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

// ---------------------------------------------------------------- ChatGPT plan pieces
const CSS2 = `
.mx .cgpt { display: flex; align-items: center; justify-content: center; gap: 7px; height: 30px; border-radius: 15px; background: #000; color: #fff; border: 1px solid #3A3A44; font: 600 12px var(--sans); }
.mx .cgpt .logo { width: 15px; height: 15px; border-radius: 50%; border: 2px solid #fff; display: inline-block; }
.mx .cgpt.sm { height: 22px; font-size: 10.5px; padding: 0 10px; display: inline-flex; }
.mx .cgpt.sm .logo { width: 11px; height: 11px; border-width: 1.5px; }
.mx .planrow { display: flex; align-items: center; gap: 6px; font: 600 9.5px var(--mono); color: var(--blue); }
.mx .planrow .lg { width: 9px; height: 9px; border-radius: 50%; border: 1.5px solid var(--blue); display: inline-block; }
.mx .planrow a { margin-left: auto; color: var(--text); text-decoration: underline; font-weight: 700; }
.mx .modal { position: absolute; left: 14px; right: 14px; top: 190px; background: var(--card); border: 1px solid var(--line2); border-radius: 6px; padding: 14px 12px 12px; box-shadow: 0 16px 40px rgba(0,0,0,.8); display: flex; flex-direction: column; gap: 8px; align-items: center; text-align: center; z-index: 5; }
.mx .modal .big { width: 26px; height: 26px; border-radius: 50%; border: 3px solid var(--text); }
.mx .modal .h2 { font-size: 14px; }
.mx .modal .note { text-align: center; }
.mx .ccard { margin: 4px 0; border: 1px solid var(--line2); border-radius: 4px; background: var(--card); padding: 8px; display: flex; flex-direction: column; gap: 6px; }
.mx .ccard .hd { display: flex; align-items: center; gap: 6px; font: 700 10px var(--mono); color: var(--soft); }
.mx .ccard .hd .lg { width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--text); }
.mx .ccard .h2 { font-size: 12.5px; }
.mx .ccard .acts { display: flex; gap: 5px; flex-wrap: wrap; }
.mx .spin { width: 22px; height: 22px; border-radius: 50%; border: 3px solid var(--line2); border-top-color: var(--orange); }
`;
const PLAN = '#FF3DA8';
const planChip = (model = 'GPT-6.2 Sol', open = false, name = 'chatgpt plan') => chip({ name, model, color: PLAN, open });
const planRow = `<div class="planrow"><span class="lg"></span>Using ChatGPT plan<a>Manage usage ↗</a></div>`;
const composePlan = (o = {}) => compose({ chipHtml: planChip(o.model), ...o }).replace('<div class="crow">', `${o.row ?? planRow}<div class="crow">`);
const setsPlan = (state = '5 · chatgpt plan') => `<div class="set">▸ CONNECTIONS<span class="st">${state}</span></div><div class="set">▸ CONNECT AN AGENT<span class="st y">off</span></div>`;
const cgptBtn = (sm = false) => `<span class="cgpt ${sm ? 'sm' : ''}"><span class="logo"></span>Continue with ChatGPT</span>`;
const pick = `
  <div class="pi"><span class="dot" style="background:${C.claude}"></span>claude · work<span class="sub">opus-5-5</span><span class="k">★ ⌥1</span></div>
  <div class="pi h"><span class="dot" style="background:${PLAN}"></span>chatgpt plan<span class="sub">GPT-6.2 Sol</span><span class="tag b">PLAN</span><span class="k">⌥2 ✓</span></div>
  <div class="pi"><span class="dot" style="background:${C.gpt}"></span>chatgpt · api key<span class="sub">gpt-5</span><span class="tag m">KEY</span><span class="k">⌥3</span></div>
  <div class="pi"><span class="dot" style="background:${C.or}"></span>openrouter<span class="sub">auto</span><span class="k">⌥4</span></div>`;
const convoGpt = `
  <div class="u">Make a four-bar bassline in A minor on track 2, slot 1</div>
  <div class="tool"><b>✓</b>get session</div>
  <div class="tool"><b>✓</b>clip on track 2 slot 1 · 16 notes</div>
  <div class="t">Done: a root–fifth line with a walk-up into bar 4.</div>
  <div class="u">Darker. Drop the fifth on bar 3 and add a slide.</div>`;

const BOARDS = [
  {
    file: 'chatgpt-1-connect.png',
    frames: [
      { h: 'A new kind of connection', d: 'NEW CONNECTION lists "ChatGPT plan" beside the API-key ChatGPT, which stays as it is. The plan one has no key field: it signs in.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>NEW CONNECTION</div>
          <div class="sec"><div class="kv"><span>PROVIDER</span><span class="in">ChatGPT plan<span class="end">▾</span></span></div></div>
          <div class="pop" style="top:62px;left:100px;right:8px">
            <div class="pi"><span class="dot" style="background:${C.claude}"></span>Claude<span class="k">key</span></div>
            <div class="pi h"><span class="dot" style="background:${PLAN}"></span>ChatGPT plan<span class="k">sign in</span></div>
            <div class="pi"><span class="dot" style="background:${C.gpt}"></span>ChatGPT<span class="k">key</span></div>
            <div class="pi"><span class="dot" style="background:${C.or}"></span>OpenRouter<span class="k">key</span></div>
            <div class="pi"><span class="dot" style="background:${C.gem}"></span>Gemini<span class="k">key</span></div>
            <div class="pi"><span class="dot" style="background:${C.oll}"></span>Ollama<span class="k">local</span></div>
            <div class="pi">…</div>
          </div></div>${setsPlan('4 · claude · work')}`) },
      { h: 'Continue with ChatGPT', d: 'OpenAI\'s button and wording. Requests on this connection use the ChatGPT plan, not wubl and not an API key. Desktop app only.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>NEW CONNECTION<span class="r tag b">PLAN</span></div>
          <div class="sec">
            <div class="kv"><span>NAME</span><span class="in">chatgpt plan</span></div>
            <div class="kv"><span>PROVIDER</span><span class="in">ChatGPT plan<span class="end">▾</span></span></div>
            <div class="h2" style="margin-top:8px">Use your ChatGPT plan</div>
            <p class="note">Run the agent on the usage included in your ChatGPT plan. wubl has no subscription or charges of its own. Your browser opens to sign in; wubl never sees your password.</p>
            ${cgptBtn()}
            <p class="note">The sign-in is kept encrypted with your other keys (passphrase or passkey) in a file only you can read. Manage or limit wubl's usage in <b>ChatGPT settings → Usage</b>.</p>
          </div></div>${setsPlan('4 · claude · work')}`) },
      { h: 'Finish in the browser', d: 'wubl listens on 127.0.0.1 for the reply, then checks it (state, nonce, signature, plan permission). Cancel or close the tab and nothing is saved.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>SIGNING IN</div>
          <div class="sec" style="align-items:center;text-align:center;gap:9px;margin-top:40px">
            <div class="spin"></div>
            <div class="h2">Finish signing in in your browser</div>
            <p class="note">A ChatGPT sign-in page opened in your default browser. Choose the account and workspace, name the app, and allow plan usage.</p>
            <div style="display:flex;gap:5px"><span class="btn">COPY LINK</span><span class="btn">OPEN AGAIN</span><span class="btn danger">CANCEL</span></div>
            <p class="note">Waiting on 127.0.0.1:1455 · times out in 10 min</p>
          </div></div>${setsPlan('4 · claude · work')}`) },
      { h: 'First sign-in only', d: 'OpenAI\'s required one-time confirmation. It is not shown again on later sign-ins.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page" style="opacity:.3"><div class="ptop"><span class="bk">←</span>CONNECTIONS</div></div>
          <div class="modal"><span class="big"></span><div class="h2">You're using your ChatGPT plan</div>
            <p class="note">Agent requests on <b>chatgpt plan</b> use your ChatGPT plan. You can review and limit wubl's usage in ChatGPT settings.</p>
            <span class="btn wh" style="height:26px;padding:0 22px">GOT IT</span></div>${setsPlan()}`) },
    ],
  },
  {
    file: 'chatgpt-2-in-use.png',
    frames: [
      { h: 'Signed in', d: 'The account comes from the verified sign-in. Models come from that account\'s list, in OpenAI\'s order. SIGN OUT revokes the session and keeps the registration for next time.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION<span class="r tag b">PLAN</span></div>
          <div class="sec">
            <div class="kv"><span>NAME</span><span class="in">chatgpt plan</span></div>
            <div class="kv"><span>ACCOUNT</span><span class="in">sam@example.com</span></div>
            <div class="kv"><span>PLAN USE</span><span class="tag g">ALLOWED</span></div>
            <div class="kv"><span>MODEL</span><span class="in">GPT-6.2 Sol<span class="end">7 ↻</span></span></div>
            <div class="kv"><span>COLOUR</span><span class="seg"><span class="on" style="background:${PLAN}">&nbsp;&nbsp;</span><span style="background:${C.or}">&nbsp;&nbsp;</span><span style="background:${C.gem}">&nbsp;&nbsp;</span><span style="background:${C.oll}">&nbsp;&nbsp;</span></span></div>
            <p class="note">The list is what this account may pick from; a model is confirmed only when a reply completes. Plan limits are shared with ChatGPT and other apps.</p>
            <div class="kv"><span class="note">Manage usage in ChatGPT ↗</span><span class="btn">TEST</span></div>
            <div class="kv" style="margin-top:6px"><span class="btn danger">SIGN OUT</span><span style="display:flex;gap:4px"><span class="btn">CANCEL</span><span class="btn wh">SAVE</span></span></div>
          </div></div>${setsPlan()}`) },
      { h: 'Using ChatGPT plan, in view', d: 'OpenAI asks for this line near the model picker whenever a request uses the plan. Manage usage opens chatgpt.com/settings/usage.',
        html: panel(`${cbar()}<div class="log">${convoGpt}<div class="t">Bar 3 now sits on the root and ♭6, with GLIDE at 0.35.</div></div>${composePlan()}${setsPlan()}`) },
      { h: 'Picker: plan vs key', d: 'Both ChatGPT connections can live side by side. PLAN bills the ChatGPT plan; KEY bills the OpenAI API key.',
        html: panel(`${cbar()}<div class="log" style="opacity:.35">${convoGpt}</div>
          <div class="pop" style="bottom:128px"><div class="ph"><span>CONNECTIONS</span><span>⌥1–9</span></div>${pick}<div class="sep"></div><div class="pi">+ New connection…</div><div class="pi">⚙ Manage connections…</div></div>
          ${composePlan({ chipHtml: planChip(undefined, true) })}${setsPlan()}`) },
      { h: 'Signed out', d: 'Requests stop, the session is revoked with OpenAI, and the tokens are deleted. If the revoke can\'t be confirmed, wubl says so.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>CONNECTIONS</div>
          <div class="card sel"><div class="l1"><span class="dot" style="background:${PLAN}"></span>chatgpt plan<span class="r"><span class="tag m">SIGNED OUT</span> ⋯</span></div><div class="l2">ChatGPT plan · sam@example.com</div></div>
          <div class="sec"><div class="warn g">Signed out. OpenAI confirmed the session is revoked.</div>
          <div class="warn">Signed out here, but OpenAI didn't confirm the revoke (offline). To be sure, disconnect wubl in <b>ChatGPT settings → Apps</b>.</div>
          ${cgptBtn(true)}<p class="note">Signing in again reuses this registration, so the same usage limits apply.</p></div>
          </div>${setsPlan('4 · claude · work')}`) },
    ],
  },
  {
    file: 'chatgpt-3-errors.png',
    frames: [
      { h: 'Usage limit reached', d: 'Plan requests pause; no automatic retry. The limit may be the plan\'s or one set for wubl, so no reset time is guessed. The conversation is kept.',
        html: panel(`${cbar()}<div class="log">${convoGpt}
          <div class="ccard"><div class="hd"><span class="lg"></span>ChatGPT</div><div class="h2">Usage limit reached</div>
          <p class="note">This is your ChatGPT plan's limit, or one you set for wubl. Review it in ChatGPT settings, or continue on another connection.</p>
          <div class="acts"><span class="btn wh">MANAGE USAGE ↗</span><span class="btn">SWITCH CONNECTION</span></div></div></div>
          ${composePlan({ off: true, row: '<div class="planrow" style="color:var(--yellow)"><span class="lg" style="border-color:var(--yellow)"></span>ChatGPT plan paused · limit reached<a>Manage usage ↗</a></div>' })}${setsPlan()}`) },
      { h: 'Model not on your plan', d: 'Shown when OpenAI refuses the request and names the model as the problem. Pick another model from this account\'s list and resend.',
        html: panel(`${cbar()}<div class="log">${convoGpt}
          <div class="ccard"><div class="hd"><span class="lg"></span>ChatGPT</div><div class="h2">GPT-6.2 Sol isn't available on your plan</div>
          <p class="note">Your message wasn't sent. Choose a model this account can use.</p>
          <div class="acts"><span class="in" style="width:130px">GPT-6.1 Sol<span class="end">▾</span></span><span class="btn wh">RESEND</span></div></div></div>
          ${composePlan()}${setsPlan()}`) },
      { h: 'Plan use not allowed', d: 'Signed in, but plan usage was declined (or this account can\'t use it). wubl keeps the sign-in and sends nothing.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION<span class="r tag b">PLAN</span></div>
          <div class="sec">
            <div class="kv"><span>ACCOUNT</span><span class="in">sam@example.com</span></div>
            <div class="kv"><span>PLAN USE</span><span class="tag p">NOT ALLOWED</span></div>
            <div class="warn p">Plan usage wasn't allowed when you signed in, so wubl can't send requests on this connection.</div>
            <div class="acts" style="display:flex;gap:5px"><span class="btn wh">ALLOW PLAN USE</span><span class="btn">USE AN API KEY INSTEAD</span></div>
            <div class="warn" style="margin-top:8px"><b>Not available for this account.</b> ChatGPT plan usage isn't offered for this account or workspace. Use an API key instead.</div>
            <p class="note">Second message: OpenAI's "not eligible" reply. No retry and no sign-in loop.</p>
          </div></div>${setsPlan()}`) },
      { h: 'Sign in again', d: 'The session ended: it expired after 30 idle days, was disconnected in ChatGPT, or the refresh token was refused. Account and model stay; only the tokens go.',
        html: panel(`${cbar()}<div class="log">${convoGpt}
          <div class="ccard"><div class="hd"><span class="lg"></span>ChatGPT</div><div class="h2">Sign in again to continue</div>
          <p class="note">The ChatGPT session for <b>sam@example.com</b> ended. Your conversation is kept.</p>
          <div class="acts">${cgptBtn(true)}<span class="btn">SWITCH CONNECTION</span></div></div></div>
          ${composePlan({ off: true, row: '<div class="planrow" style="color:var(--pink)"><span class="lg" style="border-color:var(--pink)"></span>Signed out of ChatGPT</div>' })}${setsPlan()}`) },
    ],
  },
  {
    file: 'chatgpt-4-edges.png',
    frames: [
      { h: 'Busy, retrying', d: 'OpenAI says usage can\'t be checked right now (503). wubl retries with backoff, like rate limits elsewhere, and keeps the sign-in.',
        html: panel(`${cbar()}<div class="log">${convoGpt}<div class="div y">CHATGPT BUSY · RETRY 2 OF 6 IN 8 s</div></div>${composePlan({ off: true })}${setsPlan()}`) },
      { h: 'Keys locked', d: 'The sign-in is sealed with the vault like every key. Locked, wubl can\'t refresh or send; unlock with the passphrase or passkey.',
        html: panel(`${cbar({ lock: 'shut' })}<div class="log">${convoGpt}</div>
          ${compose({ chipHtml: chip({ name: 'chatgpt plan', model: 'GPT-6.2 Sol', color: PLAN, locked: true }), off: true, text: 'Unlock your keys to send' })}${setsPlan()}`) },
      { h: 'Usage in the token meter', d: 'The existing per-conversation meter counts plan requests too, with OpenAI\'s Manage usage link beside it. wubl shows no plan totals: it only knows its own requests.',
        html: panel(`${cbar()}<div class="page"><div class="ptop"><span class="bk">←</span>USAGE</div><div class="sec">
          <div class="kv"><span>THIS CONVERSATION</span><span>14 requests</span></div>
          <div class="kv"><span>INPUT</span><span>182k tokens</span></div>
          <div class="kv"><span>OUTPUT</span><span>9.4k tokens</span></div>
          <div class="kv"><span>COST</span><span>on ChatGPT plan</span></div>
          <div class="warn g" style="margin-top:6px">View and manage your ChatGPT usage <b style="text-decoration:underline">Manage usage ↗</b></div>
          </div></div>${setsPlan()}`) },
      { h: 'wubl.one (web)', d: 'Off in the web build: OpenAI\'s rules cover local apps, want a 127.0.0.1 callback, and keep tokens out of browser storage. The provider list says why.',
        html: panel(`${cbar({ title: 'New conversation' })}<div class="page"><div class="ptop"><span class="bk">←</span>NEW CONNECTION</div>
          <div class="sec"><div class="kv"><span>PROVIDER</span><span class="in">ChatGPT<span class="end">▾</span></span></div></div>
          <div class="pop" style="top:62px;left:100px;right:8px">
            <div class="pi"><span class="dot" style="background:${C.claude}"></span>Claude<span class="k">key</span></div>
            <div class="pi dim"><span class="dot" style="background:${PLAN}"></span>ChatGPT plan<span class="k">desktop app</span></div>
            <div class="pi h"><span class="dot" style="background:${C.gpt}"></span>ChatGPT<span class="k">key</span></div>
            <div class="pi"><span class="dot" style="background:${C.or}"></span>OpenRouter<span class="k">key</span></div>
          </div>
          <div class="sec" style="margin-top:150px"><p class="note"><b>ChatGPT plan</b> works in the wubl desktop app. Here, use a ChatGPT API key.</p></div></div>${setsPlan('4 · claude · work')}`) },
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
  await page.addStyleTag({ content: CSS + CSS2 });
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
