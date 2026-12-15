# @wubl/protocol

wubl's device protocol over NAP-INC: message types, `checkHello`, encoding negotiation, PCM encode/decode and param mapping. Pure TypeScript, no DOM.

## Install

```sh
npm install @wubl.one/protocol        # npm
deno add jsr:@wubl/protocol           # Deno / JSR
npx jsr add @wubl/protocol            # JSR from Node
```

The package is `@wubl/protocol` on JSR and `@wubl.one/protocol` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/protocol`; with npm either import `@wubl.one/protocol`, or alias it once in `package.json`: `"@wubl/protocol": "npm:@wubl.one/protocol@^0.1.0"`.

Docs: https://docs.wubl.one/dev/protocol/ · every package: https://docs.wubl.one/dev/tooling/packages
