// Bundled for evaluation in the trusted Studio page. All arms use the same
// interval, ownership and generated-sample checks in this synthetic consumer.
import { clip } from './kernels.mjs';

const frames = 512, size = 2 * frames;
const configure = { type:'configure', protocol:'0.6.0', channels:2, sampleRate:48000, blockFrames:frames, encoding:'f32' };

function connect(handle) {
  let reply, fail, fault;
  function failed(reason) {
    fault = new Error(reason);
    fail?.(fault);
  }
  function receive(message) {
    if (message.type === 'fault') return failed('Guest fault');
    if (!reply) return failed('Unexpected guest reply');
    const current = reply;
    reply = fail = undefined;
    current(message);
  }
  const request = payload => new Promise((resolve, reject) => {
    if (fault || reply) return reject(fault ?? new Error('Already busy'));
    reply = resolve;
    fail = reject;
    if (payload) handle.send(payload, true);
    else {
      handle.onClosed(failed);
      handle.onMessage(receive);
    }
  });
  return { request, check() { if (fault) throw fault; } };
}

async function mount(index, fixture, group) {
  const { source, options, projection } = fixture;
  const start = performance.now();
  const handle = await group.host.mount('probe-' + index, source, options);
  // A sibling may have failed while this mount was pending.
  if (group.closed) {
    handle.close();
    throw Error('Probe retired');
  }
  group.handles.push(handle);
  const mountedMs = performance.now() - start;
  if (handle.hash !== options.hash) throw Error('Wrong guest digest');
  if (projection && (handle.protocol !== 'flow' || handle.projection !== projection)) throw Error('Wrong binding');
  const { request, check } = connect(handle);
  const hello = await request();
  if (hello.type !== 'hello' || hello.role !== 'effect' || !hello.encodings.includes('f32')) throw Error('Bad hello');
  const helloMs = performance.now() - start;
  const ready = await request(configure);
  if (ready.type !== 'ready') throw Error('Configuration failed');
  const info = {
    mountedMs, helloMs, initMs:performance.now()-start, transport:hello.transport ?? 'inc',
    projection:handle.projection ?? null, hash:handle.hash,
  };
  return { request, check, info };
}

export function source(index) {
  const input = new Float32Array(size);
  for (let i=0; i<size; i++) input[i] = ((31*i + 17*index) % 2048 - 1024) / 1024;
  return input;
}

function render(index, task) {
  const t0 = index * frames;
  const events = task === 'restricted' ? [{ kind:'param', id:'gain', t:t0, value:0.5 }] : [];
  return { type:'render', events, bpm:120, playing:true, frames, t0, input:source(index) };
}

function checkBlock(block, index) {
  if (block.type !== 'block' || block.t0 !== index*frames || block.frames !== frames) throw Error('Wrong interval');
  const pcm = block.pcm;
  if (!(pcm instanceof Float32Array) || pcm.length !== size || !(pcm.buffer instanceof ArrayBuffer) ||
      pcm.byteLength !== pcm.buffer.byteLength || pcm.buffer.resizable) throw Error('Wrong PCM');
  // Every generated input is in [-1,1]. No over-limit dry witness is admissible.
  const bits = new Uint32Array(pcm.buffer);
  for (let i=0; i<size; i++) {
    if ((bits[i] & 0x7fffffff) > 0x40800000) throw Error('Wrong PCM level');
  }
  return pcm;
}

export function verifyPCM(pcm, task, skip) {
  if (pcm.length === 0 || pcm.length % size) throw Error('Wrong PCM size');
  for (let n=0; n<pcm.length/size; n++) {
    const input = source(skip + n);
    for (let i=0; i<size; i++) {
      const expected = task === 'dsp' ? 2*input[i]/(1 + Math.abs(2*input[i])) :
        task === 'restricted' ? 0.5*input[i] : input[i];
      if (!Object.is(pcm[n*size+i], Math.fround(expected))) throw Error('PCM differs');
    }
  }
}

