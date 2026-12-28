// Publish only complete, source-matched reports. The individual gates remain
// responsible for gathering evidence and selecting their runtime targets.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { guestModules } from '../../flow-guests/build.mjs';
import { checkBuild } from './build.mjs';
import { changedFiles, fraction } from './changed-files.mjs';
import { coverageInventory, requireCoverage } from './rust-gate.mjs';
import { guestInventory, requireGuests } from './rust-guests.mjs';
import { inventoryFiles } from './rust-report.mjs';
import { inventory as crates, root } from './rust-tools.mjs';
import { verifyIdentity, verifyRevision } from './source-identity.mjs';
import { unminifiedGuests, verifyRegistries } from './web-guests.mjs';
import { checkPolicies, policyAsset } from './web-policy.mjs';
import { verifyProcessor } from './web-processor.mjs';
import { verifyLegacy } from './web-legacy.mjs';
import { verifyTemplate } from './web-instrument.mjs';
import { flowJourneys } from './web-journeys.mjs';
import { inventory, scopedLines, uncoveredLines } from './web-report.mjs';
import { replayWeb } from './web-replay.mjs';

function read(name) {
  const path = join(root, 'test-results/coverage', name, 'summary.json');
  const report = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(report.failures, [], 'Failed tests in ' + name);
  return report;
}

async function checkWeb(report) {
  const current = inventory(root, report.base);
  verifyIdentity(report.identity, root, current.sources);
  assert.deepEqual(Object.keys(report.files).sort(), Object.keys(report.identity.files).sort());
  assert.deepEqual(report.unmapped, [], 'Missing Web maps');
  assert.deepEqual(uncoveredLines(report, 'web'), [], 'Uncovered production lines');
  const required = ['unit', 'node', 'browser', 'page', 'worker', 'worklet', 'guest', 'unminifiedGuest',
    'homepage', 'flowHost', 'flowWorker', 'legacyGuest', 'processorWorker', 'flowConformance', 'quickjs', 'fixtures', 'views', 'torusLifecycle'];
  for (const runner of required) assert(report.runners[runner]?.all.lines.covered > 0, 'Missing ' + runner);
  const { runs, measured, unmeasured, unminified, artifacts, instrument } = report.journeys;
  verifyTemplate(root, instrument.identity);
  assert.match(instrument.pcm, /^[0-9a-f]{64}$/);
  for (const name of flowJourneys) assert(runs.some(run => run.name === name && run.status === 0), 'Missing ' + name);
  const { BUNDLED_DEVICES: devices } = await import('../../apps/studio/src/generated/devices.ts');
  const { BUNDLED_DEVICE_PINS: pins } = await import('../../apps/studio/src/generated/device-pins.ts');
  const out = join(root, 'test-results/coverage/extended');
  const { legacyGuest } = replayWeb(out, current, report);
  await verifyLegacy({ root, sources: current.sources, out }, report.journeys.legacy, legacyGuest);
  await verifyProcessor({ root, pins, sources: current.sources, out }, report.journeys.processor);
  const diagnostic = await unminifiedGuests(root, devices);
  const release = await policyAsset(root, devices, true);
  const separate = await policyAsset(root, diagnostic.devices, false);
  assert.deepEqual(release.identity, report.journeys.policy, 'Release policy changed');
  assert.deepEqual(separate.identity, unminified.policy, 'Diagnostic policy changed');
  checkPolicies(release.identity, separate.identity, report.journeys.processor);
  const { BUNDLED_WASM: wasm, BUNDLED_WASM_PINS: wasmPins } = await import('../../apps/studio/src/generated/wasm-devices.ts');
  assert.deepEqual(artifacts, verifyRegistries({ devices, pins, wasm, wasmPins, root }));
  assert.deepEqual([...unmeasured, ...unminified.unmeasured], []);
  for (const ids of [measured, unminified.measured]) assert.deepEqual([...ids].sort(), Object.keys(pins).sort());
}

function checkRust(rust, guests) {
  const engine = ['rust', 'apps/desktop/audio', 'apps/desktop/social'].flatMap(crates);
  const processors = crates('flow-guests');
  verifyIdentity(rust.identity, root, inventoryFiles(engine).map(f => f.path));
  verifyIdentity(guests.identity, root, inventoryFiles(processors).map(f => f.path));
  requireCoverage(rust, coverageInventory(engine));
  requireGuests(guests, guestInventory(processors), guestModules.map(([, file]) => file));
}

function render(web, rust, guests, build) {
  const targets = [
    ['Web, Studio, packages and devices', scopedLines(web, 'web')],
    ['Desktop adapter tests in this collection', scopedLines(web, 'desktop')],
    ['Application asset generators', { ...build.lines.all, addedLines: build.lines.changedLines }],
    ['Engine and desktop Rust', rust.sourceLines],
    ['Native Rust', rust.sourceLines.native],
    ['Studio, worklet and standalone Wasm tests', rust.supplemental.withStudio],
    ['FLOW processors', guests.sourceLines],
    ['Native FLOW processors', guests.sourceLines.native],
    ['Wasm FLOW processors', guests.sourceLines.wasm],
  ];
  return [
    '# FLOW coverage in wubl', '',
    'All four source inventories match [wubl commit ' + web.head + '](https://github.com/sandwichfarm/wubl/commit/' + web.head + ').',
    'The comparison uses `' + web.base + '`. Each inventory identifies the measured bytes by SHA-256.',
    'See the [collection commands](../../../scripts/coverage/flow.md) for reproduction and the scope of each gate.', '',
    '| Target | All mapped lines | Added lines |', '| --- | ---: | ---: |',
    ...targets.map(([label, row]) =>
      '| ' + label + ' | ' + fraction(row) + ' | ' + fraction(row.addedLines) + ' |'), '',
    'Target rows overlap. The source union counts each mapped location once. The generators have their own gate for added executable lines. Generated bindings, third-party libraries and tests are separate.',
    'The Web collection includes desktop adapter tests. The packaged desktop gate runs separately.',
    'The tables list physical additions without a line counter as inclusive ranges. These include types, comments and multiline expressions attributed to another line.',
    'A count of 0/0 means no line counter mapped to that scope.', '',
    '## Web, Studio, packages and devices', '', changedFiles(web),
    'The Web totals include the SINE script embedded in the Workbench template. Strict QuickJS measured '
      + fraction(web.runners.quickjs.all.lines) + ' script lines. Original and instrumented guests returned identical state and stereo samples.', '',
    '## Application asset generators', '', changedFiles(build),
    '## Engine and desktop Rust', '', changedFiles(rust),
    '## FLOW processors', '', changedFiles(guests),
  ].join('\n');
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { write: { type: 'boolean' } } });
  const web = read('extended'), rust = read('rust'), guests = read('guests'), build = read('build');
  assert([rust, guests, build].every(report => report.base === web.base), 'Coverage reports have different comparison bases');
  checkBuild(build);
  await checkWeb(web);
  checkRust(rust, guests);
  verifyRevision(root, web.head, [web.identity, rust.identity, guests.identity, build.identity]);
  const text = render(web, rust, guests, build);
  if (values.write) {
    const directory = join(root, 'docs/performance/flow');
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'coverage.md'), text);
  } else process.stdout.write(text);
}
