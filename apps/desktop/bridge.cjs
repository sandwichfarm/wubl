const { spawn, execFile } = require('node:child_process');

// Mixer rings by capacity: 64 tracks, 8 returns, the master chain (apps/desktop/audio/src/mixer.rs RINGS,
// @wubl/engine mix.ts RINGS).
const TRACKS = 64;
const RINGS = 73;
const DSP_STAGES = 9;
const DSP_EVENTS = 128;
const frame = n => Number.isSafeInteger(n) && n >= 0;
const blockFrame = n => frame(n) && n % BLOCK === 0;
const boundary = n => n === undefined || blockFrame(n);
const trackIndex = (n, limit = TRACKS) => frame(n) && n < limit;
const generation = n => frame(n) && n > 0;
const gain = n => Number.isFinite(n) && Math.abs(n) <= 64;
/** A device as the engine names it (`--list-devices`), or null for the system default. */
const deviceId = id => id === null || (typeof id === 'string' && /^[\w-]{1,64}$/.test(id));
function control(m) {
  const body = Buffer.from(JSON.stringify(m));
  const packet = Buffer.alloc(body.length + 5);
  packet.writeUInt32LE(body.length + 1);
  body.copy(packet,5);
  return packet;
}

function dspExpression(data) {
  if (data?.action !== 'expression') return;
  const { action, note, bend, slide, pressure } = data;
  if (Number.isFinite(note) && Number.isFinite(bend) && Number.isFinite(slide) && Number.isFinite(pressure)) {
    return { action, note, bend, slide, pressure };
  }
}

function dspEvent(event, scheduled) {
  if (!event || (scheduled && !frame(event.t))) return;
  const { kind } = event;
  const at = scheduled ? { t: event.t } : {};
  switch (kind) {
    case 'on':
      if (Number.isFinite(event.note) && Number.isFinite(event.vel)) return { ...at, kind, note: event.note, vel: event.vel };
      break;
    case 'off':
      if (Number.isFinite(event.note)) return { ...at, kind, note: event.note };
      break;
    case 'param':
      if (scheduled && typeof event.id === 'string' && /^[a-z][a-z0-9]{0,31}$/.test(event.id) && Number.isFinite(event.value)) {
        return { ...at, kind, id: event.id, value: event.value };
      }
      break;
    case 'data': {
      const data = dspExpression(event.data);
      if (data) return { ...at, kind, data };
      break;
    }
    case 'panic': return { ...at, kind };
  }
}

function encodeDspOpen(id, stages) {
  if (!Array.isArray(stages) || stages.length < 1 || stages.length > DSP_STAGES) return;
  const clean = [];
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    const kind = i === 0 ? 'poly' : 'fx-saturate';
    const count = i === 0 ? 24 : 5;
    if (stage?.kind !== kind || !Array.isArray(stage.params) || stage.params.length !== count) return;
    for (const value of stage.params) if (!Number.isFinite(value)) return;
    clean.push({ kind, params: stage.params });
  }
  return control({ ...id, stages: clean });
}

function encodeDspBlock(id, t0, lists) {
  if (!blockFrame(t0) || t0 > Number.MAX_SAFE_INTEGER - BLOCK || !Array.isArray(lists) ||
      lists.length < 1 || lists.length > DSP_STAGES) return;
  let count = 0;
  const events = [];
  for (const list of lists) {
    if (!Array.isArray(list)) return;
    count += list.length;
    if (count > DSP_EVENTS) return;
    const stage = [];
    for (const event of list) {
      const parsed = dspEvent(event, true);
      if (!parsed) return;
      stage.push(parsed);
    }
    events.push(stage);
  }
  const packet = control({ ...id, t0, events });
  if (packet.length <= 32768 + 4) return packet;
}

