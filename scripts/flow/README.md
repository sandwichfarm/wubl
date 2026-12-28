# Reproducing the historical Napplet FLOW dependencies

## Current Studio build

Studio uses the [standalone FLOW pin](../../vendor/README.md) for all device audio.
The [device build](../build-devices.mjs) bundles the
[historical guest entry](../../packages/device/src/legacy-guest.ts) with
[these options](legacy-guest.mjs). The [frame supervisor](../../packages/host/src/legacy-supervision.ts)
installs that guard and adapter before parsing the original HTML. The
inbound INC and NAP-FLOW callbacks share one private native session.
Only the [trusted adapter](../../packages/device/src/legacy-binding.ts)
can use the deferred reply binding. A single-document `window.flow` module
keeps its synchronous API.

The historical authoring API still appears in the shim, SDK and conformance
tools. Kehto provides sandbox policy helpers and an optional worker bridge.
The old channel router has no role in Studio audio. After `pnpm generate`,
test the historical guest in the three browser engines with
`WUBL_FLOW_HOST_BROWSER=chromium,firefox,webkit node tests/e2e/flow-host.mjs`.

## Historical dependency inputs

The committed inputs let a frozen install use the experimental Web
interfaces offline. Reproducing the original dependency patches requires
Git, pnpm and the upstream repositories. Playback never fetches those
repositories.

| Input | Exact source | What is committed |
| --- | --- | --- |
| [napplet/web guest](https://github.com/napplet/web/commit/08cd0ade620126edac8a1ea089c4583a261d2100) | `08cd0ade620126edac8a1ea089c4583a261d2100` | Six TypeScript files in [the shim](../../packages/shim/src/generated), each with its upstream MIT notice |
| [Kehto Web host](https://github.com/kehto/web/commit/2c51137c137fd9fff0124160fe7c755e4ce8dcdd) | `2c51137c137fd9fff0124160fe7c755e4ce8dcdd` | Distribution patches for [runtime and shell](../../patches) |
| [Kehto's guest prelude](https://github.com/napplet/web/commit/08cd0ade620126edac8a1ea089c4583a261d2100) | `08cd0ade620126edac8a1ea089c4583a261d2100` | Kehto builds this unreleased binding into its shell. No floating branch is fetched at startup. |

The historical binding depends on [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
and the [Web payload proposal](https://github.com/napplet/naps/pull/166). Both proposals closed without merging. [Wubl #205](https://github.com/sandwichfarm/wubl/issues/205) tracks the pins.
The [NIP-5D proposal](https://github.com/nostr-protocol/nips/pull/2303)
still needs to allow binary values on the private port for this draft binding
to conform. These historical patches do not change the publication format.

## Rebuild the historical patches

Use a clean checkout of [Wubl `3a873694`](https://github.com/sandwichfarm/wubl/commit/3a873694df186945472876f1b8acf87cd9a17fd6)
for this recipe. That revision contains the exact SDK adapter bundled into
the committed Kehto shell patch. Building the historical patch from a
newer SDK can change the embedded code.

From that checkout's root, fetch both commits by ID so a branch rename or a newer draft cannot change
the inputs. The temporary directory also holds clean copies of the two
published packages, so the committed patches cannot be applied twice.

```sh
set -eu
work="$(mktemp -d)"
checkout_at() {
  git init -q "$1"
  git -C "$1" fetch --no-tags --depth=1 "https://github.com/$2.git" "$3"
  git -C "$1" checkout --detach "$3"
}
checkout_at "$work/guest" napplet/web 08cd0ade620126edac8a1ea089c4583a261d2100
checkout_at "$work/host" kehto/web 2c51137c137fd9fff0124160fe7c755e4ce8dcdd
(
  cd "$work/host"
  pnpm install --frozen-lockfile
  pnpm exec turbo run build --filter=@kehto/runtime... --filter=@kehto/shell... --force
)
pnpm install --frozen-lockfile
mkdir "$work/stock"
pnpm patch @kehto/runtime@0.33.0 --ignore-existing --edit-dir "$work/stock/runtime"
pnpm patch @kehto/shell@0.40.0 --ignore-existing --edit-dir "$work/stock/shell"
node scripts/flow/guest.mjs "$work/guest"
node scripts/flow/kehto.mjs "$work/host" "$work/stock"
git diff --exit-code -- packages/shim/src/generated patches
pnpm slop
pnpm release:check
```

[guest.mjs](guest.mjs) reads the named Git objects directly. It adapts the
imports to the shim's private transport, bundled FLOW types and the published
theme and resource types. npm and JSR consumers do not inherit workspace
patches. The [source integrity check](../slop/pinned-guest.mjs) verifies each
complete generated file, including its notice, and rejects extra files.
Review the exact upstream diff and rewritten imports before updating those
six SHA-256 digests in their own gate change.

[kehto.mjs](kehto.mjs) checks the source commit and published versions, maps
build chunk names to the original package and drops stale source map links.
The historical patch adds a lazy getter for older device scripts. It embeds
[the adapter at that revision](https://github.com/sandwichfarm/wubl/blob/3a873694df186945472876f1b8acf87cd9a17fd6/packages/sdk/src/legacy.ts)
for processors that already hold a FLOW handle. Current Studio rebuilds
its own guest adapter directly from the workspace.

To change revisions, review the upstream changes and update the script pins,
these links and the corresponding patches together. Run
`pnpm install --no-frozen-lockfile` once to refresh patch hashes, then check
a frozen install, all bundled processors, the legacy fixture and the public
package smoke tests. Once the upstream packages ship, prefer their released
exports and retain compatibility for previously published guests.
