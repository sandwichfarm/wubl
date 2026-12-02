<script lang="ts">
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import { KEYMAP } from './keys.ts';
  let { onclose, store }: { onclose: () => void; store: Store } = $props();
  $effect(() => { untrack(() => store.overlay++); return () => untrack(() => store.overlay--); });
  const groups = [...new Set(KEYMAP.map((k) => k.group))];
</script>

<div class="scrim" role="presentation" onclick={onclose}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Keyboard" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
    <div class="top"><b>KEYBOARD</b><span>every action has a key; the mouse works everywhere</span><button onclick={onclose}>ESC</button></div>
    <div class="cols">
      {#each groups as g (g)}
        <div class="grp">
          <span class="label">{g}</span>
          {#each KEYMAP.filter((k) => k.group === g) as k (k.keys)}
            <div class="row"><span class="k">{k.keys}</span><span>{k.does}</span></div>
          {/each}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: rgba(5, 5, 7, 0.7); z-index: 60; display: flex; align-items: center; justify-content: center; }
  .box { width: min(980px, 94vw); max-height: 86vh; overflow: auto; background: var(--panel); border: 1px solid var(--line2); border-radius: 4px; display: flex; flex-direction: column; font-family: var(--mono); }
  .top { height: 30px; display: flex; align-items: center; gap: 12px; padding: 0 10px; border-bottom: 1px solid var(--line); font-size: 11px; }
  .top span { color: var(--muted); font-size: 10px; }
  .top button { margin-left: auto; border: 1px solid var(--line2); background: var(--card); border-radius: 3px; padding: 2px 8px; font: 700 10px var(--mono); }
  .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; padding: 10px; }
  .grp { display: flex; flex-direction: column; gap: 1px; }
  .grp .label { padding: 2px 0 4px; }
  .row { display: grid; grid-template-columns: 170px 1fr; gap: 10px; padding: 3px 6px; background: var(--cell); font-size: 11px; }
  .k { font-weight: 800; color: var(--orange); }
</style>
