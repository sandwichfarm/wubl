# @wubl/shim

The shim is for historical Napplet modules. The independent [FLOW host](https://flow.wubl.one/guide/host.html) injects `window.flow` for HTML and launches Wasm processors directly.

A NIP-5D host for the Napplet protocol can install `window.napplet` with `installWublRuntime({ domains: ['flow'] })` before a module's script runs. The shim supports `flow`, `theme` and `resource` and drops unknown domains.

For this binding, Studio uses Kehto's prelude and grants only `flow`. The private local binding implements [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). The transfer proposal closed without merging. It needs no signer, relay or network access. Module authors use the injected `window.napplet.flow` API or `runDevice` from `@wubl/device`.

Previously published devices can detect the inbound listener with
`'inc' in window.napplet` or `Object.hasOwn(window.napplet, 'inc')`. The
read-only getter exists only when FLOW is available. It stays out of
`Object.keys` and gives the guest no INC grant, peer discovery or outbound
channel API. See [updating custom source](../sdk/README.md#updating-custom-source)
for the limits of older replies.

## Ending a session

When a processor is still reachable, send `flow.closed` with its `flowId` and a close reason before you close the host port. Use `revoked` when withdrawing a grant. Retire outstanding work in the host immediately. A browser can [disentangle the ports](https://html.spec.whatwg.org/multipage/web-messaging.html#message-ports) without notifying the guest. A decoding error ends outstanding work with `failed`. If the browser reports a closed port, the shim revokes the outstanding handles. An earlier terminal reason stays available to late listeners.

After `onClosed`, a late `reply` returns `false` and leaves the buffer with the guest. A successful send means the local transport accepted the message. Only a response from the host can confirm receipt.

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