async function verify(blocks, task, skip) {
  const pcm = new Float32Array(blocks.length * size);
  blocks.forEach((value,i) => {
    if (value.length !== size) throw Error('Wrong PCM lifetime');
    pcm.set(value, i*size);
  });
  verifyPCM(pcm, task, skip);
  const bytes = await crypto.subtle.digest('SHA-256', pcm);
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

function directRender(message) {
  const pcm = new Float32Array(size);
  clip(pcm, 0, frames, message);
  return { type:'block', pcm, t0:message.t0, frames };
}

// Keep references in preallocated slots. Concatenation, detachment census,
// exhaustive oracle and digest follow the final timestamp for both paths.
async function processAll(spec, instances, direct) {
  const { blocks, warm, task } = spec;
  const inputs = instances.map(() => Array.from({ length:warm+blocks }, (_, i) => render(i, task)));
  const backing = inputs.map(messages => messages.slice(warm).map(m => m.input.buffer));
  const outputs = instances.map(() => Array(blocks));
  const batchMs = Array(blocks), receiptMs = Array(blocks);
  const send = instances.map(s => direct ? directRender : s.request);
  let started, end;
  for (let i=0; i<warm+blocks; i++) {
    const t = performance.now();
    if (i === warm) started = t;
    const replies = await Promise.all(send.map((request,n) => request(inputs[n][i])));
    const received = performance.now();
    for (let j=0; j<replies.length; j++) {
      const pcm = checkBlock(replies[j], i);
      if (i >= warm) outputs[j][i-warm] = pcm;
    }
    end = performance.now();
    if (i < warm) continue;
    receiptMs[i-warm] = received - t;
    batchMs[i-warm] = end - t;
  }
  const elapsedMs = end - started;
  const returned = new Set(outputs.flatMap(rows => rows.map(pcm => pcm.buffer)));
  if (returned.size !== instances.length * blocks) throw Error('Aliased output');
  const hashes = await Promise.all(outputs.map(output => verify(output,task,warm)));
  if (new Set(hashes).size !== 1) throw Error('Guest outputs differ');
  const detached = backing.map(buffers => buffers.filter(b => b.byteLength === 0).length);
  for (const instance of instances) instance.check();
  return {
    direct, elapsedMs, batchMs, receiptMs, pcm:hashes[0], frames:blocks * frames * instances.length,
    detached, verificationMs:performance.now() - end,
  };
}

function clockStep() {
  let step = Infinity, last = performance.now();
  for (let i=0; i<20000; i++) {
    const now = performance.now();
    if (now > last) step = Math.min(step, now-last);
    last = now;
  }
  return Number.isFinite(step) ? step : null;
}

async function work(spec, group) {
  const { count, task, fixture, directFirst } = spec;
  if (fixture.projection === 'wasm') fixture.source = Uint8Array.fromBase64(fixture.source);
  const clockStepMs = clockStep();
  const started = performance.now();
  const instances = await Promise.all(Array.from({ length:count }, (_, i) => mount(i, fixture, group)));
  const allReadyMs = performance.now() - started;
  const observations = [];
  const order = task === 'dsp' ? [directFirst, !directFirst] : [false];
  for (const direct of order) observations.push(await processAll(spec, instances, direct));
  if (new Set(observations.map(obs => obs.pcm)).size !== 1) throw Error('Unequal DSP');
  return { allReadyMs, mounts:instances.map(s => s.info), clockStepMs, observations };
}

export async function run(spec, host) {
  const group = { handles:[], closed:false, host };
  let timeout;
  const deadline = new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Probe timeout')), 45_000); });
  try {
    return await Promise.race([work(spec, group), deadline]);
  } finally {
    clearTimeout(timeout);
    group.closed = true;
    for (const handle of group.handles) handle.close();
  }
}
