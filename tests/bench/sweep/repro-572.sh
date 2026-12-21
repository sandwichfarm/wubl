#!/bin/sh
# Build a pinned Kehto #572 web dist in disposable clones; never mutate either source checkout.
set -eu
if [ "$#" -ne 3 ]; then
  printf 'Usage: %s WUBL_COMMIT /absolute/path/to/kehto /absolute/output/dist\n' "$0" >&2
  exit 2
fi
wubl_ref=$1
kehto_repo=$2
out=$3
case "$kehto_repo:$out" in /*:/*) ;; *) printf 'Kehto repository and output must be absolute paths\n' >&2; exit 2 ;; esac
if [ -e "$out" ]; then printf 'Output already exists: %s\n' "$out" >&2; exit 2; fi
source_repo=$(git rev-parse --show-toplevel)
wubl_sha=$(git -C "$source_repo" rev-parse --verify "$wubl_ref^{commit}")
kehto_sha=29be5277310aeec642e0389efb5b3415c7899a3b
git -C "$kehto_repo" cat-file -e "$kehto_sha^{commit}"
parent=$(dirname "$out")
mkdir -p "$parent"
tmp=$(mktemp -d "${TMPDIR:-/tmp}/wubl-572.XXXXXXXX")
stage=''
cleanup() { [ -z "$stage" ] || rm -rf -- "$stage"; rm -rf -- "$tmp"; }
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
stage=$(mktemp -d "$parent/.wubl-572-dist.XXXXXXXX")
printf 'Disposable workspace: %s\n' "$tmp"
git clone --quiet --shared "$source_repo" "$tmp/wubl"
git -C "$tmp/wubl" checkout --quiet --detach "$wubl_sha"
git clone --quiet --shared "$kehto_repo" "$tmp/kehto"
git -C "$tmp/kehto" checkout --quiet --detach "$kehto_sha"
if [ "${PNPM_OFFLINE:-0}" = 1 ]; then set -- --frozen-lockfile --offline; else set -- --frozen-lockfile; fi
(cd "$tmp/kehto" && pnpm install "$@" && pnpm --filter @kehto/shell... build)
# Fail rather than silently produce a main-runtime build if the patch is missing.
grep -q 'getIncEndpointId' "$tmp/kehto/packages/shell/dist/index.js"
(cd "$tmp/wubl" && pnpm install "$@")
# Only this temporary clone gets the override; the original checkout and lockfile stay untouched.
rm "$tmp/wubl/packages/host/node_modules/@kehto/shell"
ln -s "$tmp/kehto/packages/shell" "$tmp/wubl/packages/host/node_modules/@kehto/shell"
(cd "$tmp/wubl" && pnpm build)
cp -R "$tmp/wubl/apps/studio/dist/." "$stage/"
{
  printf 'Wubl commit: %s\nKehto commit: %s\n' "$wubl_sha" "$kehto_sha"
  printf 'index.html SHA-256: '
  shasum -a 256 "$stage/index.html" | cut -d ' ' -f 1
} > "$stage/REPRO-572.txt"
if [ -e "$out" ]; then printf 'Output appeared during build: %s\n' "$out" >&2; exit 1; fi
mv "$stage" "$out"
printf 'Built %s\n' "$out"
cat "$out/REPRO-572.txt"
