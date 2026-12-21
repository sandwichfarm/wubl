<script lang="ts">
  let { level, color = '#1FD18A' }: { level: number; color?: string } = $props();
  // -60 dB .. 0 dB → 0..100 %
  const pct = $derived(level <= 0 ? 0 : Math.min(100, Math.max(0, ((20 * Math.log10(level) + 60) / 60) * 100)));
</script>

<div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(pct)} aria-label="level">
  <div class="fill" style:transform={`translateY(${100 - pct}%)`} style:background={level >= 0.99 ? '#FF3DA8' : color}></div>
</div>

<style>
  .meter { width: 8px; flex-shrink: 0; background: #1C1C22; border-radius: 3px; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden; }
  .fill { height: 100%; border-radius: 3px; }
</style>
