// Run after pnpm build. Each journey owns its browser, local servers and exit status.
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { controls } from '../tests/coverage/studio/paths.mjs';

const root = new URL('../', import.meta.url);
const journeys = [
  'run', 'acceptance', 'demo', 'squash', 'routing', 'mixer', 'vocoder', 'prism', 'torus',
  'interactions', 'viewport', 'agent', 'levels', 'agent-passkey', 'agent-chat', 'chat-ux',
  'chat-actions', 'arrange', 'timeline-zoom', 'library', 'push', 'song-file', 'song-file-address',
  'conversations-file', 'audio', 'ears', 'live-listening', 'composition-memory', 'musical-meter',
  'agent-proposals', 'workbench', 'samples', 'mix-tools', 'production-modules', 'sound', 'piano',
  'freeze', 'instruments', 'agent-delegation', 'xruns', 'performance', 'settings', 'export-dialog',
  'export-failure', 'render-controls', 'render-worker', 'nostr', 'licensing', 'discovery-world',
  'discover-previews', 'hashtree', 'keystore', 'feed', 'profile', 'publish-audio',
  ...controls.keys(), 'op1', 'flow-acceptance', 'flow-history',
];

const usage = `node scripts/studio-journeys.mjs [--shard=1/4] [--skip-network] [--list]
  --shard=N/M     Run every Mth journey starting at N, counting from 1.
  --skip-network  Omit the public relay lookup in acceptance only.
  --list          Print the selected commands without launching browsers.`;

function select(shards) {
  if (!shards) return journeys;
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shards[0]);
  if (shards.length !== 1 || !match) throw new Error('Expected one --shard=N/M with positive integers.');
  const index = Number(match[1]), count = Number(match[2]);
  if (index > count || count > journeys.length) throw new Error(`Expected 1 ≤ N ≤ M ≤ ${journeys.length} for --shard=N/M.`);
  return journeys.filter((_, position) => position % count === index - 1);
}

export function journeyCommand(name) {
  if (name === 'flow-acceptance') return ['tests/e2e/acceptance.mjs', '--flow', '--skip-network'];
  if (name === 'op1') return ['tests/e2e/op1.mjs', 'test-results/op1'];
  const area = controls.get(name);
  return area ? ['tests/coverage/studio/check.mjs', area] : [`tests/e2e/${name}.mjs`];
}

export function runJourneys(selected, options, execute = spawnSync) {
  const failed = [];
  let exitCode = 0;
  for (const name of selected) {
    const args = journeyCommand(name);
    if (name === 'acceptance' && options['skip-network']) args.push('--skip-network');
    console.log(`node ${args.join(' ')}`);
    if (options.list) continue;

    const result = execute(process.execPath, args, { cwd: root, stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.signal) throw new Error(`${name} ended on ${result.signal}`);
    if (result.status !== 0) {
      exitCode ||= result.status;
      failed.push(`${name} (exit ${result.status})`);
      console.error(`${name} failed with exit code ${result.status}`);
    }
  }
  if (failed.length) console.error(`${failed.length} of ${selected.length} journeys failed — ${failed.join(', ')}`);
  return exitCode;
}

function main() {
  const { values } = parseArgs({ options: {
    shard: { type: 'string', multiple: true },
    'skip-network': { type: 'boolean' },
    list: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) console.log(usage);
  else process.exitCode = runJourneys(select(values.shard), values);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
