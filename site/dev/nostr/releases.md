---
title: "Finished tracks"
description: "Publishing a finished wubl track on kind 36787 and albums on kind 34139, with the tag names existing nostr music clients parse, plus a link back to the open project."
---

# Finished tracks

::: warning Status: proposed design
Not implemented. Kinds `36787` and `34139` are not wubl's: they are the music kinds that nostr music clients already publish and play. See the [overview](/nostr/).
:::

A finished track is for listeners, not just for other producers, so it goes where music on nostr already is. wubl does not invent a track kind. It publishes kind `36787`, with the tag names those clients parse, and adds a few extra tags that only wubl reads. Most importantly, it adds a link back to the composition: a listener can open the song itself in the studio, a "view source" for music.

## What is out there

A sample of eight public relays on 2026-12-16 found **1,811 kind `36787` events from 164 authors** and **183 kind `34139` events from 60 authors**. Tag presence on kind `36787`:

| Tag | Share | Note |
|---|---|---|
| `d`, `title`, `t` (`music`) | 100% | `t=music` on 1,754 of 1,811 |
| `url` | 99% | the playable file |
| `artist` | 99% | display name |
| `image`, `alt` | 95% | cover URL; `alt` reads "Music track: \<title\> by \<artist\>" |
| `duration` | 92% | **whole seconds**: 1,673 of 1,673 values were plain numbers, and none were `hh:mm:ss` |
| `album`, `format` | 85–88% | `format` is `mp3`, `flac`, … |
| `released`, `track_number` | 68–69% | `YYYY-MM-DD`, integer |
| `x`, `size`, `m` | 64–66% | of the `url` file |
| `fallback`, `genre`, `bitrate` | 56–60% | |
| `zap`, `license`, `language` | 3–5% | |

Kind `34139` (playlists and albums): `d`, `title`, `t` (`playlist` or `album`), ordered `a` tags pointing at `36787` coordinates, `alt` ("Playlist: …"), `image`, and on albums `release_type`, `released` and `total_tracks`. The sample had `release_type` values `single` (60) and `album` (35). #2442 also names `ep` and `compilation`.

Two open NIP pull requests build on these kinds (nostr-protocol/nips #2149, paid access on `36787`; #2442, a track and release NIP aligning its tag names with `36787`). No album kind is settled, so wubl uses `34139` labelled `t=album`, the way those clients do.

## Track (kind 36787)

```jsonc
{
  "kind": 36787,
  "content": "Eight bars of a late tram home, stretched out to three minutes.",
  "tags": [
    ["d", "late-tram-home"],
    ["title", "Late Tram Home"],
    ["artist", "Sandwich"],
    ["album", "Night Lines"],
    ["track_number", "3"],
    ["url", "https://blossom.example/5a6b….mp3"],
    ["x", "5a6b…"], ["m", "audio/mpeg"], ["size", "7340032"], ["format", "mp3"], ["bitrate", "320kbps"],
    ["fallback", "https://cdn.example/5a6b….mp3"],
    ["imeta", "url https://blossom.example/9c8d….flac", "x 9c8d…", "m audio/flac", "size 38797312"],
    ["duration", "183"],
    ["image", "https://blossom.example/ae7a….jpg"],
    ["released", "2026-12-16"],
    ["genre", "Lo-fi"],
    ["language", "zxx"],
    ["license", "CC-BY-SA-4.0"],
    ["t", "music"], ["t", "wubl"], ["t", "lofi"],
    ["zap", "<author pubkey>", "wss://relay.example", "9"],
    ["zap", "<collaborator pubkey>", "wss://relay.example", "1"],
    ["a", "33572:<pubkey>:late-tram-home", "wss://relay.example", "source"],
    ["a", "33573:<pubkey>:late-tram-home-stems", "wss://relay.example", "source"],
    ["L", "wubl"], ["l", "bpm:84", "wubl"], ["l", "key:am", "wubl"], ["l", "rid:0c4d7e9a1f28", "wubl"],
    ["alt", "Music track: Late Tram Home by Sandwich"]
  ]
}
```

Rules:

- **Write what existing clients read.** `d`, `title`, `artist`, `url`, `duration` (whole seconds), `t=music` and `alt` MUST be present. `x`, `m` and `size` describe the `url` file and MUST be present, because wubl verifies it and indexes it by `x`. `image`, `album`, `track_number`, `released`, `format`, `genre` and `license` SHOULD be present when known.
- **`url` is the most playable rendition** (MP3 or AAC), because players differ. Lossless and other renditions go in `imeta` tags, as #2442 proposes. All of them are on Blossom, so `url` and every `imeta` URL end in the file's hash and fall back through the author's kind `10063` list (NIP-B7).
- **Other transports** come through availability events keyed by `x`. `via` tags MAY be added too. Music clients ignore them, and wubl reads them.
- **The way back to the project** is `a … source` to the composition, and to the stem set if one exists. A client that knows wubl shows "Open in wubl" and "Stems". Others ignore the tag.
- `zap` splits follow NIP-57 Appendix G. Remixes SHOULD include upstream authors ([Social](/nostr/social#zaps-and-splits-nip-57)).
- `language` is an ISO 639 code. `zxx` means no lyrics.
- Paid access (#2149) is out of scope for now. A track built this way can adopt it later without changes, because #2149 only adds tags.

## Album (kind 34139)

```jsonc
{
  "kind": 34139,
  "content": "Four songs for the last tram.",
  "tags": [
    ["d", "night-lines"],
    ["title", "Night Lines"],
    ["t", "album"], ["t", "wubl"],
    ["release_type", "ep"],
    ["released", "2026-12-16"],
    ["total_tracks", "4"],
    ["artist", "Sandwich"],
    ["image", "https://blossom.example/ae7a….jpg"],
    ["a", "36787:<pubkey>:first-stop"],
    ["a", "36787:<pubkey>:the-overpass"],
    ["a", "36787:<pubkey>:late-tram-home"],
    ["a", "36787:<pubkey>:depot"],
    ["L", "wubl"], ["l", "rid:4b5c6d7e8f90", "wubl"],
    ["alt", "Playlist: Night Lines (EP)"]
  ]
}
```

The order of the `a` tags is the track order. A listener's own playlist is the same kind with `t=playlist`.

## Finding tracks made in wubl

| Want | Filter |
|---|---|
| tracks made in wubl | `{"kinds":[36787], "#t":["wubl"]}` |
| the track rendered from a composition | `{"kinds":[36787], "#a":["33572:<pubkey>:<d>"]}` |
| the project behind a track | read its `a … source` tag, then fetch that coordinate |
