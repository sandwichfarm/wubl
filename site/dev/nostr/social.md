---
title: "Social: reactions, reposts, comments, zaps and curation"
description: "How existing nostr kinds react to, repost, discuss, zap, label, report, collect and open wubl items, unchanged, with the exact tags for addressable items."
---

# Social

::: warning Status: proposed design
Not implemented. Every kind on this page is an existing NIP, used unchanged. See the [overview](/nostr/).
:::

wubl adds no social kinds. Reacting, reposting, commenting, zapping, labelling, reporting, collecting and handing off all work on wubl items the way they work on any addressable event. A general-purpose nostr client that implements these NIPs can already do all of it with wubl items, even if it can't open them.

All wubl item kinds are addressable, so a reference to one uses its coordinate `<kind>:<pubkey>:<d>` in an `a` tag. A reference to the exact version being reacted to adds an `e` tag with the event id. Always add `k` with the item's kind, so clients can count reactions per kind without fetching the items.

## Reactions (kind 7, NIP-25)

```jsonc
{
  "kind": 7,
  "content": "+",                               // or an emoji, or :shortcode: with an emoji tag
  "tags": [
    ["a", "33572:<author>:late-tram-home", "wss://relay.example"],
    ["e", "<item event id>", "wss://relay.example", "<author>"],
    ["p", "<author>"],
    ["k", "33572"]
  ]
}
```

## Reposts and quotes (kind 16, NIP-18)

```jsonc
{
  "kind": 16,
  "content": "",                                // empty: the `a` tag names the item
  "tags": [
    ["a", "33573:<author>:late-tram-home-stems", "wss://relay.example"],
    ["e", "<item event id>", "wss://relay.example"],
    ["p", "<author>"],
    ["k", "33573"]
  ]
}
```

A quote is a kind `1` note with `nostr:naddr1…` in its text and `["q", "33573:<author>:<d>", "<relay>"]`.

## Comments (kind 1111, NIP-22)

Comments on items use NIP-22, scoped to the item with uppercase root tags:

```jsonc
{
  "kind": 1111,
  "content": "That bass slide at bar 17 is perfect.",
  "tags": [
    ["A", "33572:<author>:late-tram-home", "wss://relay.example"],
    ["K", "33572"],
    ["P", "<author>"],
    ["a", "33572:<author>:late-tram-home", "wss://relay.example"],
    ["e", "<item event id>", "wss://relay.example", "<author>"],
    ["k", "33572"],
    ["p", "<author>"],
    ["position", "38.5"],                       // optional: seconds into the audio
    ["tick", "61440"]                           // optional, compositions and clips: song tick at PPQ 960
  ]
}
```

- **Timed comments.** `position` is seconds into the item's audio (a track, a stem set, a sample, a composition's preview), as at least one music client (2140wtf) already writes it on comments on kind `36787`. `tick` is wubl's own, a song position at 960 ticks per quarter note, which stays correct if the tempo changes. Clients that don't know `tick` show the comment untimed.
- **Bundled modules** have no event. Comments about one are scoped to its external id: `["I","wubl:device:poly"]`, `["K","wubl:device"]`, as NIP-22 allows for NIP-73 ids.
- Replies are NIP-22 comments whose parent is the comment.

## Zaps and splits (NIP-57)

A zap request (kind `9734`) for an item carries its `a` coordinate, its `k`, and the recipient's `p`:

```jsonc
["a", "33572:<author>:late-tram-home"], ["k", "33572"], ["p", "<recipient>"], ["amount", "21000"], ["relays", "wss://relay.example"]
```

**Splits.** An item's `zap` tags (Appendix G) say who is paid and in what proportion. A zapping client splits the amount by weight and sends one zap request per recipient.

