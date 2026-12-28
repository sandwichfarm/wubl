# Module tooling

## Check one standalone file

Use a checkout for the FLOW commands until the corresponding package release is available. See the [build requirements](rust.md#build-requirements). The installer resolves the [exact public FLOW revision](../vendor/flow.json) from [sandwichfarm/flow](https://github.com/sandwichfarm/flow). The installed application runs processors locally.

```sh
pnpm install --frozen-lockfile
pnpm build:flow
pnpm exec playwright install chromium
pnpm wubl check --flow tests/tooling/fixtures/gain.html --json
pnpm wubl check --flow flow-guests/dist/acid.wasm --json
```

The [gain example](../tests/tooling/fixtures/gain.html) is a complete restricted HTML document. In Studio open **BENCH › + FLOW**, paste it, choose **AUDITION**, then **ADD TO TRACK**. **SAVE HTML** downloads the source. Editing and auditioning need no compiler or network. [Workbench](module-workbench.md) explains how to preserve the original and switch an existing slot.

The [standalone protocol](https://flow.wubl.one/) defines the processor API. The [Wubl profile](../site/dev/protocol/standalone.md) defines stereo samples, events, controls, sample credit and reports. The checker uses Chromium with the same private session and isolation as Studio. It checks the original bytes and uses the existing 1.5 ms render budget per 512-frame block. Unpinned Wasm uses metered execution. To run the reference interpreter explicitly, use `runConformance(file, { protocol: 'flow', execution: 'interpreter' })` from `@wubl/conformance`. Timing depends on the processor, execution policy and machine.

## Choose a binding

| Input | Check | Runtime |
|---|---|---|
| A restricted HTML file | `pnpm wubl check --flow trim.html` | One inert `application/flow` script using `window.flow.define` |
| A standalone Wasm file | `pnpm wubl check --flow processor.wasm` | A supervised worker and the FLOW mailbox ABI |
| Reviewed built-ins | `pnpm test:tooling` | Application pins compiled separately from project data, with an explicit `@wubl/device/flow` entry for HTML |
| A historical SDK project | `pnpm wubl check ./my-module` | `@wubl/device` and `window.napplet.flow`, with an adapter for older inbound callbacks |

`pnpm generate` rebuilds both projection registries and verifies the archived original Napplet artifacts. A new `devices/<id>` directory receives no application pin. The CLI has no direct-execution switch. The standalone checker skips upstream Napplet checks. Historical checks also run `@napplet/conformance-cli` unless `--no-upstream` is supplied.

The report’s top-level `protocol` identifies the selected binding. Both standalone and historical modules can say `module.transport: "flow"`. This guest diagnostic cannot select a binding. Historical modules may show the [outside-wubl notice](../site/dev/tooling/outside-wubl.md). An inert FLOW document stays inactive in an ordinary tab.

## Prepare a signed publication

```sh
pnpm wubl deploy --flow tests/tooling/fixtures/gain.html --dry-run --json \
  --relay wss://relay.example --server https://blossom.example
```

Use your own endpoints when preparing a real publication. A dry run performs local conformance and returns `manifests[0].template`. Review it and sign it in a trusted external host. Use `--signed event.json --dry-run` with the same file and endpoints to verify the signed event offline. A signer never runs inside a module.

For an approved publication, stage the unchanged artifact at `<server>/<sha256>`. Repeat the command with `--signed event.json` and omit `--dry-run`. The CLI verifies the signed template and every staged blob before issuing the relay publication. The [publishing guide](../site/dev/tooling/publishing.md) covers the exact tags and identity rules.

- A new Web publication uses kind 35129, a fresh named coordinate and one uppercase `["T","flow"]` under the [proposed NIP-5D split](https://github.com/dskvr/nips/blob/501b802fe1c8ec953f510ff8652bbbff3d1425b9/5D.md#protocol-selection). A missing Web selector retains the historical binding.
- A Wasm artifact uses an immutable kind 1063 event with `["flow","wasm/1"]`, an HTTPS URL, SHA-256 and `application/wasm`. It carries no Web selector.
- Both use lowercase `t` topics for `wubl` and the role. Never repurpose an existing module address for a different protocol.

## Historical authoring

```sh
pnpm wubl new wobble
pnpm install
pnpm wubl check wobble
pnpm wubl make "a glassy FM bell with a slow tremolo" --print
pnpm wubl skills
```

The TypeScript template, JavaScript Workbench scripts, CVM and historical `wubl deploy` use the [Napplet compatibility path](../scripts/flow/README.md). Historical deployment delegates signing and upload to the [Napplet CLI](https://github.com/napplet/napplet). Keep previously published bytes unchanged. Fork under a new coordinate to migrate.

## Sources

[CLI](../packages/cli), [checker](../packages/conformance), [device SDK](../packages/device), [historical SDK](../packages/sdk), [shim](../packages/shim), [CVM](../packages/cvm) and [package releases](releasing.md). The historical tools build on [napplet/napplet](https://github.com/napplet/napplet), [napplet/naps](https://github.com/napplet/naps) and [napplet/cvm](https://github.com/napplet/cvm).
