<script lang="ts">
  /** PROJECT INFO (⌘⇧I): the open project's info as a card under the header. */
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { setInfo } from '../library.ts';
  import { songFacts } from '../project-info.ts';
  import InfoEditor from './InfoEditor.svelte';

  let { store, onclose, onprojects }: { store: Store; onclose: () => void; onprojects: () => void } = $props();
  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });

  const p = $derived(store.project);
  const facts = $derived(songFacts(p));
  function onkey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); onclose(); }
  }
</script>

<div class="scrim" role="presentation" onpointerdown={onclose}></div>
<div class="card" role="dialog" aria-label="Project info" tabindex="-1" onkeydown={onkey} data-project-info>
  <div class="top"><span class="lbl">PROJECT INFO</span><span class="lbl">⌘⇧I · ESC</span></div>
  <InfoEditor title={p.name} authors={p.meta?.authors ?? []} tags={p.meta?.tags ?? []} about={p.meta?.about ?? ''} {facts} created={p.meta?.created} meta={p.meta ?? null}
    onchange={(f) => { try { setInfo(store, f); } catch (e) { store.flash(e instanceof Error ? e.message : String(e)); } }} />
  <div class="foot">
    <span class="note">changes save as you leave a field · one undo step each</span>
    <button onclick={onprojects}>ALL PROJECTS ⌘O</button>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; }
  .card { position: fixed; z-index: 41; right: 60px; top: 38px; width: 440px; max-height: calc(100vh - 60px); overflow: auto; background: var(--card); border: 1px solid var(--line2); border-radius: 4px; box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); padding: 12px 16px 14px; outline: none; }
  .top { display: flex; justify-content: space-between; padding-bottom: 6px; }
  .lbl { font: 700 9px var(--mono); letter-spacing: 0.12em; color: var(--muted); }
  .foot { display: flex; gap: 8px; align-items: center; padding-top: 12px; }
  .note { flex: 1; font: 10px var(--mono); color: var(--muted); }
  button { background: transparent; border: 1px solid var(--line2); color: var(--text); font: 700 10px var(--mono); padding: 5px 8px; }
</style>
