import assert from 'node:assert/strict';
import test from 'node:test';
import { failedBenchTiming } from './fixtures/production-bench.mjs';

const kind = 'fx-saturate';
function pageWith(bench) {
  return { evaluate(fn, arg) {
    globalThis.window = { __wubl: { bench } };
    try { return fn(arg); }
    finally { delete globalThis.window; }
  } };
}

test('a failed effect check preserves the rounded scenario values and excludes guest text', async () => {
  const cpu = { ms_per_block: 0.21, worst: 'sameness', scenarios: { silence: 0, sameness: 0.751, load: 0.32 } };
  const timing = { cpu, rendered_s: 2.4, took_ms: 72 };
  const page = pageWith({ kind, test: { ...timing, checks: [{ detail: 'private' }] } });
  assert.deepEqual(await failedBenchTiming(page, kind, true), timing);
  const malformed = { worst: 'private', scenarios: { private: 1, silence: 'private', load: Infinity } };
  const bad = pageWith({ kind, test: { cpu: malformed, rendered_s: -1 } });
  assert.deepEqual(await failedBenchTiming(bad, kind, true), {
    rendered_s: null, took_ms: null,
    cpu: { ms_per_block: null, worst: null, scenarios: { silence: null, load: null } },
  });
});

test('a timeout, changed selection or lost page leaves the original failure intact', async () => {
  let attempts = 0;
  const lost = { async evaluate() { attempts++; throw new Error('page gone'); } };
  assert.equal(await failedBenchTiming(lost, kind, false), null);
  assert.equal(attempts, 0);
  assert.equal(await failedBenchTiming(lost, kind, true), null);
  assert.equal(attempts, 1);
  assert.equal(await failedBenchTiming(pageWith({ kind: 'fx-eq', test: { cpu: {} } }), kind, true), null);
  assert.equal(await failedBenchTiming(pageWith({ kind }), kind, true), null);
});

test('a report without scenarios still preserves the overall device mean', async () => {
  const page = pageWith({ kind, test: { cpu: { ms_per_block: 0.861 } } });
  assert.deepEqual(await failedBenchTiming(page, kind, true), {
    rendered_s: null, took_ms: null,
    cpu: { ms_per_block: 0.861, worst: null, scenarios: {} },
  });
});
