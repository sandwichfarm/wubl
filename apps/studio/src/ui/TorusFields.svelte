<script lang="ts">
  import { TORUS_ACTIONS, TORUS_VOICES, TORUS_SHAPES, TORUS_PATTERNS, type TorusBody, type TorusEvent, type TorusScene } from '@wubl/device-torus/performance';
  import { TICKS_PER_STEP as STEP } from '@wubl/engine';

  let { event, initial, length, change, changeInitial, remove }: {
    event?: TorusEvent; initial: TorusScene; length: number;
    change: (event: TorusEvent) => void; changeInitial: (s: TorusScene) => void; remove: () => void;
  } = $props();

  const names = { sphere: 'Sphere', triangle: 'Prism', box: 'Cube' };
  const degrees = 180 / Math.PI;
  let member = $state(-1);
  const scene = $derived(event && 'scene' in event ? event.scene : initial);
  const body = $derived(event && 'body' in event ? event.body : event?.action === 'snapshot' ? event.bodies[member] : undefined);
  const step = $derived(Math.floor((event?.tick ?? 0) / STEP));
  function patchBody(patch: Partial<TorusBody>) {
    if (!event || !body) return;
    const next = { ...body, ...patch };
    if ('u' in patch || 'v' in patch) delete next.position;
    if (event.action === 'snapshot') change({ ...event, bodies: event.bodies.map((b, i) => i === member ? next : b) });
    else if ('body' in event) change({ ...event, body: next });
  }
  function patchScene(patch: Partial<TorusScene>) {
    if (event && 'scene' in event) change({ ...event, scene: { ...scene, ...patch } });
    else changeInitial({ ...initial, ...patch });
  }
  function move(tick: number) {
    if (event) change({ ...event, tick: Math.max(0, Math.min(length - 1, Math.round(tick))) });
  }
  const axes = ['vx', 'vy', 'vz'] as const;
  const settings = [
    ['grid', 'Grid', 4, 36, 1], ['chord', 'Chord', 1, 3, 1], ['a4', 'A4 Hz', 392, 480, 0.1],
    ['yaw', 'Yaw °', -360, 360, 1], ['pitch', 'Pitch °', -360, 360, 1], ['roll', 'Roll °', -360, 360, 1],
    ['vy', 'Spin Y', -7.5, 7.5, 0.1], ['vp', 'Spin X', -7.5, 7.5, 0.1], ['zoom', 'Zoom', 0.1, 3, 0.05],
    ['gx', 'Gravity X', -30, 30, 0.1], ['gy', 'Gravity Y', -30, 30, 0.1], ['gz', 'Gravity Z', -30, 30, 0.1],
    ['lowGain', 'Low dB', -12, 12, 0.1], ['midGain', 'Mid dB', -12, 12, 0.1], ['highGain', 'High dB', -12, 12, 0.1],
    ['lowFreq', 'Low Hz', 40, 400, 1], ['midFreq', 'Mid Hz', 250, 4000, 1], ['highFreq', 'High Hz', 2000, 14000, 1],
    ['midQ', 'Mid Q', 0.4, 4, 0.05],
  ] as const;
</script>

