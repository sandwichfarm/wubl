---
title: "Publishing"
description: "Publish a module with wubl deploy: the files it stages, the #wubl and #wubl-role topics, the dry run, signer flags and how the studio finds the result."
---

# Publishing

```sh
pnpm wubl deploy wobble --dry-run --relay wss://relay.example --server https://blossom.example -- --sec nsec1…   # first run
pnpm wubl deploy wobble --dry-run -- --sec nsec1…                                               # napplet flags after --
pnpm wubl deploy wobble                                                                         # publish
```

A published module is a NIP-5D napplet: a signed manifest event on relays pointing at one `/index.html` blob on Blossom servers. `wubl deploy` (`packages/cli/src/deploy.ts`) makes sure it is findable as a wubl module and leaves signing, uploading and publishing to the upstream `napplet deploy`.

## What wubl deploy does

1. **Build.** A module with `src/main.ts` is rebuilt to `dist/device.html`. A generated module (from `wubl make`) ships its verified `dist/device.html` as is.
2. **Stage one file.** It writes the artifact to `.napplet/publish/index.html` (gitignored). NIP-5D publishes exactly one `/index.html`.
3. **Config.** It ensures `.napplet/config.yaml`. On the first run it creates it from `--relay` and `--server` (both required then) with `sourceDir: .napplet/publish` and `defaultTarget: root`. On every run it normalizes `metadata.topics` (lowercase, no `#`), adds `wubl` and `wubl-<role>` if missing, keeps the author's own topics, comments and order, and fills `metadata.description` if empty with "`<title>`: an instrument for wubl, the music workstation. Load it in wubl: https://wubl.one" (or "an effect").
4. **Pre-flight.** For a real publish it first runs `napplet deploy --dry-run` with the same settings and refuses to go on unless every manifest carries `["t","wubl"]`.
5. **Deploy.** It runs `napplet deploy --json -i --no-zapstore --no-screenshot --source-dir .napplet/publish`, adding `--dry-run`, each `--relay` and `--server`, and everything after `--`.
6. **Verify.** It reads upstream's JSON report and fails if any manifest lacks `["t","wubl"]`. It prints each target's kind, artifact hash, `t` tags and event id, the relays and the Blossom servers.

With `--json` it prints upstream's JSON report unchanged and exits non-zero if a manifest is untagged.

## Topics

| Tag | Why |
|---|---|
| `["t","wubl"]` | `WUBL_TOPIC` in `packages/sdk/src/brand.ts`. wubl shells find modules by it; other NIP-5D shells can skip them. Every manifest MUST carry it, and `wubl deploy` will not publish without it. |
| `["t","wubl-instrument"]` or `["t","wubl-effect"]` | the role from `package.json` `wubl.role` (`withWublTopic`), so a client can filter by kind |

The role in `package.json` should match the `role` in the module's `hello`. The studio itself never trusts the tag: it reads the role from the `hello` when it loads the module.

## The dry run

`--dry-run` is passed to `napplet deploy`, which uploads and sends nothing. It still builds, writes `.napplet/publish/index.html`, and creates or updates `.napplet/config.yaml`. It ends with **DRY RUN … would publish as a wubl module** when every manifest is tagged.

Always dry-run first, and publish only when the module's author asks. The `wubl-deploy` skill tells agents the same.

## Signing and keys

Signing is upstream's. Manage keys with `napplet keys …`, and pass any `napplet deploy` flag after `--`, for example a signer:

```sh
pnpm wubl deploy acid --dry-run -- --sec nsec1…
```

`wubl doctor` shows which napplet it will use: `$WUBL_NAPPLET`, `napplet` on `PATH`, or Deno with the pinned `jsr:@napplet/cli`.

## After publishing

The manifest's address (`naddr1…`, or `nevent1…` for an event) is what users load. In the studio they paste it into LOAD ([Load a module](https://docs.wubl.one/guide/guides/load-a-module.html)), and an agent can pass it to [`load_module`](/reference/agent-tools#load-module). The studio:

1. resolves it with `resolveDevice` (`packages/host/src/resolve.ts`): asks the address's relays plus `DEFAULT_RELAYS` for the newest matching event (8 s), fetches the blob from the manifest's own servers, and has kehto verify the signature and every blob hash;
2. runs the [quarantine](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside): a valid `hello` within 8 s, `ready` and one silent block within 1.5 s, and no extra reply;
3. places the module by the role it declared, and refers to it in the project by its address.

Anything that fails is refused with the reason, as "not a wubl module" when no valid `hello` came back.