function encodeDsp(m) {
  const { t, track, token } = m;
  if (!trackIndex(track) || !generation(token)) return;
  const id = { t, track, token };
  switch (t) {
    case 'dspOpen': return encodeDspOpen(id, m.stages);
    case 'dspBlock': return encodeDspBlock(id, m.t0, m.events);
    case 'dspLive': {
      const event = dspEvent(m.event, false);
      if (event) return control({ ...id, event });
      break;
    }
    case 'dspClose':
      if (boundary(m.until)) return control({ ...id, until: m.until });
      break;
  }
}

// The standard and worker MessagePorts are independent. Bound both sides of each transfer
// of PCM ownership. The latest 32 generations cover the entire bounded plan queue.
class PcmRoutes {
  current = new Map();
  draining = new Map();
  clear() { this.current.clear(); this.draining.clear(); }
  update(m) {
    if (m?.t === 'flush') { this.clear(); return; }
    if (m?.t !== 'pcmOpen' && m?.t !== 'pcmClose') return;
    if (!trackIndex(m.track) || !generation(m.token)) return;
    const { t, track, token } = m;
    if (t === 'pcmOpen' && boundary(m.t0)) {
      if (m.t0 === undefined) this.draining.delete(track);
      this.current.set(track, { token, from: m.t0 ?? 0, until: Infinity });
    } else if (t === 'pcmClose' && boundary(m.until)) {
      this.#close(track, token, m.until);
    }
  }
  #close(track, token, until) {
    const current = this.current.get(track);
    if (current?.token === token) {
      this.current.delete(track);
      if (until !== undefined && until > current.from) {
        let history = this.draining.get(track);
        if (!history) this.draining.set(track, history = new Map());
        if (history.size >= 32) history.delete(history.keys().next().value);
        history.set(token, { ...current, until });
      }
    }
    if (until === undefined) this.draining.get(track)?.delete(token);
  }
  accepts(m) {
    if (m?.t !== 'blk' || !m.token || !blockFrame(m.t0)) return false;
    const current = this.current.get(m.track);
    const owner = current?.token === m.token ? current : this.draining.get(m.track)?.get(m.token);
    return owner?.token === m.token && m.t0 >= owner.from && m.t0 < owner.until;
  }
}

function encodePcm({ track, token, t0, data }) {
  const worker = token !== undefined;
  if (!trackIndex(track, worker ? TRACKS : RINGS) || !blockFrame(t0) || (worker && !generation(token)) ||
      !(data instanceof Float32Array) || data.length !== 1024) return;
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) return;
  const offset = worker ? 22 : 14;
  const bytes = Buffer.allocUnsafe(offset + 4096);
  bytes.writeUInt32LE(bytes.length - 4);
  bytes[4] = worker ? 3 : 1;
  bytes[5] = track;
  bytes.writeBigUInt64LE(BigInt(t0), 6);
  if (worker) bytes.writeBigUInt64LE(BigInt(token), 14);
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(bytes, offset);
  return bytes;
}

function encodePcmLease(m) {
  const { t, track, token } = m;
  if (!trackIndex(track) || !generation(token)) return;
  const field = t === 'pcmOpen' ? 't0' : 'until';
  if (boundary(m[field])) return control({ t, track, token, [field]: m[field] });
}

function encodeGains(m) {
  const { t, at, master, gains, preserveRouting } = m;
  if (!boundary(at) || (preserveRouting !== undefined && typeof preserveRouting !== 'boolean') ||
      !gain(master) || !(gains instanceof Float32Array) || gains.length !== RINGS * 2 || !gains.every(gain)) return;
  const direct = m.direct === undefined ? Array(RINGS).fill(1) : Array.from(m.direct, x => x ? 1 : 0);
  if (direct.length === RINGS) return control({ t, master, gains: [...gains], direct, at, preserveRouting });
}

function encodeExpectedTracks({ t, mask, at }) {
  if (boundary(at) && Array.isArray(mask) && mask.length === RINGS && mask.every(x => x === 0 || x === 1)) {
    return control({ t, mask, at });
  }
}

