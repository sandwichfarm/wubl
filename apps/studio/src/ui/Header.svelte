<script lang="ts">
  import { formatPosition, PPQ, emptyProject } from '@wubl/engine';
  import { BUILTIN_PRESETS, LAUNCH_QUANTA, type CentreView, type Store } from '../state.svelte.ts';
  import { demoProject } from '../demo.ts';
  import { starterProject } from '../starter.ts';
  import { downloadBlob } from '../persist.ts';
  import Chip from './Chip.svelte';
  import Menu, { type MenuItem } from './Menu.svelte';

  let { store, onopen, onsave, onexport }: { store: Store; onopen: () => void; onsave: () => void; onexport: (mode: 'song' | 'scene' | 'scenes') => void } = $props();

  const VIEWS: [CentreView, string][] = [['groove', '1 GROOVE'], ['timeline', '2 TIMELINE'], ['mix', '3 MIX'], ['tracker', '4 TRACKER']];
  const loop = $derived(store.arrangement.loop);
  const beat = $derived(store.tick === null ? -1 : Math.floor(store.tick / PPQ) % 4);
  const lq = $derived(LAUNCH_QUANTA.findIndex((q) => q.ticks === store.project.launchQuantum));
  const lqLabel = $derived(LAUNCH_QUANTA[lq]?.label ?? `${store.project.launchQuantum}t`);

  function layoutItems(): MenuItem[] {
    const user = Object.keys(store.userPresets);
    return [
      ...BUILTIN_PRESETS.map((n, i) => ({ label: n, hint: `⇧${i + 1}`, on: store.preset === n, run: () => store.usePreset(n) })),
      ...(user.length ? [{ label: 'YOURS', header: true }, ...user.map((n) => ({ label: n, on: store.preset === n, run: () => store.usePreset(n) }))] : []),
      { label: 'save current as new', run: () => { let i = 1; while (`MY ${i}` in store.userPresets) i++; store.savePreset(`MY ${i}`); } },
      ...user.map((n) => ({ label: `delete ${n}`, danger: true, run: () => store.deletePreset(n) })),
    ];
  }
  function fileItems(): MenuItem[] {
    return [
      { label: 'New', run: () => store.replaceProject(emptyProject()) },
      { label: 'Demo song', run: () => { store.replaceProject(demoProject()); store.usePreset('ARRANGE'); } },
      { label: 'Starter groove', run: () => { store.replaceProject(starterProject()); store.usePreset('COMPOSE'); } },
      { label: 'Open…', run: onopen },
      { label: 'Save', hint: '⌘S', run: onsave },
      { label: store.hasTimeline ? 'Export song (timeline)' : 'Export song (scenes)', hint: '⌘E', run: () => onexport('song') },
      ...(store.hasTimeline ? [{ label: 'Export scene sequence', run: () => onexport('scenes') }] : []),
      { label: 'Export selected scene', run: () => onexport('scene') },
      { label: 'Save layout as file', run: () => downloadBlob(new Blob([JSON.stringify(store.layout, null, 1)], { type: 'application/json' }), 'wubl-layout.json') },
    ];
  }
</script>

