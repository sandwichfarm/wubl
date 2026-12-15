# Module tooling

wubl's tools for module authors are thin wrappers over
[napplet/napplet](https://github.com/napplet/napplet) (MIT): wubl adds its device
protocol, brand and defaults, and leaves everything else to upstream. Upstream
fixes arrive with a version bump; nothing is forked.

| wubl | wraps | what wubl adds |
|---|---|---|
| `wubl` CLI (`packages/cli`) | `napplet` CLI 0.17.1+ (PATH, `$WUBL_NAPPLET`, or `jsr:@napplet/cli` via Deno) | `new` from the wubl template, `build` to one file, `check`, `deploy` that always tags `#wubl` and `#wubl-<role>`, `make` via a CVM, wubl's colours |
| `@wubl/conformance` (`wubl-conformance`) | `@napplet/conformance-cli` 0.7.9, run unchanged | wubl's device protocol over NAP-INC against the built file (the `checkDevice` suite), the outside-wubl notice check, one branded report |
| `@wubl/sdk` | `@napplet/nap/{inc,theme,resource}/sdk` | only the three domains a module needs; `connectToWubl` (shell detection) and the "This is a wubl module" notice |
| `@wubl/shim` | `@napplet/nap/{inc,theme,resource}/shim` + `boundary` | upstream's `window.napplet` for those three domains only (no other installers bundled) |
| skills (`skills/wubl-*`) | `napplet/web` skills | `wubl-module`, `wubl-check`, `wubl-deploy` over `build-wubl-device`; reuses `napplet-icon`, says which upstream skills don't apply |
| `@wubl/cvm` | napplet/cvm (ContextVM) | the wubl device contract in the idea, fetch + sha256 check, wubl conformance on the result |

The packages are published as `@wubl/*` on JSR and `@wubl.one/*` on npm (the npm `@wubl` scope is taken): protocol, sdk, shim, device, conformance, cvm and cli. See [releasing.md](releasing.md) for the names, the release workflow and the OIDC setup.

NAPs a module gets: NAP-INC and NAP-THEME (napplet/naps@005a70f, merged), NAP-RESOURCE (napplet/naps#80@ae5b9c6, draft, reserved for remote samples).

## Shell detection

A wubl shell opens a NAP-INC channel to every module it mounts. Nothing else
does, so the channel is the signal. Outside wubl, `@wubl/device` modules show a
branded card linking to [wubl.one](https://wubl.one) and [what is a wubl module?](modules.md):
at once in a plain browser tab or a shell without INC, and after 4 s in a shell
with INC that never opens the channel. The card goes away when a channel opens.
Other shells keep working as before.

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
