// Browser side of the authored examples. A missing application pin selects
// the normal restricted interpreter and its private channel.
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { connect } from '@sandwichfarm/flow/session';
import {
  AUDIO_PROFILE, PROTOCOL_VERSION, decodeAudioResult, decodeDeviceSignal,
  encodeAudioWork, encodeShellSignal,
} from '@wubl/protocol';

const timeoutMs = 5000;
const frames = 128;
const configure = {
  type: 'configure', protocol: PROTOCOL_VERSION, sampleRate: 48000, blockFrames: frames, channels: 2, encoding: 'f32',
};
const render = {
  type: 'render', t0: 0, frames, bpm: 120, playing: true,
  events: [
    { kind: 'param', id: 'level', value: 0.25, t: 1 },
    { kind: 'on', note: 69, vel: 0.8, t: 4 },
    { kind: 'off', note: 69, t: 70 },
    { kind: 'panic', t: 100 },
  ],
};

async function exercise({ html, digest, request }) {
  let session, pending, failure;
  function fail(reason) {
    failure ??= new Error(String(reason));
    pending?.reject(failure);
  }
  function receive(message) {
    if (pending?.type !== message.type) return fail('Unexpected message ' + message.type);
    pending.resolve(message);
    pending = undefined;
  }
  async function expect(type, issue) {
    if (failure) throw failure;
    const timer = setTimeout(() => fail('No ' + type + ' reply'), timeoutMs);
    try {
      return await new Promise((resolve, reject) => {
        pending = { type, resolve, reject };
        if (issue() === false) fail('Request refused');
      });
    } finally { clearTimeout(timer); }
  }
  const binding = await mountIframe({ html, digest, title: 'SINE', container: document.body, timeoutMs, onRevoked: fail });
  const signal = value => session.signal(encodeShellSignal(value));
  const read = id => expect('state', () => signal({ type: 'state.get', id }));
  try {
    const hello = await expect('hello', () => {
      session = connect(binding.port, {
        generation: 1, timeoutMs,
        offer: { profile: AUDIO_PROFILE, minor: 0, rate: configure.sampleRate, capacity: 1, maxBytes: 256 * 1024 },
        onClosed: fail,
        onReady: ({ description }) => receive(decodeDeviceSignal(description)),
        onSignal: (meta, data) => receive(decodeDeviceSignal(meta, data)),
        onResult: result => receive(decodeAudioResult(result)),
      });
    });
    await expect('ready', () => signal({ ...configure, blockFrames: request?.frames ?? frames }));
    const process = work => expect('block', () => session.work(encodeAudioWork(work, hello)) !== undefined);
    if (request) {
      if (request.input) request.input = Float32Array.from(request.input);
      const { pcm } = await process(request);
      return { hello, pcm: [...pcm] };
    }
    const initial = await read('initial');
    if (!signal({ type: 'state.set', state: { params: { level: 2 } } })) fail('State refused');
    const clamped = await read('clamped');
    const block = await process(render);
    const final = await read('trace');
    return { hello, initial, clamped, final, block: { ...block, pcm: [...block.pcm] } };
  } finally {
    session?.close();
    binding.dispose();
  }
}

Object.assign(globalThis, { exercise });
