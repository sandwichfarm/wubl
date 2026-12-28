import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

// Use the real profile builder and shell drivers in a temporary directory.
// The VM launcher is absent. Replace the ext4 tools with an ordinary directory.
const storage = `#!/bin/bash
set -eu
case "\${0##*/}" in
  truncate) : > "$3" ;;
  mkfs.ext4)
    disk="\${!#}"
    test -f "$disk"
    mkdir "$disk.fs"
    if [[ $* == *' -d '* ]]; then cp -R "$(dirname "$disk")/tree/." "$disk.fs"; fi ;;
  debugfs)
    if [[ $1 == -w ]]; then test -s "$3"
    elif [[ $2 == stat* ]]; then
      group=1000
      if [[ $FAULT == owner ]]; then group=10000; fi
      echo "User: 1000  Group: $group  Size: 128"
    else cat "$3.fs\${2#cat }"
    fi ;;
esac
`;

const guest = `
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
const args = process.argv.slice(2);
const disk = args[args.indexOf('--data-image') + 1];
const out = args[args.indexOf('--out') + 1];
const boot = basename(out), fault = process.env.FAULT;
appendFileSync('boots', JSON.stringify(args) + '\\n');
if (fault === boot) process.exit(17);
mkdirSync(out, { recursive:true });
const profile = join(disk + '.fs', 'wubl/profile');
const port = fault === 'origin' || (fault === 'change' && boot === 'second') ? '34567' : '31415';
const db = join(profile, 'IndexedDB/http_127.0.0.1_' + port + '.indexeddb.leveldb');
if (args.includes('--flow') && !['origin','change'].includes(fault)) {
  if (readFileSync(join(db,'000003.log'), 'utf8') !== 'only song') process.exit(18);
}
mkdirSync(db, { recursive:true });
writeFileSync(join(profile,'studio-port'), fault === 'port' ? '33' : port);
writeFileSync(join(db,'CURRENT'), fault === 'manifest' ? 'bad' : 'MANIFEST-000001');
if (boot === 'second' && fault !== 'change') {
  copyFileSync(join(db,'LOG'),join(db,'LOG.old'));
  if (fault === 'rotation') writeFileSync(join(db,'LOG.old'), 'unrelated');
}
writeFileSync(join(db,'LOG'), fault === 'empty' ? '' : fault === 'stale' ? 'same' : boot);
`;

function run(t, { firmware, fault='', drive=false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'wubl disk '));
  t.after(() => rmSync(cwd, { recursive:true, force:true }));
  mkdirSync(join(cwd, 'iso/test'), { recursive:true });
  for (const file of ['iso/test/flow-live.sh', 'iso/test/persistence.sh', 'iso/flow-profile.mjs']) {
    copyFileSync(file, join(cwd, file));
  }
  for (const tool of ['truncate', 'mkfs.ext4', 'debugfs']) writeFileSync(join(cwd, tool), storage, {mode:0o755});
  writeFileSync(join(cwd, 'iso/test/boot.mjs'), guest);
  const files = { CURRENT:'MANIFEST-000001', 'MANIFEST-000001':'fixture', '000003.log':'only song' };
  for (const name in files) files[name] = Buffer.from(files[name]).toString('base64');
  writeFileSync(join(cwd, 'seed.json'), JSON.stringify({ port:31415, files }));
  const args = drive ? ['iso/test/persistence.sh', 'disk.iso', 'output']
    : ['iso/test/flow-live.sh', 'disk.iso', 'seed.json', 'output'];
  if (firmware) args.push(firmware);
  const env = { ...process.env, PATH:cwd + delimiter + process.env.PATH, TMPDIR:cwd, FAULT:fault };
  const result = spawnSync('bash', args, { cwd, env, encoding:'utf8' });
  const log = join(cwd, 'boots');
  const boots = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  return { ...result, boots, output:join(cwd, 'output') };
}

for (const options of [{ drive:true }, {}, { firmware:'uefi' }]) {
  const firmware = options.firmware ?? 'bios';
  const mode = options.drive ? '--drive-mode' : '--flow';
  test(`the ${firmware} driver requests the same ${mode} disk and offline KVM on both launches`, t => {
    const { boots, status, stderr, output } = run(t, options);
    assert.equal(status, 0, stderr);
    assert.equal(boots.length, 2);
    const disk = boots[0][boots[0].indexOf('--data-image') + 1];
    for (const [i, boot] of ['first', 'second'].entries()) {
      assert.deepEqual(boots[i], ['--iso', 'disk.iso', '--firmware', firmware, '--accel', 'kvm', '--offline',
        mode, '--data-image', disk, '--out', 'output/' + boot]);
      assert.equal(readFileSync(join(output, boot, 'studio-port.log'), 'utf8'), '31415\n');
      assert.equal(readFileSync(join(output, boot, 'indexeddb.log'), 'utf8'), boot);
    }
    assert.equal(readFileSync(join(output, 'second/previous.log'), 'utf8'), 'first');
    assert.ok(!existsSync(disk), 'disposable data disk leaked');
  });
}

test('refuse unknown firmware before starting a guest', t => {
  const { status, boots } = run(t, { firmware:'other' });
  assert.equal(status, 1);
  assert.deepEqual(boots, []);
});

test('a different numeric group with the expected prefix cannot qualify a disk', t => {
  const { status, boots } = run(t, { fault:'owner' });
  assert.equal(status, 1);
  assert.deepEqual(boots, []);
});

for (const fault of ['first','second','origin','change','port','manifest','empty','rotation','stale']) {
  test(`mixed playback rejects an invalid boot or database (${fault})`, t => {
    const { status, boots } = run(t, { fault });
    assert.equal(status, ['first','second'].includes(fault) ? 17 : 1);
    assert.equal(boots.length, ['first','port','manifest','empty'].includes(fault) ? 1 : 2);
  });
}