{#snippet number(label: string, value: number, min: number, max: number, delta: number, update: (v: number) => void)}
  <label>{label}
    <input aria-label={label} type="number" {min} {max} step={delta} value={+value.toFixed(3)}
      onchange={(e) => {
        const input = e.currentTarget;
        const n = Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : value;
        const next = Math.min(max, Math.max(min, delta === 1 ? Math.round(n) : n));
        input.value = String(next);
        update(next);
      }} />
  </label>
{/snippet}

<aside aria-label="Torus event parameters">
  <header>
    <strong>{event ? event.action : 'Initial state'}</strong>
    {#if event?.action === 'snapshot'}
      <select aria-label="Snapshot member" value={member} onchange={(e) => member = +e.currentTarget.value}>
        <option value={-1}>Ring</option>
        {#each event.bodies as b, i}<option value={i}>#{b.slot + 1} {names[b.shape]}</option>{/each}
      </select>
    {/if}
    {#if event}<button onclick={remove} title="Delete selected event">DELETE</button>{/if}
  </header>
  {#if event}
    <div class="fields">
      {@render number('Step', step + 1, 1, Math.ceil(length / STEP), 1, n => move((n - 1) * STEP + event!.tick % STEP))}
      {@render number('Tick', event.tick, 0, length - 1, 1, move)}
      {#if 'body' in event}
        <label>Action<select aria-label="Action" value={event.action} onchange={(e) => {
          if (event && 'body' in event) change({ ...event, action: e.currentTarget.value as typeof TORUS_ACTIONS[number] });
        }}>{#each TORUS_ACTIONS as a}<option value={a}>{a}</option>{/each}</select></label>
        {@render number('Target #', event.body.slot + 1, 1, 9, 1, n => patchBody({ slot: n - 1 }))}
      {/if}
    </div>
  {/if}
  {#if body}
    {#if event?.action === 'spawn' || event?.action === 'edit' || event?.action === 'snapshot'}
      <div class="fields">
        <label>Shape<select aria-label="Shape" value={body.shape} onchange={(e) => patchBody({ shape: e.currentTarget.value as TorusBody['shape'] })}>
          {#each TORUS_SHAPES as shape}<option value={shape}>{names[shape]}</option>{/each}
        </select></label>
        <label>Voice<select aria-label="Voice" value={body.instrument} onchange={(e) => patchBody({ instrument: e.currentTarget.value as TorusBody['instrument'] })}>
          {#each TORUS_VOICES as voice}<option value={voice}>{voice}</option>{/each}
        </select></label>
        {@render number('Size', body.scale, 0.45, 1.7, 0.05, n => patchBody({ scale: n }))}
        {@render number('Vol %', body.volume * 100, 0, 100, 1, n => patchBody({ volume: n / 100 }))}
      </div>
    {/if}
    <div class="fields">
      {#if event?.action === 'spawn' || event?.action === 'pin' || event?.action === 'snapshot'}
        {@render number('Ring °', body.u * degrees, -360, 360, 1, n => patchBody({ u: n / degrees }))}
        {@render number('Tube °', body.v * degrees, -360, 360, 1, n => patchBody({ v: n / degrees }))}
      {/if}
      {#if event?.action === 'spawn' || event?.action === 'snapshot'}
        <button class:on={body.pinned} aria-pressed={body.pinned} onclick={() => patchBody({ pinned: !body!.pinned })}>PIN</button>
        <button class:on={!body.on} aria-pressed={!body.on} onclick={() => patchBody({ on: !body!.on })}>MUTE</button>
      {/if}
    </div>
    {#if event?.action === 'spawn' || event?.action === 'drop' || event?.action === 'snapshot'}
      <div class="fields three">
        {#each axes as axis}
          {@render number('Speed ' + axis.slice(1).toUpperCase(), body[axis], -100, 100, 0.1, n => patchBody({ [axis]: n }))}
        {/each}
      </div>
    {:else if event?.action !== 'edit' && event?.action !== 'pin'}
      <p>{event?.action} shape #{body.slot + 1} at tick {event?.tick}.</p>
    {/if}
  {:else}
    <div class="fields three">
      <label>Spin<select aria-label="Spin" value={scene.pattern} onchange={(e) => patchScene({ pattern: e.currentTarget.value as TorusScene['pattern'], locked: true })}>
        {#each TORUS_PATTERNS as pattern}<option value={pattern}>{pattern}</option>{/each}
      </select></label>
      <label>Spatial<select aria-label="Spatial" value={scene.space} onchange={(e) => patchScene({ space: e.currentTarget.value as TorusScene['space'] })}>
        {#each ['wide', 'inside', 'off'] as mode}<option value={mode}>{mode}</option>{/each}
      </select></label>
      <button class:on={scene.locked} aria-pressed={scene.locked} onclick={() => patchScene({ locked: !scene.locked })}>LOCK SPIN</button>
      {#each settings as [key, name, min, max, inc]}
        {@const factor = name.includes('°') ? degrees : 1}
        {@render number(name, scene[key] * factor, min, max, inc, n => patchScene({ [key]: n / factor }))}
      {/each}
      <button class:on={scene.enabled} aria-pressed={scene.enabled} onclick={() => patchScene({ enabled: !scene.enabled })}>EQ</button>
      <button class:on={scene.muted} aria-pressed={scene.muted} onclick={() => patchScene({ muted: !scene.muted })}>MUTE</button>
    </div>
  {/if}
</aside>

<style>
  aside { flex: 0 0 clamp(295px,32%,420px); overflow: auto; padding: 8px 10px 12px; background: var(--panel); border-left: 1px solid var(--line2); }
  header { display:flex; gap: 8px; align-items:center; height:22px; color:var(--mint); letter-spacing:1px; margin-bottom:6px; }
  header button { margin-left:auto; color:var(--pink); }
  .fields { display:grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap:6px; align-items:end; margin-top:5px; }
  .three { grid-template-columns: repeat(3,minmax(0,1fr)); }
  label { display:grid; gap:2px; min-width:0; color:var(--muted); font-weight:700; font-size:9px; }
  input, select, button { height:23px; border:1px solid var(--line2); border-radius:3px; background:#1b1b23; color:var(--text); padding:0 4px; font: bold 10px var(--mono); min-width:0; text-transform:uppercase; }
  select, input { width:100%; }
  header select { width:auto; }
  button.on { color:#061414; background:var(--mint); }
  input:focus,select:focus { outline:1px solid var(--mint); }
  p { color:var(--soft); line-height:1.6; }
</style>
