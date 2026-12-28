# @wubl/conformance

Run one device suite in headless Chromium under the selected binding.

```sh
wubl-conformance --flow trim.html --json
wubl-conformance --flow processor.wasm --json
wubl-conformance ./historical-module --json
```

[Standalone FLOW](https://flow.wubl.one/) checks use the real isolated frame or worker and a private session. Use `runConformance(path, { protocol: 'flow' })` in Node. Wasm uses metered execution by default for untrusted files. Set `execution: 'interpreter'` for a reference run. Only applications with a separate, reviewed build registry can supply `applicationPin`. A guest-provided hash or publication signature never grants direct execution.

Historical HTML also runs upstream napplet-conformance for NIP-5D boot and sandboxing. The historical device harness opens a `wubl.device` flow, sends configuration signals and performs timed pulls. Older modules keep their guest-side adapter. The report’s top-level `protocol` identifies the binding independently of the guest’s `transport` field.

## Install

```sh
npm install @wubl.one/conformance        # npm
deno add jsr:@wubl/conformance           # Deno / JSR
npx jsr add @wubl/conformance            # JSR from Node
```

On JSR, import `@wubl/conformance`. On npm, import `@wubl.one/conformance` or keep the JSR import with the alias `"@wubl/conformance": "npm:@wubl.one/conformance"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

`runConformance` and `wubl-conformance` run on Node (they bundle a page with esbuild and drive headless Chromium), so install from npm to run checks.

Docs: https://docs.wubl.one/dev/sdk/testing · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Historical checks use [napplet/napplet](https://github.com/napplet/napplet) (MIT).
