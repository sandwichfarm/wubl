<script lang="ts">
  import { KEYMAP } from './keys.ts';
  let { onclose }: { onclose: () => void } = $props();
</script>

<div class="scrim" role="presentation" onclick={onclose}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Keyboard" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
    <h2>Keyboard first</h2>
    <p>Every action has a key. The mouse works everywhere, but you never need it.</p>
    <div class="rows">
      {#each KEYMAP as k (k.keys)}
        <div class="row"><span class="k mono">{k.keys}</span><span>{k.does}</span></div>
      {/each}
    </div>
    <button onclick={onclose}>ESC close</button>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: rgba(5, 5, 7, 0.7); z-index: 60; display: flex; align-items: center; justify-content: center; }
  .box { width: 560px; max-height: 86vh; overflow: auto; background: var(--panel); border: 1px solid var(--line2); border-radius: 16px; padding: 22px; display: flex; flex-direction: column; gap: 12px; }
  h2 { margin: 0; font-size: 28px; letter-spacing: -0.04em; }
  p { margin: 0; color: var(--soft); font-size: 14px; }
  .rows { display: flex; flex-direction: column; gap: 4px; }
  .row { display: flex; gap: 12px; padding: 7px 10px; background: var(--cell); border-radius: 8px; font-size: 13px; }
  .k { min-width: 190px; font-size: 12px; font-weight: 800; color: var(--orange); }
  button { align-self: flex-end; border: 1px solid var(--line2); background: #17171C; border-radius: 6px; padding: 6px 10px; font-family: var(--mono); font-size: 11px; }
</style>
