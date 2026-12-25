// node tests/parity/actions.mjs --reference=../wubl-before [--platform=web|desktop|both] [--control]
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { compareCatalog } from './actions/bindings.mjs';
import { matrix } from './actions/matrix.mjs';
import { signedInstrument } from './actions/modules.mjs';
import { replayActions } from './actions/replay.mjs';
import { sourceTone } from './actions/samples.mjs';
import { revision, verifyReference } from './reference.mjs';
import { visit } from './upgrade/session.mjs';

const { values } = parseArgs({ options: {
  reference: { type: 'string' }, platform: { type: 'string', default: 'both' }, control: { type: 'boolean' },
} });
assert.ok(values.reference, 'Supply a built --reference=<directory>');
assert.ok(['web', 'desktop', 'both'].includes(values.platform));
const base = resolve(values.reference);
verifyReference(base);
const candidate = values.control ? base : resolve('.');
const tone = await sourceTone(base);
const instrument = await signedInstrument(base);
const output = resolve('test-results/parity/actions');
await mkdir(output, { recursive: true });

async function record(platform, root, ported) {
  const profile = await mkdtemp(join(tmpdir(), 'wubl actions '));
  try {
    return await visit({ platform, root, profile, ported, engine: 'chromium' }, page =>
      replayActions(page, { platform, ported, tone, instrument, root }));
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

async function compare(platform) {
  const label = platform + (values.control ? '-control' : '');
  const file = suffix => join(output, label + suffix);
  for (const suffix of ['.json', '.md']) await rm(file(suffix), { force: true });
  const before = await record(platform, base, false);
  const after = await record(platform, candidate, !values.control);
  const extensions = values.control ? undefined : compareCatalog(before, after);
  if (values.control) assert.deepEqual(after.catalog, before.catalog, 'Tool definitions changed');
  const approvalStillVisible = { before: before.approvalStillVisible, after: after.approvalStillVisible };
  assert.ok(!approvalStillVisible.after || approvalStillVisible.before, 'Approval card newly stale after completion');
  const summary = { revision, platform, control: !!values.control, hits: after.hits, catalog: after.catalog, extensions,
    referenceCatalog: before.catalog, supplemental: after.supplemental,
    builds: { before: before.builds, after: after.builds }, signedGuest: instrument.hash,
    extra: after.extra, before: before.steps, after: after.steps, approvalStillVisible };
  await writeFile(file('.json'), JSON.stringify(summary, null, 2) + '\n');
  assert.equal(after.snapshots.length, before.steps.length);
  assert.equal(after.steps.length, before.steps.length + after.supplemental.length);
  assert.deepEqual(after.steps.slice(before.steps.length), after.supplemental);
  for (const [i, step] of before.steps.entries()) {
    if (step.sha !== after.steps[i].sha) {
      const expected = before.snapshots[i], actual = after.snapshots[i];
      let offset = 0;
      while (offset < expected.length && expected[offset] === actual[offset]) offset++;
      const field = expected.slice(0, offset).match(/"[A-Za-z0-9_]+":/g)?.slice(-4).join(' ');
      assert.fail('Step ' + (i + 1) + ' ' + step.label + ' differs at ' + offset + ' after ' + field);
    }
    assert.deepEqual(after.steps[i], step);
  }
  const { text, totals } = matrix(summary);
  await writeFile(file('.md'), text);
  console.log(JSON.stringify({ label, checkpoints: before.steps.length, ...totals, candidateOnly: after.extra.length, hits: after.hits }));
}

for (const platform of values.platform === 'both' ? ['web', 'desktop'] : [values.platform]) await compare(platform);
