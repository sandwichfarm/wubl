---
title: "Modules and presets"
description: "Sharing modules in a format-agnostic way: NIP-5D manifests today, the kind 33570 module listing for future formats, the parameter interface hash, and kind 33571 presets."
---

# Modules and presets

::: warning Status: proposed design
The general listing and preset design below is proposed. See [Publishing](/tooling/publishing) for the implemented Web and Wasm publication paths.
:::

A module is an instrument or an effect. Standalone FLOW Web modules use kind 35129 with one `T=flow` selector. Wasm uses an immutable kind 1063 event with `flow=wasm/1`. Neither requires a kind 33570 listing. A preset is a set of values for a module's parameters. The design has to keep two promises:

- **Today's modules keep working.** Historical Web modules retain their original bytes and binding.
- **A module outlives its format.** The same instrument might later ship as a Web Audio Module, a CLAP plugin for the desktop app, or Faust source. Presets, compositions, comments and zaps should point at *the module*, not at one build of it in one format.

## Module identity

Wubl stores a device reference and its selected artifact pin. These identifiers distinguish local formats and signed references. The last row is a proposed listing.

| In a project | Meaning | Tag that refers to it | Filter |
|---|---|---|---|
| `drums`, `poly`, … | a bundled module | `["i","wubl:device:<id>"]` with `["k","wubl:device"]` | `#i` |
| `flow:<hex>` / `wasm:<hex>` | local HTML or compiled FLOW bytes | `["i","wubl:flow:<hex>"]` or `["i","wubl:wasm:<hex>"]` | `#i` |
| `sha256:<hex>` | a historical local module, named by its bytes | `["i","wubl:sha256:<hex>"]` with `["k","wubl:sha256"]` | `#i` |
| `naddr1…` / `nevent1…` | a published Web module | `["a","35129:<pubkey>:<d>",<relay>,"module"]` | `#a` |
| `nevent1…` for a kind 1063 file | a compiled FLOW guest | exact signed file event | `ids` |
| (new) | a module listing | `["a","33570:<pubkey>:<d>",<relay>,"module"]` | `#a` |

The `i`/`k` pairs follow NIP-73's pattern for external ids, so NIP-22 comments and NIP-25 reactions can be scoped to a bundled module that has no event of its own.

## Napplet manifest (kind 35129) — ships today

For the historical Web binding, wubl adds the discovery topics `["t","wubl"]` (MUST) and `["t","wubl-instrument"]` or `["t","wubl-effect"]` (SHOULD), as written by `wubl deploy`. NIP-5D allows exactly one `x` (the `/index.html` artifact) and Blossom `server` hints, so wubl's other transports do **not** go on the manifest. They go on the listing, or in availability events that name the artifact's `x`.

## Module listing (kind 33570)

A format-agnostic card for one module: what it is, which implementations of it exist, and the parameter interface its presets bind to.

```jsonc
{
  "kind": 33570,
  "content": "Tape wow and flutter. Slow drift, fast flutter, and a dropout you can play.",
  "tags": [
    ["d", "wobble"],
    ["title", "Wobble"],
    ["impl", "nip5d", "35129:<pubkey>:wobble", "wss://relay.example"],
    ["a", "35129:<pubkey>:wobble", "wss://relay.example", "impl"],
    ["impl", "clap", "sha256:9e1c…", "os macos", "arch arm64"],
    ["file", "x 9e1c…", "size 1843200", "m application/octet-stream", "path clap/wobble-macos-arm64.clap", "role module"],
    ["x", "9e1c…"],
    ["params", "5be0c3…"],
    ["protocol", "0.6"],
    ["L", "wubl"],
    ["l", "role:effect", "wubl"],
    ["l", "license:mit", "wubl"],
    ["l", "rid:9b10e2f6c3a5", "wubl"],
    ["t", "wubl"], ["t", "wubl-module"], ["t", "wubl-effect"], ["t", "tape"], ["t", "lofi"],
    ["license", "MIT"],
    ["source", "nostr://naddr1qvzqqqrhnypzq…"],
    ["source-commit", "4f1c9e…"],
    ["a", "30617:<pubkey>:wobble", "wss://relay.example", "repo"],
    ["r", "a0b1c2…", "euc"],
    ["image", "blossom:ae7a….png?xs=blossom.example", "ae7a…"],
    ["alt", "wubl module: Wobble (effect)"]
  ]
}
```