**Upstream share, a convention.** A derivative item (marked `remix`, `fork`, or `source` from another author's item) SHOULD list the upstream authors in its own `zap` tags. A suggested starting point is 10% of the weight for each upstream item, shared among its splits. It is the remixer's choice, and clients SHOULD propose it when someone publishes a derivative, so tipping a remix also tips its roots.

```jsonc
["zap", "<remixer>",        "wss://relay.example", "80"],
["zap", "<original author>", "wss://relay.example", "10"],
["zap", "<sample author>",   "wss://relay.example", "10"]
```

## Labels (kind 1985, NIP-32)

Self-labels on items (`["l", "bpm:84", "wubl"]`) are the author's claims ([Works](/nostr/works#facets)). Anyone else can label an item with a kind `1985` event using the same `wubl` namespace, for example a curator correcting a tempo, tagging a genre, or marking quality:

```jsonc
{
  "kind": 1985,
  "tags": [
    ["L", "wubl"],
    ["l", "key:am", "wubl"],
    ["l", "genre:lofi", "wubl"],
    ["a", "33575:<author>:felt-chord-am9", "wss://relay.example"]
  ],
  "content": ""
}
```

Clients weigh third-party labels by trust in the labeller (follows, NIP-51 lists), and show the author's own labels by default.

## Reports (kind 1984, NIP-56)

Modules are code, so reports matter most there. NIP-56 already reports blobs by hash, which fits content addressing exactly:

```jsonc
{
  "kind": 1984,
  "content": "This build posts the user's samples to an outside server.",
  "tags": [
    ["x", "<artifact sha256>", "malware"],
    ["e", "<manifest or listing event id>", "malware"],
    ["p", "<author>"],
    ["server", "https://blossom.example"]
  ]
}
```

Because the report names the hash, it follows those exact bytes into every listing, pack and composition that carries them. Clients SHOULD warn before loading a module whose artifact hash has been reported by someone the user trusts. Copyright claims use `illegal` or `other`.

## Deletion (kind 5, NIP-09)

`["a", "<coordinate>"]` and `["k", "<kind>"]` to delete an item or an availability event. Deletion asks relays and clients to drop the event. It cannot recall files that others have mirrored or seeded.

## Crates and bookmarks

| Purpose | Kind | Tags |
|---|---|---|
| a personal "saved" list | `10003` bookmarks (NIP-51) | `a` per item |
| a named crate, such as "dusty drums" or "presets for pads" | `30004` curation set | `d`, `title`, `a` per item in order, plus `["t","wubl"]` |
| genres and topics a person follows | `10015` interests | `t` |
| a public album or playlist of finished tracks | `34139` | see [Finished tracks](/nostr/releases) |

A crate is a curation, not a distribution unit. When a set of items should travel as one torrent or NZB, publish a [pack](/nostr/works#pack-kind-33576).

## Opening wubl items elsewhere (NIP-89)

wubl advertises itself as the handler for its kinds, so other clients can offer "Open in wubl":

```jsonc
{
  "kind": 31990,
  "content": "{\"name\":\"wubl\",\"about\":\"Music workstation in the browser\",\"picture\":\"https://wubl.one/icon.png\"}",
  "tags": [
    ["d", "wubl"],
    ["k", "33570"], ["k", "33571"], ["k", "33572"], ["k", "33573"],
    ["k", "33574"], ["k", "33575"], ["k", "33576"], ["k", "33577"],
    ["k", "35129"],
    ["web", "https://wubl.one/app/#nostr=<bech32>", "naddr"],
    ["web", "https://wubl.one/app/#nostr=<bech32>", "nevent"]
  ]
}
```

The `#nostr=` route is part of this design. The studio does not have it yet (today an address is pasted into LOAD). As a NIP-5D shell, the same handler MAY also carry the `N` tags NIP-5D defines for the NAP domains it exposes. Users recommend it with a kind `31989` per kind.

## Words in the UI

The musician-facing studio never says "napplet" ([content rules](https://docs.wubl.one/guide/)). Everything on these pages surfaces as modules, presets, songs, stems, clips, samples, packs and assets. A module with no runnable implementation shows "not a wubl module".
