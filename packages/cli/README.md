# @wubl/cli

wubl: create, build, check, deploy and generate wubl modules. Wraps the napplet CLI (napplet/napplet, MIT) for wubl's needs.

## Install

```sh
npm install -g @wubl.one/cli      # the `wubl` command (Node 24+)
npx @wubl.one/cli doctor          # or without installing
```

`build`, `check`, `deploy` and `doctor` take any module directory (one with `package.json` and `src/main.ts`); `new` and `make` write into a wubl checkout's `devices/`. The command runs on Node from npm. JSR (`jsr:@wubl/cli`) carries the same code for importing `buildModule` and friends.

Docs: https://docs.wubl.one/dev/reference/cli · every package: https://docs.wubl.one/dev/tooling/packages

## Device transport

`wubl new` uses `runDevice` from the workspace's `@wubl/device`. It connects to
the shell over NAP-FLOW. Use `wubl check <id> --json` to inspect the module's
hello, including its optional `transport` marker. The conformance harness
also accepts older modules through a guest-side adapter.

## Credits

Built on [napplet/napplet](https://github.com/napplet/napplet) (MIT): NIP-5D, the NAPs and the napplet tooling this package wraps. wubl adds its device protocol and defaults on top; upstream does the rest.
