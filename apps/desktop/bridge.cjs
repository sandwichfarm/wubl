const { spawn } = require('node:child_process');

// Mixer rings by capacity: 32 tracks, 8 returns, the master chain (apps/desktop/audio/src/mixer.rs RINGS,
// @wubl/engine mix.ts RINGS).
const RINGS = 41;
const frame = n => Number.isSafeInteger(n) && n >= 0;
const gain = n => Number.isFinite(n) && Math.abs(n) <= 64;
function control(m) {
  const body = Buffer.from(JSON.stringify(m));
  const packet = Buffer.alloc(body.length + 5);
  packet.writeUInt32LE(body.length + 1);
  body.copy(packet,5);
  return packet;
}

// Whitelist fields and operations. Input permission has its own main-process handler.
function encode(m) {
  if (!m) return;
  const { t } = m;
  switch (t) {
    case 'blk': {
      if (!frame(m.track) || m.track >= RINGS || !frame(m.t0) || m.t0 % 512 ||
          !(m.data instanceof Float32Array) || m.data.length !== 1024 || !m.data.every(Number.isFinite)) return;
      const bytes = Buffer.allocUnsafe(4110);
      bytes.writeUInt32LE(4106);
      bytes[4] = 1;
      bytes[5] = m.track;
      bytes.writeBigUInt64LE(BigInt(m.t0),6);
      Buffer.from(m.data.buffer,m.data.byteOffset,m.data.byteLength).copy(bytes,14);
      return bytes;
    }
    case 'gains':
      if (gain(m.master) && m.gains instanceof Float32Array && m.gains.length === RINGS * 2 && m.gains.every(gain)) {
        const direct = m.direct === undefined ? Array(RINGS).fill(1) : Array.from(m.direct, (x) => (x ? 1 : 0));
        if (direct.length === RINGS) return control({t,master:m.master,gains:[...m.gains],direct});
      }
      break;
    case 'expectTracks':
      if (Array.isArray(m.mask) && m.mask.length === RINGS && m.mask.every(x => x === 0 || x === 1)) return control({t,mask:m.mask});
      break;
    case 'click':
      if (frame(m.at)) return control({t,at:m.at,accent:m.accent===true});
      break;
    case 'quiet':
      if (frame(m.until)) return control({t,until:m.until,reset:m.reset===true});
      break;
    case 'flush': return control({t});
    case 'horizon':
      if (m.ms === null || (frame(m.ms) && m.ms >= 1 && m.ms <= 150)) return control({t,ms:m.ms});
  }
}

function engine(binary, simulated, deliver) {
  const child = spawn(binary, simulated ? ['--test-clock'] : [], { windowsHide:true,stdio:['pipe','pipe','inherit'] });
  const ready = Promise.withResolvers();
  let stopped = false, pendingInput, inputs = Promise.resolve(), buffered = Buffer.alloc(0), blocked = false, latest;
  const timer = setTimeout(() => fail(new Error('Audio driver startup timed out')), 10000);

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    pendingInput?.reject(new Error('Audio closed'));
    ready.reject(new Error('Audio closed'));
    child.stdin.end();
    if (child.exitCode === null) child.kill();
  }
  function fail(e) {
    if (stopped) return;
    ready.reject(e);
    deliver({t:'error',message:e.message});
    stop();
  }
  function write(packet) {
    if (!packet || stopped) return;
    if (child.stdin.writableLength > 1024*1024) return fail(new Error('Audio process is unresponsive'));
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
    if (packet[0] !== 0) throw new Error('Unknown audio reply');
    const event = JSON.parse(packet.toString('utf8',1));
    if (event.t === 'ready') { clearTimeout(timer); ready.resolve(event.driver); return; }
    if (event.t === 'error') { fail(new Error(event.message)); return; }
    if (event.t === 'input') {
      if (event.error) pendingInput?.reject(new Error(event.error));
      else pendingInput?.resolve(event.active);
      pendingInput = undefined;
      return;
    }
    // A long renderer task must not queue hundreds of obsolete deadlines.
    if (event.t === 'clock') {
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
  child.on('close',code => fail(new Error('Audio process closed (' + code + ')')));
  return {
    pid:child.pid, ready:ready.promise, stop,
    acknowledge() {
      if (latest) { deliver(latest); latest = undefined; }
      else blocked = false;
    },
    send(m) { write(encode(m)); },
    // One request at a time, in order: a disarm sent while an arm is still opening the device waits for it.
    input(arm) {
      const run = async () => {
        if (stopped) throw new Error('Audio input unavailable');
        const req = pendingInput = Promise.withResolvers();
        write(control({t:'input',arm}));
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

module.exports = { engine, encode };
