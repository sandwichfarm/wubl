<script lang="ts">
  import { GLYPH, type ItemState } from '../nostr/states.ts';

  let { state, progress, size = 14, label = false }: {
    state: ItemState;
    /** 0..1; fills the SENDING pie. */
    progress?: number;
    size?: number;
    /** Show the state name beside the glyph. */
    label?: boolean;
  } = $props();

  const g = $derived(GLYPH[state]);
  const pct = $derived(Math.round(Math.max(0, Math.min(1, progress ?? 0.6)) * 100));
  const style = $derived.by(() => {
    const c = g.colour;
    switch (g.shape) {
      case 'square': return 'border-radius:2px;background:#4A4A55';
      case 'ring': return `border:2px solid ${c}`;
      case 'dashed-ring': return `border:2px dashed ${c}`;
      case 'badge': return state === 'from-others'
        ? `border-radius:3px;background:#1A2440;color:${c}`
        : `border-radius:3px;background:${c};color:var(--ground)`;
      case 'pie': return `background:conic-gradient(${c} 0 ${pct}%,#1A2440 ${pct}% 100%)`;
      case 'dot': return `background:${c}`;
      case 'ringed-dot': return `border:${Math.max(2, Math.round(size / 5))}px solid var(--green);background:${c}`;
      case 'half': return `background:linear-gradient(90deg,${c} 50%,#3A3210 50%)`;
    }
  });
  const title = $derived(state === 'sending' && progress !== undefined ? `${g.label} ${pct}% · ${g.means}` : `${g.label} · ${g.means}`);
</script>

<span class="sg" data-nostr-state={state} title={title} aria-label={g.label} role="img">
  <span class="gl" style="{style};width:{size}px;height:{size}px;font-size:{Math.round(size * 0.64)}px">{g.mark}</span>
  {#if label}<span class="lbl" style="color:{g.colour}">{g.label}</span>{/if}
</span>

<style>
  .sg { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; vertical-align: middle; }
  .gl {
    display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
    border-radius: 50%; flex-shrink: 0; font: 800 9px var(--mono); line-height: 1;
  }
  .lbl { font: 800 10px var(--mono); letter-spacing: .04em; white-space: nowrap; }
</style>
