---
title: "Publishing"
description: "Prepare and sign a FLOW publication, verify staged files, keep older Napplet addresses stable and load the result in Studio."
---

# Publishing

## Standalone FLOW

```sh
pnpm wubl deploy --flow trim.html --dry-run --json \
  --relay wss://relay.example --server https://blossom.example
```

The example uses placeholder endpoints. Use your own when preparing a real template. The same command accepts `processor.wasm`. The [first module guide](/start/first-module) shows how to prepare the toolchain and `trim.html`.

1. **Check the exact file.** The CLI runs [conformance](/sdk/testing#wubl-check) on the restricted document or binary. It rejects application-only HTML bundles. No relay or blob server is contacted during a dry run.
2. **Review the template.** Compare `manifests[0].artifactHash` with the SHA-256 of your original bytes. Inspect `manifests[0].template`, including the selector, role, title and server. Keep a distinct address when changing protocols.
3. **Sign externally.** Give the exact template to a trusted Nostr signer. Save the single returned event as `event.json`. The CLI accepts no key or Napplet signer flags on the FLOW path. Add `--signed event.json` to the dry run above to verify it offline.
4. **Stage and publish with approval.** Upload the unchanged file to your Blossom server so it can be read at `<server>/<sha256>`. Keep the same arguments and `--signed event.json`, then remove `--dry-run`. The CLI verifies the signature and checks each staged blob against the local digest before contacting any relay. It refuses redirects.

The implementation is in `packages/cli/src/flow-deploy.ts`. Both formats carry one lowercase `["t","wubl"]` topic and a role topic. The protocol selector is separate.

| Artifact | Signed event | Identity and selectors |
|---|---|---|
| Restricted HTML | Kind 35129 | A fresh `d` such as `flow-trim-<first 16 hash digits>`, one `["T","flow"]`, an `x` digest and HTTPS `server` hints |
| Wasm | Kind 1063 | Immutable event ID, one HTTPS `url`, `x` digest, `["m","application/wasm"]` and `["flow","wasm/1"]`. No Web `T`. |

Web selection follows the [proposed NIP-5D split](https://github.com/dskvr/nips/blob/501b802fe1c8ec953f510ff8652bbbff3d1425b9/5D.md#protocol-selection). Treat this as a draft binding. A Web manifest with no uppercase `T` or one `["T","napplet"]` selects the historical runtime. Unknown, malformed and repeated selectors are refused. A matching topic or `hello.transport` cannot override a signed choice.

## Historical Napplet publication

```sh
pnpm wubl deploy wobble --dry-run --relay wss://relay.example --server https://blossom.example   # first run
pnpm wubl deploy wobble --dry-run
pnpm wubl deploy wobble     # only with publication approval
```

A historical publication uses a NIP-5D Napplet Web document with a signed manifest event on relays pointing at one `/index.html` blob on Blossom servers. `wubl deploy` (`packages/cli/src/deploy.ts`) makes sure it is findable as a wubl module and leaves signing, uploading and publishing to the upstream `napplet deploy`.

## What historical wubl deploy does

1. **Build.** A module with `src/main.ts` is rebuilt to `dist/device.html`. A generated module (from `wubl make`) ships its verified `dist/device.html` as is.
2. **Stage one file.** It writes the artifact to `.napplet/publish/index.html` (gitignored). NIP-5D publishes exactly one `/index.html`.
3. **Config.** It ensures `.napplet/config.yaml`. On the first run it creates it from `--relay` and `--server` (both required then) with `sourceDir: .napplet/publish` and `defaultTarget: root`. On every run it normalizes `metadata.topics` (lowercase, no `#`), adds `wubl` and `wubl-<role>` if missing, keeps the author's own topics, comments and order, and fills `metadata.description` if empty with "`<title>`: an instrument for wubl, the music workstation. Load it in wubl: https://wubl.one" (or "an effect").
4. **Pre-flight.** For a real publish it first runs `napplet deploy --dry-run` with the same settings and refuses to go on unless every manifest has the historical Web binding and `["t","wubl"]`.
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

Use the upstream Napplet signer and pass its deploy options after `--`. Keep secret keys out of shell history.

`wubl doctor` shows which napplet it will use: `$WUBL_NAPPLET`, `napplet` on `PATH`, or Deno with the pinned `jsr:@napplet/cli`.

## After publishing

Use a named Web address (`naddr1…`) or an exact event reference (`nevent1…`). Wasm uses an exact event. Paste it into **LOAD** in Studio. The [resolver](https://github.com/sandwichfarm/wubl/blob/7287ff31ae4acdf280e725dde1007d738c817bb9/packages/host/src/resolve.ts) verifies the signed identity, selector and original artifact digest. Studio checks the role and processor behavior in [quarantine](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside) before placement.

## Reopen a signed module

A signed module pin contains `eventId`, `hash`, `protocol` and `projection`. A saved pin selects exactly that version. A fresh publication at the same address cannot replace it. To change versions, load an explicit replacement.

When you import a `.wubl.zip`, Studio checks `addresses.json` and the referenced files under `blobs/`. It verifies the signed event, address, original bytes and any existing pin before using the copy. A valid attachment takes precedence over a mutable address lookup or an earlier cached version. The **COPY** indicator means the module plays the copy saved with the song. It can appear while the host is online.

| Project reference | Resolution |
|---|---|
| Explicit pin | Recheck the exact local event and files when available. Otherwise request that version. An attachment must match the pin. |
| Historical Web address with a verified attachment and no pin | Record the verified pin on the imported project and its saved variants before mounting. Keep explicit choices and existing refusals intact. |
| Address alone, with no attachment or pin | Resolve the address normally. If it is unavailable, the host may verify a locally kept historical copy. |

An unreadable inventory, a referenced entry missing its files, a hash mismatch or an invalid pinned copy fails import. Signed standalone FLOW attachments require a pin. For an unpinned historical Web attachment, a confirmed verification failure leaves the affected module stopped. Studio preserves the refusal across saves and skips discovery for that reference. Reopen a corrected archive or choose an explicit replacement.

On re-export, Studio stores each signed copy under `address#eventId` in `addresses.json`. This keeps two versions at the same address distinct. The original signed event and blobs remain unchanged. See `apps/studio/src/song-file.ts` and `apps/studio/src/audio/signed-devices.ts`.
