# FLOW source pin

`flow.json` pins the same [public source tree](https://github.com/sandwichfarm/flow)
for the browser host, tooling, Rust guest SDK and bundled processors.
A normal `pnpm install --frozen-lockfile` fetches the exact commit into the
ignored `vendor/flow` directory. A clean checkout at that revision needs no
further Git access. If lifecycle scripts are disabled, run
`node scripts/flow-source.mjs` before building.

Run `pnpm build:flow` to install the pinned tree's own frozen dependencies,
build the SDK and metering runtime, and generate the guest registries.
`pnpm generate` also builds Wubl's engine bindings and HTML devices.
These are build steps. Studio, desktop and Live use local files at runtime.

For coordinated development a local symlink named `vendor/flow` may explicitly
point at another checkout. CI rejects symlinks. Move a modified checkout aside
before refreshing the pin. The installer will never discard tracked edits.

When changing the pin, update the complete commit ID after pushing it to the
FLOW repository, verify a clean install, and rerun `pnpm test:flow` and the
browser, desktop and Live checks. Historical Napplet pins and regeneration
remain in [scripts/flow](../scripts/flow/README.md).
