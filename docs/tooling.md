# Module tooling

wubl's tools for module authors build on [napplet/napplet](https://github.com/napplet/napplet) (MIT). wubl supplies the device protocol, authoring defaults and checks for the finished artifact.

| wubl | wraps | what wubl adds |
|---|---|---|
| `wubl` CLI (`packages/cli`) | `napplet` CLI 0.17.1+ (PATH, `$WUBL_NAPPLET`, or `jsr:@napplet/cli` via Deno) | `new` from the wubl template, `build` to one file, `check`, `deploy` that always tags `#wubl` and `#wubl-<role>`, `make` via a CVM, wubl's colours |
| `@wubl/conformance` (`wubl-conformance`) | `@napplet/conformance-cli` 0.7.9, run unchanged | wubl's device protocol over NAP-FLOW against the built file (the `checkDevice` suite), the outside-wubl notice check, one branded report |
| `@wubl/sdk` | the injected `window.napplet.flow` binding and `@napplet/nap/{theme,resource}/sdk` | `connectToWubl`, FLOW types, the outside-wubl notice and the guest compatibility adapter |
| `@wubl/shim` | the pinned FLOW binding, theme and resource handlers from `napplet/web` | a standalone `window.napplet` limited to the requested subset of these domains |
| skills (`skills/wubl-*`) | `napplet/web` skills | `wubl-module`, `wubl-check`, `wubl-deploy` over `build-wubl-device`; reuses `napplet-icon`, says which upstream skills don't apply |
| `@wubl/cvm` | napplet/cvm (ContextVM) | the wubl device contract in the idea, fetch + sha256 check, wubl conformance on the result |

The packages are published as `@wubl/*` on JSR and `@wubl.one/*` on npm (the npm `@wubl` scope is taken): protocol, sdk, shim, device, conformance, cvm and cli. See [releasing.md](releasing.md) for the names, the release workflow and the OIDC setup.

The studio grants a module only `flow`, using [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md)
and [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166).
Control messages travel as signals. Each pull carries a `render` for one sample
interval and expects a single `block` reply with its ID. All processing is
local and offline. Modules have no signer, relays, network or storage.

## Shell detection

New modules use `runDevice` or the [direct Web API](../site/dev/protocol/index.md#implementing-a-device-without-the-sdk).
The host supplies the binding, so a module needs no prerelease runtime dependency.
`connectToWubl` waits for a `wubl.device` flow at 48000 ticks per second with capacity 256.
In a plain tab or a shell without FLOW, the SDK shows the module notice immediately.
In a shell with FLOW it waits 4 seconds by default. A late match removes the notice.

For an existing build, inspect `module.transport` in `wubl check --json`.
A direct module reports `flow` and the guest adapter stamps `legacy`.
Missing or unfamiliar markers leave this unknown. Treat it as a migration hint only.
Ask before rebuilding from source and keep the original artifact intact.

## Try it

```sh
pnpm wubl                      # help
pnpm wubl new wobble           # devices/wobble from the template
pnpm wubl check acid           # both conformance passes, headless
pnpm wubl deploy acid --dry-run --relay wss://… --server https://… -- --sec nsec1…
pnpm wubl make "a glassy FM bell with a slow tremolo" --print
pnpm wubl skills
pnpm test:tooling              # Chromium + napplet dry-run deploy tests
```

## Credits

napplet, NIP-5D, the NAPs, the napplet CLI, conformance, SDK, shim and skills are
[napplet/napplet](https://github.com/napplet/napplet) and
[napplet/naps](https://github.com/napplet/naps) (MIT). napplet-cvm is
[napplet/cvm](https://github.com/napplet/cvm). ContextVM is [contextvm.org](https://contextvm.org).
