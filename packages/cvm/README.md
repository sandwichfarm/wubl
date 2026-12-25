# @wubl/cvm

Generate wubl modules with a napplet CVM (napplet/cvm over ContextVM): frames the idea with the wubl device contract, fetches and verifies the artifact.

## Install

```sh
npm install @wubl.one/cvm        # npm
deno add jsr:@wubl/cvm           # Deno / JSR
npx jsr add @wubl/cvm            # JSR from Node
```

On JSR, import `@wubl/cvm`. On npm, import `@wubl.one/cvm` or keep the JSR import with the alias `"@wubl/cvm": "npm:@wubl.one/cvm"` in `package.json`. To test FLOW before publication, use the workspace packages from this branch.

Docs: https://docs.wubl.one/dev/tooling/ · every package: https://docs.wubl.one/dev/tooling/packages

## Generating a module

`frameIdea(idea, role)` asks the generator to use the injected
`window.napplet.flow` binding with local TypeScript declarations. The generated
guest needs no draft SDK package. Preview the prompt with
`wubl make "a warm FM bell" --print`. The service must accept the `flow`
capability in its generator template.

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