function encodeListen({ t, id, track, frame: from, blocks }) {
  if (frame(id) && id <= 0xffffffff && frame(from) && (track === null || trackIndex(track, RINGS)) &&
      frame(blocks) && blocks <= Math.ceil(12 * 48000 / 512)) {
    return control({ t, id, track, frame: from, blocks });
  }
}

// Whitelist fields and operations. Input permission has its own main-process handler.
function encode(m) {
  if (!m) return;
  const { t } = m;
  switch (t) {
    case 'blk': return encodePcm(m);
    case 'pcmOpen':
    case 'pcmClose': return encodePcmLease(m);
    case 'dspOpen':
    case 'dspBlock':
    case 'dspLive':
    case 'dspClose': return encodeDsp(m);
    case 'gains': return encodeGains(m);
    case 'expectTracks': return encodeExpectedTracks(m);
    case 'click':
      if (frame(m.at)) return control({ t, at: m.at, accent: m.accent === true });
      break;
    case 'quiet':
      if (frame(m.until)) return control({ t, until: m.until, reset: m.reset === true });
      break;
    case 'listen': return encodeListen(m);
    case 'flush': return control({ t });
  }
}

// `onClock(frame)` sees every clock the process sends, before the renderer's back-pressure below holds any back.
function engine(binary, simulated, deliver, { startFrame = 0, output = null, onClock, reservePush = false, dsp = false } = {}) {
  const args = [...(simulated ? ['--test-clock'] : []), ...(dsp ? ['--dsp-sync'] : []), ...(startFrame > 0 ? ['--start-frame', String(startFrame)] : []), ...(output ? ['--output', output] : [])];
  if (reservePush) args.push('--reserve-push');
  const child = spawn(binary, args, { windowsHide:true,stdio:['pipe','pipe','pipe'] });
  // Its stderr still reaches the terminal, and the last of it goes with a failure into the audio log.
  let stderr = '';
  child.stderr.on('data', chunk => {
    process.stderr.write(chunk);
    stderr = (stderr + chunk.toString('utf8')).slice(-2048);
  });
  const ready = Promise.withResolvers();
  const reservations = [];
  let stopped = false, pendingInput, inputs = Promise.resolve(), buffered = Buffer.alloc(0), blocked = false, latest;
  const timer = setTimeout(() => fail(new Error('Audio driver startup timed out')), 10000);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    pendingInput?.reject(new Error('Audio closed'));
    for (const req of reservations.splice(0)) req.reject(new Error('Audio closed'));
    ready.reject(new Error('Audio closed'));
    child.stdin.end();
    if (child.exitCode === null) {
      child.kill();
      // A process stuck in its device callback may not act on SIGTERM: make sure it goes.
      setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1000).unref?.();
    }
  }
  function fail(e) {
    if (stopped) return;
    ready.reject(e);
    deliver({t:'error',message:e.message});
    stop();
  }
  // What the process has not read yet. A block is due within the horizon (tens of ms): one the process cannot take
  // now is late anyway, so past DROP_AT blocks are dropped (the mixer plays the gap as starvation, and the horizon
  // grows) while the small, latest-wins control packets still go. Whether the process is alive is judged by time
  // (supervise() asks `backlog()`): a reader paused for a moment, by a build on every core, is not a dead engine.
  // The byte limit this replaces (1 MiB, ~2.7 s / active rings: 170 ms at 16) killed healthy engines that way.
  let total = 0, flushed = 0, progress = Date.now(), dropped = 0;
  const rings = new Map();
  function observe() {
    const now = Date.now(), done = total - child.stdin.writableLength;
    if (done > flushed || done === total) progress = now;
    flushed = done;
    return now;
  }
  function write(packet) {
    if (!packet || stopped) return;
    const now = observe(), queued = child.stdin.writableLength, pcm = packet[4] === 1 || packet[4] === 3;
    // Only control packets pass DROP_AT, so this needs a reader stopped for far longer than supervise() allows.
    if (queued > GIVE_UP_AT) return fail(new Error(`Audio process is unresponsive (${kib(queued)} KiB unread)`));
    if (pcm && queued > DROP_AT) { dropped++; return; }
    if (pcm) rings.set(packet[5], now);
    total += packet.length;
    child.stdin.write(packet);
  }
  function receive(packet) {
    if (packet[0] === 1 && packet.length === 4097) {
      const data = new Float32Array(packet.buffer.slice(packet.byteOffset+1,packet.byteOffset+packet.length));
      let peak = 0;
      for (const sample of data) peak = Math.max(peak,Math.abs(sample));
      deliver({t:'live',data,peak});
      return;
    }
    if (packet[0] === 2 && packet.length === 14 + 4096) {
      const data = new Float32Array(packet.buffer.slice(packet.byteOffset+14,packet.byteOffset+packet.length));
      deliver({t:'listen',id:packet.readUInt32LE(1),frame:Number(packet.readBigUInt64LE(5)),raw:packet[13]===1,data});
      return;
    }
    if (packet[0] !== 0) throw new Error('Unknown audio reply');
    const event = JSON.parse(packet.toString('utf8',1));
    if (event.t === 'ready') { clearTimeout(timer); ready.resolve(event.driver); return; }
    if (event.t === 'error') { fail(new Error(event.message)); return; }
    // Blocks the bridge dropped count with the ones the process dropped (both cumulative).
    if (event.t === 'meters' && dropped) event.dropped = (event.dropped ?? 0) + dropped;
    if (event.t === 'reservePush') {
      const req = reservations.shift();
      if (event.error) req?.reject(new Error(event.error));
      else req?.resolve(event.on);
      return;
    }
    if (event.t === 'input') {
      if (event.error) pendingInput?.reject(new Error(event.error));
      else pendingInput?.resolve(event.active);
      pendingInput = undefined;
      return;
    }
    // A long renderer task must not queue hundreds of obsolete deadlines.
    if (event.t === 'clock') {
      onClock?.(event.frame);
      if (blocked) { latest = event; return; }
      blocked = true;
    }
    deliver(event);
  }

  child.stdout.on('data', chunk => {
    buffered = buffered.length ? Buffer.concat([buffered,chunk]) : chunk;
    try {
      while (buffered.length >= 4) {
        const size = buffered.readUInt32LE();
        if (!size || size > 8192) throw new Error('Invalid audio reply length');
        if (buffered.length < size+4) break;
        receive(buffered.subarray(4,size+4));
        buffered = buffered.subarray(size+4);
      }
    } catch (e) { fail(e); }
  });
  child.stdin.on('error',fail);
  child.on('error',fail);
  child.on('close',(code,signal) => fail(new Error('Audio process closed (' + (signal ?? 'exit ' + code) + ')')));
  return {
    pid:child.pid, ready:ready.promise, stop,
    stderr:() => stderr,
    /** The unread input: its bytes, when the process last read any (ms), blocks dropped, rings sent in the last second. */
    backlog() {
      const now = observe();
      let active = 0;
      for (const [ring, at] of rings) if (now - at < 1000) active++; else rings.delete(ring);
      return { bytes: child.stdin.writableLength, progress, dropped, rings: active };
    },
    acknowledge() {
      if (latest) { deliver(latest); latest = undefined; }
      else blocked = false;
    },
    send(m) {
      const packet = encode(m);
      if (!packet && ['dspOpen','dspBlock','dspLive','dspClose'].includes(m?.t) && frame(m.track) && frame(m.token)) {
        deliver({t:'dspFault',track:m.track,token:m.token,message:'Invalid native DSP command'});
      } else write(packet);
    },
    /** Play to this device from now on (null: the system default). The engine answers with an `output` event. */
    output(device) { write(control({t:'output',device})); },
    unmute() { write(control({t:'unmute'})); },
    // The MIDI thread acknowledges requests in order, once the native handles have closed.
    async reservePush(on) {
      if (stopped || typeof on !== 'boolean') throw new Error('Invalid Push request');
      const req = Promise.withResolvers();
      reservations.push(req);
      const timer = setTimeout(() => req.reject(new Error('MIDI handoff timed out')), 5000);
      try {
        write(control({t:'reservePush',on}));
        if (await req.promise !== on) throw new Error('MIDI handoff failed');
      } finally { clearTimeout(timer); }
    },
    // One request at a time, in order: a disarm sent while an arm is still opening the device waits for it.
    input(arm, device = null) {
      const run = async () => {
        if (stopped) throw new Error('Audio input unavailable');
        const req = pendingInput = Promise.withResolvers();
        write(control({t:'input',arm,device}));
        try {
          if (arm !== await req.promise) throw new Error('Microphone unavailable');
        } finally { if (pendingInput === req) pendingInput = undefined; }
      };
      const next = inputs.then(run,run);
      inputs = next.catch(() => {});
      return next;
    },
  };
}

