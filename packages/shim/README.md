# @wubl/shim

The napplet runtime shim, cut down to the three NAP domains a wubl module gets: inc, theme, resource.

## Install

```sh
npm install @wubl.one/shim        # npm
deno add jsr:@wubl/shim           # Deno / JSR
npx jsr add @wubl/shim            # JSR from Node
```

The package is `@wubl/shim` on JSR and `@wubl.one/shim` on npm (the `@wubl` npm scope belongs to someone else). The examples in the docs import `@wubl/shim`; with npm either import `@wubl.one/shim`, or alias it once in `package.json`: `"@wubl/shim": "npm:@wubl.one/shim@^0.1.0"`.

Docs: https://docs.wubl.one/dev/tooling/#wubl-sdk-and-wubl-shim · every package: https://docs.wubl.one/dev/tooling/packages

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
