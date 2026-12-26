import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { digest } from '../../scripts/coverage/source-identity.mjs';
import { checkProgram, processorInstances, sampleLoop, workerSample } from '../../scripts/coverage/web-processor.mjs';
import { watchChildren } from '../../scripts/coverage/web-profile.mjs';

const source = 'function work() { return 7; }\nwork();';
const prefix = '/* 🜃 */ const install = () => {\n';
const code = prefix + source + '\n}; install();';
const offset = prefix.length;
const identity = checkProgram(source, { code, offset });
const end = offset + source.length;

const span = (startOffset, endOffset, count) => ({ startOffset, endOffset, count });
const fn = (functionName, ...ranges) => ({ functionName, ranges, isBlockCoverage: true });

function profile(count = 1) {
  return {
    scriptId: '4', url: 'blob:null/isolated', realm: 'worker', hash: digest(code),
    functions: [
      fn('', span(0, code.length, 1)),
      fn('install', span(prefix.indexOf('()'), end + 2, count)),
      fn('work', span(offset, end - 8, count)),
      fn('unrelated', span(end + 2, code.length, count)),
    ],
  };
}

test('the exact UTF-16 entry span retains only worker-local ranges and combines deltas', () => {
  const projection = workerSample(identity, [profile(1), profile(2)]);
  assert.deepEqual(projection.functions, [
    fn('', span(0, source.length, 3)),
    fn('work', span(0, source.length - 8, 3)),
  ]);
  assert.equal(identity.hash, digest(code));
  assert.throws(() => checkProgram(source, { code, offset: offset + 1 }), /Wrong worker entry offset/);
  assert.throws(() => checkProgram(source, { code: code + source, offset }), /Ambiguous/);
  assert.throws(() => checkProgram('', { code, offset }), /Missing worker/);
});

test('a different blob, wrong realm or uncalled entry cannot satisfy the worker gate', () => {
  const original = profile();
  const wrong = [{ ...original, realm: 'page' }, { ...original, hash: digest(code + ' ') },
    { ...original, url: 'blob:https://example.invalid/same-bytes' },
    { ...original, url: 'https://never.invalid/asset.js' }];
  assert.throws(() => workerSample(identity, wrong), /No observed worker/);
  assert.throws(() => workerSample(identity, [profile(0)]), /never executed/);
  const missing = profile();
  missing.functions.splice(1, 1);
  assert.throws(() => workerSample(identity, [missing]), /Expected one worker callback/);
  const invalid = profile();
  invalid.functions[2].ranges[0].endOffset = end + 1;
  assert.throws(() => workerSample(identity, [invalid]), /Range outside/);
  const overflow = profile();
  overflow.functions[1].ranges[0].endOffset = code.length + 1;
  assert.throws(() => workerSample(identity, [overflow]), /outside verified/);
  const negative = profile(-1);
  assert.throws(() => workerSample(identity, [negative]), /Invalid worker counter/);
  const erased = profile();
  erased.functions[1].ranges = [];
  assert.throws(() => workerSample(identity, [erased]), /Empty worker profile/);
});

test('all four worker instances need activation and precise counters under distinct opaque URLs', () => {
  const workers = Array.from({ length: 4 }, (_, n) => ({ ...profile(), url: 'blob:null/worker-' + n }));
  assert.equal(processorInstances(identity, workers).length, 4);
  const fewer = workers.slice(1);
  assert.throws(() => processorInstances(identity, [...fewer, fewer[0]]), /four independently observed/);
  assert.throws(() => processorInstances(identity, [...workers, { ...profile(), url: 'blob:null/extra' }]),
    /four independently observed/);
  assert.throws(() => processorInstances(identity, [...fewer, { ...workers[0], activation: true }]), /No precise/);
  assert.throws(() => processorInstances(identity, [...fewer, { ...profile(0), url: workers[0].url }]), /never executed/);
});

test('DSP evidence excludes module setup, controls, loop headers and ambiguous methods', () => {
  const setup = 'const setup = 1;\n';
  const loop = 'for (let i=0; i<n; i++) {\nrun(i);\n}\n';
  const effect = 'const effect = { param() {\n' + loop + '}, render(n: number) {\n' + loop + '} };';
  assert.deepEqual(sampleLoop(setup + effect), [8, 8]);
  assert.throws(() => sampleLoop(setup), /Expected one/);
  assert.throws(() => sampleLoop(effect + effect), /Expected one/);
  assert.throws(() => sampleLoop(effect.replaceAll('\n', ' ')), /loop body/);
});

test('startup proves callback activation without promoting a function hit to a statement', () => {
  const activation = { ...profile(), activation: true };
  assert.throws(() => workerSample(identity, [activation]), /No precise worker execution/);
  const coarse = profile();
  for (const fn of coarse.functions) fn.isBlockCoverage = false;
  assert.throws(() => workerSample(identity, [coarse]), /No precise worker execution/);
  const work = { ...profile(), functions: [profile().functions[2]] };
  const measured = workerSample(identity, [activation, work]);
  assert.equal(measured.functions[0].ranges[0].count, 0);
  assert.equal(measured.functions[1].ranges[0].count, 1);
});

async function session(startup = false) {
  const cdp = new EventEmitter(), samples = [];
  const sessionId = 'processor';
  const { hash, realm, ...raw } = profile();
  assert.equal(realm, 'worker');
  const event = data => cdp.emit('Target.receivedMessageFromTarget', { sessionId, message: JSON.stringify(data) });
  cdp.send = async (method, args) => {
    if (method !== 'Target.sendMessageToTarget') return;
    const request = JSON.parse(args.message);
    const record = startup && request.method === 'Profiler.getBestEffortCoverage';
    event({ id: request.id, result: { result: record ? [raw] : [] } });
  };
  const finish = await watchChildren(cdp, samples, { blobs: true });
  const [attach] = cdp.listeners('Target.attachedToTarget');
  await attach({ sessionId, targetInfo: { type: 'worker' } });
  if (!startup) event({ result: { result: [raw] } });
  assert.equal(samples.length, 0);
  return { samples, finish, parse: () => event({ method: 'Debugger.scriptParsed', params: { ...raw, hash } }) };
}

test('a blob counter waits for its own digest and fails closed if the digest never arrives', async () => {
  const accepted = await session();
  accepted.parse();
  await accepted.finish();
  assert.deepEqual({ ...accepted.samples[0].result[0], realm: accepted.samples[0].realm }, profile());
  const early = await session(true);
  early.parse();
  await early.finish();
  assert.equal(early.samples[0].result[0].activation, true);
  const lost = await session();
  await assert.rejects(lost.finish(), /Worker profiling failed/);
});
