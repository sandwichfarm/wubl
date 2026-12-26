# @wubl/cli

Check standalone FLOW processors and prepare signed publications. Create, build and verify historical Napplet projects with the same CLI.

## Install

```sh
npm install -g @wubl.one/cli      # the `wubl` command (Node 24+)
npx @wubl.one/cli doctor          # or without installing
```

Use a release with `--flow` support or the source checkout. In the checkout run `pnpm build:flow` once after installing dependencies and invoke the CLI as `pnpm wubl`.

## Standalone FLOW

```sh
npx playwright install chromium
wubl check --flow trim.html --json
wubl check --flow processor.wasm --json
wubl deploy --flow trim.html --dry-run --json --relay wss://relay.example --server https://blossom.example
```

Use the [single-file example](https://flow.wubl.one/guide/author.html#complete-gain-document) or a self-contained Wasm processor. The report identifies the exact SHA-256 and selected binding. A dry run performs local conformance and prepares `manifests[0].template`. Sign externally. Verify the signed event offline by adding `--signed event.json`. See [publishing](https://docs.wubl.one/dev/tooling/publishing) for the staging and release steps.

## Historical Napplet projects

`wubl new` and `wubl make` create projects in the repository. `wubl build`, `wubl check` and `wubl deploy` without `--flow` use the compatibility path. The historical build selects `@wubl/device` even for a reviewed source that also supports the direct `/flow` entry. A local scaffold never adds an application pin.

The CLI runs on Node from npm. JSR (`jsr:@wubl/cli`) carries the same code for importing `buildModule` and related functions. See the [CLI reference](https://docs.wubl.one/dev/reference/cli) and [package names](https://docs.wubl.one/dev/tooling/packages).

## Credits

The standalone runtime comes from [FLOW](https://flow.wubl.one/). Historical publishing uses [napplet/napplet](https://github.com/napplet/napplet) (MIT).
