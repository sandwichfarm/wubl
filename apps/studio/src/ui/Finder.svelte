<script lang="ts" module>
  export type { Command } from './finder.ts';
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { BUNDLED_DEVICES } from '../generated/devices.ts';
  import { BUILTIN_PRESETS, type BottomView, type CentreView, type RightView, type Store } from '../state.svelte.ts';
  import { historyUi } from './history-ui.svelte.ts';
  import { openPush, setMidiLearn } from './midi-ui.svelte.ts';
  import { agentPanel } from '../agent/state.svelte.ts';
  import { modelOf } from '../agent/connections.ts';
  import { keyed, songCommands, type Command } from './finder.ts';
  import { liveControl } from './live-control.ts';

  let { store, extra }: { store: Store; extra: Command[] } = $props();

  let q = $state('');
  let cur = $state(0);
  let input: HTMLInputElement | undefined = $state();
  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });
  $effect(() => { input?.focus(); });

  /** The AGENT view's: conversations, connections (one per connection: use it), and locking the keys. */
  function agentCommands(): Command[] {
    const a = agentPanel(store);
    const show = (v: 'chat' | 'list' | 'connections') => { a.view = v; store.setLayout((l) => ({ ...l, right: { open: true, view: 'agent' } })); store.focus = 'right'; };
    return [
      { group: 'AGENT', label: 'Agent: new conversation', run: () => { a.newConversation(); show('chat'); } },
      { group: 'AGENT', label: 'Agent: conversations', run: () => { void a.refresh(); show('list'); } },
      { group: 'AGENT', label: 'Agent: connections', run: () => show('connections') },
      ...a.connections.map((c, i) => ({ group: 'AGENT', label: `Agent: use connection ${c.name} (${modelOf(c)})`, keys: i < 9 ? `⌥${i + 1}` : undefined, run: () => { a.use(c.id); show('chat'); } })),
      ...(a.vaultState === 'unlocked' && a.vaultMode !== 'keystore' ? [{ group: 'AGENT', label: 'Agent: lock keys', run: () => a.lock() }] : []),
    ];
  }

  function all(): Command[] {
    const s = store;
    const centre = (v: CentreView, label: string, keys: string): Command => ({ group: 'VIEW', label, keys, run: () => { s.setLayout((l) => ({ ...l, centre: { view: v }, bottom: { ...l.bottom, max: false } })); s.focus = 'centre'; } });
    const bottom = (v: BottomView): Command => ({ group: 'EDITOR', label: `Editor: ${v.toUpperCase()}`, run: () => { s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: v } })); s.focus = 'bottom'; } });
    const right = (v: RightView): Command => ({ group: 'SIDEBAR', label: `Sidebar: ${v.toUpperCase()}`, run: () => { s.setLayout((l) => ({ ...l, right: { open: true, view: v } })); s.focus = 'right'; } });
    return [
      centre('groove', 'Groove', '1'), centre('timeline', 'Timeline', '2'), centre('mix', 'Mix', '3'), centre('tracker', 'Scene tracker', '4'), { group: 'VIEW', label: 'Record', keys: '5', run: () => s.openRecord() },
      ...BUILTIN_PRESETS.map((p, i) => ({ group: 'LAYOUT', label: `Layout ${p}`, keys: `⇧${i + 1}`, run: () => s.usePreset(p) })),
      ...Object.keys(s.userPresets).map((p) => ({ group: 'LAYOUT', label: `Layout ${p}`, run: () => s.usePreset(p) })),
      ...(['wave', 'roll', 'steps', 'tracker', 'chain', 'surface', 'deck'] as const).map(bottom),
      { group: 'EDITOR', label: 'Editor: AUTO', run: () => s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, view: null } })) },
      { group: 'EDITOR', label: 'Maximise editor', run: () => s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: true, max: !l.bottom.max } })) },
      ...(['params', 'inspect', 'surface', 'agent', 'ears', 'brief', 'bench', 'samples'] as const).map(right),
      ...agentCommands(),
      { group: 'PANE', label: 'Toggle browser', run: () => s.setLayout((l) => ({ ...l, left: { open: !l.left.open } })) },
      { group: 'PANE', label: 'Toggle sidebar', run: () => s.setLayout((l) => ({ ...l, right: { ...l.right, open: !l.right.open } })) },
      { group: 'PANE', label: 'Toggle editor', run: () => s.setLayout((l) => ({ ...l, bottom: { ...l.bottom, open: !l.bottom.open } })) },
      { group: 'TRANSPORT', label: s.playing ? 'Stop' : 'Play', keys: 'SPACE', live: true, run: () => s.togglePlay() },
      { group: 'TRANSPORT', label: s.rec ? 'Record off' : 'Record on', live: true, run: () => s.setRecording(!s.rec) },
      { group: 'TRANSPORT', label: s.metronome ? 'Metronome off' : 'Metronome on', run: () => s.setMetronome(!s.metronome) },
      { group: 'TRANSPORT', label: 'Tap tempo', run: () => s.tap() },
      { group: 'MIDI', label: 'MIDI learn: map a controller', run: () => setMidiLearn(true) },
      { group: 'MIDI', label: 'Ableton Push 1 / 2 / 3: connect or play virtually', run: openPush },
      { group: 'TRANSPORT', label: 'Stop all clips', live: true, run: () => s.stopAll() },
      { group: 'TIMELINE', label: 'Back to timeline (every track)', live: true, run: () => s.backToTimeline() },
      { group: 'TIMELINE', label: 'Bring the song in under GROOVE (groove only)', live: true, run: () => s.joinSong() },
      { group: 'TIMELINE', label: s.arrangement.loop.on ? 'Loop off' : 'Loop on', keys: 'L', run: () => s.toggleLoop() },
      { group: 'TIMELINE', label: 'Place selected scene at the position', keys: '⇧ENTER', run: () => { if (!s.placeScene(s.scene, s.cue)) s.flash('that scene is empty'); } },
      { group: 'TIMELINE', label: 'Place selected clip at the position', keys: 'ENTER', run: () => { if (!s.placeClip(s.track, s.scene, s.cue)) s.flash('that slot is empty'); } },
      { group: 'TIMELINE', label: 'Duplicate region', keys: '⌘D', run: () => s.duplicateRegion() },
      { group: 'TIMELINE', label: 'Delete region', run: () => s.deleteRegion() },
      { group: 'TIMELINE', label: 'Go to song start', keys: 'HOME', run: () => s.seek(0) },
      { group: 'EDIT', label: 'Undo', keys: '⌘Z', run: () => s.undo() },
      { group: 'EDIT', label: 'Redo', keys: '⌘⇧Z', run: () => s.redo() },
      { group: 'EDIT', label: 'History', keys: '⌘⇧H', run: () => (historyUi.open = true) },
      { group: 'EDIT', label: 'Copy clip', keys: '⌘C', run: () => s.copyClip() },
      { group: 'EDIT', label: 'Paste clip', keys: '⌘V', run: () => s.pasteClip() },
      { group: 'EDIT', label: 'Duplicate clip', keys: '⌘D', run: () => s.duplicateClip() },
      { group: 'EDIT', label: 'Duplicate scene', run: () => s.duplicateScene(s.scene) },
      { group: 'EDIT', label: 'Insert empty scene below', run: () => s.insertScene(s.scene) },
      { group: 'EDIT', label: 'Duplicate track', run: () => s.duplicateTrack(s.track) },
      { group: 'EDIT', label: 'Duplicate selected module', run: () => s.duplicateModule(s.track, s.deviceSlot) },
      { group: 'TIMELINE', label: 'Split region at the playhead', run: () => s.splitRegion() },
      { group: 'EDIT', label: 'Quantise clip', run: () => s.quantise() },
      { group: 'EDIT', label: 'Legato clip', run: () => s.legato() },
      ...BUNDLED_DEVICES.map((d) => ({ group: 'MODULE', label: `Add ${d.title.replace('fx-', '')} (${d.role})`, run: () => s.addDevice(d.id) })),
      ...s.loaded.map((m) => ({ group: 'MODULE', label: `Add ${m.title} (${m.role})`, run: () => s.addLoaded(m) })),
      ...songCommands(s),
      { group: 'HELP', label: 'Keyboard', keys: '?', run: () => (s.help = true) },
      ...extra,
    ];
  }

  function score(label: string, query: string): number {
    const l = label.toLowerCase();
    const qq = query.toLowerCase().trim();
    if (!qq) return 1;
    if (l.includes(qq)) return 100 - l.indexOf(qq);
    let i = 0;
    for (const ch of l) if (ch === qq[i]) i++;
    return i === qq.length ? 10 : 0;
  }
  const list = $derived(keyed(all()).map((x) => ({ ...x, s: score(`${x.c.group} ${x.c.label}`, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 14));
  $effect(() => { void q; cur = 0; });

  function run(c: Command | undefined) {
    if (c?.live && store.renderBlocks()) return;
    store.finder = false;
    c?.run();
  }

  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') store.finder = false;
    else if (e.key === 'Enter' && e.target === input) run(list[cur]?.c);
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = Math.max(1, list.length);
      cur = (cur + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      if (e.target !== input) document.getElementById(`finder-option-${cur}`)?.focus();
    }
  }
</script>

<div class="scrim" role="presentation" onclick={() => (store.finder = false)}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Find" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={onkey}>
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:this={input} autofocus placeholder="find a command, module, track, clip, view…" bind:value={q} aria-label="Find"
      aria-controls="finder-list" aria-autocomplete="list" aria-activedescendant={list[cur] ? `finder-option-${cur}` : undefined} />
    <div class="list" role="listbox" id="finder-list">
      {#each list as { c, key }, i (key)}
        <button role="option" id="finder-option-{i}" aria-selected={cur === i} class:on={cur === i} {...liveControl(store, undefined, !!c.live)}
          onpointerenter={() => (cur = i)} onfocus={() => (cur = i)} onclick={() => run(c)}>
          <span class="g">{c.group}</span><span class="l">{c.label}</span>{#if c.keys}<span class="k">{c.keys}</span>{/if}
        </button>
      {:else}
        <span class="none">nothing matches</span>
      {/each}
    </div>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 80; background: rgba(5, 5, 7, 0.55); display: flex; justify-content: center; align-items: flex-start; padding-top: 90px; }
  .box { width: 520px; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 18px 48px rgba(0, 0, 0, 0.6); display: flex; flex-direction: column; font-family: var(--mono); }
  input { height: 36px; border: 0; border-bottom: 1px solid var(--line2); background: transparent; color: var(--text); font: 13px var(--mono); padding: 0 12px; outline: none; }
  .list { display: flex; flex-direction: column; padding: 4px; max-height: 420px; overflow: auto; }
  button { display: grid; grid-template-columns: 78px 1fr auto; gap: 10px; align-items: center; height: 26px; padding: 0 8px; border: 0; border-radius: 2px; background: transparent; text-align: left; font: 12px var(--mono); }
  button.on { background: var(--line2); }
  .g { font-size: 9px; letter-spacing: 0.12em; color: var(--muted); }
  .k { font-size: 10px; color: var(--orange); }
  .none { padding: 10px; color: var(--muted); font-size: 12px; }
</style>
