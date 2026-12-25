import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// Keep the real sh and tr. Only replace device discovery and mounting.
const script = readFileSync(new URL('../rootfs/usr/lib/wubl/automount', import.meta.url), 'utf8')
  .replaceAll('/usr/sbin/blkid', 'blkid')
  .replace('exec /usr/bin/systemd-mount', "printf '%s\\n'");
const mock = `blkid() {
  case "$4" in
    LABEL) echo "$LABEL" ;;
    TYPE) echo "$TYPE" ;;
    *) exit 1 ;;
  esac
}
`;
const permissions = '--options=uid=1000,gid=1000,umask=022';

for (const [label, type, mount, ...options] of [
  ['WUBLDATA', 'ext4', 'WUBLDATA'],
  ['WUBLDATA', 'exfat', 'WUBLDATA', permissions],
  ['my-drive_1.2', 'vfat', 'my-drive_1.2', permissions],
  ['folder/with spaces', 'ntfs', 'folder_with_spaces', permissions],
  ['', 'ntfs3', 'vda1', permissions],
  ['.', 'ext4', 'vda1'],
  ['..', 'ext4', 'vda1'],
]) {
  test(`automount uses /media/${mount} for ${type} label "${label}"`, () => {
    const args = execFileSync('sh', ['-s', '--', 'fake/vda1'], {
      input: mock + script, encoding: 'utf8', env: { ...process.env, LABEL: label, TYPE: type },
    });
    assert.deepEqual(args.trimEnd().split('\n'), ['--no-block', '--collect', ...options, 'fake/vda1', `/media/${mount}`]);
  });
}
