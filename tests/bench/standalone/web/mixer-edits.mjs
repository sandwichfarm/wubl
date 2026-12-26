// Source edits are confined to disposable build trees. Every anchor must match
// exactly once. Keep the actual ring, mix, meter, click and output operations.
export function insert(text, anchor, replacement) {
  const pos = text.indexOf(anchor);
  if (pos < 0 || text.indexOf(anchor, pos + 1) >= 0) throw Error('Ambiguous staged mixer source: ' + anchor);
  return text.slice(0, pos) + replacement + text.slice(pos + anchor.length);
}

const before = (text, anchor, line) => insert(text, anchor, line + '\n' + anchor);
const after = (text, anchor, line) => insert(text, anchor, anchor + '\n' + line);

export function registerMixer(text) {
  return before(text, "    this.say = output => receive({ t: 'output', output });", [
    "    Object.defineProperty(window, '__wublWebSink', {",
    '      configurable: true, value: { port: this.node!.port, ctx: this.ctx },',
    '    });',
  ].join('\n'));
}

function shared(text, rust) {
  const core = rust ? 'this.memory.core' : '';
  let source = "import { WorkletProbe } from './bench-port.mjs';\n" + text;
  source = after(source, 'type InMsg =', "  | { t: 'webObserver'; op: string; serial: number }");
  source = after(source, 'class Mixer extends AudioWorkletProcessor {', '  private readonly probe: WorkletProbe;');
  source = before(source, '    this.port.onmessage = (e: MessageEvent<InMsg>) => this.onMsg(e.data);',
    '    this.probe = new WorkletProbe(' + core + ');');
  return before(source, '    switch (m.t) {', [
    "    if (m.t === 'webObserver') return this.probe.command(m, currentFrame);",
    "    if (m.t === 'flush' || m.t === 'tracks') this.probe.log?.reset(currentFrame, Number(m.t === 'tracks'));",
  ].join('\n'));
}

// Old PcmRings.write returned void. Tag decisions and storage order stay in
// place. Return the actual branch taken instead of simulating a second ring.
export function javascriptRing(text) {
  let s = insert(text, 'token = 0): void {','token = 0): number {');
  s = insert(s, 'if (track < 0 || track >= this.n) return;', 'if (track < 0 || track >= this.n) return 3;');
  s = insert(s, 'if (t0 + frames <= now) return;', 'if (t0 + frames <= now) return 4;');
  s = insert(s, '+ RING) return;', '+ RING) return 6;');
  s = insert(s, '    if (frames === BLOCK && t0 % BLOCK === 0 && !this.tag(track, t0, source, token)) return;', [
    '    const tags = this.tags[track], slot = slotFor(t0);',
    '    const full = frames === BLOCK && t0 % BLOCK === 0;',
    '    const replaced = full && source === PCM.ordinary && tags?.frames[slot] === t0 && tags.sources[slot] === PCM.worker;',
    '    if (full && !this.tag(track, t0, source, token)) return 5;',
  ].join('\n'));
  return after(s, '    if (t0 + frames > front) this.front[track] = t0 + frames;', '    return replaced ? 1 : 0;');
}

export function javascriptMixer(text) {
  let s = shared(text, false);
  s = insert(s, "      case 'blk': this.pcm.write(m.track, m.t0, m.data); break;", [
    "      case 'blk': {",
    '        const status = this.pcm.write(m.track, m.t0, m.data);',
    '        this.probe.log?.admit(m.track, m.t0, m.data.length / 2, currentFrame, status);',
    '        break;',
    '      }',
  ].join('\n'));
  s = insert(s, '!== LISTEN_FRAMES * 2) return;', '!== LISTEN_FRAMES * 2) return this.probe.invalid(data, currentFrame);');
  s = insert(s, '|| !blockFrame(data.t0)) return;', '|| !blockFrame(data.t0)) return this.probe.invalid(data, currentFrame);');
  s = insert(s, '        this.pcm.write(data.track, data.t0, data.data, PCM.worker, data.token);\n      }', [
    '        const status = this.pcm.write(data.track, data.t0, data.data, PCM.worker, data.token);',
    '        this.probe.log?.admit(data.track, data.t0, LISTEN_FRAMES, currentFrame, status);',
    '      } else this.probe.log?.admit(data.track, data.t0, LISTEN_FRAMES, currentFrame, 2);',
  ].join('\n'));
  s = insert(s, '    if (!out || out.length < 2) return this.running;',
    '    if (!out || out.length < 2) { this.probe.unavailable(); return this.running; }');
  s = before(s, '    this.mixTracks(now);', '    if (this.probe.log) this.probe.begin(this.gains);');
  s = before(s, '      if (peak > this.peaks[t]!) this.peaks[t] = peak;',
    '      if (this.probe.log) this.probe.track(t, covered, peak, ring, off);');
  s = before(s, '      if (al > pl) pl = al;', '      if (this.probe.log) this.probe.sample(al, ar, i);');
  return after(s, '    this.outputQuantum(now, left, right);',
    '    if (this.probe.log) this.probe.legacy(this, now, left, right);');
}

function rustWrite(text, anchor, transfer, fields, indent) {
  const padding = ' '.repeat(indent);
  return insert(text, padding + anchor + '\n' + padding + transfer, [
    'this.probe.state.admission[0] = 3;',
    anchor,
    transfer,
    'this.probe.log?.admit(' + fields + ', currentFrame, this.probe.state.admission[0]);',
  ].map(line => padding + line).join('\n'));
}

