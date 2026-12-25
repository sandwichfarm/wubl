# @wubl/device

The wubl device SDK: write a module as a `DeviceDefinition`, run it with `runDevice`, build it from the DSP blocks (`Osc`, `Svf`, `Adsr`, …) and test it with `checkDevice` from `/conformance`.

## How a module runs

For a shareable standalone HTML file, use the [restricted FLOW example](https://flow.wubl.one/guide/author.html#complete-gain-document). One inert script calls `window.flow.define` with the `wubl.audio/1` profile. The host owns the clock, connections and permissions.

The reviewed built-ins import `runDevice` from `@wubl/device/flow`. This entry needs an independent application pin and sends stereo `f32` results over [standalone FLOW](https://flow.wubl.one/). A downloaded script bundle cannot grant itself that permission.

The root `@wubl/device` export of `runDevice` keeps the historical Napplet Web binding and negotiates `f32` or `i16b64`. Both runtimes preserve sample-accurate event timing. Write into the supplied output buffer only while `render` is active.

## Install

```sh
npm install @wubl.one/device        # npm
deno add jsr:@wubl/device           # Deno / JSR
npx jsr add @wubl/device            # JSR from Node
```

On JSR, import `@wubl/device`. On npm, import `@wubl.one/device` or keep the JSR import with the alias `"@wubl/device": "npm:@wubl.one/device"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/sdk/ · every package: https://docs.wubl.one/dev/tooling/packages
