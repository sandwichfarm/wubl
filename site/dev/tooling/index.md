---
title: "Tooling"
description: "The wubl CLI and the module tooling packages, and exactly what each adds on top of the napplet tools it wraps."
---

# Tooling

```sh
pnpm wubl                     # help
pnpm wubl new wobble          # devices/wobble from the template
pnpm wubl build wobble        # devices/wobble/dist/device.html
pnpm wubl check wobble        # both conformance passes, headless
pnpm wubl deploy wobble --dry-run
pnpm wubl make "a glassy FM bell with a slow tremolo" --print
pnpm wubl skills
pnpm wubl doctor
```

wubl's tools for module authors are thin wrappers over [napplet/napplet](https://github.com/napplet/napplet) (MIT). wubl adds its device protocol, brand and defaults; signing, Blossom, relays, NIP-5D boot and sandbox checks stay upstream's. Nothing is forked: upstream fixes arrive with a version bump. The summary is `docs/tooling.md`, and every command's help text is on the [CLI reference](/reference/cli).

These packages are published as `@wubl/*` on JSR and `@wubl.one/*` on npm (see [Packages](/tooling/packages)); `npm install -g @wubl.one/cli` gives the `wubl` command. Inside the repository the CLI runs as `pnpm wubl <command>` (`packages/cli/bin/wubl.mjs`).

## What each wrapper adds

| wubl | Wraps | Adds |
|---|---|---|
| `wubl` CLI (`packages/cli`) | the `napplet` CLI, at or above the version pinned as `NAPPLET_CLI` in `packages/cli/src/napplet.ts` (shown in the [CLI help](/reference/cli)) | `new` from the wubl template, `build` to one file, `check` with both passes, `deploy` that always tags `#wubl`, `make` through a CVM, wubl's terminal style |
| `@wubl/conformance` (`wubl-conformance`) | `@napplet/conformance-cli`, run unchanged | the device protocol suite over NAP-INC against the built file, the outside-wubl notice check, one report |
| `@wubl/sdk` | `@napplet/nap/{inc,theme,resource}/sdk` | only the three NAP domains a module needs, `connectToWubl` and the notice |
| `@wubl/shim` | `@napplet/nap/{inc,theme,resource}/shim` and the NIP-5D boundary | `installWublRuntime`: upstream's `window.napplet` with only those three domains |
| skills (`skills/wubl-*`, `skills/build-device`) | `napplet/web` skills | `wubl-module`, `build-wubl-device`, `wubl-check`, `wubl-deploy`; reuses `napplet-icon` |
| `@wubl/cvm` | napplet/cvm over ContextVM | the device contract around the idea, a sha256 check on the result, wubl conformance on it |

## Commands

| Command | Source | Does |
|---|---|---|
| [`wubl new`](/reference/cli#wubl-new) `<id> [--effect]` | `new.ts` | copies `skills/build-device/template` into `devices/<id>`, names it, sets its role; must run inside the repository |
| [`wubl build`](/reference/cli#wubl-build) `[id\|dir]` | `build.ts` | esbuild bundles `src/main.ts` as an IIFE into one HTML file, `dist/device.html`, with CSS and `.woff`/`.woff2` fonts inlined; an optional `build.mjs` in the module default-exports an esbuild plugin |
| [`wubl check`](/reference/cli#wubl-check) `[id\|dir\|file.html]` | `main.ts` | builds unless `--no-build`, then both passes; `--json`, `--no-upstream`, `--budget <ms>`; see [Testing a module](/sdk/testing#wubl-check) |
| [`wubl deploy`](/reference/cli#wubl-deploy) `[id\|dir] [--dry-run]` | `deploy.ts` | see [Publishing](/tooling/publishing) |
| [`wubl make`](/reference/cli#wubl-make) `"<idea>"` | `make.ts` | sends the idea to a napplet CVM, fetches and verifies the module, runs conformance |
| [`wubl skills`](/reference/cli#wubl-skills) `[add] [-g]` | `skills.ts` | lists wubl's agent skills; `add` installs them with `npx skills add` (`-g` for global) |
| `wubl doctor` | `main.ts` | checks Node 24+, the repository, the napplet CLI, napplet-conformance and headless Chromium |
| `wubl about` | `main.ts` | what wubl wraps, the NAPs a module gets, and credits |

`--no-color` turns colour off for any command; `NO_COLOR` and non-TTY output do too (`packages/sdk/src/term.ts`).

A module argument is resolved by `resolveModule` (`packages/cli/src/project.ts`): a directory with `package.json` and `src/main.ts`, else an id under the repository's `devices/`, else the current directory.

### Finding napplet

`resolveNapplet` tries, in order: the command line in `$WUBL_NAPPLET`, `napplet` on `PATH`, then Deno running the pinned `jsr:@napplet/cli`. The first that reports a version at or above the pinned one wins. Only `wubl deploy` needs it.

### wubl make

```sh
pnpm wubl make "a detuned supersaw pad with slow attack" --print                      # show the framed idea, send nothing
pnpm wubl make "a detuned supersaw pad with slow attack" --cvm cvm.json --max 2000
```

`--cvm` (or `$WUBL_CVM`) names a JSON file with the service's `relayUrl` and `servicePubkey`. The client identity is a key kept at `~/.config/wubl/cvm-client.key` (mode 0600) unless `--key-file` is given. The account must already be funded; `--max` caps the spend in sats. The verified file is written to `devices/<id>/dist/device.html` (or `--out`) with a `package.json` recording the CVM session, artifact id and sha256, and an `IDEA.md`; then conformance runs on it. `wubl deploy` ships a generated module's file as is, without rebuilding.

## The NAPs a module gets

From `WUBL_NAPS` in `packages/sdk/src/domains.ts`:

| NAP | For | Stage |
|---|---|---|
| NAP-INC | the device protocol's channel | merged |
| NAP-THEME | following the studio's colours | merged |
| NAP-RESOURCE | remote samples, reserved; the studio does not use it yet | draft |

Everything else a napplet can do (relays, signing, storage, outbox) is absent on purpose. If a module seems to need it, that is a spec gap to raise, not something to add.

## @wubl/sdk and @wubl/shim

`@wubl/sdk` (`packages/sdk/src/index.ts`) re-exports `incOnChannelOpened`, `incOpenChannel`, `incEmit`, `incOn`, `themeGet`, `themeOnChanged` and the `resource*` functions from upstream, plus `connectToWubl`, the notice functions, `BRAND`, `LINKS` and `WUBL_TOPIC`. `@wubl/device` uses it; most module authors never import it.

`@wubl/shim` (`packages/shim/src/index.ts`) is the runtime side: `installWublRuntime({ domains })` installs `window.napplet` with only `inc`, `theme` and `resource`, built from upstream's per-domain shims, and `@wubl/shim/prelude` exposes it as the global `WublShim.install` for inlining ahead of a module's script. The studio does not use it: `@wubl/host` mounts modules with kehto's own prelude (`prepareNappletSrcdoc` from `@kehto/shell`, called in `packages/host/src/index.ts`).

## Agent skills

`wubl skills add` installs `sandwichfarm/wubl`'s skills and `napplet-icon` from `napplet/web`. Use `wubl-module` first: it routes an idea through `build-wubl-device`, `wubl-check` and `wubl-deploy`. The upstream napplet skills for social, OUTBOX-first napplets do not apply to modules, and `wubl skills` says why for each.
