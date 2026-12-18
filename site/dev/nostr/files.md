---
title: "Files and transports"
description: "How wubl items name their files by sha256, carry small files inline, and point at Blossom, BitTorrent, IPFS, Usenet and HTTPS, plus availability events and resolution."
---

# Files and transports

::: warning Status: proposed design
Not implemented. Kind numbers are provisional. See the [overview](/nostr/).
:::

Every wubl item names its bytes the same way, whatever it is and wherever it lives. This page defines that shared layer: the `file` tag, inline files, locators for each transport, the availability event anyone can publish, and how a client resolves and verifies.

## The `file` tag

```jsonc
["file", "x <sha256>", "size <bytes>", "m <mime>", "path <relative path>", "<key> <value>", …]
```

A `file` tag is variadic: after the tag name, each entry is one space-separated `key value` pair, as in NIP-92 `imeta` and NIP-5D `screenshot`. The order of entries is free. A value runs to the end of the entry and may contain spaces.

| Key | Required | Value |
|---|---|---|
| `x` | MUST | lowercase hex sha256 of the file's exact bytes. This is the file's identity. |
| `size` | MUST | size in bytes, a decimal integer |
| `m` | MUST | MIME type, lowercase (see [MIME types](#mime-types)) |
| `path` | MUST when the item has more than one file | where the file sits in the item's [bundle layout](/nostr/naming#bundle-layout). Defaults to `<x>.<ext>`. |
| `role` | MAY | what the file is for in this item: `project`, `bundle`, `render`, `preview`, `stem`, `midi`, `cover`, `module`, `sample`, `license`, or a kind-specific value. Lowercase, `[a-z0-9-]`. |
| `pcm` | MAY, audio only | the wubl sample id: sha256 of the 32-bit float stereo 48 kHz PCM, as `song-file.ts` hashes `samples/<hex>.wav` (the data chunk). Lets the studio match a FLAC download to a sample it already holds. |
| `dur` | MAY, audio only | duration in seconds, decimal |
| `rate`, `ch`, `bits` | MAY, audio only | sample rate in Hz, channel count, bit depth |
| `cid` | MAY | an IPFS CIDv1 for this file ([IPFS](#ipfs)) |
| `url` | MAY | a direct HTTPS URL for this file. Repeatable. |
| `alt` | MAY | accessible description of the file |

Rules:

- An item MUST also carry one `["x", "<sha256>"]` tag for each distinct `x` in its `file` tags, and no other `x` tags. Relays index `x`. `file` is for resolution and is not indexed.
- Two `file` tags MAY share an `x` (the same bytes at two paths). Two `file` tags MUST NOT share a `path`.
- A client MUST ignore keys it does not know, and MUST ignore a `file` tag that lacks `x`, `size` or `m`.
- A client MUST check that fetched bytes hash to `x` and have length `size` before it uses them. A mismatch is treated as not found.

### Two hashes for audio

The `x` of an audio file is the hash of the file as stored (FLAC, WAV, OGG). The studio names a sample by the hash of its decoded PCM (`pcm`), because the same audio can be stored as many files. `x` is what transports and verification use. `pcm` is what a composition's `project.json` refers to (`AudioClip.sample`, `samples/<hex>.wav`). A client that decodes a file whose `pcm` is given MUST check it before treating the sample as that id.

`pcm` is a promise that decoding gives back exactly those float samples, and that only holds for some files:

- **32-bit float WAV at 48 kHz** (the song file's own format): always. This is the canonical sample file.
- **FLAC or integer WAV** (16 or 24 bit): only when the samples were integers to begin with, such as a recording, and decoding as `s / 2^(bits-1)` reproduces the float PCM bit for bit. A publisher MUST encode, decode and hash before claiming `pcm` on such a file. Audio the studio generated or processed is not integer-valued, so it fails this check and stays float WAV.
- **Lossy files, or any rate other than 48 kHz:** never.

### MIME types

| Content | MIME type |
|---|---|
| a wubl project (`project.json`) | `application/vnd.wubl.project+json` |
| a song file (`.wubl.zip`) | `application/vnd.wubl.song+zip` |
| a clip | `application/vnd.wubl.clip+json` |
| a preset | `application/vnd.wubl.preset+json` |
| sample measurements | `application/vnd.wubl.traits+json` |
| a keymap | `application/vnd.wubl.keymap+json` |
| a device chain | `application/vnd.wubl.chain+json` |
| a napplet artifact | `text/html` |
| audio | `audio/flac`, `audio/wav`, `audio/ogg`, `audio/mpeg`, `audio/aiff` |
| standard MIDI file | `audio/midi` |
| NZB | `application/x-nzb` |
| torrent metainfo | `application/x-bittorrent` |

Each `+json` format carries its own `format` field with a version (`wubl.project/1`, as `PROJECT_FORMAT` in `packages/engine/src/project.ts`), so a reader can refuse a major version it does not know.

## Inline files

A small file rides inside the event, so it is available wherever the event is:

```jsonc
["inline", "<sha256>", "<encoding>", "<data>"]
```

- `<sha256>` MUST equal the `x` of one of the item's `file` tags. `<encoding>` is `utf8` (text, as is) or `base64` (RFC 4648, with padding).
- The decoded bytes MUST hash to `<sha256>`. A client treats a mismatch as not found and falls back to other locators.
- Inline is for small files. Keep the whole event under **64 KiB**, and so each inline file under about 32 KiB. Many relays refuse larger events.
- An inline file MAY also be on Blossom or anywhere else. Inline is just the first locator.

Presets, note clips, keymaps, chains and grooves are inline by default.

## Locators

A locator says where bytes can be fetched. Locators come from three places, and a client merges them:

1. the item's own `server`, `via` and per-file `url` and `cid` entries, written by the author;
2. [availability events](#availability-kind-33578) (kind `33578`) by anyone, found by `#x` or `#a`;
3. the item author's [BUD-03](https://github.com/hzrd149/blossom/blob/master/buds/03.md) Blossom server list (kind `10063`), and the reader's own.

```jsonc
["server", "https://blossom.example"]                       // Blossom origin, as in NIP-5D
["via", "<transport>", "<locator>", "<key> <value>", …]     // any transport
```

`via` names a transport and gives the locator in the transport's own format. A client MUST skip a `via` whose transport it does not know. New transports are added by naming them, with no change to any item kind.

| Transport | `via` | Container | How a file is found in it |
|---|---|---|---|
| `blossom` | (use `server`) | none: one blob per file | by `x` directly |
| `bittorrent` | `["via","bittorrent","magnet:?…"]` | the torrent | by `path` under the torrent's root folder |
| `ipfs` | `["via","ipfs","ipfs://<root-cid>"]` | a UnixFS directory | by `path` under the root, or the file's own `cid` |
| `usenet` | `["via","usenet","<nzb locator>"]` | the posting an NZB describes | by `path` after download (and unpacking) |
| `https` | `["via","https","https://host/base/"]` | a folder on a web server | `<base><path>` |
| `hashtree` | `["via","hashtree","blossom:<root>.bdir", …]` | a tree of blobs on Blossom servers | by `path` in the tree |

### Blossom

Blossom stores a blob under its sha256, so a Blossom server needs only the file's `x`. This is the default transport and the only one the studio uses today.

- **Fetch:** `GET <server>/<x>` (BUD-01), with the extension from `m` optional. Try the item's `server` tags, then the author's kind `10063` servers, then servers from availability events, then the reader's own servers. A [BUD-10](https://github.com/hzrd149/blossom/blob/master/buds/10.md) URI (`blossom:<x>.<ext>?xs=<server>&as=<pubkey>&sz=<size>`) MAY be used anywhere a single file is shared outside an item.
- **Publish:** `PUT /<x>` (BUD-13), or `PUT /upload` (BUD-02) on older servers, with a kind `24242` upload authorization (BUD-11), to each of the author's servers.
- **Mirror:** `POST /<x>` with source URLs or `blossom:` URIs in the body (BUD-13). BUD-04's `PUT /mirror` is marked unrecommended. Then publish an availability event naming the server.
- **Never transform:** BUD-05 media optimisation changes the bytes and so the hash. Audio and project files MUST be uploaded unoptimised. A rendition, such as an MP3 preview, is a separate file with its own `x`.

### BitTorrent

A torrent carries a whole item, or a whole [pack](/nostr/works#pack-kind-33576), as one folder in the [bundle layout](/nostr/naming#bundle-layout), named by the [release name](/nostr/naming#release-names).

```jsonc
["via", "bittorrent",
 "magnet:?xt=urn:btih:<v1 infohash>&xt=urn:btmh:1220<v2 infohash>&dn=<release name>&tr=<tracker>&ws=<web seed>",
 "torrent <sha256 of the .torrent file>"]
```

- Torrents SHOULD be hybrid v1+v2 (BEP 52), so both the `btih` and `btmh` are in the magnet. Plain v1 is allowed.
- A v2 torrent's per-file `pieces root` is a SHA-256 Merkle root over 16 KiB blocks, which is **not** the file's sha256. The torrent therefore can't be looked up by `x`, and a file is found in it by `path`. After download, every file is still checked against its `x`.
- The optional `torrent` entry names the `.torrent` metainfo file by its sha256, stored on Blossom like any blob. A client that has it does not need peers or the DHT just to learn the file list.
- `ws=` web seeds (BEP 19) MAY point at an [HTTPS mirror](#https) that serves the bundle layout.
- The release name is the torrent's `name`, so files sit at `<release name>/<path>`. The [sidecar files](/nostr/naming#sidecar-files) (`wubl-event.json`, the `.nfo`) SHOULD be included so the torrent explains itself without relays.

For visibility in torrent indexers that read nostr, such as dtan, the publisher SHOULD also publish a [NIP-35](https://github.com/nostr-protocol/nips/blob/master/35.md) kind `2003` event with the v1 infohash in `x`, the files in `file` tags, a `tcat` category (`["i","tcat:audio,<type>"]`), a `newznab` category ([Names on the wire](/nostr/naming#categories)), and an `["a", "<item address>"]` back to the item. In kind `2003` the `x` tag is the infohash. Clients MUST NOT read it as a file hash.

### IPFS

```jsonc
["via", "ipfs", "ipfs://<root cid>"]           // a directory in the bundle layout
["file", "x …", …, "cid bafkrei…"]             // and/or one file's own CID
```

- A CID depends on how the file was chunked, so two people adding the same file can get different CIDs. `x` stays the identity, and every CID is just a locator. Several availability events for one file, each with a different CID, are normal.
- **Derivable CIDs:** a file added as one raw block (CIDv1, raw codec `0x55`, sha2-256) has the CID `bafkrei…`, which encodes its sha256 directly. Kubo does this for files up to its 256 KiB chunk size with `--cid-version 1`. A client MAY derive that CID from `x` and try it, but MUST NOT assume it exists for larger files.
- **Fetch:** a trustless gateway (`application/vnd.ipld.raw` or `.car`) lets the client verify blocks as they arrive. A plain path gateway (`https://<gateway>/ipfs/<cid>/<path>`) is fine too, because `x` is checked at the end either way.
- **Pinning** by anyone is announced with an availability event. Pinning-service credentials are private ([Preferences](/nostr/preferences#private-preferences-kind-30078)).

### Usenet

Usenet has no content addressing. A binary posting is split into yEnc-encoded articles under message-ids, and an **NZB** file maps the posting's files to those message-ids. The NZB is therefore the locator. Usenet postings are routinely obfuscated, with random subjects and filenames, and then only the NZB can find them. Publishing the NZB's hash on nostr is what makes an obfuscated posting findable.

```jsonc
["via", "usenet", "blossom:<nzb sha256>.nzb?xs=blossom.example&sz=<size>", "group alt.binaries.sounds.flac"]
["via", "usenet", "https://indexer.example/getnzb/<id>"]    // an indexer URL: may need an API key
```

- The NZB itself is a blob: put it on Blossom (and inline if small), and name it with a [BUD-10](https://github.com/hzrd149/blossom/blob/master/buds/10.md) URI. That keeps it content addressed.
- Files SHOULD be posted as they are, with no RAR or 7z wrapper, so they hash to their `x` straight off the wire. A posting MAY include PAR2 recovery files, which are transport files, not item files, and are not listed in `file` tags.
- If a posting is archived (a habit on many groups), the client unpacks it and then checks each file against its `x`. A password-protected archive is not a valid wubl posting.
- Subjects SHOULD follow the [subject convention](/nostr/naming#usenet-subjects), unless the poster chooses to obfuscate.
- News server hosts, ports, usernames and passwords are never in public events ([Preferences](/nostr/preferences)).
- Articles expire with provider retention and can be taken down. As always, the posting is one hint among several.

### HTTPS

```jsonc
["via", "https", "https://files.example/wubl/Artist-Title-STEMS-WUBL-3f2a9c01d4e7/"]
```

A plain web folder in the bundle layout: the file at `path` is at `<base><path>`, with each path segment percent-encoded. The base MUST end with `/`. The same folder works as a BEP 19 web seed for the item's torrent when its last segment is the release name. For a single file, use `url` in its `file` tag.

### Hashtree

A hashtree splits an item's files into blobs of at most 2 MiB and describes them with small manifest blobs, all on ordinary Blossom servers. It is optional. It adds three things: a long recording resumes from the chunk where it stopped, a song can have more than 150 files, and a song can be [unlisted](/nostr/works#unlisted-songs).

```jsonc
["via", "hashtree", "blossom:<root sha256>.bdir", "v 1", "files 212", "bytes 734003200"]   // public
["via", "hashtree", "blossom:<root sha256>.bdir", "v 1", "enc rnd-v1"]                      // unlisted
```

| Entry | Required | Value |
|---|---|---|
| locator | MUST | `blossom:<root>.bdir`: the sha256 of the root manifest's stored bytes. No query and no key. |
| `v` | MUST | version of this profile: `1`. A client that does not know the version MUST NOT read the tree, and says the version is unsupported. |
| `files`, `bytes` | SHOULD when public | number of files and their total plaintext size. MUST NOT be given with `enc`. |
| `enc` | MUST when encrypted | `rnd-v1`. A client MUST refuse any other value. |

The manifests follow the [hashtree specification](https://github.com/mmalmi/hashtree-spec/tree/876cd90a9254c1c113d3876fba23fb013e29857d) at commit `876cd90a9254c1c113d3876fba23fb013e29857d`: [directory manifests](https://github.com/mmalmi/hashtree-spec/blob/876cd90a9254c1c113d3876fba23fb013e29857d/specs/directory-manifests.md), [chunked files and fanout](https://github.com/mmalmi/hashtree-spec/blob/876cd90a9254c1c113d3876fba23fb013e29857d/specs/chunked-files-and-fanout.md) and [encryption](https://github.com/mmalmi/hashtree-spec/blob/876cd90a9254c1c113d3876fba23fb013e29857d/specs/chk-encryption.md). The specification is a draft, so wubl pins one commit. Its mutable references (kind `30064`), link masks, paid retrieval, groups and drive folders are not used.

- **The root is only a locator.** A file's identity is still `x`, the sha256 of its whole plaintext. The same files chunked or encrypted another way have another root.
- The tree is the item's [bundle layout](/nostr/naming#bundle-layout): folders are directory nodes, files of at most 2 MiB are raw blobs, and bigger files are file manifests. A directory of more than 174 entries uses fanout nodes.
- Every file entry's metadata MUST carry `x` (64 hex) and `m` (MIME type), and MAY carry `role` and `pcm`. Its size is the file's size. A client checks the whole file against that `x` and size after download.
- When the event lists a file too, the event wins: an entry at the same path with another `x` or size makes the tree invalid.
- In a public tree a file of at most 2 MiB is the same blob as the file itself, so it is stored once. **A bigger file is stored twice**, whole and in chunks, when the event lists it. The reason is compatibility: clients that don't know hashtree fetch it whole by `x`.
- The blobs are fetched with `GET <server>/<hash>` from the same servers as any other file of the item.

Limits for readers. A tree comes from a stranger, so a client MUST check all of these, and MUST apply nothing from a tree that breaks one:

| What | Limit |
|---|---|
| stored size of one manifest | 256 KiB, checked before decoding |
| links in one manifest | 174 |
| depth, from the root to a chunk | 12 manifests |
| manifests visited, counting repeats | 8,192 |
| files | 4,096 |
| one chunk | 2 MiB of plaintext (28 bytes more when encrypted) |
| total plaintext | the client's own limit for a song |

A client MUST check each blob's hash before it decrypts or decodes it. It MUST refuse a manifest that is not in the specification's canonical encoding, a node that contains itself, sizes that don't add up, a missing or unknown link type, named links in file or fanout nodes, duplicate names, and [unsafe paths](/nostr/naming#bundle-layout).

#### What servers and relays can see

| | Public | Unlisted |
|---|---|---|
| title, file names, plaintext hashes, contents | yes | no |
| who uploaded it (the key that signs the upload permit and the event) | yes | yes |
| that these blobs belong together | yes | yes: same permit, same time |
| sizes of blobs, and so the rough size of the song and of long files | yes | yes |
| when it was uploaded and each time it is fetched | yes | yes |
| the IP address of whoever uploads or fetches | yes | yes |

## Availability (kind 33578)

Anyone can say "these bytes are also here". An availability event is addressable, so its author can update it or withdraw it.

```jsonc
{
  "kind": 33578,
  "content": "seeding from my home server, 24/7",
  "tags": [
    ["d", "bittorrent:1220a1b2…"],                          // <transport>:<locator id>
    ["via", "bittorrent", "magnet:?xt=urn:btmh:1220a1b2…&dn=…"],
    ["x", "<sha256 of file 1>"],
    ["x", "<sha256 of file 2>"],
    ["a", "33573:<author pubkey>:late-tram-stems", "wss://relay.example"],
    ["expiration", "1798761600"],                           // optional, NIP-40
    ["alt", "Availability: 2 files over bittorrent"]
  ]
}
```

| Tag | Cardinality | Value |
|---|---|---|
| `d` | 1 | `<transport>:<locator id>`: the `btmh` or `btih` for BitTorrent, the root CID for IPFS, the NZB sha256 for Usenet. Blossom and HTTPS have no container, so use `blossom:<rid>` or `https:<rid>`, with the [release id](/nostr/naming#release-ids) of the item mirrored. |
| `via` or `server` | 1+ | the locator, exactly as on an item. Blossom uses `server` tags, one per server. |
| `x` | 1+ | every file this locator can deliver. At most 500 per event: split larger sets across events. |
| `file` | 0+ | only when the container's paths differ from the item's: maps `x` to the path inside this container |
| `a` | 0+ | the item or items whose files these are. Lets a client find availability from an item address alone. |
| `expiration` | 0-1 | NIP-40. A seeder that will stop on a date says so. |
| `alt` | 1 | NIP-31 summary |

- To withdraw, the author publishes a NIP-09 deletion naming the `a` coordinate of the availability event, or republishes it with no `x` tags.
- The event says only that the publisher believes the bytes are there. Clients rank locators by the reader's trust in the publisher (follows first) and by their own past successes, and they verify every byte regardless.
- The item's author MAY publish availability events too, for example after adding a torrent to an item that is already out, without republishing the item.

## Resolving an item

The rules for a client that wants an item's files:

1. **Local first.** A file already held, by `x`, or by `pcm` for samples, is used without fetching.
2. **Collect locators** from the item, from availability events (`{"kinds":[33578],"#x":[…]}` and `{"kinds":[33578],"#a":["<item address>"]}`), and from kind `10063` lists.
3. **Order** them by the reader's [storage preferences](/nostr/preferences) (for example Blossom, then IPFS, then BitTorrent, never Usenet). Within a transport, prefer locators from the author, then from follows, then from anyone.
   A hashtree is read through Blossom, so it is used whenever Blossom is. For a file over 2 MiB, try the tree first, because it resumes, then the whole file by `x`. For a smaller file, try `x` first. If a tree is missing a chunk, is invalid, or has an unknown version, fall back to the files the event lists.
4. **Fetch per file, not per item.** Small files come from inline data or Blossom. A torrent or NZB is worth starting when it carries many of the missing files at once. A client MAY fetch different files of one item over different transports.
5. **Verify** each file against `x` and `size`. A file that fails is discarded, and the next locator is tried.
6. **Degrade** when a file cannot be found: open the item with what arrived and list what is missing by `path` and `x`. A composition still opens with a missing sample. Its clip is silent and named.
7. **Give back (optional, opt-in).** Once a file is verified, a client MAY mirror it to the reader's own Blossom servers or keep seeding it, and then publish an availability event. A setting in [storage preferences](/nostr/preferences) controls this, and it is off by default.

A client MUST NOT run, decode or show bytes before they verify. For modules this comes on top of the module's own checks (NIP-5D signature and artifact hash, and the studio's [quarantine](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside)).
