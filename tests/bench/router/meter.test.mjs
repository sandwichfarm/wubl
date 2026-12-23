import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { meter } from './meter.mjs';

afterEach(() => { delete globalThis.__wublRouterMeter; });

function fixture() {
  const events = [];
  const hooks = { sendToNapplet(id, message) {
    events.push({ id, message });
    if (id === 'missing') throw Error('missing');
    return id !== 'closed';
  } };
  const registry = new Map();
  const authorize = () => true;
  const create = meter((hook, registrations, permit, wrap) => {
    assert.equal(registrations, registry);
    assert.equal(permit, authorize);
    const prepare = wrap((message, max) => {
      assert.equal(max, 17);
      return message;
    });
    return { handleMessage(id, message) {
      if (message.nested) this.handleMessage(id, emit('block'));
      return hook.sendToNapplet(id, prepare(message, 17));
    } };
  });
  const api = create(hooks, registry, authorize);
  return { api, events, timing: globalThis.__wublRouterMeter };
}

function emit(type) { return { type: 'inc.channel.emit', payload: { type } }; }

test('records only the measuring interval and leaves callbacks and return values intact', () => {
  const { api, events, timing } = fixture();
  const request = emit('render');
  assert.equal(api.handleMessage('ready', request), true);
  timing.begin();
  api.handleMessage('ready', { type: 'inc.channel.close' });
  assert.equal(api.handleMessage('closed', request), false);
  assert.throws(() => api.handleMessage('missing', emit('block')), /missing/);
  api.handleMessage('ready', { type: 'inc.channel.emit' });
  const sample = timing.finish();
  api.handleMessage('after', request);
  assert.equal(events.length, 6);
  assert.equal(events[2].message, request);
  for (const kind of ['render', 'block', 'other']) {
    const { messages, deliveries, totalMs, sendMs, prepareMs } = sample[kind];
    assert.deepEqual([messages, deliveries], [1, 1]);
    assert.ok(sendMs >= 0 && prepareMs >= 0 && totalMs >= Math.max(sendMs, prepareMs));
  }
  assert.equal(timing.finish(), undefined);
});

test('a nested dispatch restores the enclosing message attribution', () => {
  const { api, events, timing } = fixture();
  timing.begin();
  api.handleMessage('ready', { ...emit('render'), nested: true });
  const { render, block, other } = timing.finish();
  assert.deepEqual(events.map(e => e.message.payload.type), ['block', 'render']);
  assert.deepEqual([render.deliveries, block.deliveries, other.deliveries], [1, 1, 0]);
  timing.begin();
  assert.equal(timing.finish().render.messages, 0);
});
