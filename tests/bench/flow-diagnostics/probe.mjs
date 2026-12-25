// Bundled into a Playwright evaluation in the trusted Studio page. No guest uses browser APIs here.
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
  return payload => new Promise((resolve, reject) => {
    if (fault || reply) return reject(fault ?? new Error('Already busy'));
    reply = resolve;
    fail = reject;
    if (payload) handle.send(payload, true);
    else {
      handle.onClosed(failed);
      handle.onMessage(receive);
    }
  });
}

async function mount(index, fixture, handles) {
  const { source, options, projection } = fixture;
  const start = performance.now();
  const handle = await window.__wubl.studio.host.mount('probe-' + index, source, options);
  handles.push(handle);
  if (handle.hash !== options.hash) throw Error('Wrong guest digest');
  if (projection && (handle.protocol !== 'flow' || handle.projection !== projection)) throw Error('Wrong binding');
  const request = connect(handle);
  const hello = await request();
  if (hello.type !== 'hello' || hello.role !== 'effect' || !hello.encodings.includes('f32')) throw Error('Bad hello');
  const ready = await request(configure);
  if (ready.type !== 'ready') throw Error('Configuration failed');
  return { request, initMs:performance.now()-start, transport:hello.transport ?? 'inc' };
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
  if (!(block.pcm instanceof Float32Array) || block.pcm.length !== size) throw Error('Wrong PCM');
}

export function verifyPCM(pcm, task, skip) {
  for (let n=0; n<pcm.length/size; n++) {
    const input = source(skip + n);
    for (let i=0; i<size; i++) {
      const expected = task === 'dsp' ? 2*input[i]/(1 + Math.abs(2*input[i])) :
        task === 'restricted' ? 0.5*input[i] : input[i];
      if (!Object.is(pcm[n*size+i], Math.fround(expected))) throw Error('PCM differs');
    }
  }
}

async function digest(pcm) {
  const bytes = await crypto.subtle.digest('SHA-256', pcm);
  return Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('');
}

function directRender(message) {
  const pcm = new Float32Array(size);
  clip(pcm, 0, frames, message);
  return { type:'block', pcm, t0:message.t0, frames };
}

// Prepare inputs before timing and retain every output for exact checks after timing.
async function processAll(spec, instances, direct) {
  const { blocks, warm, task } = spec;
  const inputs = instances.map(() => Array.from({ length:warm+blocks }, (_, i) => render(i, task)));
  const outputs = instances.map(() => new Float32Array(blocks * size));
  const batchMs = [];
  let started;
  for (let i=0; i<warm+blocks; i++) {
    const t = performance.now();
    if (i === warm) started = t;
    const replies = direct ? [directRender(inputs[0][i])] :
      await Promise.all(instances.map((instance, n) => instance.request(inputs[n][i])));
    const elapsed = performance.now() - t;
    if (i >= warm) batchMs.push(elapsed);
    for (const [j, reply] of replies.entries()) {
      checkBlock(reply, i);
      if (i >= warm) outputs[j].set(reply.pcm, (i-warm)*size);
    }
  }
  const elapsedMs = performance.now() - started;
  for (const pcm of outputs) verifyPCM(pcm, task, warm);
  const hashes = await Promise.all(outputs.map(digest));
  if (new Set(hashes).size !== 1) throw Error('Guest outputs differ');
  return { direct, elapsedMs, batchMs, pcm:hashes[0], frames:blocks * frames * instances.length };
}

async function work(spec, handles) {
  const { count, task, fixture, directFirst } = spec;
  if (fixture.projection === 'wasm') fixture.source = Uint8Array.fromBase64(fixture.source);
  const started = performance.now();
  const instances = await Promise.all(Array.from({ length:count }, (_, i) => mount(i, fixture, handles)));
  const allReadyMs = performance.now() - started;
  const observations = [];
  const order = task === 'dsp' ? [directFirst, !directFirst] : [false];
  for (const direct of order) observations.push(await processAll(spec, instances, direct));
  if (new Set(observations.map(obs => obs.pcm)).size !== 1) throw Error('Unequal DSP');
  return { allReadyMs, mounts:instances.map(({ initMs, transport }) => ({ initMs, transport })), observations };
}

export async function run(spec) {
  const handles = [];
  let timeout;
  const deadline = new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Probe timeout')), 45_000); });
  try {
    return await Promise.race([work(spec, handles), deadline]);
  } finally {
    clearTimeout(timeout);
    for (const handle of handles) handle.close();
  }
}
