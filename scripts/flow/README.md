# Reproducing the FLOW dependencies

The app and the standalone shim run offline. The committed inputs let a
frozen install use the draft bindings before their first registry release.
Regeneration needs Git, pnpm and the upstream repositories. It runs only at
development time.

| Input | Exact source | What is committed |
| --- | --- | --- |
| [napplet/web guest](https://github.com/napplet/web/commit/7f926cfb4040e626d0c60a49bc712aaa7c4399df) | `7f926cfb4040e626d0c60a49bc712aaa7c4399df` | Six TypeScript files in [the shim](../../packages/shim/src/generated), each with its upstream MIT notice |
| [Kehto Web host](https://github.com/kehto/web/commit/8fabff0ef3a9f53b26374fbae3e069c1105e5093) | `8fabff0ef3a9f53b26374fbae3e069c1105e5093` | Distribution patches for [runtime and shell](../../patches) |
| [Kehto's guest prelude](https://github.com/napplet/web/commit/a112d0db9d28f3e999ee0ea6fb38676b8fa67daf) | `a112d0db9d28f3e999ee0ea6fb38676b8fa67daf` | Kehto builds this unreleased binding into its shell. No floating branch is fetched at startup. |

The binding depends on [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
and the [Web payload proposal](https://github.com/napplet/naps/pull/166).
The [NIP-5D proposal](https://github.com/nostr-protocol/nips/pull/2303)
still needs to allow binary values on the private port for this draft binding
to conform. The existing sandbox, registration and port stay in place.

## Rebuild from the repository root

Use fresh checkouts. The temporary directory also holds clean copies of the
two published packages, so the committed patches cannot be applied twice.

```sh
set -eu
work="$(mktemp -d)"
git clone --branch feat/nap-flow https://github.com/napplet/web.git "$work/guest"
git clone --branch feat/nap-flow https://github.com/kehto/web.git "$work/host"
git -C "$work/host" checkout --detach 8fabff0ef3a9f53b26374fbae3e069c1105e5093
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
The sole application addition is a lazy guest getter for older device scripts.
It uses [the compatibility adapter](../../packages/sdk/src/legacy.ts) when
the processor already has FLOW. The host grants no INC access. Rebuild the
shell patch after changing that adapter or its dependencies.

To change revisions, review the upstream changes and update the script pins,
these links and the corresponding patches together. Run
`pnpm install --no-frozen-lockfile` once to refresh patch hashes, then check
a frozen install, all bundled processors, the legacy fixture and the public
package smoke tests. Once the upstream packages ship, prefer their released
exports and retain compatibility for previously published guests.
