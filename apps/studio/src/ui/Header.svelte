<script lang="ts">
  import { PPQ, emptyProject } from '@wubl/engine';
  import { BUILTIN_PRESETS, LAUNCH_QUANTA, type CentreView, type Store } from '../state.svelte.ts';
  import { demoProject } from '../demo.ts';
  import { starterProject } from '../starter.ts';
  import { downloadBlob } from '../persist.ts';
  import { library, openId, openProject, startProject } from '../library.ts';
  import { when, type ProjectInfo } from '../projects.ts';
  import { exportJobs } from '../export-job.svelte.ts';
  import Chip from './Chip.svelte';
  import { liveControl } from './live-control.ts';
  import Avatar from './Avatar.svelte';
  import { openSettings } from '../settings/live.svelte.ts';
  import MidiLearn from './MidiLearn.svelte';
  import { midiUi, openPush, setMidiLearn } from './midi-ui.svelte.ts';
  import { midiMap } from '../midi-map.ts';
  import History from './History.svelte';
  import Menu, { type MenuItem } from './Menu.svelte';
  import SignIn from './SignIn.svelte';
  import { account, signInUi, openSignIn, closeSignIn, restoreAccount } from '../nostr/account.svelte.ts';
  import { discoverUi, toggleDiscover } from '../nostr/discover.svelte.ts';
  import { openLink } from '../nostr/open-link.svelte.ts';
  import { publishing } from '../nostr/publishing.svelte.ts';
  import StateGlyph from './StateGlyph.svelte';

  let { store, onopen, onsavefile, onsaveversion, oncopy, onexport, onprojects, onexportdialog, onimport, oninfo }: {
    store: Store; onopen: () => void; onsavefile: (o?: { conversations?: boolean }) => void; onsaveversion: () => void; oncopy: () => void; onexport: (mode: 'song' | 'scene' | 'scenes') => void;
    onprojects: () => void; onexportdialog: () => void; onimport: () => void; oninfo: () => void;
  } = $props();

  const VIEWS: [CentreView, string][] = [['groove', '1 GROOVE'], ['timeline', '2 TIMELINE'], ['mix', '3 MIX'], ['tracker', '4 TRACKER'], ['record', '5 RECORD']];
  const loop = $derived(store.arrangement.loop);
  const beat = $derived(store.tick === null ? -1 : Math.floor(store.tick / PPQ) % 4);
  const positionTitle = $derived(store.grooveOnly
    ? 'Only GROOVE clips are playing and the song waits here. Click to bring the song in under them on the next launch (↩ BACK TO TIMELINE brings it in and hands their tracks back too). Stopping the last clip stops.'
    : 'Song position on the timeline. When stopped, playback starts here.');
  const lq = $derived(LAUNCH_QUANTA.findIndex((q) => q.ticks === store.project.launchQuantum));
  const lqLabel = $derived(LAUNCH_QUANTA[lq]?.label ?? `${store.project.launchQuantum}t`);
  /** Drafts and changes the open song has that are not out yet (0 when signed out). */
  const toPublish = $derived(publishing.plan?.rollup.toPublish ?? 0);
  const SAVE_TITLE = { saved: 'saved into the project', pending: 'changes not yet written (the autosave runs in a moment)', off: 'not kept as a project: open PROJECTS (⌘O) to keep it' } as const;

  function layoutItems(): MenuItem[] {
    const user = Object.keys(store.userPresets);
    return [
      ...BUILTIN_PRESETS.map((n, i) => ({ label: n, hint: `⇧${i + 1}`, on: store.preset === n, run: () => store.usePreset(n) })),
      ...(user.length ? [{ label: 'YOURS', header: true }, ...user.map((n) => ({ label: n, on: store.preset === n, run: () => store.usePreset(n) }))] : []),
      { label: 'save current as new', run: () => { let i = 1; while (`MY ${i}` in store.userPresets) i++; store.savePreset(`MY ${i}`); } },
      ...user.map((n) => ({ label: `delete ${n}`, danger: true, run: () => store.deletePreset(n) })),
      { label: '', sep: true },
      { label: 'Save layout as file', run: () => downloadBlob(new Blob([JSON.stringify(store.layout, null, 1)], { type: 'application/json' }), 'wubl-layout.json') },
    ];
  }

  /** Recent projects for FILE › Recent: read when the menu opens. */
  // A remembered nostr account comes back once the studio is idle; nothing loads when there is none.
  $effect(() => {
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
    idle(() => { void restoreAccount().catch(() => {}); });
  });
  let recent = $state<ProjectInfo[]>([]);
  const loadRecent = () => { void library.list().then((l) => { recent = l; }, () => { recent = []; }); };
  const fail = (e: unknown) => store.flash(e instanceof Error ? e.message : String(e));
  /** Anything that puts a new song on screen keeps it as a new project (the open one stays as it was). */
  const start = (p: Parameters<typeof startProject>[1], preset?: 'ARRANGE' | 'COMPOSE') => void startProject(store, p).then((info) => { if (preset) store.usePreset(preset); store.flash(`new project · ${info.name}`); }, fail);

  function fileItems(): MenuItem[] {
    const current = openId();
    const others = recent.filter((p) => p.id !== current).slice(0, 6);
    return [
      { label: `PROJECT · ${store.project.name}`, header: true },
      { label: 'New project', hint: '⌘⌥N', run: () => start(emptyProject()) },
      { label: 'New from', sub: () => [
        { label: 'Empty song', run: () => start(emptyProject()) },
        { label: 'Demo song', run: () => start(demoProject(), 'ARRANGE') },
        { label: 'Starter groove', run: () => start(starterProject(), 'COMPOSE') },
        { label: 'Copy of this project', run: () => start({ ...store.project, meta: store.project.meta && { ...store.project.meta, created: undefined } }, undefined) },
      ] },
      { label: 'Projects…', hint: '⌘O', run: onprojects },
      { label: 'Discover…', hint: '⌘⇧D', run: toggleDiscover },
      { label: 'Open link…', title: 'open an unlisted song from the link someone gave you', run: () => openLink.show() },
      { label: 'Publish…', hint: '⌘⇧P', title: 'see what of this song is not out yet, then send it to your relays and servers', run: () => publishing.openPublish() },
      { label: 'Publish queue', hint: '⌘⇧U', title: 'what is signing, uploading and sending: pause, retry, cancel', run: () => publishing.toggleQueue() },
      { label: 'Recent', sub: () => [
        ...(others.length ? others.map((p) => ({ label: p.name, hint: when(p.updated), run: () => void openProject(store, p.id).catch(fail) })) : [{ label: 'no other projects yet', note: true }]),
        { label: '', sep: true },
        { label: 'More…', hint: '⌘O', run: onprojects },
      ] },
      { label: 'Project info…', hint: '⌘⇧I', run: oninfo },
      { label: '', sep: true },
      { label: 'Save version', hint: '⌘S', title: 'keep the song as it is now as the next version of this project (the autosave keeps running)', run: onsaveversion },
      { label: '', sep: true },
      { label: 'Import', sub: () => [
        { label: 'Sample…', hint: '⌘I', run: onimport },
        { label: 'Song file (.wubl.zip, .wubl.json)…', title: 'open a song file as a new project: what the zip carries (modules, samples) comes with it; dropping one on the studio does the same', run: onopen },
      ] },
      { label: 'Export', sub: () => [
        { label: 'EXPORT · AUDIO', header: true },
        { label: 'Mix or stems…', hint: '⌘E', live: !exportJobs.active, run: onexportdialog },
        { label: store.hasTimeline ? 'Song as WAV (timeline)' : 'Song as WAV (scenes)', live: true, run: () => onexport('song') },
        ...(store.hasTimeline ? [{ label: 'Scene sequence', live: true, run: () => onexport('scenes') }] : []),
        { label: 'Selected scene', live: true, run: () => onexport('scene') },
        { label: 'Bounce to a clip…', hint: '⌘B', live: true, run: () => store.openBounce() },
        { label: 'EXPORT · FILE', header: true },
        { label: 'Song file (.wubl)', hint: '⌘⇧S', run: () => onsavefile() },
        { label: 'Song file with agent conversations', title: 'a .wubl.zip that also carries this project\'s agent conversations (plain text: read them before you share the file); opening it brings them into the new project', run: () => onsavefile({ conversations: true }) },
        { label: 'Copy song to clipboard', run: oncopy },
      ] },
      { label: store.saveState === 'off' ? '○ not kept as a project' : store.saveState === 'pending' ? '● saving…' : '● saved · autosave on', note: true },
    ];
  }
