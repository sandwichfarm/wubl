import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { counts, settings } from './plan.mjs';
import { readJson, sha } from './manifest.mjs';
import { marker } from './stage-copy.mjs';

const hash = /^[a-f0-9]{64}$/;
export const roundMinutes = 45;

function checkProcessor(change) {
  assert.ok(['acid','fx-saturate'].includes(change.kind));
  assert.match(change.review, hash, 'Missing requalification evidence');
  for (const value of [change.before,change.after]) {
    assert.match(value.pin, hash, 'Missing package pin');
    if (value.script) assert.match(value.script, hash);
  }
  assert.notEqual(change.before.pin, change.after.pin, 'Expected one changed processor');
  assert.equal(!!change.before.script, !!change.after.script, 'Cannot add or remove a placement');
  if (change.before.script) assert.equal(change.kind, 'fx-saturate');
}

export function followupPlan(hypothesis) {
  const {round, baseline, target, kind, count, evidence, checks, processor} = hypothesis;
  assert.ok([1,2].includes(round), 'At most two optimization rounds');
  assert.ok(baseline === 0 || baseline === 1 && round === 2, 'Invalid baseline');
  assert.ok(['browser','desktop'].includes(target), 'One host required');
  assert.ok(kind === 'capacity' ? counts.includes(count) : kind === 'sustained' && count === 64);
  for (const key of ['hypothesis','change']) assert.ok(typeof hypothesis[key] === 'string' && hypothesis[key].trim());
  assert.match(evidence.sha256, hash);
  assert.match(evidence.path, /^(?:report\.json|[A-Za-z0-9-]+\/(?:diagnostics\/)?raw\.jsonl)$/);
  assert.ok(Array.isArray(checks) && checks.length, 'Record the regression checks');
  for (const check of checks) {
    assert.ok(check.name && check.passed === true, 'Failed regression check');
    assert.match(check.sha256, hash, 'Missing regression evidence');
  }
  if (processor) checkProcessor(processor);
  const orders = round === 1 ? ['ba','ab','ab','ba'] : ['ab','ba','ba','ab'];
  const jobs = orders.flatMap((order,index) => [...order].map((token,i) => {
    const variant = token === 'b' ? 'before' : 'after';
    return {
      id:'round-'+round+'-'+(index+1)+'-'+variant, trial:index+1, variant, position:i+1,
      series:'round', bucket:'round', arm:'I', target, kind, count,
    };
  }));
  return { hypothesis, orders, jobs, settings, minutes:roundMinutes };
}

export function validateVariants(plan, before, after) {
  const { processor, target } = plan.hypothesis;
  assert.equal(before.harnessDigest, after.harnessDigest, 'Changed instrumentation');
  assert.deepEqual(before.runtime, after.runtime, 'Runtime changed');
  for (const arm of 'ABCD') assert.deepEqual(before.builds[arm], after.builds[arm], 'Frozen control changed');
  assert.equal(before.policy.workers, after.policy.workers, 'Changed placement policy');
  const expected = [...before.policy.pins];
  if (processor?.before.script) {
    const i = expected.indexOf(processor.before.script);
    assert.ok(i >= 0, 'Unknown processor script');
    expected[i] = processor.after.script;
  }
  assert.deepEqual(after.policy.pins, expected, 'Changed a different eligible worker');
  const a = before.builds.I, b = after.builds.I;
  assert.ok(a[target] && b[target], 'Treatment unavailable');
  assert.notEqual(a.revision, b.revision, 'Commit the isolated change before the round');
  assert.deepEqual(a.stage.receipt.runtime, b.stage.receipt.runtime, 'Different executable runtime');
  assert.ok(a[target].buildHash !== b[target].buildHash || a[target].helperHash !== b[target].helperHash,
    'No changed application bytes');
}

export function checkFrozen(config, frozen, current) {
  assert.equal(sha(readFileSync(config)), frozen.configDigest, 'Wrong prior configuration');
  const {root} = readJson(config).builds.I;
  const previous = frozen.builds.I;
  for (const field of ['revision','browser','desktop','plain']) {
    assert.deepEqual(current[field], previous[field], 'Frozen build changed');
  }
  assert.equal(sha(readFileSync(join(root,marker))), previous.stage.sha256, 'Previous stage altered');
}

function normalPlacement(row, processor) {
  const { workers, eligible, indices, workerPins } = row.placement;
  const change = processor?.[row.variant];
  const pins = workerPins.map(({id,index,hash,script}) => {
    if (change?.script) {
      assert.equal(hash, change.pin);
      assert.equal(script, change.script);
      return {id,index};
    }
    return {id,index,hash,script};
  });
  return {workers,eligible,indices,pins};
}

export function matchedTreatments(before, after, processor) {
  assert.deepEqual(normalPlacement(before,processor), normalPlacement(after,processor), 'Actual placement changed');
  const expected = { ...before.artifacts };
  if (processor) {
    const key = processor.kind + '/iframe';
    assert.equal(expected[key], processor.before.pin, 'Different starting processor');
    expected[key] = processor.after.pin;
  }
  assert.deepEqual(after.artifacts,expected,'Unexpected guest revision');
}
