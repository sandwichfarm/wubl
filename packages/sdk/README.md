# @wubl/sdk

The napplet SDK, cut down to what a wubl module needs: NAP-INC, NAP-THEME and NAP-RESOURCE, plus wubl shell detection.

## Install

```sh
npm install @wubl.one/sdk        # npm
deno add jsr:@wubl/sdk           # Deno / JSR
npx jsr add @wubl/sdk            # JSR from Node
```

The package is `@wubl/sdk` on JSR and `@wubl.one/sdk` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/sdk`; with npm either import `@wubl.one/sdk`, or alias it once in `package.json`: `"@wubl/sdk": "npm:@wubl.one/sdk@^0.1.0"`.

Docs: https://docs.wubl.one/dev/tooling/#wubl-sdk-and-wubl-shim · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
