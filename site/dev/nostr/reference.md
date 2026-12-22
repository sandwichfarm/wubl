---
title: "Nostr reference: kinds, tags and registries"
description: "Every kind, tag, marker, facet, transport, type and limit in the proposed wubl nostr design, in one place, with cardinalities and the page that defines each."
---

# Reference

::: warning Status: proposed design
Not implemented. Kind numbers are provisional. See the [overview](/nostr/).
:::

## Kinds

| Kind | Name | Class | `content` | Defined on |
|---|---|---|---|---|
| `33570` | Module listing | addressable | plain-text description | [Modules and presets](/nostr/modules#module-listing-kind-33570) |
| `33571` | Preset | addressable | plain-text description | [Modules and presets](/nostr/modules#preset-kind-33571) |
| `33572` | Composition | addressable | plain-text description | [Works](/nostr/works#composition-kind-33572) |
| `33573` | Stem set | addressable | plain-text description | [Works](/nostr/works#stem-set-kind-33573) |
| `33574` | Clip | addressable | plain-text description | [Works](/nostr/works#clip-kind-33574) |
| `33575` | Sample | addressable | plain-text description | [Works](/nostr/works#sample-kind-33575) |
| `33576` | Pack | addressable | plain-text description | [Works](/nostr/works#pack-kind-33576) |
| `33577` | Asset | addressable | plain-text description | [Works](/nostr/works#asset-kind-33577) |
| `33578` | Availability | addressable | optional note | [Files and transports](/nostr/files#availability-kind-33578) |
| `11570` | Storage preferences | replaceable | empty | [Preferences](/nostr/preferences#storage-preferences-kind-11570) |

Reserved for later in the same blocks: `33579`–`33589` and `11571`–`11589`. Reused kinds are listed on the [overview](/nostr/#the-kinds).

`content` is always plain text, never Markdown or HTML, as in NIP-5D. Machine-readable payloads are files, inline when small.

## Common item tags

These apply to kinds `33570`–`33577`. Each kind's page adds its own.

| Tag | Card. | Indexed | Value |
|---|---|---|---|
| `d` | 1 | yes | stable identifier, `[a-z0-9-]`, at most 64 characters |
| `title` | 1 | no | display name |
| `alt` | 1 | no | NIP-31 one-line summary, `"wubl <type>: <title>…"` |
| `file` | 0+ (1+ except listings that only reference events) | no | [file entry](/nostr/files#the-file-tag) |
| `x` | one per distinct file hash | yes | sha256 of a file listed in `file` |
| `inline` | 0+ | no | [inline bytes](/nostr/files#inline-files) for a listed file |
| `server` | 0+ | no | Blossom origin hint |
| `via` | 0+ | no | [locator](/nostr/files#locators) on another transport |
| `L` | 1 | yes | `wubl` |
| `l` | 1+ | yes | `<facet>:<value>` in namespace `wubl`. `rid:` is required. |
| `t` | 2+ | yes | `wubl`, `wubl-<type>` (`module`, `preset`, `song`, `stems`, `clip`, `sample`, `pack`, `asset`), then free lowercase topics. Listings also carry `wubl-<role>`. |
| `a` | 0+ | yes | link to an item: `[ "a", "<kind>:<pubkey>:<d>", "<relay>", "<marker>" ]` |
| `e` | 0+ | yes | link to a version: `[ "e", "<id>", "<relay>", "<marker>" ]` |
| `i` / `k` | 0+ | yes | external ids (NIP-73): `wubl:device:<id>`, `wubl:sha256:<hex>`, `isrc:<code>`, … |
| `p` | 0+ | yes | contributor: `[ "p", "<pubkey>", "<relay>", "<role>" ]`, role free (`composer`, `mix`, `vocals`) |
| `zap` | 0+ | no | NIP-57 Appendix G split |
| `license` | 0-1 | no | SPDX id (`CC-BY-4.0`), `LicenseRef-All-Rights-Reserved`, or an https URL. wubl writes one on every item and NIP-5D manifest it publishes, defaulting to `LicenseRef-All-Rights-Reserved`. Absent still means all rights reserved. A sample's WAV carries the same licence in its RIFF `INFO` `ICOP` field. |
| `image` | 0-1 | no | `[ "image", "<url or blossom: URI>", "<sha256>" ]` |
| `screenshot`, `preview` | 0+ | no | as NIP-5D |
| `waveform` | 0-1 | no | [peak bins for a sample, audio clip or mix](/nostr/discovery#studio-previews) |
| `activity` | 0-1 | no | [occupied tracks and columns for a song](/nostr/discovery#studio-previews) |
| `duration` | 0-1 | no | whole seconds, for items with audio |
| `published_at` | 0-1 | no | unix seconds of first publication (NIP-23 style). `created_at` is this version. |
| `expiration` | 0-1 | no | NIP-40, for temporary items |
| `content-warning` | 0-1 | no | NIP-36 |

## `file` keys

| Key | Req. | Meaning |
|---|---|---|
| `x` | MUST | sha256 of the bytes |
| `size` | MUST | bytes |
| `m` | MUST | MIME type |
| `path` | MUST if more than one file | bundle path |
| `role` | MAY | `project`, `bundle`, `render`, `preview`, `stem`, `midi`, `cover`, `module`, `sample`, `keymap`, `index`, `traits`, `license` |
| `part` | MAY | stem part name |
| `pcm` | MAY | wubl sample id (sha256 of 32-bit float stereo 48 kHz PCM) |
| `dur`, `rate`, `ch`, `bits` | MAY | audio properties |
| `frames`, `frame-size` | MAY | wavetables, or `frames` alone for the sample count per channel of a recording |
| `cid` | MAY | IPFS CIDv1 |
| `url` | MAY, repeatable | direct HTTPS URL |
| `alt` | MAY | accessible description |

## Link markers

`module`, `sample`, `preset`, `source`, `remix`, `fork`, `member`, `prev`, `impl`, `repo` ([Works](/nostr/works#lineage)). A client MUST treat an unknown marker as a plain reference.

## Facets (`l`, namespace `wubl`)

| Facet | Format |
|---|---|
| `rid` | 12 lowercase hex ([release id](/nostr/naming#release-ids)) |
| `bpm` | integer |
| `key` | tonic in sharps, lowercase, then `m` for minor: `c`, `c#m`, `am` |
| `sig` | `<n>/<d>` |
| `bars` | integer |
| `role` | `instrument`, `effect` |
| `type` | per kind, below |
| `license` | SPDX id, lowercase |
| `format` | an audio encoding a music track carries, one facet each: `mp3`, `m4a`, `wav`, `flac`, `ogg`, `opus`, `aiff`… ([Finished tracks](/nostr/releases#track-kind-36787)) |
| `genre` | lowercase, on kind `1985` labels by third parties. Authors use `t`. |
| `cat`, `bright`, `attack`, `tone`, `len`, `width`, `pitch` | measured sound descriptors, three or four buckets each ([Describing the sound](/nostr/works#describing-the-sound)) |

## Types (`l` `type:…`)

| Kind | Types |
|---|---|
| `33572` composition | `song` (default when absent), `template` |
| `33574` clip | `notes`, `drums`, `audio` |
| `33575` sample | `one-shot`, `loop`, `sustained`, `recording` (a texture is `cat:texture`) |
| `33576` pack | `sample-pack`, `drum-kit`, `preset-bank`, `module-bundle`, `mixed` |
| `33577` asset | `wavetable`, `impulse-response`, `keymap`, `chain`, `groove`, `tuning`, `midi-map`, `theme`, `conversation` |

## Transports (`via`)

| Name | Locator | Status |
|---|---|---|
| `blossom` | `server` tags; BUD-10 `blossom:` URI | ships today (modules) |
| `bittorrent` | magnet URI (`btih` and/or `btmh`), optional `torrent <sha256>` | proposed |
| `ipfs` | `ipfs://<cid>` | proposed |
| `usenet` | NZB as `blossom:` URI or indexer URL; optional `group <name>` | proposed |
| `https` | base URL ending in `/` | proposed |
| `hashtree` | `blossom:<root>.bdir`, with `v`, and `files` and `bytes` or `enc` ([Hashtree](/nostr/files#hashtree)) | songs |

Any other name is skipped by clients that don't know it. Candidates for later: `hypercore`, `arweave`, `nostr-chunks`.

## Module formats (`impl`)

`nip5d` (runs today); `wam2`, `clap`, `vst3`, `au`, `lv2`, `faust`, `wasm` (reserved) ([Modules and presets](/nostr/modules#formats)).

## Payload formats

| `format` | File | MIME |
|---|---|---|
| `wubl.project/1` | `project.json` | `application/vnd.wubl.project+json` |
| `wubl.clip/1` | `clip.json` | `application/vnd.wubl.clip+json` |
| `wubl.preset/1` | `preset.json` | `application/vnd.wubl.preset+json` |
| `wubl.traits/2` | `traits.json` | `application/vnd.wubl.traits+json` |
| `wubl.prefs.transports/1` | encrypted, in kind `30078` | — |

## Limits

| What | Limit | Why |
|---|---|---|
| whole event | 64 KiB | common relay maximum |
| one inline file | about 32 KiB | leaves room for tags |
| `file` tags per event | about 150 | event size (150 full audio entries measured 53 KB); bigger packs use `index.json`, bigger songs a [hashtree](/nostr/works#big-songs) |
| files in a hashtree | 4,096 | bounds what a stranger's tree can cost ([all tree limits](/nostr/files#hashtree)) |
| hashtree chunk | 2 MiB | the specification's chunk size |
| `x` per availability event | 500 | event size |
| `#x` values per filter | about 100 | relay filter limits |
| release name | 200 bytes | Windows paths |
| path segment | 255 bytes | file systems |

## Known gaps

- **Private files.** Songs can be [unlisted](/nostr/works#unlisted-songs): encrypted, and open to anyone with the link. Sharing with chosen people, taking access back, and paid work are not designed.
- **Hashtree is a draft.** wubl follows one pinned commit. A later version of it may need a new `v`.
- **Album kind.** wubl follows the de facto `34139` with `t=album` until a NIP settles one.
- **BitTorrent ↔ Blossom.** A Blossom server can't act as a BEP 19 web seed, because it serves by hash, not by path. An HTTPS folder or a small gateway can.
- **Numeric ranges** on relays are lists of values until intersection or range filters are common.
- **Reproducible module builds.** A `source-commit` is not proof that the commit builds to the artifact. A deterministic build recipe would let anyone check it.
- **Proposing upstream.** The new kinds should become a NIP (or two: generic content-addressed files and availability, which is useful beyond music, and the music item kinds), with numbers confirmed at that point.