const BLOCK = 512;
const RATE = 48000;
const DROP_AT = 4 * 1024 * 1024;
const GIVE_UP_AT = 32 * 1024 * 1024;
const kib = bytes => Math.round(bytes / 1024);

/**
 * The audio engine, kept alive. If the process fails after it started (it exits, its output device goes away, its
 * pipe breaks), or its clock stops or its input goes unread for `stallMs`, it is started again with its clock carried
 * on from where it was, so the studio's schedule stays valid: the renderer hears `restarting` then `restarted`.
 * More than `restarts` failures inside `windowMs` and it gives up with `error`, as before; `restart()` (RETRY) starts
 * it again.
 * Before this, one failure left the studio silent until the page was reloaded: every launch queued and never
 * started, on every project. `log(line)` records each failure, with the end of the process's stderr.
 */
function supervise(binary, simulated, deliver, { log = () => {}, output = null, restarts = 3, windowMs = 60000, stallMs = 4000, dsp = false } = {}) {
  let reservedPush = false;
  let current, stopped = false, frame = 0, lastClock = 0, started = false, recent = [], lastTick = Date.now();
  let resumed = 0, logged = { dropped: 0, at: 0 }, lastOutput = '';
  const watchdog = setInterval(() => {
    const now = Date.now(), late = now - lastTick > 1500;
    lastTick = now;
    // A late tick means this process was not running either (the Mac slept, the main thread blocked): the clocks
    // queued meanwhile have not been read yet, and its writes have not been flushed, so judge from the next tick.
    if (late) { lastClock = now; resumed = now; return; }
    if (stopped || !started || !current) return;
    if (now - lastClock > stallMs) { failed(current, `Audio clock stopped for ${Math.round((now - lastClock) / 1000)} s`); return; }
    const b = current.backlog();
    const unread = now - Math.max(b.progress, resumed);
    if (b.bytes > 0 && unread > stallMs) {
      failed(current, `Audio process is unresponsive (input unread for ${(unread / 1000).toFixed(1)} s, ${kib(b.bytes)} KiB queued, ${b.rings} rings)`);
      return;
    }
    // Dropped blocks are audible: say so in the log, at most every 10 s.
    if (b.dropped > logged.dropped && now - logged.at > 10000) {
      log(`audio input backlog: dropped ${b.dropped - logged.dropped} late blocks (${kib(b.bytes)} KiB queued, ${b.rings} rings)`);
      logged = { dropped: b.dropped, at: now };
    }
  }, 500);
  watchdog.unref?.();

  function spawnOne(startFrame) {
    const e = engine(binary, simulated, ev => {
      if (e !== current) return;
      if (ev.t === 'error') { failed(e, ev.message); return; }
      if (ev.t === 'output') logOutput(ev.output);
      deliver(ev);
    }, { startFrame, output, dsp, reservePush:reservedPush, onClock: f => { if (e === current) { frame = Math.max(frame, f); lastClock = Date.now(); } } });
    current = e;
    lastClock = Date.now();
    logged = { dropped: 0, at: 0 };
    e.ready.catch(() => {});
    return e;
  }

  // Where the sound goes, each time that changes: the first thing to know about a report of silence.
  function logOutput(o) {
    const line = o.id === null ? `no output device (${o.error ?? 'none found'}): running in silence`
      : `output: ${o.name} (${o.rate} Hz, ${o.channels} ch)${o.missing ? `, the system default: the chosen device is not available${o.error ? ` (${o.error})` : ''}` : ''}${o.muted ? ', muted by the system' : ''}${o.capture ? `, may be captured by ${o.capture}` : ''}`;
    if (line !== lastOutput) log(line);
    lastOutput = line;
  }

  function failed(e, message) {
    if (stopped || e !== current) return;
    const tail = e.stderr().trim().split('\n').slice(-5).join(' | ');
    log(`audio failed: ${message}${tail ? ` (stderr: ${tail})` : ''}`);
    e.stop();
    current = undefined;
    const now = Date.now();
    recent = recent.filter(t => now - t < windowMs);
    if (!started || recent.length >= restarts) {
      log(started ? `audio gave up after ${recent.length + 1} failures in ${Math.round(windowMs / 1000)} s` : 'audio did not start');
      deliver({ t:'error', message });
      return;
    }
    recent.push(now);
    respawn(message);
  }

  function respawn(message) {
    // The clock kept running in the world meanwhile: start a little past where it was, on a block boundary.
    const behind = lastClock ? Math.round((Date.now() - lastClock) / 1000 * RATE) : 0;
    const from = Math.ceil((frame + behind + RATE / 10) / BLOCK) * BLOCK;
    deliver({ t:'restarting', message });
    const e = spawnOne(from);
    e.ready.then(driver => {
      if (e !== current || stopped) return;
      started = true;
      log(`audio restarted at frame ${from} (${driver})`);
      deliver({ t:'restarted', message, driver, frame: from });
    }, () => {});
  }

  const first = spawnOne(0);
  const ready = first.ready.then(driver => { started = true; lastClock = Date.now(); return driver; });
  return {
    get pid() { return current?.pid; },
    ready,
    stop() { stopped = true; clearInterval(watchdog); current?.stop(); current = undefined; },
    acknowledge() { current?.acknowledge(); },
    send(m) { current?.send(m); },
    input(arm, device = null) { return current ? current.input(arm, device) : Promise.reject(new Error('Audio input unavailable')); },
    async reservePush(on) {
      // On a restart, never let the new helper open ports Web MIDI is already using.
      if (!on) reservedPush = false;
      if (!current) throw new Error('Audio unavailable');
      await current.reservePush(on);
      reservedPush = on;
    },
    /** Choose the output (null: the system default). Kept for the next start of the process too. */
    output(device) { output = device; current?.output(device); },
    unmute() { current?.unmute(); },
    /** RETRY: start the engine again now, whatever state it is in (it may never have started), with a fresh failure budget. */
    restart() {
      if (stopped) return false;
      recent = [];
      const old = current;
      current = undefined;
      old?.stop();
      log('audio restart requested');
      respawn('restarted on request');
      return true;
    },
  };
}

/** The sound devices: { outputs, inputs }, each [{ id, name, bluetooth, default }]. A run of its own, beside the one that plays. */
function devices(binary, simulated) {
  return new Promise((resolve, reject) => {
    execFile(binary, ['--list-devices', ...(simulated ? ['--test-clock'] : [])], { windowsHide:true, timeout:10000, maxBuffer:1 << 20 }, (e, stdout) => {
      if (e) { reject(new Error('The sound devices could not be listed')); return; }
      try { resolve(JSON.parse(stdout.trim().split('\n').at(-1))); } catch (err) { reject(err); }
    });
  });
}

module.exports = { engine, encode, supervise, devices, deviceId, PcmRoutes };
