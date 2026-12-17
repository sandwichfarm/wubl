// Mockups: model capabilities, LLM connections as sound providers, and the chat agent delegating to sub-agents
// (headless; never opens a window). Each board lays four sidebar views side by side at the real width (299 px).
// The base look (.mx …) is read from mockups-chatgpt.mjs so both sets of boards stay one style.
//
//   node tests/e2e/mockups-delegation.mjs      (expects apps/studio/dist to be built)
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = process.env.WUBL_PORT ?? '4318';
const out = join(root, 'docs/agent-delegation');
mkdirSync(out, { recursive: true });
const server = spawn('pnpm', ['--filter', '@wubl/studio', 'preview', '--port', PORT, '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });

const src = readFileSync(join(root, 'tests/e2e/mockups-chatgpt.mjs'), 'utf8');
const BASE = [...src.matchAll(/const CSS2? = `([\s\S]*?)`;/g)].map((m) => m[1]).join('\n');

const CSS = `
.mx .tabs { gap: 8px; }
.mx .crow { flex-wrap: nowrap; }
.mx .crow .chip, .mx .crow .tchip { white-space: nowrap; flex-shrink: 0; }
.mx .caps { display: flex; flex-wrap: wrap; gap: 3px; }
.mx .cap { font: 700 8px var(--mono); letter-spacing: .07em; padding: 1px 4px; border-radius: 2px; border: 1px solid var(--line2); color: var(--muted); }
.mx .cap.y { color: var(--green); border-color: color-mix(in srgb, var(--green) 50%, transparent); }
.mx .cap.n { color: #55555F; text-decoration: line-through; }
.mx .cap.q { color: var(--yellow); border-color: color-mix(in srgb, var(--yellow) 45%, transparent); }
.mx .cap.s { color: #000; background: var(--blue); border-color: var(--blue); }
.mx .cap.mu { color: #000; background: var(--orange); border-color: var(--orange); }
.mx .src { color: var(--muted); font-size: 9px; }
.mx .src b { color: var(--soft); font-weight: 700; }
.mx .role { display: flex; gap: 8px; font-size: 10px; color: var(--soft); }
.mx .role .bx { display: inline-block; width: 9px; height: 9px; border: 1px solid var(--line2); border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
.mx .role .bx.on { background: var(--text); border-color: var(--text); }
.mx .role .off { opacity: .4; }
.mx .grp { font: 700 8.5px var(--mono); letter-spacing: .12em; color: var(--muted); margin: 8px 0 2px; }
.mx .prow { display: flex; align-items: flex-start; gap: 6px; padding: 4px 0; border-bottom: 1px solid var(--line); }
.mx .prow .bx { width: 10px; height: 10px; margin-top: 2px; border: 1px solid var(--line2); border-radius: 2px; flex-shrink: 0; }
.mx .prow .bx.on { background: var(--blue); border-color: var(--blue); }
.mx .prow .nm { font-weight: 700; font-size: 10.5px; }
.mx .prow .ds { color: var(--muted); font-size: 9px; margin-top: 1px; line-height: 1.35; }
.mx .prow .rt { margin-left: auto; text-align: right; color: var(--muted); font-size: 9px; white-space: nowrap; }
.mx .feas { display: grid; grid-template-columns: 74px 1fr; gap: 3px 6px; font-size: 9.5px; }
.mx .feas .k { color: var(--muted); }
.mx .ok { color: var(--green); } .mx .mid { color: var(--yellow); } .mx .no { color: var(--pink); }
.mx .dg { border: 1px solid var(--line2); border-radius: 3px; background: #0B0B0E; }
.mx .dg .dh { display: flex; align-items: center; gap: 6px; padding: 4px 6px; border-bottom: 1px solid var(--line); font: 700 8.5px var(--mono); letter-spacing: .1em; color: var(--muted); }
.mx .dg .dh .r { margin-left: auto; display: flex; gap: 4px; }
.mx .sa { padding: 5px 6px 5px 8px; border-bottom: 1px solid var(--line); border-left: 2px solid var(--c, var(--line2)); }
.mx .sa:last-child { border-bottom: 0; }
.mx .sa .l1 { display: flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 700; }
.mx .sa .l1 .md { color: var(--muted); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx .sa .l1 .st { margin-left: auto; font: 700 8px var(--mono); letter-spacing: .08em; white-space: nowrap; }
.mx .sa .task { font: 11px/1.35 var(--sans); color: #D6D6DE; margin-top: 2px; }
.mx .sa .meta { display: flex; gap: 8px; color: var(--muted); font-size: 9px; margin-top: 3px; align-items: center; }
.mx .sa .meta .x { margin-left: auto; color: var(--soft); border: 1px solid var(--line2); border-radius: 2px; padding: 0 4px; font-weight: 700; }
.mx .sa .bar { height: 2px; background: var(--line2); margin-top: 4px; }
.mx .sa .bar i { display: block; height: 2px; background: var(--c); }
.mx .sa .sub { margin-top: 4px; display: flex; flex-direction: column; gap: 3px; }
.mx .sa .sub .tool { border-left-color: var(--c); }
.mx .sa .sub .tool b { color: var(--c); }
.mx .sa.dim { opacity: .55; }
.mx .run { color: var(--blue); } .mx .wait { color: var(--yellow); } .mx .done { color: var(--green); } .mx .fail { color: var(--pink); }
.mx .team { position: absolute; left: 8px; right: 8px; bottom: 94px; background: var(--card); border: 1px solid var(--line2); border-radius: 3px; padding: 6px 8px; box-shadow: 0 10px 30px rgba(0,0,0,.6); }
.mx .tr { display: flex; align-items: center; gap: 6px; padding: 3px 0; font-size: 10px; }
.mx .tr .sub { color: var(--muted); font-weight: 500; }
.mx .tr .caps { margin-left: auto; }
.mx .tr .bx { width: 9px; height: 9px; border: 1px solid var(--line2); border-radius: 2px; flex-shrink: 0; }
.mx .tr .bx.on { background: var(--text); border-color: var(--text); }
.mx .tchip { display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 7px; border: 1px solid var(--line2); border-radius: 11px; background: var(--card); font: 700 10px var(--mono); color: var(--soft); }
.mx .tchip.open { border-color: var(--text); color: var(--text); }
.mx .appr { border: 1px solid color-mix(in srgb, var(--yellow) 55%, transparent); border-radius: 3px; padding: 6px 7px; display: flex; flex-direction: column; gap: 4px; }
`;

// ---------------------------------------------------------------- pieces
const C = { claude: '#FF6B1A', or: '#3D7BFF', gem: '#1FD18A', oll: '#B4B4BE', plan: '#FF3DA8', lyria: '#FFD21F' };
const tabs = (on = 'AGENT') => `<div class="tabs">${(on === 'AGENT' ? ['PARAMS', 'INSPECT', 'SURFACE', 'AGENT', 'EARS'] : ['PARAMS', 'INSPECT', 'AGENT', 'EARS', 'SAMPLES']).map((t) => `<span class="${t === on ? 'on' : ''}">${t}</span>`).join('')}<span class="pin">● PIN</span></div>`;
const cbar = (title = 'Lo-fi sketch') => `<div class="cbar"><span class="list">☰</span><span class="ti">${title}</span><span class="lock open">🔓</span><span class="btn">+ NEW</span></div>`;
const dot = (c) => `<span class="dot" style="background:${c}"></span>`;
const chip = (name, model, color, open = false) => `<span class="chip ${open ? 'open' : ''}">${dot(color)}${name}<span class="m">${model}</span><span class="v">${open ? '▴' : '▾'}</span></span>`;
const team = (n = 4, open = false) => `<span class="tchip ${open ? 'open' : ''}" title="Who the agent may hand work to">⑂ ${n}</span>`;
const compose = ({ c = chip('claude', 'opus-5-5', C.claude), t = team(), off = false, text = 'Ask the agent…  (⏎ send · ⇧⏎ new line)', row = '' } = {}) =>
  `<div class="compose"><div class="ta"><div class="box">${text}</div><div class="go ${off ? 'off' : ''}">${off ? 'STOP' : 'SEND'}</div></div>${row}<div class="crow">${c}${t}<span class="ctx">24k</span></div></div>`;
const sets = (s = '5 · claude · work') => `<div class="set">▸ CONNECTIONS<span class="st">${s}</span></div><div class="set">▸ CONNECT AN AGENT<span class="st y">off</span></div>`;
const cap = (t, k = 'y') => `<span class="cap ${k}">${t}</span>`;
const capsOf = (s) => `<span class="caps">${s.split(' ').map((w) => { const [t, k] = w.split(':'); return cap(t.replace(/_/g, ' '), k ?? 'y'); }).join('')}</span>`;
const sa = ({ c, who, model, st, cls, task, meta = '', pct = null, sub = '', dim = false, x = 'STOP' }) =>
  `<div class="sa ${dim ? 'dim' : ''}" style="--c:${c}"><div class="l1">${dot(c)}${who}<span class="md">${model}</span><span class="st ${cls}">${st}</span></div><div class="task">${task}</div>${sub ? `<div class="sub">${sub}</div>` : ''}<div class="meta">${meta}${x ? `<span class="x">${x}</span>` : ''}</div>${pct !== null ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}</div>`;
const tool = (t, ok = '✓') => `<div class="tool"><b>${ok}</b>${t}</div>`;
const ask = `<div class="u">Sketch a lo-fi idea at 82 BPM: drums, a bass line, dusty keys and a vinyl crackle bed.</div>`;
const plan = `<div class="t">Four parts that don't touch each other, so I'll hand them out and run them together.</div>`;
const samplesTop = `<div class="cbar" style="gap:10px;font:700 9.5px var(--mono);letter-spacing:.08em;color:var(--muted)"><span>LIBRARY</span><span style="color:var(--text);border:1px solid var(--line2);padding:2px 5px;border-radius:2px">GENERATE</span><span>COMMISSIONS</span></div>`;

const BOARDS = [
  {
    file: 'delegation-1-capabilities.png',
    frames: [
      { h: 'Capabilities on a connection', d: 'Read from the provider when it says (OpenRouter lists input and output modalities and whether a model takes tools). Each role is offered only when the model can do it.',
        html: `${tabs()}${cbar('New conversation')}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION</div><div class="sec">
          <div class="kv"><span>NAME</span><span class="in">openrouter</span></div>
          <div class="kv"><span>MODEL</span><span class="in">openai/gpt-audio-mini<span class="end">▾</span></span></div>
          <div class="kv"><span>CAN</span>${capsOf('TOOLS HEARS SPEAKS SEES:n MUSIC:n')}</div>
          <p class="src">from <b>OpenRouter's model list</b> · input text, audio · output text, audio · tools ✓</p>
          <div class="grp">USE IT AS</div>
          <div class="role"><span><span class="bx on"></span>chat agent</span><span><span class="bx on"></span>sub-agent</span><span><span class="bx on"></span>sound</span></div>
          <p class="note">Sound from this model is <b>voice</b>: it speaks, sings or vocalises. It is offered for vocal one-shots and chops, not drums or instruments.</p>
          <div class="kv" style="margin-top:6px"><span class="note">Media sent: AUTO</span><span style="display:flex;gap:4px"><span class="btn">CANCEL</span><span class="btn wh">SAVE</span></span></div>
        </div></div>${sets()}` },
      { h: 'Model picker, filtered by what it can do', d: 'Filters come from the same data. A model without tools (Lyria) can make sound but cannot be an agent, so its agent roles are greyed out.',
        html: `${tabs()}${cbar('New conversation')}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION</div><div class="sec">
          <div class="kv"><span>MODEL</span><span class="in focus">audio<span class="end">5 of 775</span></span></div></div>
          <div class="pop" style="top:66px">
            <div class="ph"><span><span class="seg"><span>ALL</span><span>TOOLS</span><span>HEARS</span><span class="on">MAKES SOUND</span></span></span></div>
            <div class="pi"><span>google/lyria-3-clip-preview</span><span class="k">${capsOf('MUSIC:mu TOOLS:n')}</span></div>
            <div class="pi"><span>google/lyria-3-pro-preview</span><span class="k">${capsOf('MUSIC:mu TOOLS:n')}</span></div>
            <div class="pi"><span>google/lyria-4</span><span class="k">${capsOf('MUSIC:mu TOOLS:n')}</span></div>
            <div class="pi h"><span>openai/gpt-audio-mini</span><span class="k">${capsOf('SPEAKS:s TOOLS')}</span></div>
            <div class="pi"><span>openai/gpt-audio</span><span class="k">${capsOf('SPEAKS:s TOOLS')}</span></div>
            <div class="sep"></div>
            <div class="pi dim"><span>+ 51 text-to-speech models</span><span class="k">${capsOf('SPEECH:s')}</span></div>
            <p class="note" style="padding:2px 6px 4px">MUSIC: songs and clips (Lyria, 30 s clip or a full song). SPEAKS: a voice. None of these make drum hits or instrument notes on demand.</p>
          </div></div>${sets()}` },
      { h: 'Connections show what each can do', d: 'The list carries the badges, so the person sees at a glance who can chat, who can be handed work and who makes sound.',
        html: `${tabs()}${cbar('New conversation')}<div class="page"><div class="ptop"><span class="bk">←</span>CONNECTIONS</div>
          <div class="card sel"><div class="l1">${dot(C.claude)}claude · work<span class="r">★</span></div><div class="l2">Claude · opus-5-5</div><div class="l2">${capsOf('TOOLS SEES HEARS:n SPEAKS:n')}</div></div>
          <div class="card"><div class="l1">${dot(C.plan)}chatgpt plan<span class="r"><span class="tag b">PLAN</span></span></div><div class="l2">GPT-6.2 Sol · +3 models for sub-agents</div><div class="l2">${capsOf('TOOLS SEES HEARS:n SPEAKS:n')}</div></div>
          <div class="card"><div class="l1">${dot(C.lyria)}lyria clips</div><div class="l2">OpenRouter · google/lyria-3-clip-preview</div><div class="l2">${capsOf('MUSIC:mu TOOLS:n')} <span class="src">sound only</span></div></div>
          <div class="card"><div class="l1">${dot(C.or)}openrouter voice</div><div class="l2">OpenRouter · openai/gpt-audio-mini</div><div class="l2">${capsOf('TOOLS HEARS SPEAKS:s')}</div></div>
          <div class="card"><div class="l1">${dot(C.oll)}ollama<span class="r"><span class="tag m">LOCAL</span></span></div><div class="l2">qwen3</div><div class="l2">${capsOf('TOOLS:q SEES:q HEARS:q')} <span class="src">unknown</span></div></div>
        </div>${sets()}` },
      { h: 'When the provider doesn\'t say', d: 'Most APIs report only model ids. Then: what you set, what this session learned from a refusal, and the few known facts. Unknown is shown as unknown (yellow), never as yes.',
        html: `${tabs()}${cbar('New conversation')}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION<span class="r tag m">LOCAL</span></div><div class="sec">
          <div class="kv"><span>MODEL</span><span class="in">qwen3<span class="end">▾</span></span></div>
          <div class="kv"><span>CAN</span>${capsOf('TOOLS:q SEES:n HEARS:q SPEAKS:n')}</div>
          <p class="src"><b>Ollama doesn't report capabilities.</b> SEES: refused a picture in this session (learned). SPEAKS: Ollama's chat API returns text only (known).</p>
          <div class="grp">TOOLS</div><div class="seg"><span class="on">AUTO</span><span>YES</span><span>NO</span></div>
          <div class="grp">HEARS</div><div class="seg"><span class="on">AUTO</span><span>YES</span><span>NO</span></div>
          <p class="note">AUTO tries and remembers a refusal. A sub-agent role needs TOOLS to be yes or unknown; a sound role needs SPEAKS or MUSIC to be yes.</p>
          <div class="role"><span><span class="bx on"></span>chat agent</span><span><span class="bx on"></span>sub-agent</span><span class="off"><span class="bx"></span>sound</span></div>
        </div></div>${sets()}` },
    ],
  },
  {
    file: 'delegation-2-sound-providers.png',
    frames: [
      { h: 'Connections become sound providers', d: 'SAMPLES › GENERATE › PROVIDERS gets a third group. Each one uses its connection\'s key (no second copy) and goes through the same approval, budget and licence rules as ElevenLabs.',
        html: `${tabs('SAMPLES')}${samplesTop}<div class="page"><div class="sec">
          <div class="grp">BUILT IN</div>
          <div class="prow"><span class="bx on"></span><div><div class="nm">wubl procedural</div><div class="ds">this machine · every type · free</div></div></div>
          <div class="grp">SOUND SERVICES</div>
          <div class="prow"><span class="bx on"></span><div><div class="nm">ElevenLabs sound effects</div><div class="ds">one-shots, foley, loops ≤ 30 s · 40 cr/s</div></div></div>
          <div class="prow"><span class="bx"></span><div><div class="nm">local server :8188</div><div class="ds">wubl sound server protocol</div></div></div>
          <div class="grp">FROM YOUR CONNECTIONS</div>
          <div class="prow"><span class="bx on"></span><div><div class="nm">${dot(C.lyria)} lyria clips</div><div class="ds">${capsOf('MUSIC:mu')} loops, textures, transitions · 30 s clip · $0.04</div></div></div>
          <div class="prow"><span class="bx on"></span><div><div class="nm">${dot(C.or)} openrouter voice</div><div class="ds">${capsOf('SPEAKS:s')} vocal one-shots and chops · per token</div></div></div>
          <div class="prow"><span class="bx"></span><div><div class="nm">${dot(C.plan)} chatgpt plan</div><div class="ds no">can't: the plan route returns text only</div></div></div>
          <p class="note" style="margin-top:6px">Only connections whose model makes sound are listed. <b>+ USE ANOTHER MODEL…</b> picks one from a connection's list.</p>
        </div></div>` },
      { h: 'What a model can be asked for', d: 'The same feasibility rules as every provider: what is guaranteed, what wubl fixes afterwards, and what is only asked for in words. Facts not seen working are marked.',
        html: `${tabs('SAMPLES')}${samplesTop}<div class="page"><div class="ptop"><span class="bk">←</span>LYRIA CLIPS<span class="r">${capsOf('MUSIC:mu')}</span></div><div class="sec">
          <div class="kv"><span>MODEL</span><span class="in">google/lyria-3-clip-preview</span></div>
          <div class="grp">MAKES</div><p class="note"><span class="ok">loop · texture · transition · sustained</span><br><span class="no">not: one-shot, percussion, drum-kit, multisample</span></p>
          <div class="grp">HOW</div>
          <div class="feas">
            <span class="k">length</span><span class="mid">30 s clip; wubl trims to the brief</span>
            <span class="k">tempo, key</span><span class="mid">asked in words; wubl measures</span>
            <span class="k">pitch</span><span class="mid">asked in words</span>
            <span class="k">seed</span><span class="mid">sent; repeatability not verified</span>
            <span class="k">reference</span><span class="no">no audio in (clip model)</span>
            <span class="k">cost</span><span>$0.04 per clip (OpenRouter's price)</span>
            <span class="k">licence</span><span class="mid">unknown: check Google's terms</span>
          </div>
          <div class="warn" style="margin-top:6px">Not yet seen working from wubl: how OpenRouter returns Lyria's audio isn't documented. The first real request is checked before candidates are kept.</div>
        </div></div>` },
      { h: 'VIA shows who fits this brief', d: 'For a 4-bar loop at 82 BPM: each provider with its fit, cost and why. AUTO picks the cheapest one that fits; a paid one still waits for approval.',
        html: `${tabs('SAMPLES')}${samplesTop}<div class="page"><div class="sec">
          <div class="in wide" style="height:44px;white-space:normal;align-items:flex-start;padding-top:4px">Dusty vinyl crackle bed with a faint tape hiss, warm, no melody</div>
          <div class="kv"><span>TYPE</span><span class="in">texture<span class="end">▾</span></span></div>
          <div class="kv"><span>BARS</span><span class="in">4 @ 82 BPM · 11.7 s</span></div>
          <div class="kv"><span>VIA</span><span class="in focus">auto<span class="end">▴</span></span></div>
        </div>
        <div class="pop" style="top:150px">
          <div class="pi h">auto<span class="sub">→ wubl procedural</span><span class="k">free</span></div>
          <div class="pi"><span class="ok">●</span>wubl procedural<span class="k">free · ~1 s</span></div>
          <div class="pi"><span class="ok">●</span>${dot(C.lyria)}lyria clips<span class="k">$0.04 · ~20 s</span></div>
          <div class="pi"><span class="ok">●</span>ElevenLabs<span class="k">470 cr · ~10 s</span></div>
          <div class="pi dim"><span class="no">●</span>${dot(C.or)}openrouter voice<span class="k">voice only</span></div>
        </div></div>` },
      { h: 'A brief a model can\'t make', d: 'Refused before anything is sent, with the reason and the providers that can. The agent gets the same answer from sound › estimate.',
        html: `${tabs('SAMPLES')}${samplesTop}<div class="page"><div class="sec">
          <div class="in wide" style="height:44px;white-space:normal;align-items:flex-start;padding-top:4px">Tight punchy kick, short tail, C1</div>
          <div class="kv"><span>TYPE</span><span class="in">percussion<span class="end">▾</span></span></div>
          <div class="kv"><span>VIA</span><span class="in">lyria clips<span class="end">▾</span></span></div>
          <div class="warn p">lyria clips can't make <b>percussion</b>: it makes music clips (loop, texture, transition, sustained). Its 30 s clip would have to be cut to one hit, and the hit would not be isolated.</div>
          <p class="note">These can: <b>wubl procedural</b> (free), <b>ElevenLabs</b> (60 cr).</p>
          <span class="btn dim" style="align-self:flex-start">GENERATE</span>
        </div></div>` },
    ],
  },
  {
    file: 'delegation-3-sub-agents.png',
    frames: [
      { h: 'The agent hands out work', d: 'One delegate step starts sub-agents in parallel, each on the connection and model that fits its part. Each row: who, which model, what it was asked, its state, and STOP.',
        html: `${tabs()}${cbar()}<div class="log">${ask}${plan}
          <div class="dg"><div class="dh">⑂ DELEGATED · 4 PARALLEL<span class="r"><span class="btn">STOP ALL</span></span></div>
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 Sol', st: 'WORKING', cls: 'run', task: 'Drums on track 1: dusty boom-bap, 2 bars, swing 58%', meta: '<span>step 3</span><span>2 tools</span><span>9 s</span>', pct: 45 })}
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 mini', st: 'WORKING', cls: 'run', task: 'Bass on track 2 under the keys\' chords', meta: '<span>step 2</span><span>1 tool</span><span>7 s</span>', pct: 30 })}
          ${sa({ c: C.claude, who: 'claude · work', model: 'sonnet-5-5', st: 'WORKING', cls: 'run', task: 'Keys on track 3: Rhodes, Fmaj9–Em7–Dm9–G13', meta: '<span>step 4</span><span>3 tools</span><span>9 s</span>', pct: 60 })}
          ${sa({ c: C.lyria, who: 'lyria clips', model: 'lyria-3-clip', st: 'GENERATING', cls: 'run', task: 'Vinyl crackle texture, 4 bars → track 4', meta: '<span>sound commission</span><span>$0.04 approved</span>', pct: 20 })}
          </div></div>${compose({ off: true })}${sets()}` },
      { h: 'Open one to see its steps', d: 'A row opens into the sub-agent\'s own log, in its colour: its tool calls and what it answered. The main log stays short.',
        html: `${tabs()}${cbar()}<div class="log">${plan}
          <div class="dg"><div class="dh">⑂ DELEGATED · 4 PARALLEL<span class="r"><span class="btn">STOP ALL</span></span></div>
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 Sol', st: 'DONE', cls: 'done', task: 'Drums on track 1: dusty boom-bap, 2 bars, swing 58%', meta: '<span>4 steps</span><span>11k tok</span><span>14 s</span>', x: '▴',
            sub: `${tool('get track 1 · Drum Rack')}${tool('clip on track 1 slot 1 · 22 notes')}${tool('set_studio swing 58%')}${tool('listen track 1 · 2 bars')}<div class="t" style="font-size:11px">Kick on 1 and the "and" of 2, ghosted snare 16ths, hats pushed late.</div>` })}
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 mini', st: 'WORKING', cls: 'run', task: 'Bass on track 2 under the keys\' chords', meta: '<span>step 3</span><span>8 s</span>', pct: 55, x: '▾' })}
          ${sa({ c: C.claude, who: 'claude · work', model: 'sonnet-5-5', st: 'DONE', cls: 'done', task: 'Keys on track 3', meta: '<span>5 steps</span><span>14k tok</span>', x: '▾' })}
          ${sa({ c: C.lyria, who: 'lyria clips', model: 'lyria-3-clip', st: '2 CANDIDATES', cls: 'done', task: 'Vinyl crackle texture → track 4', meta: '<span>$0.04</span>', x: '▾' })}
          </div></div>${compose({ off: true })}${sets()}` },
      { h: 'All back: one summary, one undo', d: 'The block folds to one line. The main agent reads the results and carries on. UNDO THIS TURN covers every sub-agent\'s changes.',
        html: `${tabs()}${cbar()}<div class="log">${ask}${plan}
          <div class="dg"><div class="dh">⑂ 4 OF 4 DONE · 21 s<span class="r" style="color:var(--muted);letter-spacing:0">36k tok · $0.04 ▾</span></div>
          <div class="sa" style="--c:var(--line2)"><div class="meta" style="margin:0">${dot(C.plan)}${dot(C.plan)}${dot(C.claude)}${dot(C.lyria)}<span>drums · bass · keys · crackle</span></div></div></div>
          ${tool('listen all tracks · 4 bars')}
          <div class="t">Done. The bass doubled the keys' root on bar 3, so I moved it up a fifth there. The crackle sits at −18 dB under everything.</div>
          <div class="ccard" style="padding:5px 7px"><div class="kv" style="margin:0"><span class="note">This turn changed 4 tracks</span><span class="btn">UNDO THIS TURN</span></div></div>
          </div>${compose()}${sets()}` },
      { h: 'TEAM: who the agent may use', d: 'Next to the connection picker. Ticked connections and models are offered to the agent with their capabilities. The agent picks per task; you set the limits.',
        html: `${tabs()}${cbar()}<div class="log" style="opacity:.3">${ask}${plan}</div>
          <div class="team"><div class="ph" style="padding:0 0 4px"><span>TEAM · THE AGENT MAY DELEGATE TO</span></div>
            <div class="tr"><span class="bx on"></span>${dot(C.claude)}claude · work<span class="sub">sonnet-5-5</span>${capsOf('TOOLS SEES')}</div>
            <div class="tr"><span class="bx on"></span>${dot(C.plan)}chatgpt plan<span class="sub">Sol, mini</span>${capsOf('TOOLS SEES')}</div>
            <div class="tr"><span class="bx on"></span>${dot(C.lyria)}lyria clips<span class="sub">sound</span>${capsOf('MUSIC:mu')}</div>
            <div class="tr"><span class="bx"></span>${dot(C.or)}openrouter voice<span class="sub">sound</span>${capsOf('SPEAKS:s')}</div>
            <div class="tr"><span class="bx"></span>${dot(C.oll)}ollama<span class="sub">qwen3</span>${capsOf('TOOLS:q')}</div>
            <div class="sep"></div>
            <div class="kv"><span class="note">AT ONCE</span><span class="seg"><span>1</span><span>2</span><span class="on">4</span><span>6</span></span></div>
            <div class="kv"><span class="note">SUB-AGENTS</span><span class="seg"><span class="on">EDIT OWN TRACKS</span><span>READ ONLY</span></span></div>
            <p class="note">Sub-agents can't delegate further or approve paid sound. Off: the agent works alone, as today.</p>
          </div>${compose({ t: team(3, true) })}${sets()}` },
    ],
  },
  {
    file: 'delegation-4-plan-and-edges.png',
    frames: [
      { h: 'ChatGPT plan: one sign-in, many models', d: 'The plan sends the model with each request, so one sign-in can run several. MODEL is the chat agent\'s; ticked models are offered for sub-agents. All share the plan\'s usage.',
        html: `${tabs()}${cbar('New conversation')}<div class="page"><div class="ptop"><span class="bk">←</span>EDIT CONNECTION<span class="r tag b">PLAN</span></div><div class="sec">
          <div class="kv"><span>ACCOUNT</span><span class="in">sam@example.com</span></div>
          <div class="kv"><span>MODEL</span><span class="in">GPT-6.2 Sol<span class="end">7 ↻</span></span></div>
          <div class="grp">ALSO FOR SUB-AGENTS</div>
          <div class="tr"><span class="bx on"></span>GPT-6.2 Sol<span class="sub">main</span></div>
          <div class="tr"><span class="bx on"></span>GPT-6.2 mini<span class="sub">fast, cheap on usage</span></div>
          <div class="tr"><span class="bx"></span>GPT-6.2 Sol Pro</div>
          <div class="tr"><span class="bx"></span>GPT-6.1 Sol</div>
          <p class="note">Plan limits are shared by every request: the chat agent, its sub-agents, and ChatGPT itself. Parallel sub-agents use it up faster. OpenAI's own multi-agent mode isn't allowed on plan usage, so wubl runs the sub-agents itself.</p>
          <div class="warn">Plan usage is text and pictures only: it can't hear audio or make sound, so it is never a sound provider.</div>
        </div></div>${sets()}` },
      { h: 'Plan limit hit mid-delegation', d: 'Every sub-agent on the plan pauses together (one shared limit), with no retry. Others keep going. You can move the paused parts to another connection.',
        html: `${tabs()}${cbar()}<div class="log">${plan}
          <div class="dg"><div class="dh">⑂ DELEGATED · 2 PAUSED<span class="r"><span class="btn">STOP ALL</span></span></div>
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 Sol', st: 'PAUSED', cls: 'wait', task: 'Drums on track 1', meta: '<span>usage limit reached</span>', x: 'MOVE ▾' })}
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 mini', st: 'PAUSED', cls: 'wait', task: 'Bass on track 2', meta: '<span>usage limit reached</span>', x: 'MOVE ▾' })}
          ${sa({ c: C.claude, who: 'claude · work', model: 'sonnet-5-5', st: 'WORKING', cls: 'run', task: 'Keys on track 3', meta: '<span>step 5</span>', pct: 80 })}
          </div>
          <div class="ccard"><div class="hd"><span class="lg"></span>ChatGPT</div><div class="h2">Usage limit reached</div><p class="note">2 sub-agents on <b>chatgpt plan</b> are paused. Move them, or stop them and keep what is done.</p>
          <div class="acts"><span class="btn wh">MOVE TO claude · work</span><span class="btn">MANAGE USAGE ↗</span></div></div>
          </div>${compose({ off: true })}${sets()}` },
      { h: 'Paid sound waits for you', d: 'A sub-agent can commission sound but never approve a paid one. Its row waits; the request says which sub-agent asked and what it costs.',
        html: `${tabs()}${cbar()}<div class="log">${plan}
          <div class="dg"><div class="dh">⑂ DELEGATED · 1 WAITING FOR YOU</div>
          ${sa({ c: C.claude, who: 'claude · work', model: 'sonnet-5-5', st: 'DONE', cls: 'done', task: 'Keys on track 3', meta: '<span>5 steps</span>', x: '▾' })}
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 mini', st: 'NEEDS APPROVAL', cls: 'wait', task: 'A vocal "hey" chop for bar 4', meta: '', x: '',
            sub: `<div class="appr"><div style="font-weight:700;font-size:10.5px">${dot(C.or)} openrouter voice · 3 candidates</div><div class="note">"Breathy female 'hey', dry, 0.6 s" · about $0.01 (per token) · licence unknown</div><div style="display:flex;gap:4px"><span class="btn wh">APPROVE</span><span class="btn">FREE INSTEAD</span><span class="btn danger">REFUSE</span></div></div>` })}
          </div></div>${compose({ off: true })}${sets()}` },
      { h: 'Two sub-agents, one track', d: 'With EDIT OWN TRACKS, each sub-agent owns the tracks it was handed. A change to another one waits for its owner, then runs. Nothing writes over a part that is still in progress.',
        html: `${tabs()}${cbar()}<div class="log">${plan}
          <div class="dg"><div class="dh">⑂ DELEGATED · 3 PARALLEL</div>
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 mini', st: 'WORKING', cls: 'run', task: 'Bass on track 2', meta: '<span>owns track 2</span><span>step 3</span>', pct: 60 })}
          ${sa({ c: C.claude, who: 'claude · work', model: 'sonnet-5-5', st: 'WAITING', cls: 'wait', task: 'Keys on track 3', meta: '<span>wants track 2 (sidechain) · after bass</span>', pct: 70 })}
          ${sa({ c: C.plan, who: 'chatgpt plan', model: 'GPT-6.2 Sol', st: 'FAILED', cls: 'fail', task: 'Drums on track 1', meta: '<span>400: model refused tools</span>', x: 'RETRY' })}
          </div>
          <div class="t">Drums failed on the plan; I'll take them myself once the bass is done.</div>
          </div>${compose({ off: true })}${sets()}` },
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
  await page.addStyleTag({ content: BASE + CSS });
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
