# @wubl/shim

A standalone NIP-5D Web host can install `window.napplet` with `installWublRuntime({ domains: ['flow'] })` before a module's script runs. The shim supports `flow`, `theme` and `resource` and drops unknown domains.

The studio uses Kehto's prelude and grants only `flow`. The private local binding implements [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). It needs no signer, relay or network access. Module authors use the injected `window.napplet.flow` API or `runDevice` from `@wubl/device`.

## Install

```sh
npm install @wubl.one/shim        # npm
deno add jsr:@wubl/shim           # Deno / JSR
npx jsr add @wubl/shim            # JSR from Node
```

On JSR, import `@wubl/shim`. On npm, import `@wubl.one/shim` or keep the JSR import with the alias `"@wubl/shim": "npm:@wubl.one/shim"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/tooling/#wubl-sdk-and-wubl-shim · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
