import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { throughFrames } from '../../scripts/coverage/web-frame-targets.mjs';
import { watchChildren } from '../../scripts/coverage/web-profile.mjs';

const attached = 'Target.attachedToTarget';
const received = 'Target.receivedMessageFromTarget';
const detached = 'Target.detachedFromTarget';
const target = (type, sessionId) => ({ sessionId, targetInfo: { type } });
const worker = target('worker', 'reviewed');
const frame = target('iframe', 'sandbox');

function fixture() {
  const page = new EventEmitter(), errors = [], commands = [], replies = [];
  const targets = throughFrames(page, errors);
  const event = data => page.emit(received, { sessionId: frame.sessionId, message: JSON.stringify(data) });
  const reply = data => event({ method: received, params: { sessionId: worker.sessionId, message: JSON.stringify(data) } });
  page.send = async (method, params) => {
    if (method === 'Target.setAutoAttach') {
      assert.deepEqual(params.filter.map(filter => filter.type), ['iframe', 'worker', 'worklet']);
      return;
    }
    assert.equal(params.sessionId, frame.sessionId);
    const command = JSON.parse(params.message);
    event({ id: command.id, result: {} });
    if (command.method !== 'Target.sendMessageToTarget') {
      commands.push(command.method);
      return;
    }
    assert.equal(command.params.sessionId, worker.sessionId);
    const child = JSON.parse(command.params.message);
    commands.push(child.method);
    // Explicitly hold the census reply. Precise profiling must already be
    // queued by the time the browser replies, or startup can fall in the gap.
    if (child.method === 'Profiler.getBestEffortCoverage') replies.push(child.id);
    else reply({ id: child.id, result: {} });
  };
  return { page, targets, event, errors, commands, replies, reply };
}

test('the processor profiler follows an isolated renderer and queues both startup requests together', async () => {
  const { page, targets, event, errors, commands, replies, reply } = fixture();
  const profiles = [];
  const finish = await watchChildren(targets, profiles, { blobs: true });
  page.emit(attached, frame);
  await setImmediate();
  event({ method: attached, params: worker });
  await setImmediate();
  assert.deepEqual(commands, [
    'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger', 'Debugger.enable', 'Profiler.enable',
    'Profiler.getBestEffortCoverage', 'Profiler.startPreciseCoverage',
  ]);
  assert.equal(replies.length, 1);
  const script = { scriptId: '4', url: 'blob:null/worker', functions: [] };
  reply({ id: replies[0], result: { result: [script] } });
  reply({ method: 'Debugger.scriptParsed', params: { scriptId: '4', hash: 'reviewed' } });
  await setImmediate();
  assert.equal(commands.at(-1), 'Runtime.runIfWaitingForDebugger');
  page.emit(detached, frame);
  assert.throws(() => targets.send('Target.sendMessageToTarget', worker), /Detached worker target/);
  await finish();
  assert.deepEqual(errors, []);
  assert.deepEqual(profiles, [{ realm: 'worker', result: [{ ...script, activation: true, hash: 'reviewed' }] }]);
});

test('a rejected renderer attachment is retained as a profiling failure', async () => {
  const { page, errors, event } = fixture();
  page.send = async (_, { message }) => {
    event({ id: JSON.parse(message).id, error: { message: 'renderer rejected' } });
  };
  page.emit(attached, frame);
  await setImmediate();
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /renderer rejected/);
});
