import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { schedule, settings, budgets, totalMinutes, series } from './plan.mjs';
import { manifest, readJson } from './manifest.mjs';
import { execute } from './operator.mjs';
import { writeJson, locked, openJournal } from './journal.mjs';
import { summarize } from './report.mjs';
import { pack } from './archive.mjs';

export function argumentsFor(args) {
  const text = { type:'string' }, flag = { type:'boolean' };
  const { values } = parseArgs({ args, options:{
    config:text, out:text, only:text, replace:text, pack:text,
    execute:flag, check:flag, report:flag,
  } });
  const actions = ['execute','check','report','pack'].filter(k => values[k]);
  assert.ok(actions.length <= 1, 'Choose one action');
  const action = actions[0] ?? 'plan';
  if (values.only) assert.ok(series.includes(values.only), 'Unknown series');
  if (values.replace) assert.ok(values.execute && !values.only, 'Use --replace with --execute only');
  if (action !== 'plan' && action !== 'report') assert.ok(values.config, '--config required');
  if (['execute','report','pack'].includes(action)) assert.ok(values.out, '--out required');
  const path = value => value ? resolve(value) : undefined;
  return { action, config:path(values.config), out:path(values.out), pack:path(values.pack),
    only:values.only, replace:values.replace };
}

async function measure(options) {
  const { out, config } = options;
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    const journal = openJournal(out, manifest(config), Date.now());
    await execute({ ...options, signal:controller.signal }, journal);
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

function report(out) {
  const state = readJson(join(out,'journal.json'));
  const summary = summarize(out, state);
  writeJson(join(out,'report.json'), summary);
  return { complete:summary.complete, paused:state.paused, series:summary.series };
}

export async function main(args) {
  const options = argumentsFor(args);
  if (options.action === 'plan') {
    return { totalMinutes, budgets, settings, jobs:schedule(options.only) };
  }
  if (options.action === 'check') return manifest(options.config);
  return locked(options.out, async () => {
    if (options.action === 'execute') await measure(options);
    if (options.action === 'pack') {
      const index = pack(options.out, options.config, options.pack);
      return { files:index.files.length, gzipBytes:index.bytes };
    }
    return report(options.out);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const result = await main(args);
  console.log(JSON.stringify(result, null, 2));
  if (result.series) {
    const { only } = argumentsFor(args);
    const entries = only ? [result.series[only]] : Object.values(result.series);
    if (entries.some(r => !r.complete || r.failed.length)) process.exitCode = 1;
  }
}
