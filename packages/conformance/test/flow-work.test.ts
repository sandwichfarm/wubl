import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installGuest } from '@sandwichfarm/flow/guest';
import { mountIframe } from '@sandwichfarm/flow/iframe';
import { mountWasm } from '@sandwichfarm/flow/wasm';
import type { RemoteSession } from '@wubl/device/conformance';
import { AUDIO_PROFILE, PROTOCOL_VERSION, ShellSignalReceiver } from '@wubl/protocol';
import { runFlow } from '../src/flow-page.ts';

const inspect = vi.hoisted(() => vi.fn<(session: RemoteSession) => Promise<void>>());
vi.mock('@sandwichfarm/flow/iframe', () => ({ mountIframe: vi.fn() }));
vi.mock('@sandwichfarm/flow/wasm', () => ({ mountWasm: vi.fn() }));
vi.mock('@wubl/device/conformance', () => ({
  B: 2, SR: 48000,
  async runChecks(_hello: unknown, create: () => Promise<RemoteSession>) {
    const session = await create();
    try { await inspect(session); }
    finally { session.dispose(); }
    return { checks: [], msPerBlock: 0 };
  },
}));

const digest = 'a'.repeat(64);
const fixture = { digest, timeoutMs: 1500, source: { html: '<title>Through</title>' } };
const description = {
  type: 'hello', profile: AUDIO_PROFILE, protocol: PROTOCOL_VERSION, transport: 'flow',
  role: 'effect', name: 'Through', params: [], pages: [], reports: true, encodings: ['f32'],
};
const report = { type: 'report', t0: 0, frames: 2, entries: [] };
const render = { type: 'render', t0: 0, frames: 2, events: [], bpm: 120, playing: true };
const claimed = 10_000_000;

const early = {
  unpaired: report,
  changed: { ...description, name: 'Another' },
  reply: { type: 'state', id: 'early', state: {} },
  fault: { type: 'fault', message: 'Refused' },
};
type Scenario = keyof typeof early | 'interval' | 'audio' | 'untimed' | 'samples';
function peer(fault?: Scenario) {
  const { port1, port2 } = new MessageChannel();
  if (fault === 'untimed') {
    port1.addEventListener('message', event => {
      if (event.data.elapsedMs !== undefined) event.data.elapsedMs = undefined;
    });
  }
  const guest = installGuest(port2);
  const receiver = new ShellSignalReceiver((meta, data) => guest.signal(meta, data));
  guest.define(fault === 'samples' ? { ...description, samples: true } : description, {
    signal(meta, data) {
      if (receiver.receive(meta, data)?.type !== 'configure') return;
      guest.signal(fault && Object.hasOwn(early, fault) ? Reflect.get(early, fault) : { type: 'ready' });
    },
    process({ input, output }) {
      output.set(input);
      guest.signal(report);
      if (fault === 'interval') guest.signal({ ...report, t0: 1 });
      if (fault === 'audio') new Float32Array(output.buffer)[0] = 7;
      return { ms: claimed };
    },
  });
  return { port: port1, dispose() { port1.close(); port2.close(); } };
}

function install(fault?: Scenario) {
  vi.mocked(mountIframe).mockImplementation(async () => ({ ...peer(fault), frame: document.createElement('iframe') }));
  vi.mocked(mountWasm).mockImplementation(async () => ({ ...peer(fault), description }));
}

beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('document', { body: {}, createElement: () => ({}) });
  inspect.mockReset();
  install();
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ['reviewed compatibility HTML', { applicationPin: digest }, false],
  ['current SDK', { applicationPin: digest, currentSdk: true }, true],
  ['untrusted document', {}, true],
  ['compiled', { source: { wasm: 'AA==' } }, true],
] as const)('checks reports and preserves borrowed high-level mixer inputs in %s', async (_label, options, timed) => {
  inspect.mockImplementation(async session => {
    const expected = new Float32Array([5, -6.5, 0, -0]);
    const input = expected.slice();
    const replies = await session.send({ ...render, input });
    expect(replies.map(message => message.type)).toEqual(['report', 'block']);
    const block = replies.at(-1);
    if (block?.type !== 'block') throw new Error('missing block');
    expect(block.pcm).toEqual(expected);
    expect(input).toEqual(expected);
    if (timed) expect(block.ms).toBeLessThan(claimed);
    else expect(block.ms).toBe(claimed);
  });
  await runFlow({ ...fixture, ...options });
  expect(inspect).toHaveBeenCalledOnce();
});

it.each(['interval', 'audio', 'untimed'] as const)('discards the entire response on a bad %s', async fault => {
  install(fault);
  inspect.mockImplementation(async session => {
    await expect(session.send({ ...render, input: new Float32Array(4) })).rejects.toThrow('invalid-result');
    expect(session.out.map(message => message.type)).toEqual(['hello', 'ready']);
  });
  await runFlow({ ...fixture, source: { wasm: 'AA==' } });
  expect(inspect).toHaveBeenCalledOnce();
});

it.each([
  ['unpaired', 'Unpaired report'],
  ['changed', 'identity changed'],
  ['reply', 'Unexpected response state'],
  ['fault', 'Refused'],
] as const)('rejects invalid early signal %s', async (scenario, reason) => {
  install(scenario);
  await expect(runFlow(fixture)).rejects.toThrow(reason);
  expect(inspect).not.toHaveBeenCalled();
});

it('retains the sample owner across acknowledgments and enforces the declared capability', async () => {
  const sample = { type: 'sample.load', id: 'x', frames: 32769, pcm: new Float32Array(65538) };
  inspect.mockImplementationOnce(async session => {
    await expect(session.send(sample)).rejects.toThrow('not negotiated');
  });
  await runFlow(fixture);
  install('samples');
  inspect.mockImplementationOnce(async session => {
    await expect(session.send(sample)).resolves.toEqual([]);
    expect(sample.pcm.length).toBe(65538);
  });
  await runFlow(fixture);
  expect(inspect).toHaveBeenCalledTimes(2);
});
