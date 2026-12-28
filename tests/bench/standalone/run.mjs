import assert from 'node:assert/strict';
import { parseArgs } from 'node:util';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { schedule, settings, budgets, totalMinutes, series } from './plan.mjs';
import { manifest, readJson } from './manifest.mjs';
import { execute } from './operator.mjs';
import { approvedPlan, writeJson, locked, openJournal, verifyJournal } from './journal.mjs';
import { summarize } from './report.mjs';
import { pack, unpack } from './archive.mjs';
import { runTune } from './tune.mjs';
import { reviewRounds } from './rounds.mjs';

export function argumentsFor(args) {
  const text = { type:'string' }, flag = { type:'boolean' };
  const { values } = parseArgs({ args, options:{
    config:text, out:text, only:text, replace:text, pack:text, unpack:text,
    execute:flag, check:flag, report:flag,
  } });
  const actions = ['execute','check','report','pack','unpack'].filter(k => values[k]);
  assert.ok(actions.length <= 1, 'Choose one action');
  const action = actions[0] ?? 'plan';
  if (values.only) assert.ok(series.includes(values.only), 'Unknown series');
  if (values.replace) assert.ok(values.execute && !values.only, 'Use --replace with --execute only');
  if (['execute','check','pack'].includes(action)) assert.ok(values.config, '--config required');
  if (['execute','report','pack','unpack'].includes(action)) assert.ok(values.out, '--out required');
  const path = value => value ? resolve(value) : undefined;
  return { action, config:path(values.config), out:path(values.out), pack:path(values.pack),
    unpack:path(values.unpack), only:values.only, replace:values.replace };
}

export async function interruptible(run) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    return await run(controller.signal);
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

function report(out) {
  const state = readJson(join(out,'journal.json'));
  verifyJournal(out, state);
  const summary = summarize(out, state);
  writeJson(join(out,'report.json'), summary);
  const rounds = reviewRounds(out,state.manifest);
  return { complete:summary.complete, paused:state.paused, series:summary.series, rounds };
}

export async function main(args) {
  if (args[0] === 'tune') return runTune(args.slice(1),interruptible);
  const options = argumentsFor(args);
  if (options.action === 'plan') {
    return { totalMinutes, budgets, settings, ...approvedPlan(), jobs:schedule(options.only) };
  }
  if (options.action === 'check') return manifest(options.config);
  if (options.action === 'unpack') unpack(options.unpack, options.out);
  return locked(options.out, async () => {
    if (options.action === 'execute') await interruptible(signal => {
      const journal = openJournal(options.out, manifest(options.config), Date.now());
      return execute({ ...options, signal }, journal);
    });
    if (options.action === 'pack') {
      report(options.out);
      const index = pack(options.out, options.config, options.pack);
      return { files:index.files.length, gzipBytes:index.archiveBytes };
    }
    return report(options.out);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const result = await main(args);
  console.log(JSON.stringify(result, null, 2));
  if (!result.series && result.complete === false) process.exitCode = 1;
  if (result.series) {
    const { only } = argumentsFor(args);
    const entries = only ? [result.series[only]] : Object.values(result.series);
    if (entries.some(r => !r.complete || r.failed.length) || result.rounds.some(r => !r.complete)) process.exitCode = 1;
  }
}
