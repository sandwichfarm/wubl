<script lang="ts">
  import { formatPosition, PPQ, SCENES, TRACKS } from '@wubl/engine';
  import { paramFromUnit, unitFromParam } from '@wubl/protocol';
  import type { Store } from '../state.svelte.ts';
  import { downloadBlob, readProjectFile } from '../persist.ts';
  import { demoProject } from '../demo.ts';
  import { emptyProject } from '@wubl/engine';
  import Session from './Session.svelte';
  import DeviceView from './DeviceView.svelte';
  import ClipView from './ClipView.svelte';
  import MixView from './MixView.svelte';
  import Help from './Help.svelte';
  import { ENCODER_KEYS, PIANO } from './keys.ts';

  let { store }: { store: Store } = $props();
  let audioOn = $state(false);
  let help = $state(false);
  let fileInput: HTMLInputElement;
  let bpmEdit = $state(false);
  const held = new Set<string>();
  const sounding = new Map<string, number>();

  const beat = $derived(store.tick === null ? -1 : Math.floor(store.tick / PPQ) % 4);

  async function wake() {
    if (audioOn) return;
    await store.studio.resume();
    audioOn = store.studio.ctx.state === 'running';
  }

  function encoderTurn(i: number, dir: number, fine: boolean) {
    const ref = store.selectedDevice;
    const hello = store.hello(ref);
    if (!ref || !hello) return;
    const id = hello.pages[store.page]?.params[i];
    const spec = hello.params.find((p) => p.id === id);
    if (!spec) return;
    const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : fine ? 0.005 : 0.03;
    store.setParam(ref.id, spec.id, paramFromUnit(spec, unitFromParam(spec, store.paramValue(ref, spec)) + dir * step));
  }

  function move(dx: number, dy: number) {
    if (store.view === 'session' || store.view === 'mix') {
      store.track = (store.track + dx + TRACKS) % TRACKS;
      store.scene = (store.scene + dy + SCENES) % SCENES;
    } else if (store.view === 'device') {
      const n = 1 + store.selectedTrack.effects.length;
      if (dx) { store.deviceSlot = (store.deviceSlot + dx + n) % n; store.page = 0; }
    }
  }

  async function exportWav() {
    const blob = await store.exportScenes('song');
    if (blob) downloadBlob(blob, `${store.project.name.replace(/\W+/g, '-')}.wav`);
  }

  function saveFile() {
    downloadBlob(new Blob([JSON.stringify(store.project, null, 1)], { type: 'application/json' }), `${store.project.name.replace(/\W+/g, '-')}.wubl.json`);
  }

  async function openFile(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const p = await readProjectFile(f);
      store.studio.scheduler.stop();
      store.edit(() => p, { devices: true });
      store.studio.setProject(p);
    } catch (err) { store.status = String(err); }
  }

  function loadProject(p: ReturnType<typeof emptyProject>) {
    store.studio.scheduler.stop();
    store.studio.scheduler.panic();
    store.edit(() => p, { devices: true });
    store.studio.scheduler.setBpm(p.bpm);
  }

  function onKeyDown(e: KeyboardEvent) {
    void wake();
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && k === 's') { e.preventDefault(); saveFile(); return; }
    if (mod && k === 'e') { e.preventDefault(); void exportWav(); return; }
    if (mod && k === 'd') { e.preventDefault(); store.duplicateClip(); return; }
    if (mod) return;

    if ((ENCODER_KEYS as readonly string[]).includes(k)) { held.add(k); e.preventDefault(); return; }
    const enc = ENCODER_KEYS.findIndex((x) => held.has(x));
    if (enc >= 0 && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); encoderTurn(enc, k === 'ArrowUp' ? 1 : -1, e.shiftKey); return; }

    if (!e.shiftKey && k in PIANO && !e.repeat) {
      const note = (store.octave + 1) * 12 + PIANO[k]!;
      if (store.view === 'clip' && store.isDrumTrack()) return;
      sounding.set(k, note);
      store.noteOn(note);
      e.preventDefault();
      return;
    }
    if (e.repeat && k in PIANO) { e.preventDefault(); return; }

    switch (k) {
      case '1': store.view = 'session'; break;
      case '2': store.view = 'device'; break;
      case '3': store.view = 'clip'; break;
      case '4': store.view = 'mix'; break;
      case '?': help = !help; break;
      case 'Escape': help = false; store.view = 'session'; break;
      case ' ': e.preventDefault(); store.togglePlay(); break;
      case '[': store.octave = Math.max(0, store.octave - 1); break;
      case ']': store.octave = Math.min(8, store.octave + 1); break;
      case '-': store.velocity = Math.max(0.1, Math.round((store.velocity - 0.1) * 10) / 10); break;
      case '=': store.velocity = Math.min(1, Math.round((store.velocity + 0.1) * 10) / 10); break;
      case 'Tab': {
        e.preventDefault();
        const pages = store.hello(store.selectedDevice)?.pages.length ?? 1;
        store.page = (store.page + (e.shiftKey ? -1 : 1) + pages) % pages;
        break;
      }
      default:
        if (e.shiftKey && k === 'm') { store.editTrack(store.track, (tr) => ({ ...tr, mute: !tr.mute })); break; }
        if (e.shiftKey && k === 's') { store.editTrack(store.track, (tr) => ({ ...tr, solo: !tr.solo })); break; }
        if (store.view === 'clip') return; // the clip editor handles its own keys
        if (k === 'ArrowLeft') { e.preventDefault(); move(-1, 0); }
        else if (k === 'ArrowRight') { e.preventDefault(); move(1, 0); }
        else if (k === 'ArrowUp') { e.preventDefault(); move(0, -1); }
        else if (k === 'ArrowDown') { e.preventDefault(); move(0, 1); }
        else if (k === 'Enter' && store.view === 'session') {
          e.preventDefault();
          if (e.shiftKey) store.launchScene(store.scene);
          else if (!store.selectedClip) store.createClip(); // ENTER on an empty slot makes a clip; ENTER again launches it
          else store.launch(store.track, store.scene);
        }
        else if (k === 'n' && e.shiftKey && store.view === 'session') store.createClip();
        else if ((k === 'Backspace' || k === 'Delete') && store.view === 'session') store.setClip(store.track, store.scene, null);
    }
  }

  function onKeyUp(e: KeyboardEvent) {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    held.delete(k);
    const note = sounding.get(k);
    if (note !== undefined) { sounding.delete(k); store.noteOff(note); }
  }

  function onBlur() {
    // A click on a device surface focuses its sandboxed frame, which would swallow every shortcut.
    // Hand focus back to the shell; pointer input inside the frame keeps working.
    setTimeout(() => {
      const a = document.activeElement as HTMLElement | null;
      if (a?.tagName === 'IFRAME' && a.closest('#frames')) { a.blur(); window.focus(); }
    }, 0);
    held.clear();
    for (const n of sounding.values()) store.noteOff(n);
    sounding.clear();
  }
