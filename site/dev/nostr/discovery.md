---
title: "Discovery"
description: "How to find wubl items efficiently on relays: which facet maps to which kind or single-letter tag, filter recipes, AND across facets, relay choice and verification."
---

# Discovery

::: warning Status: proposed design
See the [overview](/nostr/). The Studio preview hints below ship today. The broader relay design remains a proposal.
:::

Relays filter on kinds, authors, time and **single-letter tags**, and on nothing else (NIP-01). Every way people look for music was therefore mapped onto one of those when the kinds were designed. This page is the map, plus the recipes a client runs.

## Facets and where they live

| People look for… | Lives in | Filter |
|---|---|---|
| a type of item (presets, stems, packs…) | the kind | `kinds` |
| anything wubl | `["t","wubl"]` | `#t` |
| a creator, or the people I follow | the author | `authors` |
| a genre or mood | `t` topics | `#t` |
| tempo, key, time signature, length | `l` facets: `bpm:84`, `key:am`, `sig:4/4`, `bars:8` | `#l` |
| subtype (loop, one-shot, drum kit, impulse response, template) | `l` `type:…` | `#l` |
| instrument or effect | `l` `role:…` (and `t` `wubl-<role>` on NIP-5D manifests) | `#l` / `#t` |
| licence (for example "only CC0") | `l` `license:cc0-1.0` | `#l` |
| things for a module (presets, chains, songs using it) | `a` (`module`) or `i` (`wubl:device:<id>`) | `#a` / `#i` |
| things made from an item (stems, clips, remixes, the track) | `a` (`source`, `remix`, `fork`) | `#a` |
| the exact bytes of a file | `x` on items and on availability events | `#x` |
| an item from a filename or NFO found elsewhere | `l` `rid:…` | `#l` |
| free text | `title`, `content`, via NIP-50 search relays | `search` |

`title`, `file`, `via`, `server`, `license`, `params`, `duration` and the like are multi-letter tags. They are for display and resolution only: no relay indexes them.

## AND across facets

Within one tag filter the values are OR, and across different tags they are AND (NIP-01). All the musical facets share the single tag `l`, so "84 BPM **and** A minor" cannot be one NIP-01 filter. A client:

1. queries the most selective facet (usually key, or an author list);
2. filters the rest locally, because the event carries all its `l` tags;
3. MAY use a NIP-91 AND filter (`"&l": ["bpm:84","key:am"]`) where a relay supports it, with the plain `#l` query as fallback, as NIP-5D does for `&R`. NIP-91 was merged upstream (#1365, March 2026) but is not in the NIPs repository today, and is proposed again in #2252, so treat it as optional.

**Ranges** are lists. Tempo is a rounded integer, so 82–86 BPM is `"#l": ["bpm:82","bpm:83","bpm:84","bpm:85","bpm:86"]`. Keep such lists under about 50 values.

## Recipes

```jsonc
// 1. New wubl items from the people I follow (one REQ, outbox relays of those authors)
{"kinds":[33570,33571,33572,33573,33574,33575,33576,33577,36787], "authors":["<followed pubkey>", …], "since": 1797379200}

// 2. Browse instruments
{"kinds":[33570], "#l":["role:instrument"], "limit": 100}
{"kinds":[35129], "#t":["wubl-instrument"], "limit": 100}            // modules with no listing yet

// 3. Presets for the module on this track
{"kinds":[33571], "#a":["33570:<pubkey>:wobble","35129:<pubkey>:wobble"]}
{"kinds":[33571], "#i":["wubl:device:poly"]}                          // a bundled module

// 4. Loops in A minor (then keep 80–90 BPM locally)
{"kinds":[33575], "#l":["key:am"], "limit": 200}

// 5. Everything made from a composition: stems, clips, the finished track, remixes
{"kinds":[33573,33574,33572,36787], "#a":["33572:<pubkey>:late-tram-home"]}

// 6. Where can I get these bytes? (resolution, and "who else uses this sample")
{"kinds":[33578], "#x":["7be0…","90ab…"]}
{"kinds":[33572,33575,33576], "#x":["7be0…"]}

// 7. A torrent called Sandwich-Late.Tram.Home-STEMS-…-WUBL-5e6f7a8b9c0d: what is it?
{"kinds":[33570,33571,33572,33573,33574,33575,33576,33577,36787,34139], "#l":["rid:5e6f7a8b9c0d"]}

// 8. Reactions, reposts, comments and zaps on an item
{"kinds":[7,16,1111,9735], "#a":["33572:<pubkey>:late-tram-home"]}

// 9. Text search on a NIP-50 relay
{"kinds":[33575,33576], "search":"felt piano"}
```

## Studio previews

Studio uses the signed item's description and file list for song details. It reads a clip's verified `clip.json` for the piano roll. A reader can display the following optional hints without fetching a project or recording. Older publications remain readable without them.

- **Waveform** (sample or audio clip) uses `["waveform", "<file x>", "<peaks>"]`. The second field is the file's lowercase SHA-256. The third is 192 unsigned bytes rendered as 384 lowercase hex characters. Bin `i` runs from frame `floor(i * frames / 192)` up to but excluding `floor((i + 1) * frames / 192)`. Use at least one frame per bin. Take the greatest absolute amplitude across both channels, clamp to 1, multiply by 255 and round. A hint covers the entire file. A clip reader can select its region and apply gain and reversal.
- **Activity** (song) uses `["activity", "timeline" | "scenes", "<columns>", "<row>", ...]`. Include up to 16 populated tracks in track order. Each row has eight lowercase hex digits. Bit zero is the first column. In a timeline, set each of 32 equally spaced time bins that intersects a region. In scenes, set one bit per occupied slot through the last occupied column, up to 32. Omit empty rows.
- Where available, `l` facets in the `wubl` namespace carry `bpm`, `sig`, `bars`, `key` and song counts (`tracks`, `clips`, `modules`, `samples`). The song's `duration` is in whole seconds. A WAV's `file` tag can give exact `frames`, `rate`, `ch` and fractional `dur`.

The publisher can omit hints to fit within the event size limit. Unlisted publications keep these details private. Ignore duplicate, malformed and unrelated hints. A signature identifies the source of the picture but cannot establish that the picture matches the recording. Verify the file's size and hash, and the decoded PCM hash if supplied, before playing it.

Studio generates peaks in the publisher's WAV worker. The reader's account worker prepares only the visible results and the item in the inspector. It cancels obsolete reads and caches previews by signed event ID so a replacement at the same address gets a new preview. Auto prefers a supplied waveform and falls back to local measurement. Local measurements can use a verified file already on the device. Automatic reads allow two files at a time and up to 8 MiB each of encoded and decoded audio. Larger recordings wait for Play.

## Which relays

Discovery follows the outbox model (NIP-65), with a wubl-specific relay set on top:

| Purpose | Where to read | Where to publish |
|---|---|---|
| a known author's items | the author's write relays (kind `10002`) | the author's write relays |
| reactions, comments and zaps on an item | the item author's read relays, plus the relay hint in the `a` tag | the item author's read relays, plus your own write relays |
| people's lists (kinds `0`, `3`, `10002`) | lookup relays that index them, plus the bootstrap relays | (lookup relays collect them) |
| global browsing (no author) | the user's **wubl relay set**: kind `30002` with `["d","wubl"]`, plus the user's own write relays | the author's write relays, plus the wubl relay set |
| text search | the user's search relays (kind `10007`) | (relays index what they receive) |
| availability | everywhere above, since anyone can publish it | your write relays, plus the wubl relay set |

The studio ships a default wubl relay set (`DEFAULT_RELAYS` in `packages/host/src/resolve.ts` today) that the user can replace. Publishing items to a few relays dedicated to music is what makes global browsing cheap. Those relays SHOULD be listed in the default set, and they are a convenience, never a dependency.

## Being efficient

- **Kinds and authors first.** A filter with `kinds` and `authors` is the cheapest thing a relay can serve. Tag-only filters across all authors are for browsing, with a `limit`.
- **Batch hashes.** Put up to about 100 `#x` values in one filter. A composition with 300 samples asks in three batches.
- **Cache by coordinate.** For addressable kinds, keep the newest event per `<kind>:<pubkey>:<d>`. Don't ask again with `since` alone: a relay can receive an old event later, and that read would never find it.
- **Ask for wubl manifests by topic.** Kind `35129` is shared with every NIP-5D app, and a relay applies `limit` before a client can tell them apart. Put it in a filter of its own with `"#t": ["wubl"]`.
- **Cycle through relay groups.** A limit on connections must not become a limit on people. Pick the relays that cover the most authors, then give each freed connection to the best group for the authors not read yet.
- **Count, don't fetch.** For "how many reactions" use NIP-45 `COUNT` where it is offered, or NIP-85 trusted assertions from a service the user picked. Download all kind `7` events only when it really matters.
- **Large catalogues** (a crate-digging client indexing every sample) MAY sync with NIP-77 negentropy where relays support it, instead of re-fetching.
- **Stop early.** For resolution the first verified file wins. Don't wait for every relay to answer EOSE.

## Trust

Relays return what they were sent. A client:

- verifies every event signature before using it;
- for addressable kinds, uses the newest `created_at` per coordinate, and for item lookups by rid or `#x` also checks the coordinate;
- ranks results from followed authors and curators (NIP-51 crates, kind `1985` labels) above the open firehose;
- verifies every file by hash ([Files and transports](/nostr/files#resolving-an-item)), whatever relay or event pointed to it;
- checks reports (kind `1984`, by `#x` and `#e`) from trusted pubkeys before loading a module.
