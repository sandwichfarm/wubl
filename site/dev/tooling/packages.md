---
title: "Packages"
description: "wubl's published packages: @wubl/* on JSR and @wubl.one/* on npm, how to install them, how imports map between the two, and what stays in the repository."
---

# Packages

The module toolchain is published to two registries under two scopes:

| Package | JSR | npm | What |
|---|---|---|---|
| protocol | [`@wubl/protocol`](https://jsr.io/@wubl/protocol) | [`@wubl.one/protocol`](https://www.npmjs.com/package/@wubl.one/protocol) | message types, `checkHello`, encoding negotiation, PCM encode/decode, param mapping |
| device | [`@wubl/device`](https://jsr.io/@wubl/device) | [`@wubl.one/device`](https://www.npmjs.com/package/@wubl.one/device) | the [device SDK](/sdk/): `DeviceDefinition`, `runDevice`, DSP blocks, `checkDevice` |
| sdk | [`@wubl/sdk`](https://jsr.io/@wubl/sdk) | [`@wubl.one/sdk`](https://www.npmjs.com/package/@wubl.one/sdk) | FLOW types, `connectToWubl`, the notice, the compatibility adapter and optional theme and resource APIs |
| shim | [`@wubl/shim`](https://jsr.io/@wubl/shim) | [`@wubl.one/shim`](https://www.npmjs.com/package/@wubl.one/shim) | `installWublRuntime` for a standalone host with a subset of `flow`, `theme` and `resource` |
| conformance | [`@wubl/conformance`](https://jsr.io/@wubl/conformance) | [`@wubl.one/conformance`](https://www.npmjs.com/package/@wubl.one/conformance) | `runConformance` and the `wubl-conformance` binary |
| cvm | [`@wubl/cvm`](https://jsr.io/@wubl/cvm) | [`@wubl.one/cvm`](https://www.npmjs.com/package/@wubl.one/cvm) | module generation through a napplet CVM |
| cli | [`@wubl/cli`](https://jsr.io/@wubl/cli) | [`@wubl.one/cli`](https://www.npmjs.com/package/@wubl.one/cli) | the [`wubl` command](/reference/cli) and `buildModule` |

The `@wubl` scope on npm belongs to someone else, so npm gets `@wubl.one` (after the domain). JSR, the repository and these docs use `@wubl/*`. The code is the same: npm gets it compiled to JavaScript with declarations, and JSR gets the TypeScript source.

`cli` and `conformance` drive esbuild, Chromium and the napplet tools from local files, so their commands and `runConformance` run on Node from npm. From JSR they import, and the pure parts (`buildModule`'s helpers, `renderReport`, the deploy tag helpers) work, but use npm to run them.

All seven share one version and are released together ([releasing](https://github.com/sandwichfarm/wubl/blob/main/docs/releasing.md)).

## Install

The commands below install published versions. For the experimental FLOW binding, use the workspace packages in the same checkout as the Studio until a release includes it. Keep the resolved versions in your lockfile.

```sh
npm install @wubl.one/device               # npm, pnpm, yarn, bun
deno add jsr:@wubl/device                  # Deno
npx jsr add @wubl/device                   # JSR from Node
npm install -g @wubl.one/cli               # the wubl command
```

## Imports

Examples on this site import `@wubl/device`. With JSR that is the name you install. With npm, either import `@wubl.one/device`:

```ts
import { runDevice } from '@wubl.one/device';
import { checkDevice } from '@wubl.one/device/conformance';
```

or alias the npm package to the docs' name once, and keep every import as written here:

```json
{
  "dependencies": {
    "@wubl/device": "npm:@wubl.one/device"
  }
}
```

Inside the npm packages, imports between them already use `@wubl.one/*`, so the alias is only needed for your own code.

## What stays in the repository

Inside a checkout, modules use the workspace copies (`"@wubl/device": "workspace:*"`) and the CLI runs as `pnpm wubl`. `wubl new` and `wubl make` write into the checkout's `devices/`. `build`, `check`, `deploy` and `doctor` take any module directory, so the npm `wubl` works on a module kept anywhere.

The studio's own packages are not published: `@wubl/engine`, `@wubl/worklet`, `@wubl/host` (the only code that imports kehto) and `@wubl/op1`. Neither are the apps or the bundled modules in `devices/`.
