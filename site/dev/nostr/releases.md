---
title: "Finished tracks"
description: "Publishing a finished wubl track on kind 36787 and albums on kind 34139, with the tag names existing nostr music clients parse, plus a link back to the open project."
---

# Finished tracks

::: tip Status: ships today
The studio publishes a song's **mix** as a track (kind `36787`) in a one-track release (kind `34139`, `release_type single`) from PUBLISH. Albums of several songs are not published yet. Kinds `36787` and `34139` are not wubl's: they are the music kinds that nostr music clients already publish and play.
:::

## Words

| In the studio | On the wire | What it is |
|---|---|---|
| Song | Composition, kind `33572` | what you make and open: the project and everything it needs to play |
| Mix | Music track, kind `36787`, in a single (kind `34139`) | what listeners hear: the song rendered to audio |
| Stems | Stem set, kind `33573` | the song rendered once per track, lined up |

The studio keeps "song" for the thing you edit, as most DAWs do, and calls the rendered audio the mix, as EXPORT already does. Listening apps call the same event a track.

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
    ["audio", "https://blossom.example/5a6b….mp3", "audio/mpeg"],
    ["audio", "https://blossom.example/9c8d….flac", "audio/flac"],
    ["access_mode", "free"],
    ["client", "wubl"],
    ["fallback", "https://cdn.example/5a6b….mp3"],
    ["imeta", "url https://blossom.example/9c8d….flac", "x 9c8d…", "m audio/flac", "size 38797312"],
    ["duration", "183"],
    ["image", "https://blossom.example/ae7a….jpg"],
    ["waveform", "5a6b…", "<384 hex characters>"],
    ["released", "2026-12-16"],
    ["genre", "Lo-fi"],
    ["language", "zxx"],
    ["license", "CC-BY-SA-4.0"],
    ["t", "music"], ["t", "wubl"], ["t", "lofi"],
    ["zap", "<author pubkey>", "wss://relay.example", "9"],
    ["zap", "<collaborator pubkey>", "wss://relay.example", "1"],
    ["a", "33572:<pubkey>:late-tram-home", "wss://relay.example", "source"],
    ["a", "33573:<pubkey>:late-tram-home-stems", "wss://relay.example", "source"],
    ["a", "34139:<pubkey>:late-tram-home-single"],
    ["L", "wubl"], ["l", "bpm:84", "wubl"], ["l", "key:am", "wubl"], ["l", "rid:0c4d7e9a1f28", "wubl"],
    ["l", "format:mp3", "wubl"], ["l", "format:flac", "wubl"],
    ["alt", "Music track: Late Tram Home by Sandwich"]
  ]
}
```

Rules:

- **Write what existing clients read.** `d`, `title`, `artist`, `url`, `duration` (whole seconds), `t=music` and `alt` MUST be present. `x`, `m` and `size` describe the `url` file and MUST be present, because wubl verifies it and indexes it by `x`. `image`, `album`, `track_number`, `released`, `format`, `genre` and `license` SHOULD be present when known.
- **Any audio type.** A track MAY carry any number of renditions of any audio MIME type: MP3, AAC, Ogg, Opus, FLAC, WAV, AIFF… **`url` is the most playable rendition**, because players differ: MP3 first, then AAC (`m4a`), Ogg, Opus, WebM, FLAC, WAV, AIFF. The others go in `imeta` tags, as #2442 proposes. All of them are on Blossom, so `url` and every `imeta` URL end in the file's hash and fall back through the author's kind `10063` list (NIP-B7).
- **Every rendition is named twice.** Once as `["audio", <url>, <mime>]`, the tag music stores write and players read, in the same order as the files. And once as a facet `["l", "format:<name>", "wubl"]`, so relays can filter by encoding. `<name>` is the MIME subtype as people say it: `mp3` (`audio/mpeg`), `m4a` (`audio/mp4`), `wav`, `flac`, `ogg`, `opus`, `aiff`, `webm`. A track that names its files MUST have one `format:` facet for each distinct encoding. `format` (no `l`) stays the encoding of `url`.
- **`access_mode`** is `free` for every track wubl publishes. Paid tracks would say otherwise; wubl does not make them.
- **`client`** is `wubl` (NIP-89). It is display only.
- **`waveform`** MAY hint the mix's peaks, so a feed draws it before anyone presses Play. It has the [sample hint's](/nostr/discovery#studio-previews) form, keyed by the `url` file's `x`; every rendition is the same audio, so readers apply it to whichever one they play.
- **Other transports** come through availability events keyed by `x`. `via` tags MAY be added too. Music clients ignore them, and wubl reads them.
- **The way back to the project** is `a … source` to the composition, and to the stem set if one exists. A client that knows wubl shows "Open in wubl" and "Stems". Others ignore the tag.
- `zap` splits follow NIP-57 Appendix G. Remixes SHOULD include upstream authors ([Social](/nostr/social#zaps-and-splits-nip-57)).
- `language` is an ISO 639 code. `zxx` means no lyrics.
- **Every track is in a release.** A song published on its own is a single: a kind `34139` with `release_type single`, `t album`, and the track as its only `a`. The track links back to its release with a bare `a`. `image` SHOULD be present on both. When the song has no cover, wubl draws one from the mix's waveform and title.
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
| tracks with a lossless file | `{"kinds":[36787], "#l":["format:flac","format:wav"]}` |
| tracks only in a given encoding | `{"kinds":[36787], "#l":["format:opus"]}` |
