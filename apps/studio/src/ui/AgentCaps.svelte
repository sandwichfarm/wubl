<script lang="ts">
  import { CAP_LABEL, CAPS, type Caps } from '../agent/capabilities.ts';

  /** `full` shows NO as struck through (forms, lists); otherwise only yes and unknown (and sound) show. */
  let { caps, full = false }: { caps: Caps; full?: boolean } = $props();
  const shown = $derived(CAPS.filter((k) => full || caps[k] !== 'no'));
</script>

<span class="caps" data-caps>
  {#each shown as k (k)}
    {@const v = caps[k]}
    <span class="cap" data-cap={k} data-cap-value={v}
      class:y={v === 'yes' && k !== 'music' && k !== 'speaks'} class:mu={v === 'yes' && k === 'music'} class:s={v === 'yes' && k === 'speaks'}
      class:n={v === 'no'} class:q={v === 'unknown'}
      title="{CAP_LABEL[k]}: {v}">{CAP_LABEL[k]}</span>
  {/each}
</span>

<style>
  .caps { display: inline-flex; flex-wrap: wrap; gap: 3px; }
  .cap { font: 700 8px var(--mono); letter-spacing: 0.07em; padding: 1px 4px; border-radius: 2px; border: 1px solid var(--line2); color: var(--muted); }
  .cap.y { color: var(--green); border-color: color-mix(in srgb, var(--green) 50%, transparent); }
  .cap.n { color: #55555f; text-decoration: line-through; }
  .cap.q { color: var(--yellow); border-color: color-mix(in srgb, var(--yellow) 45%, transparent); }
  .cap.s { color: #000; background: var(--blue); border-color: var(--blue); }
  .cap.mu { color: #000; background: var(--orange); border-color: var(--orange); }
</style>
