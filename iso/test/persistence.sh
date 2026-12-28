#!/usr/bin/env bash
# Both drive-mode and mixed-project tests reuse one disposable ext4 profile.
set -euo pipefail

read_profile() {
  debugfs -R "cat /wubl/profile/$2" "$1"
}

profile_boots() {
  local image=$1 out=$2 disk=$3 firmware=$4 mode=$5
  local boot run port db manifest
  for boot in first second; do
    run=$out/$boot
    node iso/test/boot.mjs --iso "$image" --firmware "$firmware" --accel kvm --offline \
      "$mode" --data-image "$disk" --out "$run"
    # Inspect only the port and LevelDB metadata after a clean guest shutdown.
    port=$(read_profile "$disk" studio-port)
    [[ $port =~ ^[0-9]+$ && $port -ge 1024 && $port -le 65535 ]] || {
      echo "Invalid Studio port after $boot boot" >&2
      return 1
    }
    db=IndexedDB/http_127.0.0.1_${port}.indexeddb.leveldb
    manifest=$(read_profile "$disk" "$db/CURRENT")
    [[ $manifest =~ ^MANIFEST-[0-9]+$ ]] || {
      echo "Invalid IndexedDB manifest after $boot boot" >&2
      return 1
    }
    read_profile "$disk" "$db/LOG" > "$run/indexeddb.log"
    test -s "$run/indexeddb.log"
    echo "$port" > "$run/studio-port.log"
  done

  # Require the first log to have rotated on reopening the same database. A stale
  # disk left untouched on the second boot would also have the original port.
  cmp "$out/first/studio-port.log" "$out/second/studio-port.log"
  read_profile "$disk" "$db/LOG.old" > "$out/second/previous.log"
  cmp "$out/first/indexeddb.log" "$out/second/previous.log"
  if cmp -s "$out/first/indexeddb.log" "$out/second/indexeddb.log"; then
    echo "The second boot did not reopen the studio's IndexedDB" >&2
    exit 1
  fi
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  image=${1:?expected a live ISO}
  out=${2:?expected an evidence directory}
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  disk=$work/data.img
  truncate -s 384M "$disk"
  mkfs.ext4 -q -L WUBLDATA -E root_owner=1000:1000 "$disk"
  profile_boots "$image" "$out" "$disk" bios --drive-mode
fi
