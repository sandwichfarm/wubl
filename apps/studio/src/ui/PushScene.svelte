<script lang="ts">
  import { RENDER_REASON } from '../live-render.ts';
  import { untrack } from 'svelte';
  import type { Store } from '../state.svelte.ts';
  import type { Control3D } from '../push/layout3d.ts';
  import { PITCH } from '../push/layout3d.ts';
  import { CC, P3, pushNames, type PushFrame, type PushModel } from '../push/protocol.ts';
  import type { Dial, PushScene } from '../push/scene3d.ts';
  import { ENCODER_COLORS } from './keys.ts';
  import { midiUi } from './midi-ui.svelte.ts';
  import { KnobDrag, PAD, turnKnob, padIndex, liveKey, type PushInput } from './push-input.svelte.ts';

  let { store, model, frame, input, trackVolume, swing, awake, onhint }: {
    store: Store; model: PushModel; frame: PushFrame; input: PushInput;
    trackVolume: boolean; swing: boolean; awake: boolean; onhint: (text: string) => void;
  } = $props();

  let canvas: HTMLCanvasElement;
  let scene = $state.raw<PushScene | null>(null);
  let failed = $state(false);

  const level = (db: number) => (db + 70) / 76;
  const bpm = $derived((store.project.bpm - 20) / 280);
  const dials = $derived.by(() => {
    const orange = '#FF6B1A', white = '#F4F4F4';
    const all: Record<number, Dial> = {
      [CC.tempo]: { position: swing ? store.project.swing : bpm, color: orange },
      [CC.swing]: { position: store.project.swing, color: white },
      [CC.masterEncoder]: { position: level(trackVolume ? store.selectedTrack.volume : store.project.masterVolume ?? 0), color: '#1FD18A' },
      [P3.jog]: { position: frame.jog?.position ?? 0, color: orange },
    };
    frame.encoderPositions.forEach((position, i) => { all[CC.encoder + i] = { position, color: ENCODER_COLORS[i % 4]! }; });
    return all;
  });

  // three.js loads the first time Push turns 3D.
  $effect(() => {
    let cancelled = false, started: PushScene | undefined;
    const size = new ResizeObserver(() => started?.resize());
    import('../push/scene3d.ts').then(({ startPushScene }) => {
      if (cancelled) return;
      scene = started = startPushScene(canvas, untrack(() => model), store.push.screen);
      size.observe(canvas);
      (window as unknown as { __push3d: unknown }).__push3d = started;
    }).catch(() => { if (!cancelled) failed = true; });
    return () => {
      cancelled = true;
      size.disconnect();
      started?.dispose();
    };
  });
  $effect(() => {
    if (!awake) return;
    return () => {
      for (const gesture of gestures.values()) gesture.knob?.end(false);
      gestures.clear();
      onhint('');
    };
  });
  $effect(() => { if (awake) scene?.update({ frame, dials, held: { ...input.held }, velocity: store.velocity }); });

  // Each finger has its own control. One that lands beside them all turns the view.
  type Gesture = { control?: Control3D; knob?: KnobDrag; from?: { x: number; z: number } | null; x: number; y: number };
  const gestures = new Map<number, Gesture>();
  let cursor = $state('grab');
  const address = (c: Control3D) => (c.kind === 'pad' ? PAD + c.id : c.id);

  const blocked = (c: Control3D) => store.liveRender && liveKey(frame, c.press ?? address(c));
  function name(c: Control3D): string {
    if (blocked(c)) return RENDER_REASON;
    if (c.kind === 'pad') return frame.padLabels[padIndex(c.id)] ?? '';
    if (c.kind === 'strip') return 'Pad velocity';
    if (c.kind !== 'knob') return frame.buttonLabels[c.id] || c.text;
    const i = c.id - CC.encoder;
    if (i >= 0 && i < 8) return `${frame.encoderLabels[i] ?? ''} ${frame.encoderValues[i] ?? ''}`.trim();
    if (c.id === P3.jog) return frame.jog?.label ?? '';
    if (c.id === CC.masterEncoder) return trackVolume ? `Track volume ${store.selectedTrack.volume.toFixed(1)} dB` : `Main volume ${(store.project.masterVolume ?? 0).toFixed(1)} dB`;
    return c.id === CC.swing || swing ? `Swing ${Math.round(store.project.swing * 100)}%` : `Tempo ${store.project.bpm} BPM`;
  }
  function slide(e: PointerEvent, strip: Control3D) {
    const at = scene?.surface(e.clientX, e.clientY);
    if (at) input.strip(Math.max(5, Math.min(100, Math.round((strip.z + strip.d / 2 - at.z) / strip.d * 100))));
  }
  function down(e: PointerEvent) {
    if (!scene || e.button !== 0 || gestures.has(e.pointerId)) return;
    const control = scene.pick(e.clientX, e.clientY) ?? undefined;
    const busy = [...gestures.values()].some(g => control ? g.control === control : !g.control);
    if (busy) return;
    const gesture: Gesture = { control, x: e.clientX, y: e.clientY };
    if (control?.kind === 'knob') gesture.knob = new KnobDrag(e, input.send, control.id, control.press);
    else if (control?.kind === 'strip') slide(e, control);
    else if (control) {
      if (control.kind === 'pad') gesture.from = scene.surface(e.clientX, e.clientY);
      if (!input.press(e, address(control))) return;
    }
    gestures.set(e.pointerId, gesture);
    canvas.setPointerCapture(e.pointerId);
    if (!control) cursor = 'grabbing';
  }
  function move(e: PointerEvent) {
    if (!scene) return;
    const gesture = gestures.get(e.pointerId);
    if (!gesture) {
      const over = scene.pick(e.clientX, e.clientY);
      cursor = !over ? 'grab' : over.kind === 'knob' ? 'ns-resize' : blocked(over) ? 'not-allowed' : 'pointer';
      onhint(over ? name(over) : '');
      return;
    }
    const { control, knob, from } = gesture;
    if (knob) {
      knob.move(e);
      onhint(name(control!));
    } else if (control?.kind === 'strip') slide(e, control);
    else if (control) {
      const at = from && scene.surface(e.clientX, e.clientY);
      if (at) input.express(e, address(control), (at.x - from.x) / PITCH, (from.z - at.z) / PITCH);
    } else {
      scene.orbit(e.clientX - gesture.x, e.clientY - gesture.y);
      gesture.x = e.clientX;
      gesture.y = e.clientY;
    }
  }
  function lift(e: PointerEvent) {
    const gesture = gestures.get(e.pointerId);
    if (!gesture) return;
    gestures.delete(e.pointerId);
    const { control, knob } = gesture;
    if (knob) knob.end(e.type === 'pointerup');
    else if (control && control.kind !== 'strip') input.lift(e, address(control));
    else if (!control) cursor = 'grab';
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    if (!scene) return;
    const over = scene.pick(e.clientX, e.clientY);
    if (over?.kind === 'knob') turnKnob(input.send, over.id, -Math.sign(e.deltaY), e.shiftKey);
    else scene.zoom(e.clientX, e.clientY, Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004));
  }
  function menu(e: MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    const over = scene?.pick(e.clientX, e.clientY);
    if (over && (over.kind === 'button' || over.kind === 'light')) input.right(over.id);
  }
</script>

<div class="stage" class:awake data-push-scene>
  <canvas bind:this={canvas} style:cursor aria-label="{pushNames[model]} in 3D. Turn 3D off to use it from the keyboard."
    onpointerdown={down} onpointermove={move} onpointerup={lift} onpointercancel={lift} onlostpointercapture={lift}
    onpointerleave={() => onhint('')} onwheel={wheel} oncontextmenu={menu}
    ondblclick={e => { if (!scene?.pick(e.clientX, e.clientY)) scene?.reset(); }}></canvas>
  {#if failed}<p role="status">3D needs WebGL. <button onclick={() => (midiUi.push3d = false)}>BACK TO 2D</button></p>{/if}
</div>

<style>
  .stage { display: none; position: relative; height: clamp(400px, calc(100dvh - 136px), 800px); margin: -12px -12px 0; background: radial-gradient(ellipse at 50% 40%, #33333c, #141418 75%); }
  .stage.awake { display: block; }
  canvas { display: block; width: 100%; height: 100%; touch-action: none; }
  p { position: absolute; inset: 40% 0 auto; text-align: center; color: var(--soft); }
  button { border: 1px solid var(--line2); background: var(--card); padding: 4px 8px; }
</style>