</script>

<header class:taking={!!store.take}>
  <div class="logo" aria-hidden="true">
    <svg width="16" height="10" viewBox="0 0 20 14"><path d="M1 7 Q4 0 7 7 T13 7 T19 7" fill="none" stroke="#0A0A0C" stroke-width="3" stroke-linecap="round" /></svg>
  </div>
  <nav aria-label="Centre view">
    {#each VIEWS as [v, label] (v)}
      {#if v === 'record'}
        {@const tk = store.take}
        <!-- RECORD: while a take records, the tab shows it in every view (the time; click for RECORD). -->
        <button class="rectab" class:on={store.layout.centre.view === v && !store.layout.bottom.max} class:taking={!!tk} data-view-tab={v} data-take-chip={tk?.phase}
          title={tk ? `Recording into ${store.project.tracks[tk.track]?.name ?? ''} slot ${tk.slot + 1}: click for RECORD` : 'Record a take from the live input (5)'}
          onclick={() => store.openRecord()}>{#if tk}●{tk.phase === 'waiting' ? ' IN' : `${Math.floor(tk.seconds / 60)}:${String(Math.floor(tk.seconds % 60)).padStart(2, '0')}`}{:else}5 <span class="long">RECORD</span><span class="short">●</span>{/if}</button>
      {:else}
        <button class:on={store.layout.centre.view === v && !store.layout.bottom.max} data-view-tab={v} onclick={() => { store.setLayout((l) => ({ ...l, centre: { view: v }, bottom: { ...l.bottom, max: false } })); store.focus = 'centre'; }}>{label}</button>
      {/if}
    {/each}
  </nav>
  <div class="transport">
    <button class="play" class:on={store.playing} data-midi-target="transport:play" aria-label={store.playing ? 'Stop' : 'Play'} {...liveControl(store)} onclick={() => store.togglePlay()}>
      {#if store.playing}<svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="1" fill="#0A0A0C" /></svg>
      {:else}<svg width="10" height="11" viewBox="0 0 14 16" aria-hidden="true"><path d="M2 1 L13 8 L2 15 Z" fill="#0A0A0C" /></svg>{/if}
    </button>
    <button class="tb" data-midi-target="transport:stop" aria-label="Stop all clips" {...liveControl(store, 'Stop all clips')} onclick={() => store.stopAll()}><svg width="9" height="9" viewBox="0 0 12 12" aria-hidden="true"><rect width="12" height="12" rx="1" fill="#EDEDF0" /></svg></button>
    <button class="tb" data-midi-target="transport:record" class:rec={store.rec} aria-label="Record" aria-pressed={store.rec} {...liveControl(store, 'Record (live notes into the playing clip; step entry in editors)')} onclick={() => store.setRecording(!store.rec)}><span class="dot"></span></button>
    <button class="tb" class:loop={loop.on} aria-label="Loop" aria-pressed={loop.on} title={`Loop the timeline brace, bars ${loop.startTick / 3840 + 1}–${loop.endTick / 3840 + 1}`} onclick={() => store.toggleLoop()}>
      <svg width="13" height="12" viewBox="0 0 13 12" aria-hidden="true"><path d="M2 7 V5 a3 3 0 0 1 3 -3 H10 M8 0 L10.5 2 L8 4 M11 5 V7 a3 3 0 0 1 -3 3 H3 M5 12 L2.5 10 L5 8" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
    </button>
    <button class="tb" class:met={store.metronome} data-setting="audio.metronome" aria-label="Metronome" aria-pressed={store.metronome} title="Metronome" onclick={() => store.setMetronome(!store.metronome)}>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 11 L6 1 L8 11 Z M6 7 L10 3" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
    </button>
  </div>
  <Chip label="BPM" value={store.project.bpm.toFixed(2)} color="var(--orange)" title="Drag, scroll or type · SHIFT fine"
    onstep={(d, fine) => store.setBpm(store.project.bpm + d * (fine ? 0.1 : 1))} onedit={(t) => { const n = Number(t); if (Number.isFinite(n)) store.setBpm(n); }} onreset={() => store.setBpm(120)} />
  <Chip label="TAP" value="●" title="Tap tempo" class="tap" onclick={() => store.tap()} />
  <!-- Keep focus on the same button when a render stops GROOVE and the parked song returns to POS. -->
  <Chip label={store.grooveOnly ? 'SONG' : 'POS'} class={store.grooveOnly ? 'position-chip song-in' : 'position-chip'}
    value={store.meter.position(store.songTick ?? store.cue)} color={store.songTick === null ? 'var(--muted)' : 'var(--text)'}
    control={liveControl(store, positionTitle)} onclick={() => { if (store.grooveOnly) store.joinSong(); }} />
  <Chip label="SWING" value={`${Math.round(store.project.swing * 100)}%`} title="Drag, scroll or type · double-click resets"
    onstep={(d, fine) => store.setSwing(store.project.swing + d * (fine ? 0.01 : 0.05))} onedit={(t) => { const n = parseFloat(t); if (Number.isFinite(n)) store.setSwing(n / 100); }} onreset={() => store.setSwing(0)} />
  <Chip label="LAUNCH" value={lqLabel} title="Launch quantise: drag, scroll or click to cycle"
    onstep={(d) => store.setLaunchQuantum(LAUNCH_QUANTA[Math.min(LAUNCH_QUANTA.length - 1, Math.max(0, (lq < 0 ? 2 : lq) + d))]!.ticks)}
    onclick={() => store.setLaunchQuantum(LAUNCH_QUANTA[((lq < 0 ? 2 : lq) + 1) % LAUNCH_QUANTA.length]!.ticks)}
    onreset={() => store.setLaunchQuantum(LAUNCH_QUANTA[2]!.ticks)} />
  <span class="ds" data-setting="keys.octave"><Chip label="OCT" value={String(store.octave)} title="[ ] or drag" onstep={(d) => store.setOctave(store.octave + d)} onreset={() => store.setOctave(4)} /></span>
  <span class="ds" data-setting="keys.velocity"><Chip label="VEL" value={String(Math.round(store.velocity * 100))} title="- = or drag · type a value"
    onstep={(d, fine) => store.setVelocity(store.velocity + d * (fine ? 0.01 : 0.05))} onedit={(t) => { const n = Number(t); if (Number.isFinite(n)) store.setVelocity(n / 100); }} onreset={() => store.setVelocity(0.8)} /></span>
  <div class="beats" aria-label="Beat">{#each [0, 1, 2, 3] as b (b)}<span class:lit={beat === b}></span>{/each}</div>
  {#if store.rec}<span class="edit" title="Record is on: live notes are recorded; in an editor the Z row writes at the cursor">REC</span>{/if}
  <button class="midi" class:on={midiUi.open || midiUi.push} class:connected={store.pushView.phase === 'active'} class:lost={!!store.pushView.pair && store.pushView.phase !== 'active'}
    data-midi-chip aria-pressed={midiUi.open || midiUi.push} title={store.pushView.pair ? `${store.pushView.pair.input.name} · ${store.pushView.phase}` : 'MIDI learn and Ableton Push 1 / 2 / 3'}
    onclick={() => { if (midiUi.push) midiUi.push = false; else if (store.pushView.pair && !midiUi.open) openPush(); else setMidiLearn(!midiUi.open); }}>MIDI{store.midiInputs ? ` ${store.midiInputs}` : ''}{midiMap.mappings.length && midiUi.rev >= 0 ? ` · ${midiMap.mappings.length}` : ''}</button>
  {#if midiUi.open}<MidiLearn {store} />{/if}

  <div class="right">
    <Menu {store} label={store.preset ? `LAYOUT ${store.preset}` : 'LAYOUT —'} items={layoutItems} align="right" aria="Layout presets">
      {#snippet trigger()}<span class="lw">LAYOUT&nbsp;</span>{store.preset ?? '—'}{/snippet}
    </Menu>
    <button class="icon" aria-label="Undo" title="Undo (⌘Z)" disabled={store.undoCount === 0} onclick={() => store.undo()}>↶</button>
    <button class="icon" aria-label="Redo" title="Redo (⌘⇧Z)" disabled={store.redoCount === 0} onclick={() => store.redo()}>↷</button>
    <History {store} />
    <button class="btn" onclick={() => (store.finder = true)}>/<span class="fw">&nbsp;FIND</span></button>
    <!-- FILE carries the open project's name and whether it is saved. -->
    <Menu {store} id="file" label="FILE" items={fileItems} align="right" aria={`FILE · ${store.project.name}`} title={`${store.project.name} · ${SAVE_TITLE[store.saveState]}`} onopen={loadRecent}>
      {#snippet trigger()}<span class="save {store.saveState}" data-save-state={store.saveState}></span><span class="pname" class:pn={!!toPublish}>{store.project.name || 'untitled'}</span>{#if publishing.plan && !toPublish}<span class="pglyph" title={`nostr: ${publishing.plan.rollup.state}`} data-nostr-rollup={publishing.plan.rollup.state}><StateGlyph state={publishing.plan.rollup.state} size={10} /></span>{/if}{/snippet}
    </Menu>
    {#if publishing.plan && toPublish}
      <button class="topub" title={`${store.project.name} · ${toPublish} not published yet: review and publish (⌘⇧P)`} onclick={() => publishing.openPublish()} data-nostr-to-publish={toPublish}><StateGlyph state={publishing.plan.rollup.state} size={10} />{toPublish}<span class="tl">&nbsp;TO PUBLISH</span></button>
    {/if}
    <!-- While an export runs, hidden or not, this brings its window back. -->
    <button class="btn hot" {...liveControl(store, exportJobs.active ? 'Exporting: show it (⌘E)' : 'Export (⌘E)', !exportJobs.active)} onclick={onexportdialog} data-export-open>
      {exportJobs.job?.stage === 'rendering' ? `${Math.round(exportJobs.job.progress * 100)}%` : 'EXPORT'}
    </button>
    <button class="icon gear" aria-label="Settings" title="Settings (⌘,)" data-settings-open onclick={() => openSettings()}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="3.2" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg></button>
    <button class="icon helpbtn" aria-label="Keyboard help" onclick={() => (store.help = !store.help)}>?</button>
    <!-- DISCOVER: an icon beside the account at every width (⌘⇧D, FILE › Discover… and / FIND open it too). -->
    <button class="icon disc" class:on={discoverUi.open} aria-label="Discover" aria-pressed={discoverUi.open} title="Discover ⌘⇧D" onclick={toggleDiscover} data-nostr-discover-open><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="9.5" /><path d="M15.8 8.2 13.6 13.6 8.2 15.8 10.4 10.4Z" fill="currentColor" stroke-width="1.4" stroke-linejoin="round" /></svg></button>
    {#if account.pubkey}
      <button class="acct" aria-label="Account" title={`${account.profile.name ?? account.npub ?? ''} · ${account.methodLabel}`} onclick={openSignIn} data-nostr-account-button>
        <Avatar picture={account.profile.picture} label={account.profile.name ?? account.npub?.slice(5) ?? '?'} size={20} />
      </button>
    {:else}
      <button class="btn signin" aria-label="Sign in" title="Sign in to publish" onclick={openSignIn} data-nostr-signin-open><span class="sl">SIGN IN</span><svg class="ss" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg></button>
    {/if}
  </div>
</header>
{#if signInUi.open}<SignIn onclose={closeSignIn} />{/if}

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
  header :global(.song-in) { box-shadow: inset 0 -2px 0 var(--orange); cursor: pointer; }
  header :global(.song-in) { gap: 4px; }
  header :global(.song-in .k) { color: var(--orange); font-weight: 800; letter-spacing: 0; }
  header :global(.song-in .k)::before { content: '+'; }
  header :global(.song-in:hover) { background: color-mix(in srgb, var(--orange) 16%, transparent); }
  .edit { align-self: center; padding: 2px 6px; border-radius: 2px; background: var(--pink); color: var(--ground); font-size: 9px; font-weight: 800; letter-spacing: 0.1em; }
  .midi { align-self: center; margin-left: 6px; height: 22px; padding: 0 7px; font: inherit; font-family: var(--mono); font-size: 9px; color: var(--muted); letter-spacing: 0.1em; background: none; border: 1px solid var(--line, #22222A); cursor: pointer; white-space: nowrap; }
  .midi:hover { color: var(--text); }
  .midi.connected { color: var(--green); border-color: var(--green); }
  .midi.lost { color: var(--yellow); border-color: var(--yellow); }
  .midi.on { color: #0A0A0C; background: var(--orange); border-color: var(--orange); }
  .right { margin-left: auto; display: flex; align-items: center; gap: 3px; padding: 0 6px; }
  .btn { border: 1px solid var(--line2); border-radius: 3px; background: var(--card); padding: 4px 8px; font: 700 10px var(--mono); }
  .btn.hot { background: var(--orange); color: var(--ground); border-color: var(--orange); font-weight: 800; }
  .icon { border: 0; background: transparent; color: var(--soft); padding: 4px 3px; font: 800 12px var(--mono); }
  .icon:disabled { color: #4A4A55; }
  .gear { display: inline-flex; align-items: center; }
  .gear:hover { color: var(--text); }
  .acct { width: 22px; height: 22px; align-self: center; border-radius: 50%; overflow: hidden; border: 1px solid var(--line2); background: var(--card); color: var(--text); font: 700 9px var(--mono); padding: 0; display: grid; place-items: center; }
  .acct:hover { border-color: var(--muted); }
  .signin { align-self: center; display: inline-flex; align-items: center; }
  .disc { display: inline-flex; align-items: center; }
  .disc:hover, .disc.on { color: var(--text); }
  .disc.on { color: var(--orange); }
  .signin .ss { display: none; }
  /* Below 1800 the header is full: the account button turns into an icon and takes the help button's place (? and the menus still open help). */
  @media (max-width: 1799px) { .helpbtn { display: none; } .right { gap: 2px; padding: 0 4px; } .signin { padding: 3px 4px; } .signin .sl { display: none; } .signin .ss { display: block; } }
  .ds { display: contents; }
  .save { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; background: var(--green); }
  .save.pending { background: var(--yellow); }
  .save.off { background: transparent; box-shadow: inset 0 0 0 1px var(--muted); }
  .pglyph { display: inline-flex; align-items: center; margin-left: 4px; }
  .topub { align-self: center; height: 22px; padding: 0 6px; border: 1px solid var(--orange); border-radius: 3px; background: none; color: var(--orange); font: 800 9px var(--mono); letter-spacing: 0.06em; cursor: pointer; white-space: nowrap; }
  .topub:hover { background: color-mix(in srgb, var(--orange) 16%, transparent); }
  .topub { display: inline-flex; align-items: center; gap: 4px; }
  /* The header has no spare room (measured signed in, a 22-character name, 123 TO PUBLISH): below 1960 the chip keeps its glyph and count and stands in for the project name (on hover and atop FILE); with nothing to publish the glyph sits beside the name from 1800. */
  @media (max-width: 1959px) { .topub .tl { display: none; } .pname.pn { display: none; } }
  @media (max-width: 1799px) { .pname.pn { display: none; } .pglyph { display: none; } .topub { padding: 0 4px; } }
  .pname { max-width: 22ch; overflow: hidden; text-overflow: ellipsis; }
  /* Signed in with nothing to publish, the name and its glyph need ~1826 at 22ch: 14ch until the full header. */
  @media (max-width: 1959px) { .pname { max-width: 14ch; } }
  /* Measured with the max-content header in headless Chromium (tests/e2e/viewport.mjs checks 1180–2560, signed in and out): full ~1925 signed in with the chip's words; from 1800 ~1775 (signed out, SIGN IN); the first compaction ~1460, the second ~1325; the third (FIND and HISTORY as icons, TAP gone, tighter tabs, transport and chips) ~1165 for the 1180 minimum. Move these together with History.svelte's 1339. */
  @media (max-width: 1799px) { header :global(.chip) { padding: 0 6px; } nav button { padding: 0 6px; } .beats { display: none; } }
  /* Narrow: the + goes, so +SONG takes no more room than POS. */
  @media (max-width: 1479px) { header :global(.song-in .k)::before { content: none; } }
  @media (max-width: 1479px) { header :global(.chip .k) { font-size: 8px; letter-spacing: 0.04em; } header :global(.chip) { padding: 0 4px; gap: 3px; } .transport { padding: 4px 3px; } .play, .tb { width: 24px; } .right { gap: 1px; padding: 0 3px; } }
  @media (max-width: 1339px) { header :global(.chip.tap) { display: none; } .fw { display: none; } nav button { padding: 0 3px; } header :global(.chip) { padding: 0 3px; } .transport { padding: 4px 2px; } .play, .tb { width: 22px; } }
  nav .rectab.taking { background: var(--pink); color: #000; font-weight: 800; }
  nav .rectab .short { display: none; color: var(--pink); }
  /* While a take records the RECORD tab shows its time: TAP makes room (it fits again once the take ends). */
  header.taking :global(.chip.tap) { display: none; }
  @media (max-width: 1799px) { nav .long { display: none; } nav .rectab .short { display: inline; } }
  /* The project name on FILE: shorter as the header narrows (full name on hover and atop the menu); LAYOUT drops its word. */
  @media (max-width: 1799px) { .lw { display: none; } .pname { max-width: 7ch; } header :global(.menu[data-menu='file'] .trig) { padding: 4px 5px; gap: 3px; } }
</style>
