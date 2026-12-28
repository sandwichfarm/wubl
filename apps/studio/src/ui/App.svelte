<script lang="ts">
  import { untrack } from 'svelte';
  import { meterBar, songEnd, TICKS_PER_BAR } from '@wubl/engine';
  import { paramFromUnit, unitFromParam } from '@wubl/protocol';
  import { BUILTIN_PRESETS, type BottomView, type CentreView, type RightView, type Store } from '../state.svelte.ts';
  import Header from './Header.svelte';
  import PushPanel from './PushPanel.svelte';
  import { midiUi, openPush, setMidiLearn } from './midi-ui.svelte.ts';
  import { HeldNotes } from '../held-notes.ts';
  import Pane from './Pane.svelte';
  import Status from './Status.svelte';
  import { blockLiveAction } from './live-control.ts';
  import Browser from './Browser.svelte';
  import Groove from './Groove.svelte';
  import Timeline from './Timeline.svelte';
  import Deck from './Deck.svelte';
  import Mix from './Mix.svelte';
  import Tracker from './Tracker.svelte';
  import Roll from './Roll.svelte';
  import { rollRetention } from './roll-retention.svelte.ts';
  import TorusEditor from './TorusEditor.svelte';
  import Steps from './Steps.svelte';
  import Chain from './Chain.svelte';
  import Params from './Params.svelte';
  import Inspect from './Inspect.svelte';
  import Agent from './Agent.svelte';
  import Ears from './Ears.svelte';
  import Bench from './Bench.svelte';
  import Brief from './Brief.svelte';
  import Samples from './Samples.svelte';
  import { agentPanel } from '../agent/state.svelte.ts';
  import SurfaceSlot from './SurfaceSlot.svelte';
  import { startSurfacePlacement } from './surface-placement.ts';
  import ModuleWindows from './ModuleWindows.svelte';
  import Finder from './Finder.svelte';
  import Help from './Help.svelte';
  import ContextMenu from './ContextMenu.svelte';
  import DragLayer from './DragLayer.svelte';
  import Projects from './Projects.svelte';
  import Export from './Export.svelte';
  import { exportJobs } from '../export-job.svelte.ts';
  import { plan as exportPlan } from '../export.ts';
  import Wave from './Wave.svelte';
  import Record from './Record.svelte';
  import Bounce from './Bounce.svelte';
  import { carriesFiles, dropFiles, openSong, picked, pickSample, registerPicker } from './audio-ui.ts';
  import { downloadProject, newProject, openId, savedNote, saveVersion, setSongConversations, shareProject } from '../library.ts';
  import ProjectInfoCard from './ProjectInfo.svelte';
  import { openMenu, SEP } from './gesture.ts';
  import { ENCODER_KEYS, nostrChord, PIANO } from './keys.ts';
  import { historyUi } from './history-ui.svelte.ts';
  import { edit, hasSelection, MOD, saveSelection } from './clipboard.ts';
  import Settings from './Settings.svelte';
  import { discoverUi, toggleDiscover } from '../nostr/discover.svelte.ts';
  import { profileUi, toggleOwnProfile } from '../nostr/person.svelte.ts';
  import { feedUi, toggleFeed } from '../nostr/feed.svelte.ts';
  import { openLink } from '../nostr/open-link.svelte.ts';
  import { initPublishing, publishing } from '../nostr/publishing.svelte.ts';
  import { connectPublishRender } from '../publish-render.ts';
  import { openSettings, settings, settingsRev } from '../settings/live.svelte.ts';
  import { setShellHooks } from '../settings/bind.ts';
  import { hasValue } from '../settings/types.ts';

  let { store }: { store: Store } = $props();
  let audioOn = $state(false);
  let fileInput: HTMLInputElement;
  let sampleInput: HTMLInputElement;
  $effect(() => { if (sampleInput) registerPicker(sampleInput); });
  // Publishing: starts with a signed-in account; prompts turn into a toast while the transport plays or records.
  $effect(() => initPublishing({ project: () => store.project, busy: () => store.playing || store.openTakes.length > 0 }));
  $effect(() => connectPublishRender(store));
  // Headless header checks only: a `--mode e2e` build can fake a signed-in account (a production build drops this).
  if (import.meta.env.MODE === 'e2e') void import('./e2e-hooks.ts').then((m) => m.install());
  // An unlisted song's link: out of the address bar first (it holds the key), then opened.
  const fromLink = () => { const link = openLink.take(); if (link) void openLink.start(store, link); };
  $effect(() => { untrack(fromLink); window.addEventListener('hashchange', fromLink); return () => window.removeEventListener('hashchange', fromLink); });
  const togglePublish = () => { if (publishing.publishOpen) publishing.closePublish(); else publishing.openPublish(); };
  let projectsOpen = $state(false);
  let infoOpen = $state(false);
  let width = $state(window.innerWidth);
  let bottomH = $state(Number(localStorage.getItem('wubl.bottomH')) || 300);
  /** The sidebar's width when the musician dragged it; null keeps the default (300, or 252 on a narrow window). */
  let rightW = $state<number | null>(Number(localStorage.getItem('wubl.rightW')) || null);
  // SETTINGS › Layout › Pane sizes puts both back.
  setShellHooks({ resetPanes: () => { bottomH = 300; localStorage.removeItem('wubl.bottomH'); rightW = null; localStorage.removeItem('wubl.rightW'); store.flash('pane sizes back to their defaults'); } });
  const held = new Set<string>();
  const sounding = untrack(() => new HeldNotes<string>(store));
  /** The scene tracker's tracks: every one but groups, which have no clips. */
  const ALL_TRACKS = $derived(store.project.tracks.flatMap((t, i) => (t.group ? [] : [i])));

  const L = $derived(store.layout);
  const centreActive = $derived(!(L.bottom.open && L.bottom.max));
  const keepRoll = rollRetention(() => store);
  const retainedView = $derived(store.playing && centreActive ? L.centre.view : null);
  let mixer = $state.raw<ReturnType<typeof Mix>>();
  let timeline = $state.raw<ReturnType<typeof Timeline>>();
  // Capture pending scroll before the sidebar changes width. A child pre-effect
  // runs after that change and forces layout of the outgoing editor.
  $effect.pre(() => {
    if (retainedView === 'mix') return () => mixer?.saveScroll();
    if (retainedView === 'timeline') return () => timeline?.saveScroll();
  });
  let visitedMix = $state(false), visitedTimeline = $state(false);
  $effect(() => {
    // Keep visited editors only during transport. Drop hidden DOM on stop.
    if (!store.playing) { visitedMix = false; visitedTimeline = false; return; }
    if (!centreActive) return;
    if (L.centre.view === 'mix') visitedMix = true;
    if (L.centre.view === 'timeline') visitedTimeline = true;
  });
  const narrow = $derived(width < 1280);
  const t = $derived(store.selectedTrack);
  /** The selected chain: a return or the master chain selected in MIX titles the panes instead of the track. */
  const cv = $derived(store.chainView());
  const clip = $derived(store.selectedClip);
  const clipBars = $derived(clip ? Math.round(clip.lengthTicks / (clip.meter ? meterBar(clip.meter) : TICKS_PER_BAR) * 100) / 100 : 0);

  const CENTRE: [CentreView, string][] = [['groove', 'GROOVE'], ['timeline', 'TIMELINE'], ['mix', 'MIX'], ['tracker', 'TRACKER'], ['record', 'RECORD']];
  const BOTTOM_ALL: [BottomView, string][] = [['wave', 'WAVE'], ['roll', 'ROLL'], ['steps', 'STEPS'], ['tracker', 'TRACKER'], ['chain', 'CHAIN'], ['surface', 'SURFACE'], ['deck', 'DECK']];
  /** WAVE is offered for audio clips (or while it is the pinned view). */
  const BOTTOM = $derived(BOTTOM_ALL.filter(([v]) => v !== 'wave' || !!clip?.audio || store.bottomView === 'wave'));
  const RIGHT: [RightView, string][] = [['params', 'PARAMS'], ['inspect', 'INSPECT'], ['surface', 'SURFACE'], ['agent', 'AGENT'], ['ears', 'EARS'], ['brief', 'BRIEF'], ['bench', 'BENCH'], ['samples', 'SAMPLES']];
  /** The AGENT tab pulses while a conversation has a turn running, whichever view is open. */
  const agent = agentPanel(store);
  // A song file can carry the project's conversations (FILE › Export › Song file with agent conversations).
  setSongConversations({ collect: (id) => agent.projectFiles(id), keep: (list, p) => agent.keep(list, p) });
  const agentBusy = $derived(agent.working ? ['agent'] : []);

  // Below 1100 px the browser folds to a rail by itself.
  let wasNarrow = false;
  $effect(() => {
    const n = width < 1100;
    if (n && !wasNarrow && store.layout.left.open) store.setLayout((l) => ({ ...l, left: { open: false } }));
    wasNarrow = n;
  });

  async function wake() {
    if (audioOn) return;
    await store.studio.resume();
    audioOn = store.studio.audio.running;
  }

  function encoderTurn(i: number, dir: number, fine: boolean) {
    // With the DECK on screen, the keys turn what the deck shows: Q volume · W pan · E R the instrument's page.
    if (L.bottom.open && store.bottomView === 'deck') {
      const tr = store.track;
      if (i === 0) { store.editTrack(tr, (x) => ({ ...x, volume: Math.min(6, Math.max(-70, Math.round(((x.volume <= -70 ? -60 : x.volume) + dir * (fine ? 0.1 : 1)) * 10) / 10)) }), { coalesce: `vol:${tr}` }); return; }
      if (i === 1) { store.editTrack(tr, (x) => ({ ...x, pan: Math.min(1, Math.max(-1, Math.round((x.pan + dir * (fine ? 0.01 : 0.04)) * 100) / 100)) }), { coalesce: `pan:${tr}` }); return; }
      const inst = store.selectedTrack.instrument;
      const h = store.hello(inst);
      const page = h?.pages[store.deviceSlot === 0 ? store.page : 0] ?? h?.pages[0];
      const spec = h?.params.find((p) => p.id === page?.params[i - 2]);
      if (!inst || !spec) return;
      const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : fine ? 0.005 : 0.03;
      store.setParam(inst.id, spec.id, paramFromUnit(spec, unitFromParam(spec, store.paramValue(inst, spec)) + dir * step));
      return;
    }
    const ref = store.selectedDevice;
    const hello = store.hello(ref);
    if (!ref || !hello) return;
    const id = hello.pages[store.page]?.params[i];
    const spec = hello.params.find((p) => p.id === id);
    if (!spec) return;
    const step = spec.options ? 1 / Math.max(1, spec.options.length - 1) : fine ? 0.005 : 0.03;
    store.setParam(ref.id, spec.id, paramFromUnit(spec, unitFromParam(spec, store.paramValue(ref, spec)) + dir * step));
  }

  function showExport() {
    if (exportJobs.active || !store.renderBlocks()) exportJobs.show();
  }

  /** Straight to a WAV, without the options: the EXPORT window shows it, as any other export. */
  function exportWav(what: 'song' | 'scene' | 'scenes') {
    const todo = exportPlan(store, what);
    if (typeof todo === 'string') { store.flash(todo); return; }
    if (store.renderBlocks()) return;
    void exportJobs.start(store, { what, as: 'mix', tail: 2 });
    if (exportJobs.job) exportJobs.open = true;
  }
  const keepVersion = () => void saveVersion(store).catch((err) => store.flash(err instanceof Error ? err.message : String(err)));
  $effect(() => {
    const push = store.push;
    push.onCommand = action => {
      if (action === 'save') keepVersion();
      else if (action === 'panel') {
        if (midiUi.push) midiUi.push = false;
        else openPush();
      } else {
        midiUi.push = false;
        if (action === 'projects') projectsOpen = true;
        else if (action === 'settings') openSettings('keys.push');
        else setMidiLearn(true);
      }
    };
    return () => { push.onCommand = undefined; };
  });
  const startNew = () => void newProject(store).then((p) => store.flash(`new project · ${p.name}`), (err) => store.flash(String(err)));
  async function copySong() {
    const how = await shareProject(store.project);
    store.flash(how === 'clipboard' ? 'song copied: paste it into IMPORT › SONG FILE or a message' : how === 'modules' ? 'it uses modules written here, which text can\'t carry: downloaded a .wubl.zip instead' : 'the clipboard is blocked: downloaded the file instead');
  }
  async function saveFile(o: { conversations?: boolean } = {}) {
    try { store.flash(savedNote(await downloadProject(store.project, o.conversations ? { conversationsOf: openId() } : {}))); } catch (err) { store.flash(`could not save: ${err instanceof Error ? err.message : err}`); }
  }
  async function openFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    input.value = ''; // the same file again opens again
    if (f) await openSong(store, f);
  }

  const isText = (el: EventTarget | null) => {
    const t = el as HTMLElement | null;
    return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  };

  /**
   * No browser menu anywhere. Views open their own (they stop the event); a text field gets cut/copy/paste;
   * anywhere else gets the studio's general menu.
   */
  function onContextMenu(e: MouseEvent) {
    e.preventDefault();
    const t = e.target as HTMLElement | null;
    if (t?.closest('[data-context-menu]')) return;
    if (isText(t)) { textMenu(e, t as HTMLInputElement); return; }
    // A control that is also a setting (data-setting) leads to it in SETTINGS.
    const own = t?.closest<HTMLElement>('[data-setting]')?.dataset.setting;
    const setting = own ? settings.registry.get(own) : undefined;
    openMenu(store, e, 'wubl', [
      ...(setting ? [{ label: `${setting.def.label} in Settings…`, hint: '⌘,', run: () => openSettings(setting.id) }, ...(hasValue(setting.def) && !settings.isDefault(setting.id) ? [{ label: 'Back to its default', run: () => settings.set(setting.id, (setting.def as { default: unknown }).default) }] : []), SEP] : []),
      ...selectionItems(),
      { label: 'Undo', hint: '⌘Z', run: store.undoCount ? () => store.undo() : undefined },
      { label: 'Redo', hint: '⌘⇧Z', run: store.redoCount ? () => store.redo() : undefined },
      SEP,
      { label: 'Find a command', hint: '/', run: () => (store.finder = true) },
      { label: 'Layout', row: BUILTIN_PRESETS.map((p, i) => ({ label: `${i + 1}`, title: p, on: store.preset === p, run: () => store.usePreset(p) })) },
      { label: 'Keyboard help', hint: '?', run: () => (store.help = true) },
      { label: 'Settings…', hint: '⌘,', run: () => openSettings() },
    ]);
  }

  /**
   * With \`user-select: none\` on the page, pressing a clip or a button leaves an old text selection in place, and
   * ⌘C would copy that text instead of the clip. A left press outside the selected text drops it, as it would on
   * an ordinary page. (A right press keeps it, for the menu's Copy.)
   */
  function dropSelection(e: PointerEvent) {
    if (e.button !== 0 || e.shiftKey || !hasSelection()) return;
    const t = e.target as Node | null;
    const sel = window.getSelection()!;
    const host = sel.getRangeAt(0).commonAncestorContainer;
    const box = host.nodeType === Node.ELEMENT_NODE ? host : host.parentNode;
    if (t && box && !box.contains(t) && !isText(t)) sel.removeAllRanges();
  }

  /** Copy, while text is selected anywhere (the menu click may move the selection, so it is put back first). */
  function selectionItems() {
    if (!hasSelection()) return [];
    const restore = saveSelection();
    return [{ label: 'Copy', hint: `${MOD}C`, run: () => { restore(); void edit('copy').then((ok) => { if (!ok) store.flash(`could not copy: use ${MOD}C`); }); } }, SEP];
  }

  function textMenu(e: MouseEvent, el: HTMLInputElement) {
    let sel = false;
    try { sel = (el.selectionEnd ?? 0) > (el.selectionStart ?? 0); } catch { /* not a text field */ }
    const put = (text: string) => { el.focus(); try { el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end'); } catch { return; } el.dispatchEvent(new Event('input', { bubbles: true })); };
    const run = (action: 'copy' | 'cut' | 'paste' | 'selectAll', hint: string) => () => {
      el.focus();
      void edit(action, put).then((ok) => { if (!ok) store.flash(`could not ${action === 'selectAll' ? 'select' : action}: use ${hint}`); });
    };
    openMenu(store, e, 'text', [
      { label: 'Cut', hint: `${MOD}X`, run: sel ? run('cut', `${MOD}X`) : undefined },
      { label: 'Copy', hint: `${MOD}C`, run: sel ? run('copy', `${MOD}C`) : undefined },
      { label: 'Paste', hint: `${MOD}V`, run: run('paste', `${MOD}V`) },
      SEP,
      { label: 'Select all', hint: `${MOD}A`, run: () => { el.focus(); el.select(); } },
    ]);
  }

  function menuKey(e: KeyboardEvent) {
    if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    e.stopPropagation();
    const focused = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const el = focused?.closest('[data-menu]') as HTMLElement | null ?? document.querySelector<HTMLElement>('[data-menu].cursor, [data-menu].selected, [data-menu].sel') ?? focused;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + Math.min(24, r.width / 2), clientY: r.top + Math.min(r.height, 24) }));
  }

  /** ⌘, opens SETTINGS from anywhere, a text field included (captured: panes such as the chat stop their keys). */
  function settingsKey(e: KeyboardEvent) {
    if (!(e.metaKey || e.ctrlKey) || e.key !== ',') return;
    e.preventDefault();
    e.stopPropagation();
    if (settingsRev.open) settingsRev.open = false; else openSettings();
  }

  /**
   * ⌘⇧D DISCOVER, ⌘⇧P PUBLISH, ⌘⇧U the publish queue: from anywhere, a text field or / FIND included (captured, so the
   * timeline's ⌘D and the browser's bookmark, print and private-window keys never see them).
   */
  function chordKey(e: KeyboardEvent) {
    const c = nostrChord(e);
    if (!c) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (c === 'discover') toggleDiscover();
    else if (c === 'profile') toggleOwnProfile();
    else if (c === 'feed') toggleFeed();
    else if (c === 'publish') togglePublish();
    else publishing.toggleQueue();
  }

  /** One dispatcher: global keys first, then the focused pane, then live notes. */
  function onKeyDown(e: KeyboardEvent) {
    void wake();
    if (midiUi.push && e.key === 'Escape' && !store.finder && !store.overlay) {
      e.preventDefault(); midiUi.push = false; return;
    }
    if (e.target instanceof Element && e.target.closest('[data-push-panel]') && ['Tab', ' ', 'Enter', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    if (isText(e.target) || store.finder) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = e.metaKey || e.ctrlKey;

    if (mod) {
      // The timeline edits regions with the clip keys (⌘D ⌘C ⌘X ⌘V) when it has focus.
      // ⌘= ⌘- ⌘0 zoom the timeline (⇧: track height) instead of the page, while it's on screen.
      if (['Equal', 'Minus', 'Digit0'].includes(e.code) && !e.altKey && L.centre.view === 'timeline' && store.keyHandlers.centre?.(e, null)) { e.preventDefault(); return; }
      if (['d', 'c', 'x', 'v'].includes(k) && store.focus === 'centre' && L.centre.view === 'timeline' && !(k === 'c' && hasSelection())) {
        e.preventDefault();
        store.keyHandlers.centre?.(e, null);
        return;
      }
      if (k === 's' && e.shiftKey) { e.preventDefault(); void saveFile(); }
      else if (k === 's') { e.preventDefault(); keepVersion(); }
      else if (e.code === 'KeyN' && e.altKey) { e.preventDefault(); startNew(); } // ⌘⇧N belongs to the browser (a private window)
      else if (k === 'i' && e.shiftKey && !e.altKey) { e.preventDefault(); infoOpen = !infoOpen; }
      else if (k === 'o') { e.preventDefault(); projectsOpen = true; }
      else if (k === 'e') { e.preventDefault(); if (!e.repeat) showExport(); }
      else if (k === 'z') { e.preventDefault(); if (e.shiftKey) store.redo(); else store.undo(); }
      else if (k === 'h' && e.shiftKey) { e.preventDefault(); historyUi.open = !historyUi.open; }
      else if (k === 'y') { e.preventDefault(); store.redo(); }
      else if (k === 'd') { e.preventDefault(); store.duplicateClip(); }
      else if (k === 'c' && !hasSelection()) { e.preventDefault(); store.copyClip(); }
      else if (k === 'x') { e.preventDefault(); store.cutClip(); }
      else if (k === 'v') { e.preventDefault(); store.pasteClip(); }
      else if (k === 'k') { e.preventDefault(); store.finder = true; }
      else if (k === 'i' && !e.shiftKey && !e.altKey) { e.preventDefault(); pickSample(); }
      else if (k === 'b' && !e.shiftKey && !e.altKey) { e.preventDefault(); store.openBounce(); }
      else if ((k === 'ArrowUp' || k === 'ArrowDown') && store.keyHandlers[store.focus]?.(e, null)) e.preventDefault();
      return;
    }

    // ⇧R arms the selected track for takes (before the encoder keys: R is one).
    if (k === 'r' && e.shiftKey && !e.altKey && !held.size) { e.preventDefault(); if (!e.repeat) store.toggleArm(); return; }
    if ((ENCODER_KEYS as readonly string[]).includes(k)) { held.add(k); e.preventDefault(); return; }
    const enc = ENCODER_KEYS.findIndex((x) => held.has(x));
    if (enc >= 0 && (k === 'ArrowUp' || k === 'ArrowDown')) { e.preventDefault(); encoderTurn(enc, k === 'ArrowUp' ? 1 : -1, e.shiftKey); return; }

    // Shifted digits arrive as '!', '@'…, so read the physical key.
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (digit && e.shiftKey) {
      const n = Number(digit) - 1;
      const all = [...BUILTIN_PRESETS, ...Object.keys(store.userPresets)];
      if (all[n]) { e.preventDefault(); store.usePreset(all[n]!); }
      return;
    }

    switch (k) {
      case ' ': e.preventDefault(); store.togglePlay(); return;
      case '/': e.preventDefault(); store.finder = true; return;
      case '?': store.help = !store.help; return;
      case '`': e.preventDefault(); store.cycleFocus(e.shiftKey ? -1 : 1); return;
      case '[': store.setOctave(store.octave - 1); return;
      case ']': store.setOctave(store.octave + 1); return;
      case '-': store.setVelocity(store.velocity - 0.05); return;
      case '=': store.setVelocity(store.velocity + 0.05); return;
      case '5': e.preventDefault(); store.openRecord(); return;
      case '1': case '2': case '3': case '4': {
        const v = CENTRE[Number(k) - 1]![0];
        store.setLayout((l) => ({ ...l, centre: { view: v }, bottom: { ...l.bottom, max: false } }));
        store.focus = 'centre';
        return;
      }
    }
    if (e.shiftKey && k === 'm') { store.editTrack(store.track, (tr) => ({ ...tr, mute: !tr.mute })); return; }
    if (e.shiftKey && k === 's') { store.editTrack(store.track, (tr) => ({ ...tr, solo: !tr.solo })); return; }
    if (e.shiftKey && (k === 'a' || (e.altKey && e.code === 'KeyA')) && !e.metaKey && !e.ctrlKey) {
      if (e.altKey) store.showAutomated(null, !store.everyAutomatedShown);
      else store.showAllAutomation();
      if (store.anyAutoShown && store.layout.centre.view !== 'timeline') store.setLayout((l) => ({ ...l, centre: { view: 'timeline' } }));
      return;
    }

    const pianoKey = !e.shiftKey && !e.altKey && k in PIANO;
    const note = pianoKey ? (store.octave + 1) * 12 + PIANO[k]! : null;
    if (e.repeat && pianoKey) { e.preventDefault(); return; }

    const handler = store.keyHandlers[store.focus];
    if (handler?.(e, note)) { e.preventDefault(); return; }

    if (note !== null) {
      sounding.press(k, note);
      e.preventDefault();
      return;
    }
    if (k === 'Tab') {
      e.preventDefault();
      const pages = store.hello(store.selectedDevice)?.pages.length ?? 1;
      store.page = (store.page + (e.shiftKey ? -1 : 1) + pages) % pages;
      return;
    }
    if (k === 'Escape') {
      if (store.help) store.help = false;
      else if (L.bottom.max) store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, max: false } }));
      else store.focus = 'centre';
    }
  }

  /**
   * A file dropped where nothing takes it (the targets stop the event): never let the browser open it (that would
   * leave the studio). A song file (.wubl.zip, .wubl.json) opens from anywhere; audio needs a target.
   */
  function windowDrop(e: DragEvent) {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    void dropFiles(store, e.dataTransfer?.files, () => store.flash('drop audio on a GROOVE cell, a timeline lane or the BROWSER'));
  }

  function onKeyUp(e: KeyboardEvent) {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    held.delete(k);
    sounding.release(k);
  }

  function onBlur() {
    // A click on a module surface focuses its sandboxed frame, which would swallow every shortcut.
    setTimeout(() => {
      const a = document.activeElement as HTMLElement | null;
      if (a?.tagName === 'IFRAME' && a.closest('#frames') && !a.dataset.interactive) { a.blur(); window.focus(); }
    }, 0);
    held.clear();
    sounding.releaseAll();
  }

  $effect(() => untrack(() => startSurfacePlacement(store)));

  function resizeBottom(e: PointerEvent) {
    if (e.button !== 0 || e.ctrlKey) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const y0 = e.clientY;
    const h0 = bottomH;
    el.onpointermove = (ev) => { if (ev.buttons) bottomH = Math.max(150, Math.min(window.innerHeight - 220, h0 + (y0 - ev.clientY))); };
    el.onpointerup = () => { el.onpointermove = null; localStorage.setItem('wubl.bottomH', String(bottomH)); };
  }

  /** Drag the sidebar's left edge to resize it; double-click puts the default back. */
  function resizeRight(e: PointerEvent) {
    if (e.button !== 0 || e.ctrlKey) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = (el.parentElement as HTMLElement).offsetWidth;
    el.onpointermove = (ev) => { if (ev.buttons) rightW = Math.round(Math.max(220, Math.min(window.innerWidth - 560, w0 + (x0 - ev.clientX)))); };
    el.onpointerup = () => { el.onpointermove = null; if (rightW) localStorage.setItem('wubl.rightW', String(rightW)); };
  }
  function resetRight() { rightW = null; localStorage.removeItem('wubl.rightW'); }

  const centreSub = $derived.by(() => {
    const v = L.centre.view;
    if (v === 'tracker') return `${store.project.scenes[store.scene]?.name ?? ''} · every track`;
    if (v === 'record') return store.take ? `● ${store.project.tracks[store.take.track]?.name ?? ''} slot ${store.take.slot + 1}` : 'a take from the live input';
    if (v !== 'timeline') return '';
    const end = Math.ceil(store.meter.bar(songEnd(store.project.arrangement)) - 1);
    const lp = store.arrangement.loop;
    return `${end} BAR${end === 1 ? '' : 'S'}${lp.on ? ` · LOOP ${Math.round(store.meter.bar(lp.startTick) * 100) / 100}–${Math.round(store.meter.bar(lp.endTick) * 100) / 100}` : ''}${store.overridden ? ` · ${store.overridden} ON GROOVE` : ''}`;
  });

  const hint = $derived.by(() => {
    const f = store.focus;
    if (f === 'left') return '↑↓ pick · ENTER add · drag onto a track or chain · paste an address + LOAD';
    if (f === 'right') return store.rightView === 'params' ? '↑↓ row · ←→ value · Q W E R turn the lit rows' : store.rightView === 'surface' ? 'the module’s own controls · Q W E R still turn its params' : 'TRACK · CLIP · MODULE properties';
    if (f === 'bottom') {
      const v = store.bottomView;
      if (t.instrument?.kind === 'torus' && (v === 'steps' || v === 'tracker')) return '↑↓ lane · ←→ step · ENTER add / select · ⇧ENTER stack · DEL remove';
      if (v === 'tracker') return store.rec ? 'REC: Z row writes · 0 OFF · ⇧↑↓ value · ENTER on FX picks' : '● to write · ↑↓←→ · ⇧↑↓ value · ENTER FX';
      if (v === 'roll') return store.rec ? 'REC: Z row writes at the cursor' : 'click add · drag length · drag note move · ⌥drag copy · right-click menu';
      if (v === 'steps') return 'ENTER toggle · ⇧ENTER velocity · ⌥↑↓ velocity';
      if (v === 'wave') return 'drag the orange edges to trim · drag inside to shift · SLICE → STEPS cuts at the markers';
      if (v === 'deck') return 'pads launch the selected scene · encoders follow the selected track';
      return '←→ module · Q W E R + ↑↓ · drag a title to reorder · ⌥ copies';
    }
    if (L.centre.view === 'timeline') return store.rec ? 'REC: launches in GROOVE write regions · scenes write markers' : 'ENTER place clip · ⇧ENTER place scene · drag move/trim · ⌥drag copy · right-click menu · L loop · ⌘wheel zoom · ⌥wheel height';
    if (L.centre.view === 'tracker') return store.rec ? 'REC: Z row writes · TAB next track · 0 OFF' : 'TAB track · ● to write · ENTER on FX picks';
    if (L.centre.view === 'mix') return '←→ strip · drag faders · drag modules between strips · right-click menu';
    if (L.centre.view === 'record') return store.take ? 'ENTER stop · ENTER twice stops at once · ESC throw the take away' : 'ENTER record · drag the orange edges to trim a take · 1–4 back to the other views';
    return 'ENTER launch / new · drag move · ⌥drag copy · right-click menu · double-click rename · / find';
  });
