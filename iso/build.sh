#!/usr/bin/env bash
# Build the wubl live image: a hybrid BIOS + UEFI .iso for USB sticks and SD cards.
#
#   iso/build.sh                       # wubl from the GitHub release matching apps/desktop's version
#   iso/build.sh --release v0.17.0     # a given release
#   iso/build.sh --bundle path/to/wubl-linux-x64   # a bundle built here (apps/desktop/package.mjs)
#
# Needs Docker (amd64 images; on arm64 hosts Docker emulates them, which is slower).
# WUBL_SQUASH_LEVEL=3 trades image size for a much faster build while iterating.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
out=${WUBL_ISO_OUT:-$here/out}
stage=$here/.stage
repo=${WUBL_REPO:-sandwichfarm/wubl}
release="" bundle=""
while [ $# -gt 0 ]; do
	case "$1" in
		--release) release=$2; shift 2 ;;
		--bundle) bundle=$2; shift 2 ;;
		*) echo "unknown option $1" >&2; exit 2 ;;
	esac
done

step() { printf '\n\033[34m██\033[0m \033[1m%s\033[0m\n' "$*"; }

rm -rf "$stage"; mkdir -p "$stage" "$out"
if [ -n "$bundle" ]; then
	step "using the bundle in $bundle"
	cp -a "$bundle/." "$stage/bundle/"
else
	release=${release:-v$(node -p "require('$root/apps/desktop/package.json').version")}
	step "downloading wubl $release (linux-x64) and checking it"
	base="https://github.com/$repo/releases/download/$release"
	curl -fsSL -o "$stage/wubl-linux-x64.tar.gz" "$base/wubl-linux-x64.tar.gz"
	curl -fsSL -o "$stage/wubl-linux-x64.tar.gz.sha256" "$base/wubl-linux-x64.tar.gz.sha256"
	(cd "$stage" && want=$(cut -d' ' -f1 wubl-linux-x64.tar.gz.sha256) && \
		got=$( (sha256sum wubl-linux-x64.tar.gz 2>/dev/null || shasum -a 256 wubl-linux-x64.tar.gz) | cut -d' ' -f1) && \
		[ "$want" = "$got" ] || { echo "checksum mismatch for wubl-linux-x64.tar.gz" >&2; exit 1; })
	mkdir -p "$stage/bundle"
	tar -xzf "$stage/wubl-linux-x64.tar.gz" -C "$stage/bundle" --strip-components=1
	rm "$stage/wubl-linux-x64.tar.gz"
fi
# Releases before the lower-case rename ship the executable as Wubl.
if [ -e "$stage/bundle/Wubl" ]; then mv "$stage/bundle/Wubl" "$stage/bundle/wubl.renamed" && mv "$stage/bundle/wubl.renamed" "$stage/bundle/wubl"; fi
test -x "$stage/bundle/wubl" && test -x "$stage/bundle/resources/wubl-audio"
version=$(node -p "require('$stage/bundle/resources/app/package.json').version")
printf 'WUBL_VERSION=%s\n' "$version" > "$stage/wubl-release"

step "building the wubl $version root filesystem (Debian 13, amd64)"
docker build --platform linux/amd64 -t "wubl-live-rootfs:$version" -f "$here/Dockerfile" "$here"
docker build --platform linux/amd64 -t wubl-live-builder -f "$here/Dockerfile.builder" "$here"

step "assembling the image"
cid=$(docker create --platform linux/amd64 "wubl-live-rootfs:$version" /bin/true)
trap 'docker rm -f "$cid" >/dev/null' EXIT
docker export "$cid" | docker run --rm -i --platform linux/amd64 \
	-e WUBL_VERSION="$version" -e WUBL_SQUASH_LEVEL="${WUBL_SQUASH_LEVEL:-19}" \
	-v "$here:/src:ro" -v "$out:/out" wubl-live-builder /src/make-iso.sh

step "done: $out/wubl-live-$version-amd64.iso"
