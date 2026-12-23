# @wubl/device

The wubl device SDK: write a module as a `DeviceDefinition`, run it with `runDevice`, build it from the DSP blocks (`Osc`, `Svf`, `Adsr`, …) and test it with `checkDevice` from `/conformance`.

## How a module runs

`runDevice` connects to the host's NAP-FLOW binding in the NIP-5D Web projection. It sends metadata and controls as signals and answers each render pull with one block. The core retains sample-accurate event timing and both `f32` and `i16b64` encodings. Write into the supplied output buffer during `render` only. Its backing store can transfer to the host as soon as the callback returns.

## Install

```sh
npm install @wubl.one/device        # npm
deno add jsr:@wubl/device           # Deno / JSR
npx jsr add @wubl/device            # JSR from Node
```

The package is `@wubl/device` on JSR and `@wubl.one/device` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/device`; with npm either import `@wubl.one/device`, or alias it once in `package.json`: `"@wubl/device": "npm:@wubl.one/device@^0.1.0"`.

Docs: https://docs.wubl.one/dev/sdk/ · every package: https://docs.wubl.one/dev/tooling/packages