</script>

<svelte:document onclickcapture={(e) => blockLiveAction(store, e)} onkeydowncapture={(e) => { blockLiveAction(store, e); settingsKey(e); chordKey(e); }} />

{#if midiUi.push}<PushPanel {store} />{/if}
<svelte:window onpagehide={() => store.push.disconnect()} ondragover={(e) => { if (carriesFiles(e)) e.preventDefault(); }} ondrop={windowDrop} oncontextmenu={onContextMenu} ondragstart={(e) => { if (!isText(e.target)) e.preventDefault(); }} onkeydowncapture={menuKey} onkeydown={onKeyDown} onkeyup={onKeyUp} onblur={onBlur} onpointerdown={wake} onpointerdowncapture={dropSelection} onresize={() => (width = window.innerWidth)} />

{#snippet rail(label: string, open: () => void)}
  <button class="rail" onclick={open} aria-label={`Open ${label}`}><span>{label}</span></button>
{/snippet}

{#snippet centrePane()}
  <Pane {store} id="centre" title={CENTRE.find(([v]) => v === L.centre.view)![1]} sub={centreSub}
    views={CENTRE} active={L.centre.view} onview={(v) => store.setLayout((l) => ({ ...l, centre: { view: v as CentreView } }))}>
    {#if visitedTimeline || (centreActive && L.centre.view === 'timeline')}
      <Timeline bind:this={timeline} {store} active={centreActive && L.centre.view === 'timeline'} />
    {/if}
    {#if visitedMix || (centreActive && L.centre.view === 'mix')}
      <Mix bind:this={mixer} {store} active={centreActive && L.centre.view === 'mix'} />
    {/if}
    {#if centreActive && L.centre.view === 'groove'}<Groove {store} />
    {:else if centreActive && L.centre.view === 'record'}<Record {store} />
    {:else if centreActive && L.centre.view === 'tracker'}<Tracker {store} pane="centre" tracks={ALL_TRACKS} />{/if}
  </Pane>
{/snippet}

{#snippet bottomPane()}
  <Pane {store} id="bottom" title={cv.name} color={cv.color} sub={cv.bus ? `effects only · ${cv.effects.length}/2` : clip ? `${clip.name} · ${clipBars} BAR${clipBars !== 1 ? 'S' : ''}` : `slot ${store.scene + 1} empty`}
    views={BOTTOM} active={store.bottomView} auto={L.bottom.view === null}
    onview={(v) => store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, view: v as BottomView } }))}
    onauto={() => store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, view: l.bottom.view === null ? store.bottomView : null } }))}
    maxed={L.bottom.max} onmax={() => store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, max: !l.bottom.max } }))}
    oncollapse={() => store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: false, max: false } }))}>
    {#if keepRoll()}<Roll {store} pane="bottom" />{/if}
    {#if t.instrument?.kind === 'torus' && (store.bottomView === 'steps' || store.bottomView === 'tracker')}
      {#key t.id + ':' + store.scene}<TorusEditor {store} tracker={store.bottomView === 'tracker'} />{/key}
    {:else if store.bottomView === 'steps'}<Steps {store} pane="bottom" />
    {:else if store.bottomView === 'tracker'}<Tracker {store} pane="bottom" tracks={[store.track]} />
    {:else if store.bottomView === 'chain'}<Chain {store} pane="bottom" />
    {:else if store.bottomView === 'deck'}<Deck {store} />
    {:else if store.bottomView === 'wave'}<Wave {store} />
    {:else if store.bottomView === 'surface'}<div class="surf"><SurfaceSlot {store} pri={3} height="calc(100% - 12px)" /></div>{/if}
  </Pane>
{/snippet}

<div class="shell">
  <Header {store} onopen={() => fileInput.click()} onsavefile={(o) => void saveFile(o)} onsaveversion={keepVersion} oncopy={() => void copySong()} onexport={(m) => void exportWav(m)} onprojects={() => (projectsOpen = true)} onexportdialog={showExport} onimport={() => pickSample()} oninfo={() => (infoOpen = true)} />
  <input bind:this={fileInput} type="file" accept=".json,.zip,application/json,application/zip" hidden onchange={openFile} />
  <input bind:this={sampleInput} type="file" accept="audio/*,.wav,.aif,.aiff,.flac,.mp3,.ogg" multiple hidden data-import-sample onchange={(e) => picked(store, e.currentTarget as HTMLInputElement)} />

  <div class="work" class:narrow>
    {#if L.left.open && !L.bottom.max}
      <div class="left">
        <Pane {store} id="left" title="BROWSER" views={[]} active="" onview={() => {}} oncollapse={() => store.setLayout((l) => ({ ...l, left: { open: false } }))}>
          <Browser {store} />
        </Pane>
      </div>
    {:else if !L.bottom.max}
      {@render rail('BROWSER', () => store.setLayout((l) => ({ ...l, left: { open: true } })))}
    {/if}

    <div class="mid">
      <div class="centrehost" hidden={!centreActive} inert={!centreActive}>
        {@render centrePane()}
      </div>
      {#if L.bottom.open && L.bottom.max}
        {@render bottomPane()}
      {:else}
        {#if L.bottom.open}
          <div class="bottom" style:height={`${bottomH}px`}>
            <div class="resize" role="separator" aria-orientation="horizontal" aria-label="Resize editor" onpointerdown={resizeBottom}></div>
            {@render bottomPane()}
          </div>
        {:else}
          <button class="bottomrail" onclick={() => store.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true } }))}>
            ▴ EDITOR · {t.name} · {clip?.name ?? 'empty'} · {store.bottomView.toUpperCase()}
          </button>
        {/if}
      {/if}
    </div>

    {#if L.right.open}
      <div class="right" style:width={rightW ? `${rightW}px` : undefined}>
        <div class="resize-x" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" title="Drag to resize · double-click for the default width" onpointerdown={resizeRight} ondblclick={resetRight}></div>
        <Pane {store} id="right" title={store.rightView === 'agent' || store.rightView === 'ears' || store.rightView === 'brief' || store.rightView === 'bench' || store.rightView === 'samples' ? '' : cv.name} color={store.rightView === 'agent' || store.rightView === 'ears' || store.rightView === 'brief' || store.rightView === 'bench' || store.rightView === 'samples' ? undefined : cv.color} views={RIGHT} active={store.rightView} busy={agentBusy} auto={L.right.view === null}
          onview={(v) => store.setLayout((l) => ({ ...l, right: { ...l.right, view: v as RightView } }))}
          onauto={() => store.setLayout((l) => ({ ...l, right: { ...l.right, view: l.right.view === null ? store.rightView : null } }))}
          oncollapse={() => store.setLayout((l) => ({ ...l, right: { ...l.right, open: false } }))}>
          {#if store.rightView === 'params'}<Params {store} surface={!(L.bottom.open && store.bottomView === 'surface')} />
          {:else if store.rightView === 'inspect'}<Inspect {store} />
          {:else if store.rightView === 'agent'}<Agent {store} />
          {:else if store.rightView === 'ears'}<Ears {store} />
          {:else if store.rightView === 'brief'}<Brief {store} />
          {:else if store.rightView === 'bench'}<Bench {store} />
          {:else if store.rightView === 'samples'}<Samples {store} />
          {:else}<div class="surf"><SurfaceSlot {store} pri={2} height="calc(100% - 12px)" /></div>{/if}
        </Pane>
      </div>
    {:else}
      {@render rail('SIDEBAR', () => store.setLayout((l) => ({ ...l, right: { ...l.right, open: true } })))}
    {/if}
  </div>

  <ModuleWindows {store} />
  <DragLayer {store} />
  <ContextMenu {store} />
  <Status {store} {hint} />

  {#if store.audioError}
    <!-- The engine stopped and gave up restarting: nothing plays (launches queue and wait), so say it where it is seen. -->
    <div class="audio-off mono" role="alert" data-audio-off-banner>
      <span><b>AUDIO IS OFF</b> · nothing plays until it runs again · {store.audioError}</span>
      <button onclick={() => void store.studio.restartAudio()}>RETRY</button>
    </div>
  {:else if store.audioOutput?.id === null}
    <div class="audio-off mono" role="alert" data-no-output-banner>
      <span><b>NO SOUND OUTPUT</b> · the song runs, but there is no device to hear it on · connect one and it plays there</span>
    </div>
  {/if}
  {#if !audioOn && !store.audioRunning && !store.audioError}
    <button class="wake" onclick={wake}>
      <span class="w1">wubl</span>
      <span class="w2">click or press any key to start the sound</span>
      {#if store.status}<span class="w3 mono">{store.status}</span>{/if}
    </button>
  {/if}
  {#if store.finder}<Finder {store} extra={[
    { group: 'FILE', label: 'New project', keys: '⌘⌥N', run: startNew },
    { group: 'FILE', label: 'Projects…', keys: '⌘O', run: () => (projectsOpen = true) },
    { group: 'FILE', label: 'Project info…', keys: '⌘⇧I', run: () => (infoOpen = true) },
    { group: 'FILE', label: 'Save version', keys: '⌘S', run: keepVersion },
    { group: 'FILE', label: 'Import song file (.wubl.zip, .wubl.json)…', run: () => fileInput.click() },
    { group: 'FILE', label: 'Export song file (.wubl)', keys: '⌘⇧S', run: saveFile },
    { group: 'FILE', label: 'Export song file with agent conversations (.wubl.zip)', run: () => saveFile({ conversations: true }) },
    { group: 'FILE', label: 'Copy song to clipboard', run: () => void copySong() },
    { group: 'FILE', label: 'Export… (mix or stems)', keys: '⌘E', live: !exportJobs.active, run: showExport },
    { group: 'FILE', label: 'Import sample…', keys: '⌘I', run: () => pickSample() },
    { group: 'FILE', label: store.take ? 'Stop the take' : 'Record…', keys: '5', run: () => { if (store.take) void store.stopTake(); else store.openRecord(); } },
    { group: 'FILE', label: 'Bounce to a clip…', keys: '⌘B', live: true, run: () => store.openBounce() },
    { group: 'FILE', label: store.armed === store.track ? `Disarm ${t.name}` : `Arm ${t.name} for recording`, keys: '⇧R', live: true, run: () => store.toggleArm() },
    { group: 'FILE', label: 'Export song as WAV', live: true, run: () => void exportWav('song') },
    { group: 'FILE', label: 'Export selected scene', live: true, run: () => void exportWav('scene') },
    { group: 'FILE', label: 'Discover modules, presets and songs…', keys: '⌘⇧D', run: toggleDiscover },
    { group: 'FILE', label: 'Your profile (or paste an npub there)', keys: '⌘⇧Y', run: toggleOwnProfile },
    { group: 'FILE', label: 'Feed: what the people you follow published', keys: '⌘⇧F', run: toggleFeed },
    { group: 'FILE', label: 'Open link… (an unlisted song)', run: () => openLink.show() },
    { group: 'FILE', label: 'Publish… (review what isn’t out yet)', keys: '⌘⇧P', run: () => publishing.openPublish() },
    { group: 'FILE', label: 'Publish queue (signing, uploading, sending)', keys: '⌘⇧U', run: () => publishing.toggleQueue() },
    { group: 'SETTINGS', label: 'Settings…', keys: '⌘,', run: () => openSettings() },
    ...settings.registry.all().filter((x) => settings.available(x.id)).map((x) => ({ group: 'SETTINGS', label: `${x.section.title} › ${x.def.label}`, run: () => openSettings(x.id) })),
    ...(store.hello(store.selectedDevice)?.surface ? [{ group: 'MODULE', label: `Open ${store.hello(store.selectedDevice)!.name} in a window`, run: () => store.openWindow(store.selectedDevice!.id) }] : []),
  ]} />{/if}
  {#if infoOpen}<ProjectInfoCard {store} onclose={() => (infoOpen = false)} onprojects={() => { infoOpen = false; projectsOpen = true; }} />{/if}
  {#if projectsOpen}<Projects {store} onclose={() => (projectsOpen = false)} onopenfile={() => fileInput.click()} />{/if}
  {#if exportJobs.open}<Export {store} />{/if}
  {#if store.bounceDialog}<Bounce {store} />{/if}
  {#if store.help}<Help onclose={() => (store.help = false)} {store} />{/if}
  {#if settingsRev.open}<Settings {store} />{/if}
  {#if discoverUi.open}{#await import('./Discover.svelte') then D}<D.default {store} />{/await}{/if}
  {#if profileUi.open}{#await import('./Profile.svelte') then P}<P.default {store} />{/await}{/if}
  {#if feedUi.open}{#await import('./Feed.svelte') then F}<F.default {store} />{/await}{/if}
  {#if publishing.publishOpen}{#await import('./Publish.svelte') then P}<P.default {store} />{/await}{/if}
  {#if openLink.open}{#await import('./OpenLink.svelte') then O}<O.default {store} />{/await}{/if}
  {#if publishing.progressJobId}{#await import('./PublishProgress.svelte') then P}<P.default />{/await}{/if}
  {#if publishing.batch || publishing.review || publishing.queue.jobs.some((j) => j.stage === 'signing')}{#await import('./SignerPrompt.svelte') then P}<P.default />{/await}{/if}
</div>

<style>
  .shell { height: 100%; display: flex; flex-direction: column; }
  .work { flex: 1; min-height: 0; display: flex; }
  .left { width: 172px; flex-shrink: 0; display: flex; border-right: 1px solid var(--line); }
  .right { width: 300px; flex-shrink: 0; display: flex; border-left: 1px solid var(--line); position: relative; }
  .resize-x { position: absolute; top: 0; bottom: 0; left: -3px; width: 6px; cursor: ew-resize; z-index: 3; }
  .resize-x:hover { background: color-mix(in srgb, var(--orange) 40%, transparent); }
  .narrow .left { width: 150px; }
  .narrow .right { width: 252px; }
  .left > :global(.pane), .right > :global(.pane) { flex: 1; }
  .mid { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .mid > :global(.pane), .centrehost > :global(.pane) { flex: 1; }
  .centrehost { display: contents; }
  .centrehost[hidden] { display: none; }
  /* Reuse the laid-out editor subtree on quick switches. The hidden,
     inert root has no footprint, hit targets or paintable descendants. */
  @supports (content-visibility: hidden) {
    .centrehost :global(.mix[hidden]), .centrehost :global(.tlwrap[hidden]), .mid :global(.rollhost[hidden]) {
      display: flex; position: absolute; inset: 0; width: 0; height: 0;
      contain: strict; content-visibility: hidden; overflow: clip;
      visibility: hidden; pointer-events: none;
    }
  }
  .bottom { flex-shrink: 0; display: flex; flex-direction: column; position: relative; border-top: 1px solid var(--line2); }
  .bottom > :global(.pane) { flex: 1; }
  .resize { position: absolute; left: 0; right: 0; top: -3px; height: 6px; cursor: ns-resize; z-index: 3; }
  .bottomrail { height: 22px; flex-shrink: 0; border: 0; border-top: 1px solid var(--line2); background: var(--panel); color: var(--muted); font: 700 10px var(--mono); text-align: left; padding: 0 10px; letter-spacing: 0.06em; }
  .rail { width: 22px; flex-shrink: 0; border: 0; border-right: 1px solid var(--line); border-left: 1px solid var(--line); background: var(--panel); color: var(--muted); padding: 8px 0 0; display: flex; justify-content: center; align-items: flex-start; }
  .rail span { writing-mode: vertical-rl; font: 700 9px var(--mono); letter-spacing: 0.16em; }
  .rail:hover { color: var(--text); }
  .surf { flex: 1; display: flex; flex-direction: column; padding-bottom: 6px; }
  .wake { position: fixed; inset: 0; z-index: 50; border: 0; background: rgba(10, 10, 12, 0.92); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; }
  .w1 { font-size: 120px; font-weight: 700; letter-spacing: -0.06em; color: var(--orange); line-height: 1; }
  .w2 { font-size: 18px; color: var(--soft); }
  .w3 { font-size: 12px; color: var(--muted); }
  .audio-off { position: fixed; top: 64px; left: 50%; transform: translateX(-50%); z-index: 50; display: flex; align-items: center; gap: 14px; padding: 8px 10px 8px 14px; background: var(--panel); border: 1px solid var(--yellow, #e8c547); color: var(--text); font-size: 11px; max-width: min(900px, 90vw); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.5); }
  .audio-off span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .audio-off b { color: var(--yellow, #e8c547); }
  .audio-off button { flex-shrink: 0; padding: 4px 12px; background: var(--yellow, #e8c547); color: #000; font-weight: 700; border: 0; cursor: pointer; }
</style>