export function rustMixer(text) {
  let s = shared(text, true);
  s = insert(s, '|| data.length % 2 !== 0) return;', '|| data.length % 2 !== 0) return this.probe.log?.admit(track, t0, data.length / 2, currentFrame, 3);');
  s = before(s, '    for (let i = 0; i < data.length;) {',
    '    if (!data.length) this.probe.log?.admit(track, t0, 0, currentFrame, 3);');
  s = insert(s, 'm.data.length !== block * 2) return;', 'm.data.length !== block * 2) return this.probe.invalid(m, currentFrame);');
  s = insert(s, "typeof m.token !== 'number') return;", "typeof m.token !== 'number') return this.probe.invalid(m, currentFrame);");
  s = rustWrite(s, 'const ptr = core.ordinary(currentFrame, track, t0, block);',
    'if (ptr) samples.set(data, ptr / 4);', 'track, t0, block', 6);
  s = rustWrite(s, 'const ptr = core.ordinary(currentFrame, track, t0, length);',
    'if (ptr) samples.set(data.subarray(i, i + length * 2), ptr / 4);', 'track, t0, length', 6);
  s = rustWrite(s, 'const ptr = core.worker(currentFrame, m.track, m.t0, m.token);',
    'if (ptr) samples.set(m.data, ptr / 4);', 'm.track, m.t0, block', 6);
  return after(s, '    if (out && out.length >= 2) this.memory.process(currentFrame, out[0]!, out[1]!);', [
    '    else this.probe.unavailable();',
    '    if (this.probe.log && out && out.length >= 2) this.probe.rust(currentFrame, out[0]!, out[1]!);',
  ].join('\n'));
}

export function rustAreas(text) {
  return after(text, '        13 => render::FIELDS,', [
    '        14 => m.observed_frames.as_ptr() as usize,',
    '        15 => m.observed_signal.as_ptr() as usize,',
    '        16 => m.controls.faders.direct.as_ptr() as usize,',
    '        17 => m.controls.expected.as_ptr() as usize,',
    '        18 => m.controls.faders.gains.as_ptr() as usize,',
    '        19 => &m.controls.faders.master as *const _ as usize,',
    '        20 => m.observed_meter.as_ptr() as usize,',
    '        21 => &m.pcm.observed as *const _ as usize,',
    '        22 => &m.tracks as *const _ as usize,',
    '        23 => &m.quiet_until as *const _ as usize,',
    '        24 => m.observed_ptr.as_ptr() as usize,',
    '        25 => m.observed_clips.as_ptr() as usize,',
  ].join('\n'));
}

export function rustStorage(text) {
  let s = after(text, 'pub struct Storage {', '    pub observed: u32,');
  s = before(s, '            rings: (0..RINGS).map(|_| Ring::new()).collect(),', '            observed: 3,');
  s = after(s, '        if frames.end <= now || start >= now - now % BLOCK as u64 + CAPACITY {',
    '            self.observed = if frames.end <= now { 4 } else { 6 };');
  s = after(s, '        if !ring.reserve(start, frames.end, token) {', [
    '            self.observed = if old.start == start && old.owner == ORDINARY',
    '                && token.is_some_and(|id| ring.owns(id, start)) { 5 } else { 2 };',
  ].join('\n'));
  return before(s, '        let offset = (track * SLOTS + index(start)) * BLOCK * 2;', [
    '        self.observed = u32::from(token.is_none() && old.start == start',
    '            && old.owner != ORDINARY && old.owner != MISSING);',
  ].join('\n'));
}

// The meter expression follows output_web exactly. Its value has no path to
// either output and the original mix_into, peak_of and output_web calls stay.
export function rustRender(text) {
  let s = after(text, 'pub struct Mixer {', [
    '    pub observed_frames: [u8; RINGS],',
    '    pub observed_signal: [u8; RINGS],',
    '    pub observed_meter: [f64; 2],',
    '    pub observed_ptr: [usize; RINGS],',
    '    pub observed_clips: [u32; 8],',
  ].join('\n'));
  s = before(s, '            tracks: RINGS,', [
    '            observed_frames: [0; RINGS],',
    '            observed_signal: [0; RINGS],',
    '            observed_meter: [0.; 2],',
    '            observed_ptr: [0; RINGS],',
    '            observed_clips: [0; 8],',
  ].join('\n'));
  s = after(s, '            let mut span = self.pcm.read(samples, t, now, len);', [
    '            self.observed_frames[t] = span.samples.len() as u8;',
    '            self.observed_signal[t] = 0;',
    '            self.observed_ptr[t] = span.samples.as_ptr() as usize;',
  ].join('\n'));
  s = before(s,'            self.meters.peaks[t] = self.meters.peaks[t].max(peak as f32);',
    '            self.observed_signal[t] = u8::from(peak > 0.);');
  s = after(s,'        let master = self.controls.faders.master;', '        self.observed_meter = [0.; 2];\n        self.observed_clips.fill(0);');
  return after(s, '            let [l, r] = self.mix[i];', [
    '            for (channel, sample) in [l, r].into_iter().enumerate() {',
    '                let level = (f64::from(sample) * master + f64::from(self.click[i])).abs();',
    '                self.observed_meter[0] = self.observed_meter[0].max(level);',
    '                if level > 1. {',
    '                    self.observed_meter[1] += 1.;',
    '                    self.observed_clips[channel * 4 + i / 32] |= 1 << (i % 32);',
    '                }',
    '            }',
  ].join('\n'));
}