</script>

<svelte:window onkeydown={onKeyDown} onkeyup={onKeyUp} onblur={onBlur} onpointerdown={wake} />

<div class="shell">
  <header>
    <div class="brand">
      <div class="logo" aria-hidden="true">
        <svg width="20" height="14" viewBox="0 0 20 14"><path d="M1 7 Q4 0 7 7 T13 7 T19 7" fill="none" stroke="#0A0A0C" stroke-width="2.6" stroke-linecap="round" /></svg>
      </div>
      <span class="word">wubl</span>
    </div>

    <nav aria-label="Views">
      {#each [['session', '1 SESSION'], ['device', '2 DEVICE'], ['clip', '3 CLIP'], ['mix', '4 MIX']] as [v, label] (v)}
        <button class:on={store.view === v} onclick={() => (store.view = v as typeof store.view)}>{label}</button>
      {/each}
    </nav>

    <div class="transport">
      <button class="play" class:on={store.playing} aria-label={store.playing ? 'Stop' : 'Play'} onclick={() => store.togglePlay()}>
        {#if store.playing}
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="2" fill="#0A0A0C" /></svg>
        {:else}
          <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true"><path d="M2 1 L13 8 L2 15 Z" fill="#0A0A0C" /></svg>
        {/if}
      </button>
    </div>

    <div class="readouts mono">
      <div class="ro">
        <span class="label">BPM</span>
        {#if bpmEdit}
          <!-- svelte-ignore a11y_autofocus -->
          <input class="bpm" type="number" min="20" max="300" step="0.1" value={store.project.bpm} autofocus
            onkeydown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') { if (e.key === 'Enter') store.setBpm(Number((e.currentTarget as HTMLInputElement).value)); bpmEdit = false; } }}
            onblur={(e) => { store.setBpm(Number((e.currentTarget as HTMLInputElement).value)); bpmEdit = false; }} />
        {:else}
          <button class="big orange" title="Click to type · scroll to nudge" onclick={() => (bpmEdit = true)}
            onwheel={(e) => { e.preventDefault(); store.setBpm(store.project.bpm + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 0.1 : 1)); }}>
            {store.project.bpm.toFixed(2)}
          </button>
        {/if}
      </div>
      <div class="ro"><span class="label">POS</span><span class="big">{store.tick === null ? '---.-.-' : formatPosition(store.tick)}</span></div>
      <div class="ro">
        <span class="label">SWING</span>
        <button class="mid" title="Scroll to change" onwheel={(e) => { e.preventDefault(); const v = Math.min(1, Math.max(0, store.project.swing + (e.deltaY < 0 ? 0.05 : -0.05))); store.edit((p) => ({ ...p, swing: Math.round(v * 100) / 100 })); }}>
          {Math.round(store.project.swing * 100)}%
        </button>
      </div>
      <div class="ro"><span class="label">OCT · VEL{store.midiInputs ? ` · MIDI ${store.midiInputs}` : ''}</span><span class="mid">{store.octave} · {Math.round(store.velocity * 100)}</span></div>
    </div>

    <div class="beats" aria-label="Beat">
      {#each [0, 1, 2, 3] as b (b)}<div class="beat" class:lit={beat === b}></div>{/each}
    </div>

    <div class="machine mono">
      <div class="col">
        <span>HORIZON <b>{store.horizon}ms</b></span>
        <span>LIVE <b>{store.liveMs}ms</b></span>
      </div>
      <div class="col">
        <span>XRUN <b class:bad={store.xruns > 0} class:good={store.xruns === 0}>{store.xruns}</b></span>
        <span>INC <b>{store.incPerSec}/s</b></span>
      </div>
      <div class="col">
        <span>DEVICES <b>{store.devices.filter((d) => d.status !== 'stopped').length}</b></span>
        <span>
          <button class="tiny" title="Horizon: adaptive, or locked" onclick={() => store.setHorizonLock(store.studio.horizonLock === null ? 150 : store.studio.horizonLock === 150 ? 20 : null)}>
            {store.studio.horizonLock === null ? 'AUTO' : store.studio.horizonLock === 150 ? 'SAFE' : 'TIGHT'}
          </button>
        </span>
      </div>
    </div>

    <div class="file">
      <button class="tiny" onclick={() => loadProject(demoProject())}>DEMO</button>
      <button class="tiny" onclick={() => loadProject(emptyProject())}>NEW</button>
      <button class="tiny" onclick={() => fileInput.click()}>OPEN</button>
      <input bind:this={fileInput} type="file" accept=".json,application/json" hidden onchange={openFile} />
      <button class="tiny" onclick={saveFile}>SAVE</button>
      <button class="tiny hot" disabled={store.exportProgress !== null} onclick={exportWav}>
        {store.exportProgress === null ? 'EXPORT' : `${Math.round(store.exportProgress * 100)}%`}
      </button>
      <button class="tiny" aria-label="Keyboard help" onclick={() => (help = !help)}>?</button>
    </div>
  </header>

  <div class="body">
    {#if store.view === 'session'}<Session {store} />
    {:else if store.view === 'device'}<DeviceView {store} />
    {:else if store.view === 'clip'}<ClipView {store} />
    {:else}<MixView {store} />{/if}
  </div>

  {#if !audioOn && !store.audioRunning}
    <button class="wake" onclick={wake}>
      <span class="w1">wubl</span>
      <span class="w2">click or press any key to start the sound</span>
      {#if store.status}<span class="w3 mono">{store.status}</span>{/if}
    </button>
  {/if}
  {#if help}<Help onclose={() => (help = false)} />{/if}
  {#if store.status && audioOn}<div class="toast mono">{store.status}</div>{/if}
</div>

<style>
  .shell { height: 100%; display: flex; flex-direction: column; }
  header { height: 60px; flex-shrink: 0; display: flex; align-items: center; gap: 14px; padding: 0 14px; white-space: nowrap; border-bottom: 1px solid var(--line); background: var(--panel); }
  .brand { display: flex; align-items: center; gap: 10px; }
  .logo { width: 34px; height: 34px; border-radius: 10px 18px 10px 18px; background: var(--orange); display: flex; align-items: center; justify-content: center; }
  .word { font-weight: 700; font-size: 24px; letter-spacing: -0.04em; }
  nav { display: flex; gap: 4px; background: #17171C; padding: 4px; border-radius: 10px; }
  nav button { border: 0; border-radius: 7px; padding: 6px 11px; background: transparent; color: var(--muted); font-family: var(--mono); font-size: 12px; font-weight: 600; }
  nav button.on { background: var(--text); color: var(--ground); font-weight: 800; }
  .play { width: 44px; height: 36px; border: 0; border-radius: 8px; background: var(--green); display: flex; align-items: center; justify-content: center; }
  .play.on { background: var(--orange); }
  .readouts { display: flex; align-items: flex-end; gap: 12px; }
  .ro { display: flex; flex-direction: column; line-height: 1; gap: 2px; }
  .big { font-size: 22px; font-weight: 800; background: none; border: 0; padding: 0; text-align: left; font-family: var(--mono); }
  .orange { color: var(--orange); }
  .mid { font-size: 15px; font-weight: 600; background: none; border: 0; padding: 0; text-align: left; font-family: var(--mono); }
  .bpm { width: 96px; font: 800 22px var(--mono); background: var(--ground); color: var(--orange); border: 1px solid var(--orange); border-radius: 6px; }
  .beats { display: flex; gap: 6px; }
  .beat { width: 14px; height: 14px; border-radius: 4px; background: var(--line2); }
  .beat.lit { background: var(--orange); }
  .machine { margin-left: auto; display: flex; gap: 10px; font-size: 10px; color: var(--muted); min-width: 0; }
  @media (max-width: 1360px) { .word { display: none; } nav button { padding: 6px 8px; } .file .tiny { padding: 4px 6px; } }
  @media (max-width: 1180px) { .beats { display: none; } }
  .machine .col { display: flex; flex-direction: column; gap: 3px; }
  .machine b { color: var(--text); }
  .machine b.good { color: var(--green); }
  .machine b.bad { color: var(--yellow); }
  .file { display: flex; gap: 4px; }
  .tiny { border: 1px solid var(--line2); background: #17171C; border-radius: 6px; padding: 4px 8px; font-family: var(--mono); font-size: 11px; font-weight: 700; color: var(--text); }
  .tiny.hot { background: var(--orange); color: var(--ground); border-color: var(--orange); }
  .tiny:disabled { opacity: 0.7; }
  .body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .wake { position: fixed; inset: 0; z-index: 50; border: 0; background: rgba(10, 10, 12, 0.92); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; }
  .w1 { font-size: 120px; font-weight: 700; letter-spacing: -0.06em; color: var(--orange); line-height: 1; }
  .w2 { font-size: 18px; color: var(--soft); }
  .w3 { font-size: 12px; color: var(--muted); }
  .toast { position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); background: var(--card); border: 1px solid var(--line2); padding: 8px 12px; border-radius: 8px; font-size: 12px; z-index: 40; }
</style>
