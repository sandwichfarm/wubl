<script lang="ts">
  /** A static thumbnail or a larger inspector. Only the playhead moves during playback. */
  import { noteName } from '../music/theory.ts';
  import { grid } from './discover-preview.ts';
  import type { Preview } from '../nostr/preview-reader.ts';

  let { data, color, large = false, position }: {
    data: Preview; color: string; large?: boolean; position?: number;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0), height = $state(0);
  const gutter = $derived(large && data.kind === 'notes' ? 32 : 0);

  $effect(() => {
    const w = width, h = height;
    if (!canvas || w <= gutter || !h) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d');
    if (!g) return;
    g.scale(dpr, dpr);
    g.font = '9px "JetBrains Mono", monospace';
    g.textBaseline = 'middle';
    if (data.kind === 'notes') {
      // Preserve pitch distances even when there are gaps, and centre short motifs on the roll.
      let low = 127, high = 0;
      for (const n of data.notes) { low = Math.min(low, n.pitch); high = Math.max(high, n.pitch); }
      if (!data.notes.length) return;
      const span = Math.max(large ? 12 : 7, high - low + 3);
      high += Math.floor((span - (high - low + 1)) / 2);
      const step = h / span, scale = (w - gutter) / data.lengthTicks;
      if (large) {
        for (let i = 0; i < span; i++) {
          const pitch = high - i;
          if ([1, 3, 6, 8, 10].includes(pitch % 12)) {
            g.fillStyle = '#17171d';
            g.fillRect(gutter, i * step, w, step);
          }
          if (pitch >= 0 && pitch < 128 && pitch % 12 === 0 && step * 12 >= 12) {
            g.fillStyle = '#9a9aa6';
            g.fillText(noteName(pitch), 6, (i + 0.5) * step);
            g.fillStyle = '#292932';
            g.fillRect(gutter, (i + 1) * step, w, 1);
          }
        }
      }
      const { beat, bar } = grid(data);
      let every = large ? beat / 2 : beat;
      while (every * scale < 10) every *= 2;
      for (let tick = 0; tick < data.lengthTicks; tick += every) {
        g.fillStyle = tick % bar === 0 ? '#34343e' : '#21212a';
        g.fillRect(gutter + tick * scale, 0, 1, h);
      }
      g.fillStyle = color;
      const thickness = Math.max(large ? 2 : 1.5, step - (large ? 1 : 0.5));
      for (const n of data.notes) {
        g.globalAlpha = 0.5 + n.vel * 0.5;
        g.fillRect(gutter + n.tick * scale, (high - n.pitch + 0.5) * step - thickness / 2,
          Math.max(large ? 2 : 1.5, n.dur * scale - 0.75), thickness);
      }
    } else if (data.kind === 'audio' && data.peaks) {
      const mid = h / 2;
      if (large) {
        g.fillStyle = '#22222a';
        for (let i = 1; i < 8; i++) g.fillRect(i * w / 8, 0, 1, h);
      }
      g.fillStyle = '#36363e';
      g.fillRect(0, mid, w, 1);
      g.fillStyle = color;
      const step = w / data.peaks.length;
      for (const [i, peak] of data.peaks.entries()) {
        const half = (mid - 1) * peak / 255;
        g.fillRect(i * step, mid - half, step >= 1.75 ? step - 0.6 : step + 0.15, half * 2);
      }
    } else if (data.kind === 'song' && data.activity) {
      const { rows, kind } = data.activity;
      const dy = Math.min(large ? 14 : 6, h / rows.length), top = (h - rows.length * dy) / 2;
      for (const [i, lane] of rows.entries()) {
        const dx = w / lane.length;
        for (const [col, used] of lane.entries()) {
          g.fillStyle = used ? TRACK[i % TRACK.length]! : '#1c1c23';
          const gap = kind === 'scenes' || !lane[col + 1] ? 1.5 : 0;
          g.fillRect(dx * col, top + i * dy, Math.max(1, dx - gap), Math.max(1, dy - (large ? 2 : 0.75)));
        }
      }
    }
  });

  const TRACK = ['#ff6b1a', '#548bff', '#1fd18a', '#b57bff', '#ffd21f', '#42d4ec', '#ff52ac', '#ededf0'];
</script>

<span class="chart" class:large bind:clientWidth={width} bind:clientHeight={height} aria-hidden="true">
  <canvas bind:this={canvas}></canvas>
  {#if position !== undefined}
    <span class="cursor" style:left={gutter + 'px'}>
      <span class="bar" style:transform={`translateX(${position * 100}%)`}></span>
    </span>
  {/if}
</span>

<style>
  .chart { display: block; position: relative; overflow: hidden; width: 100%; height: 100%; }
  canvas { display: block; width: 100%; height: 100%; }
  .cursor, .bar { position: absolute; inset: 0; pointer-events: none; }
  .bar { border-left: 1.5px solid white; }
  .bar::before { content: ''; display: block; margin-left: -4px; width: 7px; height: 4px; background: white; }
  .large .bar { border-left-width: 2px; }
</style>
