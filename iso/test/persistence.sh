#!/usr/bin/env bash
# Two offline boots from the stick with one disposable, writable ext4 profile.
set -euo pipefail
image=${1:?expected a live ISO}
out=${2:?expected an evidence directory}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
disk=$work/data.img
truncate -s 384M "$disk"
mkfs.ext4 -q -L WUBLDATA -E root_owner=1000:1000 "$disk"

profile=/wubl/profile
read_profile() {
  debugfs -R "cat $profile/$1" "$disk"
}

for boot in first second; do
  run=$out/$boot
  node iso/test/boot.mjs --iso "$image" --firmware bios --accel kvm --offline \
    --drive-mode --data-image "$disk" --out "$run"
  # debugfs is read-only. Inspect only the port and LevelDB metadata after power-off.
  port=$(read_profile studio-port)
  [[ $port =~ ^[0-9]+$ && $port -ge 1024 && $port -le 65535 ]]
  db=IndexedDB/http_127.0.0.1_${port}.indexeddb.leveldb
  manifest=$(read_profile "$db/CURRENT")
  [[ $manifest =~ ^MANIFEST-[0-9]+$ ]]
  read_profile "$db/LOG" > "$run/indexeddb.log"
  test -s "$run/indexeddb.log"
  echo "$port" > "$run/studio-port.log"
done

# Require the first log to have rotated on reopening the same database. A stale
# disk left untouched on the second boot would also have the original port.
cmp "$out/first/studio-port.log" "$out/second/studio-port.log"
read_profile "$db/LOG.old" > "$out/second/previous.log"
cmp "$out/first/indexeddb.log" "$out/second/previous.log"
if cmp -s "$out/first/indexeddb.log" "$out/second/indexeddb.log"; then
  echo "The second boot did not reopen the studio's IndexedDB" >&2
  exit 1
fi
