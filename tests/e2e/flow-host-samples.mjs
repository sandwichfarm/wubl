/** Positive sample and sidechain grants on a third-party WASM guest using DeviceHost. */
async function proofArtifact() {
  const hash = document.querySelector('main').dataset.sampleProof;
  const response = await fetch('./assets/' + hash + '.wasm');
  if (!response.ok) throw new Error('Sample proof fixture unavailable');
  return { source: new Uint8Array(await response.arrayBuffer()), hash };
}

function checkState(reply, expected, check) {
  const { id, serial, frames, gain } = expected;
  const { params, device } = reply.state;
  check(reply.id === id && params.gain === gain, id + ' state mismatch');
  check(device.maxBytes === 65536 && device.serial === serial, id + ' negotiated bytes or serial');
  check(device.frames === frames && device.chunks === Math.ceil(frames / 8192), id + ' incomplete transfer');
}

// Binary fractions give every frame and channel an exact f32 reference.
function checkZone(output, source, { zone, sidechain, gain }, check) {
  check(output instanceof Float32Array && output.length === 1024, 'sample block dimensions');
  for (let i = 0; i < output.length; i++) {
    const frame = (i >> 1) - 64;
    const active = source && frame >= 0 && frame < zone.frames;
    const index = (zone.start + frame) * 2 + i % 2;
    const expected = active ? (source[index] + (sidechain?.[i] ?? 0)) * gain : 0;
    check(output[i] === expected, 'sample mismatch at interleaved index ' + i);
  }
}

async function compareEffects(context, input, { attach, check, checkBlock }) {
  let reference;
  for (const projection of ['iframe', 'wasm']) {
    const effect = await attach(context, 'fx-saturate', projection);
    const block = await effect.render({ input: input.slice(), offline: true });
    checkBlock(block, projection + ' sample insert');
    reference ??= block;
    check(block.every((value, i) => Object.is(value, reference[i])), 'sample insert changed PCM');
    effect.handle.close();
  }
}

function at(clock, index, zone, strike) {
  const t0 = clock.t0 + index * clock.frames;
  const t = t0 + 64;
  return { t0, events: [{ ...zone, t }, { ...strike, t }] };
}

async function reload(proof, reference, { clock, check }) {
  const frames = 8192 + 256;
  const pcm = new Float32Array(frames * 2);
  for (let i = 0; i < pcm.length; i++) pcm[i] = (i % 31 - 15) / 64;
  const id = 'sha256:' + '9'.repeat(64);
  const zone = { ...reference.zone, sample: id, start: 8192 - 16 };
  proof.handle.send({ type: 'sample.load', id, frames, pcm });
  const result = await proof.render(at(clock, 3, zone, reference.strike));
  checkZone(result, pcm, { zone, gain: 0.5 }, check);
  checkState(await proof.snapshot('reload'), { id: 'reload', serial: 2, frames, gain: 0.5 }, check);
}

export async function exerciseSampleProof(context, reference, api) {
  const { attach, clock, check } = api;
  const proof = await attach(context, 'sample-proof', 'wasm', await proofArtifact());
  const { handle, hello } = proof;
  check(hello.samples && hello.sidechain, 'missing negotiated sample or sidechain support');
  const { zone, strike, pcm, played } = reference;
  const id = zone.sample;
  const frames = pcm.length / 2;
  const events = [zone, strike];
  const sidechain = Float32Array.from({ length: 1024 }, (_, i) =>
    i % 2 ? -((i >> 1) % 7 + 1) / 32 : ((i >> 1) % 5 + 1) / 64);

  // The queued wet pull is cancelled while the first chunk awaits its ACK.
  // Reuse the same interval for a dry pull to expose any stale wet response.
  handle.send({ type: 'sample.load', id, frames, pcm });
  handle.send({ type: 'render', ...clock, events, sidechain, offline: true });
  context.host.cancelOffline();
  const dry = await proof.render({ events, offline: true });
  checkZone(dry, pcm, { zone, gain: 1 }, check);
  checkState(await proof.snapshot('loaded'), { id: 'loaded', serial: 1, frames, gain: 1 }, check);
  // Compare the shared steady region. Sampler applies its own attack and 64-frame fade.
  check(dry.subarray(144, 512).every((sample, i) => sample === played[144 + i]), 'iframe sampler mismatch');

  handle.send({ type: 'state.set', state: { params: { gain: 0.5 }, device: null } });
  const crossing = { ...zone, start: zone.start - 16 };
  const wet = await proof.render({ ...at(clock, 1, crossing, strike), sidechain });
  checkZone(wet, pcm, { zone: crossing, sidechain, gain: 0.5 }, check);
  checkState(await proof.snapshot('wet'), { id: 'wet', serial: 1, frames, gain: 0.5 }, check);
  await compareEffects(context, wet, api);

  handle.send({ type: 'sample.drop', id });
  const dropped = await proof.render({ ...at(clock, 2, zone, strike), sidechain });
  checkZone(dropped, undefined, { zone, sidechain, gain: 0.5 }, check);
  checkState(await proof.snapshot('dropped'), { id: 'dropped', serial: 1, frames: 0, gain: 0.5 }, check);
  await reload(proof, reference, api);
  handle.close();
}
