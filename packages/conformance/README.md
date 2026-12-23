# @wubl/conformance

Check a built wubl module in headless Chromium. Upstream napplet-conformance checks NIP-5D boot and sandboxing. The device checks open a `wubl.device` flow in a fresh frame, send configuration as signals and request audio with timed pulls. The synchronous harness uses structured cloning and honors explicit buffer transfers. Older modules run unchanged through the SDK's guest-side adapter.

## Install

```sh
npm install @wubl.one/conformance        # npm
deno add jsr:@wubl/conformance           # Deno / JSR
npx jsr add @wubl/conformance            # JSR from Node
```

The package is `@wubl/conformance` on JSR and `@wubl.one/conformance` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/conformance`; with npm either import `@wubl.one/conformance`, or alias it once in `package.json`: `"@wubl/conformance": "npm:@wubl.one/conformance@^0.1.0"`.

`runConformance` and `wubl-conformance` run on Node (they bundle a page with esbuild and drive headless Chromium), so install from npm to run checks.

Docs: https://docs.wubl.one/dev/sdk/testing · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
