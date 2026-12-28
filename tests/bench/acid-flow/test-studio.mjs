// A static fake Studio exercises page serialization, fresh profiles, counter selection and
// failure reporting. Its mixer only emits synthetic snapshots. No Acid binaries or benchmarks run.
export async function installFixture() {
  const sources = { iframe: '<html>test</html>', wasm: new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) };
  const pins = {};
  for (const [projection, src] of Object.entries(sources)) {
    const bytes = typeof src === 'string' ? new TextEncoder().encode(src) : src;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    pins[projection] = { projection, protocol: 'flow', hash };
  }
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.setSinkId('');
  await ctx.resume();
  const track = i => ({ id: 'track-' + i, instrument: null, slots: [null], effects: [] });
  const port = new EventTarget();
  const studio = { ctx, devices: new Map(), audio: { driver: 'AudioWorklet', node: { port } },
    quiet: { depth: 0, until: 135000 }, healthLog: [], leadFrames: 2432, audibleFrame: 0,
    routingDiagnostics: { lostBlocks: 0, skippedBlocks: 0, sinkErrors: 0, sinkWorkerFailures: 0 },
    deviceInfo(id) { return this.devices.get(id); },
    health() { return Array.from(this.devices.keys(), id => ({ id, blocks: Math.floor(this.audibleFrame / 512) })); },
    benchDriver(src) {
      return {
        hello: { encodings: ['f32'] },
        reset() { studio.resets++; },
        render(t, frames) {
          const value = src.projection === 'wasm' && studio.different ? 0.1 : 0.25;
          return { pcm: new Float32Array(frames * 2).fill(value) };
        },
        close() { studio.closed++; },
      };
    },
    closed: 0, resets: 0, renders: 0,
    renderBuffers() {
      const n = this.renders++;
      const sample = this.corrupt && n % 2 ? 0.5 : 0.25;
      return { frames: 192000, skipped: [], pcm: [new Float32Array(384000).fill(sample)] };
    },
  };
  window.__wubl = {
    studio, audioRunning: true, devices: Array(7).fill({ status: 'streaming' }),
    arrangement: { lanes: [] }, project: { tracks: Array.from({ length: 7 }, (_, i) => track(i)) },
    usePreset(name) { this.preset = name; },
    replaceProject(p) { this.project = p; this.devices = []; },
    edit(fn) { this.project = fn(this.project); },
    addTrack() { return this.project.tracks.push(track(this.project.tracks.length)); },
    builtinPin(kind, projection) { return kind === 'acid' ? pins[projection] : undefined; },
    moduleBytes(kind, pin) {
      if (pin === undefined) return { address:kind, html:sources.iframe, hash:pins.iframe.hash };
      const src = sources[pin.projection];
      return { ...pin, ...(typeof src === 'string' ? { html: src } : { wasm: src }) };
    },
    addDevice(kind, i, projection) {
      const id = 'acid-' + i, pin = this.builtinPin(kind, projection);
      this.project.tracks[i].instrument = { id, kind, pin };
      this.devices.push({ id });
      this.studio.devices.set(id, { status: 'streaming', handle:pin ?? { hash:pins.iframe.hash }, encoding: 'f32' });
    },
    createClip(i, slot) { this.project.tracks[i].slots[slot] = { notes: [] }; },
    setClipNotes(i, slot, fn) { this.project.tracks[i].slots[slot].notes = fn(); },
    launchScene() {
      this.playing = true;
      queueMicrotask(() => this.tick(port));
    },
    tick(port) {
      const fill = v => Array(this.devices.length).fill(v);
      for (const frame of [48000, 96000, 144000, 240000, 336000]) {
        studio.audibleFrame = frame;
        const starved = fill(frame < 144000 ? 0 : frame === 336000 ? 3 : 2);
        port.dispatchEvent(new MessageEvent('message', { data: { t: 'meters', frame, peaks: fill(0.1), starved } }));
      }
    },
  };
}
