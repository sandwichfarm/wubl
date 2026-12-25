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

wubl's tools for module authors build on [napplet/napplet](https://github.com/napplet/napplet) (MIT). wubl supplies the device protocol, authoring defaults and checks for the finished artifact. Upstream tooling handles publishing and the NIP-5D sandbox checks. See `docs/tooling.md` and the [CLI reference](/reference/cli).

These packages are published as `@wubl/*` on JSR and `@wubl.one/*` on npm (see [Packages](/tooling/packages)); `npm install -g @wubl.one/cli` gives the `wubl` command. Inside the repository the CLI runs as `pnpm wubl <command>` (`packages/cli/bin/wubl.mjs`).

## What each wrapper adds

| wubl | Wraps | Adds |
|---|---|---|
| `wubl` CLI (`packages/cli`) | the `napplet` CLI, at or above the version pinned as `NAPPLET_CLI` in `packages/cli/src/napplet.ts` (shown in the [CLI help](/reference/cli)) | `new` from the wubl template, `build` to one file, `check` with both passes, `deploy` that always tags `#wubl`, `make` through a CVM, wubl's terminal style |
| `@wubl/conformance` (`wubl-conformance`) | `@napplet/conformance-cli`, run unchanged | the device protocol suite over NAP-FLOW against the built file, the outside-wubl notice check, one report |
| `@wubl/sdk` | the injected `window.napplet.flow` binding and `@napplet/nap/{theme,resource}/sdk` | `connectToWubl`, FLOW types, the outside-wubl notice and the guest compatibility adapter |
| `@wubl/shim` | the pinned FLOW binding, theme and resource handlers from `napplet/web` | a standalone `window.napplet` limited to the requested subset of these domains |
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
| `wubl about` | `main.ts` | what wubl wraps, supported SDK domains and credits |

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

## SDK domains and studio permissions

The studio grants each module only `flow`. Signals and clocked pulls travel locally on the frame's private NIP-5D Web binding. This path works offline without signer, network, relay or persistent storage access. The experimental binding depends on [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166). The transfer proposal closed without merging.

The [NIP-5D proposal](https://github.com/nostr-protocol/nips/pull/2303) specifies JSON objects for the whole message. In a `flow.pull.result`, `type`, `flowId` and `id` are strings. A `Float32Array` inside `payload` still puts the complete message outside JSON. Binary replies need a shell that supports the [experimental FLOW binding](https://github.com/napplet/naps/pull/170). That proposal closed without merging.

The SDK's `WUBL_NAPS` table in `packages/sdk/src/domains.ts` also covers domains that a standalone host can expose.

| NAP | Purpose | Stage |
|---|---|---|
| NAP-FLOW | control signals, render pulls and block replies | [experimental FLOW revision 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) |
| NAP-THEME | host colours | merged |
| NAP-RESOURCE | sample resources, reserved for future use | draft |

## @wubl/sdk and @wubl/shim

Module authors usually call [`runDevice`](/sdk/) from `@wubl/device`. A custom runtime can use [`connectToWubl`](/tooling/outside-wubl) and the `FlowHandle` type from `@wubl/sdk`, or implement the [direct API](/protocol/#implementing-a-device-without-the-sdk). The host supplies `window.napplet.flow`. A module needs no prerelease runtime dependency.

Existing published device scripts can keep using their inbound callback. The guest adapter also accepts `onChannel` and `incOnChannelOpened` in rebuilt source. To upgrade, use `onFlow`, handle controls through `onSignal` and match every block to its pull ID. The peer and topic operations `incOpenChannel`, `incEmit` and `incOn` are no longer SDK exports.

`@wubl/shim` provides `installWublRuntime({ domains })` for a standalone host. It installs the requested subset of `flow`, `theme` and `resource` before the guest script runs. The studio uses Kehto's own prelude and grants `flow`. Its guest adapter supports [older builds](/protocol/versioning#identifying-the-binding) on this same binding.

## Agent skills

`wubl skills add` installs `sandwichfarm/wubl`'s skills and `napplet-icon` from `napplet/web`. Use `wubl-module` first: it routes an idea through `build-wubl-device`, `wubl-check` and `wubl-deploy`. The upstream napplet skills for social, OUTBOX-first napplets do not apply to modules, and `wubl skills` says why for each.