<header>
  <div class="logo" aria-hidden="true">
    <svg width="16" height="10" viewBox="0 0 20 14"><path d="M1 7 Q4 0 7 7 T13 7 T19 7" fill="none" stroke="#0A0A0C" stroke-width="3" stroke-linecap="round" /></svg>
  </div>
  <nav aria-label="Centre view">
    {#each VIEWS as [v, label] (v)}
      <button class:on={store.layout.centre.view === v && !store.layout.bottom.max} data-view-tab={v} onclick={() => { store.setLayout((l) => ({ ...l, centre: { view: v }, bottom: { ...l.bottom, max: false } })); store.focus = 'centre'; }}>{label}</button>
    {/each}
  </nav>
  <div class="transport">
    <button class="play" class:on={store.playing} aria-label={store.playing ? 'Stop' : 'Play'} onclick={() => store.togglePlay()}>
      {#if store.playing}<svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="1" fill="#0A0A0C" /></svg>
      {:else}<svg width="10" height="11" viewBox="0 0 14 16" aria-hidden="true"><path d="M2 1 L13 8 L2 15 Z" fill="#0A0A0C" /></svg>{/if}
    </button>
    <button class="tb" aria-label="Stop all clips" title="Stop all clips" onclick={() => store.stopAll()}><svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="1" fill="#EDEDF0" /></svg></button>
    <button class="tb" class:rec={store.rec} aria-label="Record" aria-pressed={store.rec} title="Record (live notes into the playing clip; step entry in editors)" onclick={() => (store.rec = !store.rec)}><span class="dot"></span></button>
    <button class="tb" class:loop={loop.on} aria-label="Loop" aria-pressed={loop.on} title={`Loop the timeline brace, bars ${loop.startTick / 3840 + 1}–${loop.endTick / 3840 + 1}`} onclick={() => store.toggleLoop()}>
      <svg width="13" height="12" viewBox="0 0 13 12" aria-hidden="true"><path d="M2 7 V5 a3 3 0 0 1 3 -3 H10 M8 0 L10.5 2 L8 4 M11 5 V7 a3 3 0 0 1 -3 3 H3 M5 12 L2.5 10 L5 8" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
    </button>
    <button class="tb" class:met={store.metronome} aria-label="Metronome" aria-pressed={store.metronome} title="Metronome" onclick={() => store.setMetronome(!store.metronome)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 11 L6 1 L8 11 Z M6 7 L10 3" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
    </button>
  </div>
  <Chip label="BPM" value={store.project.bpm.toFixed(2)} color="var(--orange)" title="Drag, scroll or type · SHIFT fine"
    onstep={(d, fine) => store.setBpm(store.project.bpm + d * (fine ? 0.1 : 1))} onedit={(t) => { const n = Number(t); if (Number.isFinite(n)) store.setBpm(n); }} onreset={() => store.setBpm(120)} />
  <Chip label="TAP" value="●" title="Tap tempo" class="tap" onclick={() => store.tap()} />
  <Chip label="POS" value={formatPosition(store.songTick ?? store.cue)} color={store.tick === null ? 'var(--muted)' : 'var(--text)'} title="Song position (the timeline); stopped, where play starts" />
  <Chip label="SWING" value={`${Math.round(store.project.swing * 100)}%`} title="Drag, scroll or type · double-click resets"
    onstep={(d, fine) => store.setSwing(store.project.swing + d * (fine ? 0.01 : 0.05))} onedit={(t) => { const n = parseFloat(t); if (Number.isFinite(n)) store.setSwing(n / 100); }} onreset={() => store.setSwing(0)} />
  <Chip label="LAUNCH" value={lqLabel} title="Launch quantise: drag, scroll or click to cycle"
    onstep={(d) => store.setLaunchQuantum(LAUNCH_QUANTA[Math.min(LAUNCH_QUANTA.length - 1, Math.max(0, (lq < 0 ? 2 : lq) + d))]!.ticks)}
    onclick={() => store.setLaunchQuantum(LAUNCH_QUANTA[((lq < 0 ? 2 : lq) + 1) % LAUNCH_QUANTA.length]!.ticks)}
    onreset={() => store.setLaunchQuantum(LAUNCH_QUANTA[2]!.ticks)} />
  <Chip label="OCT" value={String(store.octave)} title="[ ] or drag" onstep={(d) => store.setOctave(store.octave + d)} onreset={() => store.setOctave(4)} />
  <Chip label="VEL" value={String(Math.round(store.velocity * 100))} title="- = or drag · type a value"
    onstep={(d, fine) => store.setVelocity(store.velocity + d * (fine ? 0.01 : 0.05))} onedit={(t) => { const n = Number(t); if (Number.isFinite(n)) store.setVelocity(n / 100); }} onreset={() => store.setVelocity(0.8)} />
  <div class="beats" aria-label="Beat">{#each [0, 1, 2, 3] as b (b)}<span class:lit={beat === b}></span>{/each}</div>
  {#if store.rec}<span class="edit" title="Record is on: live notes are recorded; in an editor the Z row writes at the cursor">REC</span>{/if}
  {#if store.midiInputs}<span class="midi">MIDI {store.midiInputs}</span>{/if}

  <div class="right">
    <Menu {store} label={store.preset ? `LAYOUT ${store.preset}` : 'LAYOUT —'} items={layoutItems} align="right" aria="Layout presets" />
    <button class="icon" aria-label="Undo" title="Undo (⌘Z)" disabled={store.undoCount === 0} onclick={() => store.undo()}>↶</button>
    <button class="icon" aria-label="Redo" title="Redo (⌘⇧Z)" disabled={store.redoCount === 0} onclick={() => store.redo()}>↷</button>
    <button class="btn" onclick={() => (store.finder = true)}>/ FIND</button>
    <Menu {store} label="FILE" items={fileItems} align="right" />
    <button class="btn hot" disabled={store.exportProgress !== null} onclick={() => onexport('song')}>
      {store.exportProgress === null ? 'EXPORT' : `${Math.round(store.exportProgress * 100)}%`}
    </button>
    <button class="icon" aria-label="Keyboard help" onclick={() => (store.help = !store.help)}>?</button>
  </div>
</header>

<style>
  header { height: 32px; flex-shrink: 0; display: flex; align-items: stretch; background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; font-family: var(--mono); font-size: 11px; }
  .logo { width: 32px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; background: var(--orange); }
  nav { display: flex; border-right: 1px solid var(--line); }
  nav button { border: 0; padding: 0 10px; background: transparent; color: var(--muted); font: 700 11px var(--mono); }
  nav button.on { background: var(--text); color: var(--ground); font-weight: 800; }
  .transport { display: flex; gap: 2px; padding: 4px 6px; border-right: 1px solid var(--line); }
  .play, .tb { width: 30px; border: 0; border-radius: 3px; display: flex; align-items: center; justify-content: center; }
  .play { background: var(--green); }
  .play.on { background: var(--orange); }
  .tb { background: #1C1C22; color: var(--text); }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--pink); }
  .tb.rec { background: var(--pink); }
  .tb.rec .dot { background: var(--ground); }
  .tb.met, .tb.loop { color: var(--orange); box-shadow: inset 0 0 0 1px var(--orange); }
  .beats { display: flex; align-items: center; gap: 3px; padding: 0 9px; }
  .beats span { width: 8px; height: 8px; border-radius: 1px; background: var(--line2); }
  .beats span.lit { background: var(--orange); }
  .edit { align-self: center; padding: 2px 6px; border-radius: 2px; background: var(--pink); color: var(--ground); font-size: 9px; font-weight: 800; letter-spacing: 0.1em; }
  .midi { align-self: center; margin-left: 6px; font-size: 9px; color: var(--muted); letter-spacing: 0.1em; }
  .right { margin-left: auto; display: flex; align-items: center; gap: 3px; padding: 0 6px; }
  .btn { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 4px 8px; font: 700 10px var(--mono); }
  .btn.hot { background: var(--orange); color: var(--ground); border-color: var(--orange); font-weight: 800; }
  .btn:disabled { opacity: 0.7; }
  .icon { border: 0; background: transparent; color: var(--soft); padding: 4px 6px; font: 800 12px var(--mono); }
  .icon:disabled { color: #4A4A55; }
  /* Measured: the full header needs ~1450 px, the first compaction ~1325, the second ~1185, the third fits the 1180 minimum. */
  @media (max-width: 1460px) { header :global(.chip) { padding: 0 6px; } nav button { padding: 0 7px; } .beats, .midi { display: none; } }
  @media (max-width: 1340px) { header :global(.chip .k) { font-size: 8px; letter-spacing: 0.04em; } header :global(.chip) { padding: 0 4px; gap: 3px; } .transport { padding: 4px 3px; } .play, .tb { width: 24px; } .right { gap: 1px; padding: 0 3px; } }
  @media (max-width: 1200px) { header :global(.chip.tap) { display: none; } nav button { padding: 0 5px; } }
</style>
