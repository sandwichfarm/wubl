---
title: "Names on the wire"
description: "Release names, release ids, bundle layout, sidecar files, indexer categories and Usenet subjects: how a wubl item stays findable when only its filename travels."
---

# Names on the wire

::: warning Status: proposed design
Not implemented. See the [overview](/nostr/).
:::

On BitTorrent and Usenet the name is often the only metadata that travels: indexers parse it, people search it, and obfuscated postings lose even that. A wubl bundle carries its identity three ways, each a fallback for the one before:

1. the **release name**, with a release id that a relay query turns back into the item;
2. a human-readable **`.nfo`** that links to the item;
3. **`wubl-event.json`**, the signed item event itself, which proves every file offline.

## Release ids

```text
rid = lowercase hex of the first 6 bytes of sha256( "<kind>:<pubkey hex>:<d>" )      ; 12 characters
```

The rid is derived from the item's address, so it stays the same across every version of the item. Each item carries it as a label, and relays index it:

```jsonc
["L", "wubl"],
["l", "rid:3f2a9c01d4e7", "wubl"]
```

To go from a name to an item, query `{"kinds":[33570,…,33577,36787,34139], "#l":["rid:3f2a9c01d4e7"]}` and keep only events whose address hashes to that rid. 48 bits is enough to find an item, not to prove it: the hash check and the event's signature do the proving.

## Release names

```text
release-name = artist "-" title "-" TYPE *( "-" facet ) "-WUBL-" rid
artist       = word                     ; the author's display name
title        = word                     ; the item's title
word         = 1*48( ALPHA / DIGIT / "." / "_" / "+" )
TYPE         = "MODULE" / "PRESET" / "SONG" / "STEMS" / "CLIP" / "SAMPLE"
             / "PACK" / "ASSET" / "TRACK" / "ALBUM"
facet        = 1*3DIGIT "BPM"           ; tempo, rounded
             / key                      ; C Cm C# C#m Db … B Bm
             / ( "FLAC" / "WAV" / "AIFF" / "OGG" / "MP3" / "MIDI" / "HTML" )
             / 1*2DIGIT "BIT" / 2*3DIGIT "KHZ"
```

```text
Sandwich-Late.Tram.Home-STEMS-84BPM-Am-FLAC-24BIT-48KHZ-WUBL-3f2a9c01d4e7
Sandwich-Tape.Wobble-PRESET-WUBL-9b10e2f6c3a5
Sandwich-Late.Tram.Home-TRACK-84BPM-Am-FLAC-WUBL-0c4d7e9a1f28
```

Rules for writing one:

- **Words** are transliterated to ASCII. Spaces become `.`, `-` becomes `.`, and any other character outside the set is dropped. Runs of `.` collapse to one, and a word may not start or end with `.`. An empty word becomes `Untitled`.
- **Facets** come in the order shown (tempo, key, format, bits, rate), and each appears at most once. Omit any that don't apply.
- The whole name is at most 200 bytes, to leave room for paths on Windows. Shorten the title first, then the artist.
- Reading one back: split on `-`. The last two fields MUST be `WUBL` and a 12-character lowercase hex rid. The first three are artist, title and type, and the rest are facets. Any name that does not parse is not a wubl release name.

This follows the scene's `Artist-Title-TAGS-GROUP` pattern, with `WUBL` in the group position, so existing indexers and people read it naturally.

## Bundle layout

A bundle is an item's files as a folder tree. The folder is named by the release name, and each file sits at the `path` from its `file` tag. A torrent, an IPFS directory, an HTTPS folder and an unpacked download all share this layout.

```text
Sandwich-Late.Tram.Home-SONG-84BPM-Am-WUBL-3f2a9c01d4e7/
├── project.json                        role project
├── modules.json
├── modules/1f9a…c2.html                role module
├── samples.json
├── samples/7be0…41.wav                 role sample
├── renders/preview.ogg                 role preview
├── wubl-event.json                     sidecar
└── Sandwich-Late.Tram.Home-SONG-84BPM-Am-WUBL-3f2a9c01d4e7.nfo   sidecar
```

A composition's layout is exactly the unpacked [song file](https://docs.wubl.one/guide/guides/save-and-open.html) (`apps/studio/src/song-file.ts`). The layout for each kind is on [Works](/nostr/works).

Path rules, which every `path` MUST follow:

- relative, with `/` as separator, no empty segment, and no `.` or `..`;
- UTF-8 in NFC form, each segment at most 255 bytes;
- none of `< > : " \ | ? *`, no control characters, and no segment ending in `.` or space (so it is valid on Windows);
- unique within the item when compared case-insensitively;
- not a reserved sidecar name at the root (`wubl-event.json`, `*.nfo`, `*.par2`).

## Sidecar files

Sidecars sit at the bundle root. They are transport files, so they are not listed in the item's `file` tags: an event cannot contain its own hash.

### wubl-event.json

The signed item event, as one JSON object: the exact version these files belong to. A client that has only the bundle can:

1. verify the event's signature;
2. hash every file and match it to a `file` tag by `x`, which also places renamed or flattened files back at their `path`;
3. show the item, with its author, licence and links, without reaching a relay.

A bundle MAY also hold `wubl-events.json`, an array with the events the item depends on (for example the module listings and NIP-5D manifests a composition uses), the way `addresses.json` does in a song file.

### The .nfo

`<release name>.nfo`: plain ASCII text, at most 80 columns, readable in any indexer's NFO viewer. It opens with `Key: value` lines, then free text:

```text
Title:    Late Tram Home (stems)
Artist:   Sandwich
Type:     STEMS
Tempo:    84 BPM
Key:      A minor
License:  CC-BY-SA-4.0
Nostr:    nostr:naddr1qvzqqqr4gupzq…
Open:     https://wubl.one/app/#nostr=naddr1qvzqqqr4gupzq…
Files:    7 (412.3 MB)

Eight bars of a late tram home. Drums, bass, keys, tape, dust, fx, vox.
```

The `Nostr:` line MUST be present. Everything else is SHOULD.

## Categories

Indexers sort by category, so wubl items map onto the two schemes in use.

| Item | newznab | NIP-35 `tcat` |
|---|---|---|
| finished track or album, lossless | `3040` Audio/Lossless | `audio,music,lossless` |
| finished track or album, lossy | `3010` Audio/MP3 | `audio,music` |
| stems, samples and sample packs | `3040` when lossless, else `3050` Audio/Other | `audio,wubl,stems` / `audio,wubl,samples` |
| compositions, clips, presets, assets, modules | `3050` Audio/Other | `audio,wubl,<type>` |

`<type>` is the lowercase `TYPE` from the release name. A NIP-35 kind `2003` carries both, as `["i","newznab:3040"]` and `["i","tcat:audio,wubl,stems"]`.

## Usenet subjects

```text
<release name> [<file n>/<file count>] - "<file name>" yEnc (<part>/<parts>)
```

- `<file name>` is the last segment of the file's `path`. Usenet has no folders, so after download the client puts files back by hashing them against `wubl-event.json`, not by name. That also recovers obfuscated postings.
- `wubl-event.json` and the `.nfo` are posted as the first two files. PAR2 files come last, named `<release name>.par2` and `<release name>.volNN+MM.par2`.
- Obfuscated postings, with random subjects and names, are allowed, and only the NZB can find them. Publishing the NZB's hash on nostr is what lets anyone else find them ([Usenet](/nostr/files#usenet)).

## Torrent names

The torrent's `name` is the release name, and its files are the bundle. The magnet's `dn` is the release name too. A pack's torrent is named for the pack, and its members sit in sub-folders named by their own release names.
