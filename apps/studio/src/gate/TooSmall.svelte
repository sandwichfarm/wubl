<script lang="ts">
  import { onDestroy } from 'svelte';
  import { fits, handheld, MIN_H, MIN_W } from '../viewport.ts';
  import type { Scene } from './scene.ts';

  /**
   * Shown instead of the studio while the viewport is under the minimum (and over it, if it shrinks later).
   * A joke, the numbers, and something to play with so wubl is remembered: a rippling field of bars that
   * follows the tilt of a phone or the mouse, bursts when shaken, and plays a note where it's tapped.
   */
  let w = $state(window.innerWidth);
  let h = $state(window.innerHeight);
  const small = $derived(!fits(w, h));
  const phone = handheld();
  const word = phone ? 'screen' : 'viewport';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  let canvas: HTMLCanvasElement | undefined = $state();
  let scene: Scene | null = null;
  let noGl = $state(false);
  // iOS asks before it shares the motion sensors, and only from a tap.
  type Perm = { requestPermission?: () => Promise<'granted' | 'denied'> };
  const askMotion = typeof (window.DeviceOrientationEvent as unknown as Perm | undefined)?.requestPermission === 'function';
  let motion = $state<'ask' | 'on' | 'no'>(askMotion ? 'ask' : 'on');

  async function enableMotion() {
    try {
      const a = await (window.DeviceOrientationEvent as unknown as Perm).requestPermission!();
      const b = await ((window.DeviceMotionEvent as unknown as Perm | undefined)?.requestPermission?.() ?? Promise.resolve('granted'));
      motion = a === 'granted' && b === 'granted' ? 'on' : 'no';
    } catch { motion = 'no'; }
  }

  // The scene runs only while the gate shows; three.js loads the first time it's needed.
  $effect(() => {
    if (!small || !canvas || scene || noGl) return;
    const c = canvas;
    let cancelled = false;
    import('./scene.ts').then(({ startScene }) => {
      if (cancelled) return;
      try {
        scene = startScene(c, { reducedMotion: reduced });
        (window as unknown as { __gate: unknown }).__gate = scene;
      } catch { noGl = true; }
    }).catch(() => { noGl = true; });
    return () => { cancelled = true; };
  });
  $effect(() => {
    if (small || !scene) return;
    scene.stop();
    scene = null;
  });
  onDestroy(() => scene?.stop());

  // While it shows, the studio underneath (if it started) hears no keys.
  function swallow(e: KeyboardEvent) { if (small) e.stopImmediatePropagation(); }
  const pct = (v: number, min: number) => Math.min(100, (v / min) * 100);
</script>

<svelte:window onresize={() => { w = window.innerWidth; h = window.innerHeight; }} onkeydowncapture={swallow} onkeyupcapture={swallow} />

