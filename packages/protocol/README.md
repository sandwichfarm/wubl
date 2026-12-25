# @wubl/protocol

wubl's device protocol over NAP-FLOW defines message types, `checkHello`, encoding negotiation, PCM codecs and parameter mapping in pure TypeScript.

`WUBL_FLOW` describes the host's `wubl.device` handle with 48000 ticks per second and capacity 256. Control messages use signals. Each pull carries a `render` matching its start and length and receives a single `block` reply for that ID. The Web binding follows [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). Typed PCM stays binary.

The protocol stays at 0.6.0. Direct clients send `hello.transport: "flow"`. The guest adapter stamps `"legacy"` for older clients. This optional migration hint grants no permissions.

## Install

```sh
npm install @wubl.one/protocol        # npm
deno add jsr:@wubl/protocol           # Deno / JSR
npx jsr add @wubl/protocol            # JSR from Node
```

On JSR, import `@wubl/protocol`. On npm, import `@wubl.one/protocol` or keep the JSR import with the alias `"@wubl/protocol": "npm:@wubl.one/protocol"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/protocol/ · every package: https://docs.wubl.one/dev/tooling/packages
