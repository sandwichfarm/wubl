# @wubl/device

The wubl device SDK: write a module as a `DeviceDefinition`, run it with `runDevice`, build it from the DSP blocks (`Osc`, `Svf`, `Adsr`, …) and test it with `checkDevice` from `/conformance`.

## How a module runs

For a shareable module, save this complete document as `half.html`. Paste it into the Workbench HTML editor to try it without installing tools. Opening the file directly in a browser leaves the script inactive. A FLOW host provides `window.flow`, the clock, connections and permissions.

```html
<!doctype html>
<title>Half</title>
<script type="application/flow">
window.flow.define({
  profile: 'wubl.audio/1', type: 'hello', protocol: '0.6.0',
  transport: 'flow', encodings: ['f32'],
  name: 'Half', role: 'effect', params: [], pages: []
}, {
  signal(event) {
    if (event.type === 'configure') flow.signal({ type: 'ready' })
    if (event.type === 'state.get') {
      flow.signal({ type: 'state', id: event.id, state: { params: {}, device: null } })
    }
  },
  process({ count, input, output, meta }) {
    if (!meta.hasInput) return
    const source = new Float32Array(input.buffer, input.byteOffset, count * 2)
    const target = new Float32Array(output.buffer, output.byteOffset, count * 2)
    for (let i = 0; i < target.length; i++) {
      target[i] = Math.max(-4, Math.min(4, source[i] * 0.5))
    }
  }
})
</script>
```

The effect halves each stereo sample and limits its output to the permitted range. With no input it leaves the zeroed output untouched. The [interactive gain example](https://flow.wubl.one/guide/author.html#complete-gain-document) adds a slider, timed edits and saved settings.

## Reviewed built-ins

The reviewed built-ins import `runDevice` from `@wubl/device/flow`. This entry needs an independent application pin and sends stereo `f32` results over [standalone FLOW](https://flow.wubl.one/). A downloaded script bundle cannot grant itself that permission.

Inside `render(out, offset, frames, context)`, read `context.input` and `context.sidechain` as immutable for this callback. Either may be null. Write only the interleaved stereo range from `offset * 2` to `(offset + frames) * 2` exclusive. Save any needed history in private storage. The native binding uses direct views and can detach the destination as soon as processing returns.

The experimental Saturate worker uses the same effect definition and Studio controls. Its separate `runProcessor` entry has no document or surface. The host checks both builds before launch. A project, signature or HTML declaration cannot select that worker.

A current reviewed surface can use `SurfaceApi.saveState(text)` for a patch of up to 131,072 UTF-16 code units. The SDK [splits and acknowledges](https://docs.wubl.one/dev/protocol/standalone#surface-saves-and-restores) the largest wide strings within the existing Signal budget. Restore the complete patch on `state.set` together with the parameter values.

## Existing HTML modules

The root `@wubl/device` export of `runDevice` keeps the historical Napplet Web interface. Studio installs a [guest adapter](https://docs.wubl.one/dev/protocol/#historical-nap-flow) for these documents. It translates NAP-FLOW and inbound INC callbacks into one private standalone FLOW session. If the device requires `i16b64`, the adapter converts samples inside the sandbox. New single-file documents use `window.flow` and stereo `f32`.

## Install

```sh
npm install @wubl.one/device        # npm
deno add jsr:@wubl/device           # Deno / JSR
npx jsr add @wubl/device            # JSR from Node
```

On JSR, import `@wubl/device`. On npm, import `@wubl.one/device` or keep the JSR import with the alias `"@wubl/device": "npm:@wubl.one/device"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/sdk/ · every package: https://docs.wubl.one/dev/tooling/packages