{#if small}
  <div class="gate" class:phone data-too-small role="dialog" aria-modal="true" aria-labelledby="gate-title">
    <canvas bind:this={canvas} class:off={noGl} aria-hidden="true"></canvas>
    <div class="glow" aria-hidden="true"></div>
    <section class="card">
      <div class="mark">
        <svg viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="10" fill="#FF6B1A" /><path d="M8 17 Q11 10 14 17 T20 17 T26 17" fill="none" stroke="#0A0A0C" stroke-width="3" stroke-linecap="round" /></svg>
        <span>wubl</span>
      </div>
      <h1 id="gate-title">wubl has outgrown this {word}.</h1>
      {#if phone}
        <p>It's a whole studio: eight tracks, eight scenes and a rack of synths. Come back on a bigger screen, or come back later, when we've worked out how to fold all that into your pocket.</p>
      {:else}
        <p>Eight tracks, eight scenes and a rack of synths need at least <b>{MIN_W} × {MIN_H}</b>. Make the window bigger, or come back later, when we've worked out how to squeeze it all in here.</p>
        <div class="meter" aria-label="Viewport size">
          <div class="row" class:ok={w >= MIN_W}><span>WIDTH</span><i><em style:width="{pct(w, MIN_W)}%"></em></i><b data-gate-w>{w} / {MIN_W}</b></div>
          <div class="row" class:ok={h >= MIN_H}><span>HEIGHT</span><i><em style:width="{pct(h, MIN_H)}%"></em></i><b data-gate-h>{h} / {MIN_H}</b></div>
        </div>
      {/if}
      <p class="hint">
        {#if noGl}Meanwhile, bookmark <b>wubl.one/app</b>.
        {:else if phone}Meanwhile: tilt it, shake it, tap the bars.
          {#if motion === 'ask'}<button class="motion" onclick={enableMotion}>LET IT FEEL THE TILT</button>{/if}
        {:else}Meanwhile: move the mouse, click the bars.{/if}
      </p>
    </section>
  </div>
{/if}

<style>
  .gate { position: fixed; inset: 0; z-index: 5000; overflow: hidden; background: radial-gradient(120% 90% at 50% 110%, #2a1240 0%, #120d1c 45%, #0a0a0c 80%); color: var(--text); font-family: var(--sans); user-select: none; -webkit-user-select: none; touch-action: none; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  canvas.off { display: none; }
  .glow { position: absolute; inset: 0; pointer-events: none; background:
    radial-gradient(40% 30% at 15% 20%, rgba(255, 107, 26, 0.22), transparent 70%),
    radial-gradient(35% 30% at 85% 15%, rgba(61, 123, 255, 0.2), transparent 70%),
    radial-gradient(40% 35% at 80% 85%, rgba(255, 61, 168, 0.16), transparent 70%); }
  .card { position: absolute; left: clamp(20px, 6vw, 72px); top: clamp(20px, 8vh, 80px); max-width: min(460px, calc(100vw - 40px)); padding: 22px 24px 20px; border-radius: 14px; background: rgba(10, 10, 12, 0.62); backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); border: 1px solid rgba(255, 255, 255, 0.08); box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45); pointer-events: auto; }
  .phone .card { left: 16px; right: 16px; top: 16px; max-width: none; padding: 18px 18px 16px; }
  .mark { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
  .mark svg { width: 30px; height: 30px; }
  .mark span { font: 700 26px/1 var(--sans); letter-spacing: -0.03em; color: var(--orange); }
  h1 { margin: 0 0 10px; font: 700 clamp(22px, 3.2vw, 30px)/1.1 var(--sans); letter-spacing: -0.02em; background: linear-gradient(90deg, #FF6B1A, #FFD21F 30%, #1FD18A 55%, #3D7BFF 78%, #FF3DA8); -webkit-background-clip: text; background-clip: text; color: transparent; }
  p { margin: 0 0 12px; font: 400 15px/1.5 var(--sans); color: var(--soft); }
  p b { color: var(--text); font-family: var(--mono); font-size: 13px; }
  .meter { display: grid; gap: 6px; margin: 4px 0 14px; font-family: var(--mono); font-size: 10px; letter-spacing: 0.1em; }
  .row { display: grid; grid-template-columns: 54px 1fr 92px; align-items: center; gap: 8px; color: var(--muted); }
  .row i { height: 6px; border-radius: 3px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }
  .row em { display: block; height: 100%; background: var(--pink); border-radius: 3px; transition: width 0.2s; }
  .row.ok em { background: var(--green); }
  .row b { text-align: right; color: var(--text); font-weight: 600; }
  .row.ok b { color: var(--green); }
  .hint { margin: 0; font: 600 11px var(--mono); letter-spacing: 0.06em; color: var(--muted); text-transform: uppercase; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .hint b { font-size: 11px; color: var(--orange); }
  .motion { border: 0; border-radius: 999px; padding: 7px 12px; background: var(--orange); color: var(--ground); font: 800 10px var(--mono); letter-spacing: 0.08em; }
</style>
