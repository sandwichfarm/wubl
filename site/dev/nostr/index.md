---
title: "Nostr sharing: overview"
description: "The proposed nostr data design for sharing wubl modules, compositions, stems, clips, samples and presets across Blossom, BitTorrent, IPFS and Usenet."
---

# Nostr sharing

::: warning Status: proposed design
Nothing on these pages is implemented yet, apart from the parts marked **ships today**. This is the data design for nostr-native sharing: the event kinds, the tags and the rules for clients. Kind numbers are provisional until they are proposed upstream as a NIP. Build against them only on a branch.
:::

People share and discover modules, compositions, stems, clips, samples, presets and finished tracks, and can repost, react to, zap and discuss any of them. The bytes travel over whichever transports the person prefers: Blossom, BitTorrent, IPFS, Usenet or plain HTTPS.

## What ships today

A module is published as a [NIP-5D](https://github.com/nostr-protocol/nips/blob/master/5D.md) napplet manifest (kind `35129`) tagged `["t","wubl"]` and `["t","wubl-<role>"]`, with its single `/index.html` on Blossom ([Publishing](/tooling/publishing)). The studio loads it by `naddr1…` or `nevent1…` and verifies the signature and the blob hash (`packages/host/src/resolve.ts`).

Studio also publishes and reads [Discover previews](/nostr/discovery#studio-previews) for public songs, clips and samples.

PUBLISH sends a song's mix as a [music track](/nostr/releases) in a single, and its [stems](/nostr/works#stem-set-kind-33573) when they are ticked.

## Principles

1. **Bytes are named by their sha256.** Every file is identified by the lowercase hex sha256 of its exact bytes, as Blossom, NIP-94 and NIP-5D already do. A torrent infohash, an IPFS CID and a Usenet NZB are ways to *find* bytes, never what the bytes *are*. A client checks the hash of everything it fetches before using it.
2. **Where is not what.** An item event says what a thing is and which files make it. Where those files can be fetched is a set of hints that grows over time. The author adds hints on the item, and anyone else can add more with an [availability event](/nostr/files#availability-kind-33578) (kind `33578`). Adding a transport never changes an item.
3. **Optimistic, not perfect.** No relay, server, swarm or newsgroup has to stay up. A client tries every hint it knows, in the user's order, and takes the first bytes whose hash matches. A file it cannot find makes the item degrade (a silent clip, a missing sample listed by name), not fail. Old versions may vanish from relays; content-addressed files outlive them.
4. **Small things ride in the event.** A preset, a note clip or a keymap is a few kilobytes. It goes [inline](/nostr/files#inline-files) in the event, so the relay *is* the transport and nothing else needs to be up.
5. **One kind per type, one shared vocabulary.** Each type of item has its own kind, so a relay filters by kind cheaply. All item kinds share the same tags (`file`, `x`, `t`, `l`, `a`, `p`, `zap`…), so a client that knows the shared core can show any of them, including kinds added later.
6. **Reuse before invent.** Social actions, lists, labels, comments, zaps, encryption, drafts and finished tracks all use existing NIPs and kinds unchanged. wubl defines new kinds only where no NIP covers the need.
7. **Queryable means a kind or a single-letter tag.** Relays index only single-letter tags. Every facet people search by (type, role, module, genre, tempo, key, licence, content hash) is mapped to a kind or a single-letter tag ([Discovery](/nostr/discovery)). Multi-letter tags (`title`, `file`, `via`) are for display and resolution only.

## The model

![Diagram: three layers. An ITEM event (kind 3357x, addressable) names its FILES by sha256 in file and x tags. Each file can be fetched through LOCATORS: inline in the event, Blossom servers, a BitTorrent magnet, an IPFS CID, a Usenet NZB, or an HTTPS URL. Locators come from the item's own tags and from kind 33578 availability events that anyone can publish. Every fetched file is verified against its sha256 before use.](/img/nostr-model.svg)

| Layer | Answers | Lives in |
|---|---|---|
| **Item** | what is this, who made it, what does it relate to | an addressable item event (kinds `33570`–`33577`), or an existing kind for finished tracks |
| **File** | which exact bytes make it | `file` and `x` tags on the item (sha256, path, size, MIME type) |
| **Locator** | where can those bytes be fetched | `server` and `via` tags on the item, kind `33578` availability events, the author's kind `10063` Blossom list |

## The kinds

New kinds are in the `33570`–`33589` and `11570`–`11589` blocks. On 2026-12-16 none of them appeared in the NIPs registry, in an open NIP pull request, or as events on eight public relays, queried one kind at a time (damus, nos.lol, primal, nostr.band, nostr.wine, snort, purplepag.es, nostr.net).

| Kind | Name | Type | Page |
|---|---|---|---|
| `33570` | Module listing | addressable, new | [Modules and presets](/nostr/modules) |
| `33571` | Preset | addressable, new | [Modules and presets](/nostr/modules#preset-kind-33571) |
| `33572` | Composition | addressable, new | [Works](/nostr/works#composition-kind-33572) |
| `33573` | Stem set | addressable, new | [Works](/nostr/works#stem-set-kind-33573) |
| `33574` | Clip | addressable, new | [Works](/nostr/works#clip-kind-33574) |
| `33575` | Sample | addressable, new | [Works](/nostr/works#sample-kind-33575) |
| `33576` | Pack | addressable, new | [Works](/nostr/works#pack-kind-33576) |
| `33577` | Asset (wavetables, impulse responses, keymaps, chains…) | addressable, new | [Works](/nostr/works#asset-kind-33577) |
| `33578` | Availability | addressable, new | [Files and transports](/nostr/files#availability-kind-33578) |
| `11570` | Storage preferences | replaceable, new | [Preferences](/nostr/preferences) |
| `35129` | Napplet manifest | NIP-5D, ships today | [Modules and presets](/nostr/modules) |
| `36787` | Music track | de facto, reused | [Finished tracks](/nostr/releases) |
| `34139` | Music playlist or album | de facto, reused | [Finished tracks](/nostr/releases) |
| `30078` | Encrypted preferences | NIP-78 + NIP-44, reused | [Preferences](/nostr/preferences#private-preferences-kind-30078) |
| `7`, `16`, `1111`, `9734`/`9735`, `1985`, `1984`, `5` | reactions, reposts, comments, zaps, labels, reports, deletion | reused | [Social](/nostr/social) |
| `30003`, `30004`, `10003` | bookmarks and crates | NIP-51, reused | [Social](/nostr/social#crates-and-bookmarks) |
| `31990`, `31989` | handler and recommendation | NIP-89, reused | [Social](/nostr/social#opening-wubl-items-elsewhere-nip-89) |
| `2003` | torrent index | NIP-35, reused | [Files and transports](/nostr/files#bittorrent) |
| `31234` | draft | NIP-37, reused | [Preferences](/nostr/preferences#unpublished-items) |
| `30617`, `30618`, `1617`, `1618` | module source repositories, patches and pull requests (ngit) | NIP-34, reused, optional | [Modules and presets](/nostr/modules#source-on-ngit-optional) |

Every tag and its cardinality is on the [Reference](/nostr/reference) page.

## Reading order

1. [Files and transports](/nostr/files): the `file` tag, inline files, each transport, availability and resolution. Every other page uses it.
2. [Names on the wire](/nostr/naming): release names, bundle layout and sidecar files for torrents and Usenet, where the name carries the metadata.
3. [Modules and presets](/nostr/modules): format-agnostic modules and the parameter interface presets bind to.
4. [Works](/nostr/works): compositions, stems, clips, samples, packs and assets, and how they link.
5. [Finished tracks](/nostr/releases): publishing a mixdown that existing nostr music clients play.
6. [Social](/nostr/social), [Discovery](/nostr/discovery) and [Preferences](/nostr/preferences).
7. [Reference](/nostr/reference): every kind and tag in one place.