| Tag | Cardinality | Value |
|---|---|---|
| `d` | 1 | stable identifier. SHOULD equal the NIP-5D `d` of its `nip5d` implementation. |
| `title` | 1 | display name |
| `impl` | 1+ | `["impl", "<format>", "<ref>", "<key value>"…]`: one implementation. `<ref>` is an event address (`<kind>:<pubkey>:<d>`), a 64-hex event id, or `sha256:<hex>` naming one of this event's `file` tags. Keys are format-specific (`os`, `arch`, `min-host`). |
| `a` | 0+ | the address of each address-referenced implementation, with marker `impl`, so a manifest's listing can be found by `#a` |
| `file`, `x`, `server`, `via` | 0+ | files for file-based implementations ([Files and transports](/nostr/files)) |
| `params` | 0-1 | the [parameter interface hash](#parameter-interface-hash) shared by every implementation |
| `protocol` | 0-1 | the wubl device protocol version the module speaks (`hello.protocol`) |
| `l` `role:<role>` | 1 | `instrument` or `effect`, as in `hello.role` (namespace `wubl`) |
| `l` `rid:<rid>` | 1 | [release id](/nostr/naming#release-ids) |
| `t` | 3+ | MUST include `wubl`, `wubl-module` and `wubl-<role>` (as `wubl deploy` tags manifests), then free topics |
| `license` | 0-1 | SPDX identifier, or a URL |
| `source`, `source-commit`, `source-archive` | 0-1 each | as NIP-5D defines them. A `nostr://` source names a NIP-34 repository ([Source on ngit](#source-on-ngit-optional)). |
| `a` (`repo`) | 0-1 | the NIP-34 repository announcement (kind `30617`) the source lives in |
| `r` (`euc`) | 0-1 | that repository's earliest unique commit, so one `#r` filter finds every module in a fork family |
| `image`, `screenshot`, `preview` | 0+ | as NIP-5D defines them |
| `p`, `zap` | 0+ | contributors and NIP-57 zap splits |
| `alt` | 1 | NIP-31 summary |

### Formats

| Format | Meaning | Status |
|---|---|---|
| `nip5d` | Web module using the signed protocol selector, with Napplet as the historical default | direct manifests run today |
| `wam2` | a Web Audio Module 2.0 bundle | reserved |
| `clap`, `vst3`, `au`, `lv2` | a native plugin binary, for the desktop app | reserved |
| `faust` | Faust DSP source that the host compiles | reserved |
| `wasm` | a compiled implementation in a future listing | reserved for listings. Direct signed FLOW files run today. |

A client MUST skip `impl` tags whose format it cannot run, and shows the listing anyway. When it can run none of them, it says "not a wubl module" for this host ([no "napplet" in the UI](/nostr/social#words-in-the-ui)). New formats are new format names: no new kind, no new tag.

### Who may list a module

Anyone. A curator can list someone else's napplet, or a porter can add a CLAP build of it. A listing is **first-party** when its author is also the author of every address-referenced implementation. Clients SHOULD prefer first-party listings, and MUST show who published a third-party one. Running any implementation still goes through that implementation's own checks, such as NIP-5D signature and hash verification and the studio's quarantine. A listing grants nothing.

### Finding modules

| Want | Filter |
|---|---|
| all listings and direct publications | `{"kinds":[33570,5129,15129,35129,1063], "#t":["wubl"]}` |
| instruments only | `{"kinds":[33570], "#l":["role:instrument"]}` and `{"kinds":[5129,15129,35129,1063], "#t":["wubl-instrument"]}` |
| the listing for a manifest | `{"kinds":[33570], "#a":["35129:<pubkey>:<d>"]}` |

## Source on ngit (optional)

A module can keep its source in git on nostr: a NIP-34 repository (kind `30617`, with its state in `30618`), cloned through ngit and hosted on grasp servers or any git host. It is optional. A module without a repository is complete, and its bytes stay the only thing that is verified.

It matters most for **modules written by agents**. Today such a module is a single built file named by its hash (`sha256:<hex>`, with a `parent` in the song file's `modules.json`). Forking it means starting from that built file. With a repository, another person or agent clones the history, reads the diffs and commit messages that explain each change, edits the source, and builds it again. That is cheaper and safer than re-deriving the source from the build, and it keeps credit attached.

**Linking a module to its repository.** The listing (and the NIP-5D manifest, which already allows these tags) carries:

| Tag | Meaning |
|---|---|
| `["source", "nostr://naddr1…"]` | the repository announcement, as NIP-5D allows (exactly one `source`) |
| `["source-commit", "<commit id>"]` | the commit this version was built from |
| `["a", "30617:<pubkey>:<repo d>", <relay>, "repo"]` | the same repository, as an indexed link |
| `["r", "<earliest unique commit>", "euc"]` | copied from the repository's own `r … euc` tag |

**Forking.**

1. Clone the repository with ngit, or fork it with a `30617` of your own. Add `["t","personal-fork"]` when you don't intend to maintain it, as NIP-34 says.
2. Change, commit and build. Publish a new manifest and listing with `source` and `source-commit` pointing at your repository, and `["a", "33570:<original author>:<d>", <relay>, "fork"]` pointing at the original.
3. To offer the change upstream, send a NIP-34 patch or pull request (kinds `1617` and `1618`) to the original repository. The original author merges it, then publishes a new version with the new `source-commit`.

**Agents** can do all of this through the same events: find the repository from the listing, clone, commit, publish a fork, and propose a patch. Publishing still follows the studio's rule: dry-run first, and publish only when the person asks.

**Studio-written modules** MAY be kept in a local git repository from their first version. Each time the agent revises the module, the studio commits, so publishing the repository later carries the full history rather than one squashed commit.

**What a commit does not prove.** As NIP-5D says, `source` is informational. It does not prove that the commit builds to the artifact's `x`. A reproducible build would let anyone check that, and it is listed as a gap.

| Want | Filter |
|---|---|
| the repository of a module | read its `a … repo`, or `source` |
| every module built from a repository | `{"kinds":[33570,35129], "#a":["30617:<pubkey>:<repo d>"]}` |
| the whole fork family, including forks that never linked each other | `{"kinds":[33570,30617], "#r":["<earliest unique commit>"]}` |
| forks of a module | `{"kinds":[33570], "#a":["33570:<pubkey>:wobble"]}`, keeping those marked `fork` |
| patches and pull requests waiting on it | `{"kinds":[1617,1618], "#a":["30617:<pubkey>:<repo d>"]}` |

## Parameter interface hash

Presets bind to a module's parameters, which can change between versions. The interface hash says whether a preset was made for exactly this set of parameters.

```ts
// from the module's hello.params (ParamSpec in packages/protocol/src/index.ts)
const tuples = params
  .map((p) => [p.id, p.min, p.max, p.unit ?? '', p.options?.length ?? 0])
  .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
const iface = sha256hex(utf8(JSON.stringify(tuples)));   // = RFC 8785 (JCS) for this shape
```

The serialization is RFC 8785 canonical JSON (JCS), so any language can reproduce it. For an array of strings and finite numbers, JCS output is exactly ECMAScript's `JSON.stringify`, numbers included (`0.1`, `1e-7`, `20000`). The protocol already refuses non-finite `min` and `max`, so a module whose params don't validate has no interface hash.

Defaults, labels, curves and steps are left out, because they don't change what a stored value means. Ids, ranges, units and enum sizes are in, because they do. Every implementation of one listing MUST have the same interface. A version that changes it SHOULD bump its `params` tag, and MAY keep the old ids working.

## Preset (kind 33571)

```jsonc
{
  "kind": 33571,
  "content": "Warm, slow wow for keys. Sits under a vinyl crackle.",
  "tags": [
    ["d", "warm-wow"],
    ["title", "WARM WOW"],
    ["a", "33570:<pubkey>:wobble", "wss://relay.example", "module"],
    ["a", "35129:<pubkey>:wobble", "wss://relay.example", "module"],
    ["params", "5be0c3…"],
    ["file", "x 41d2…", "size 133", "m application/vnd.wubl.preset+json", "path preset.json"],
    ["x", "41d2…"],
    ["inline", "41d2…", "utf8", "{\"format\":\"wubl.preset/1\",\"module\":\"33570:<pubkey>:wobble\",\"params\":{\"depth\":0.42,\"rate\":0.8}}"],
    ["L", "wubl"],
    ["l", "role:effect", "wubl"],
    ["l", "license:cc0-1.0", "wubl"],
    ["l", "rid:77c3a0e1b9d4", "wubl"],
    ["t", "wubl"], ["t", "wubl-preset"], ["t", "keys"],
    ["license", "CC0-1.0"],
    ["alt", "wubl preset WARM WOW for the module Wobble"]
  ]
}
```

| Tag | Cardinality | Value |
|---|---|---|
| `d`, `title` | 1 each | identifier, and the preset name. The studio shows names as `presetName(title)`: upper case, at most 16 characters (`apps/studio/src/presets.ts`). |
| `a` (`module`) or `i` (`wubl:device:` / `wubl:sha256:`) | 1+ | the module, in every form the author knows. A listing address SHOULD come first. |
| `params` | 1 | the interface hash it was saved against |
| `file`, `x`, `inline` | 1 each | `preset.json`, inline |
| `l` `role:<role>` | 1 | the module's role, so preset browsers can filter without fetching the module |
| `t` | 1+ | `wubl`, `wubl-preset`, then free topics (`bass`, `pad`, `keys`) |

`preset.json`:

```ts
interface PresetFile {
  format: 'wubl.preset/1';
  /** The module it was made for: a listing or manifest address (`<kind>:<pubkey>:<d>`), `wubl:device:<id>`, or `wubl:sha256:<hex>`: the same value as its tag. */
  module: string;
  /** Param id → value, in the param's native units (as PresetSpec.values in @wubl/protocol). */
  params: Record<string, number>;
  /** ≤ 120 characters, like PresetSpec.note. */
  note?: string;
}
```

### Applying a preset to a different version

1. Same `params` hash: apply as is.
2. Different hash, or none known: apply every id the module still has, clamped to its range. Ignore ids it no longer has, and leave the rest at their defaults. The client SHOULD tell the musician that the preset was "made for another version".
3. Module not loaded and not loadable: show the preset, greyed, with the module's name.

A **preset bank** is a [pack](/nostr/works#pack-kind-33576) labelled `["l","type:preset-bank","wubl"]` whose members are presets. Factory presets travel inside the module (`hello.presets`) and need no events.

### Finding presets

| Want | Filter |
|---|---|
| presets for a published module | `{"kinds":[33571], "#a":["33570:<pubkey>:wobble"]}` (add the `35129` address too) |
| presets for a bundled module | `{"kinds":[33571], "#i":["wubl:device:poly"]}` |
| presets for any effect | `{"kinds":[33571], "#l":["role:effect"]}` |
