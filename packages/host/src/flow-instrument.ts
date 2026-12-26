/** Shared by the Workbench editor and the agent's complete, offline example. */
export const FLOW_INSTRUMENT = `<!doctype html>
<title>SINE</title>
<script type="application/flow">
let rate, phase, step, key, velocity, level, gain

function reset() {
  key = -1
  phase = step = velocity = gain = 0
}

function apply(event) {
  if (event.kind === 'panic') reset()
  if (event.kind === 'param' && event.id === 'level') level = event.value
  if (event.kind === 'off' && key === event.note) velocity = 0
  if (event.kind === 'on') {
    key = event.note
    velocity = event.vel
    step = 440 * 2 ** ((key - 69) / 12) / rate
  }
}

window.flow.define({
  profile: 'wubl.audio/1', type: 'hello', protocol: '0.6.0',
  transport: 'flow', encodings: ['f32'],
  name: 'SINE', role: 'instrument',
  params: [{ id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.3 }],
  pages: [{ name: 'MAIN', params: ['level'] }]
}, {
  signal(event) {
    if (event.type === 'configure') {
      reset()
      rate = event.sampleRate
      level = 0.3
      flow.signal({ type: 'ready' })
    }
    if (event.type === 'state.get') {
      flow.signal({ type: 'state', id: event.id, state: { params: { level }, device: null } })
    }
    if (event.type === 'state.set' && Number.isFinite(event.state?.params?.level)) {
      level = Math.max(0, Math.min(1, event.state.params.level))
    }
  },
  process({ start, count, output, meta }) {
    const out = new Float32Array(output.buffer)
    const events = meta.events
    let next = 0
    for (let i = 0; i < count; i++) {
      while (next < events.length && events[next].t === start + i) apply(events[next++])
      gain += (level * velocity - gain) * 200 / rate
      if (velocity === 0 && gain < 1e-7) gain = 0
      const sample = gain * Math.sin(2 * Math.PI * phase)
      out[2 * i] = out[2 * i + 1] = sample
      phase = (phase + step) % 1
    }
  }
})
</script>
`;
