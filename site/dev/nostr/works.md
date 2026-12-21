---
title: "Works: compositions, stems, clips, samples, packs and assets"
description: "The proposed item kinds 33572 to 33577: their files, bundle layouts, labels and lineage links, with one example event for each."
---

# Works

::: warning Status: proposed design
Not implemented. Kind numbers are provisional. See the [overview](/nostr/).
:::

Everything a musician makes, apart from modules and presets, is one of six item kinds. They all share the [common item tags](/nostr/reference#common-item-tags), name their files as [Files and transports](/nostr/files) describes, and link to each other with [lineage](#lineage) markers.

| Kind | Item | Files | Usually travels |
|---|---|---|---|
| `33572` | Composition | the unpacked song file | Blossom per file, a torrent for big ones |
| `33573` | Stem set | one audio file per part | Blossom, BitTorrent, Usenet |
| `33574` | Clip | `clip.json` inline, optionally MIDI and a sample | inline |
| `33575` | Sample | one audio file | Blossom |
| `33576` | Pack | many files, and/or member items | BitTorrent, Usenet, IPFS |
| `33577` | Asset | typed by label: wavetable, impulse response, keymap, chain… | inline or Blossom |

## Facets

These are labels in the `wubl` namespace (`["L","wubl"]`, then `["l","<facet>:<value>","wubl"]`), so relays index them and `#l` filters work:

| Facet | Value | Example | On |
|---|---|---|---|
| `bpm` | integer tempo, rounded | `bpm:84` | compositions, stems, clips, loops, packs |
| `key` | tonic in sharps, lowercase, `m` for minor | `key:am`, `key:c#`, `key:f#m` | compositions, stems, clips, samples |
| `sig` | time signature | `sig:4/4` | compositions, clips |
| `bars` | length in bars | `bars:8` | clips, loops |
| `type` | the item's subtype | `type:loop`, `type:template` |
| `cat`, `bright`, `attack`, `tone`, `len`, `width`, `pitch` | [how a sample sounds](#describing-the-sound) | `cat:kick`, `bright:dark` | samples, packs, assets, compositions |
| `role` | module role | `role:instrument` | presets, module listings, chains |
| `license` | SPDX id, lowercase | `license:cc-by-4.0` | everything |
| `rid` | [release id](/nostr/naming#release-ids) | `rid:3f2a9c01d4e7` | everything |

Genres and moods are plain `t` topics (`["t","lofi"]`). Every wubl item also has `["t","wubl"]` and `["t","wubl-<type>"]`, where `<type>` is `module`, `preset`, `song`, `stems`, `clip`, `sample`, `pack` or `asset`. Clients that show a display key (for example "D♭ major") may add `["key","Db"]` as well, which is display only.

## Lineage

Items point at the items they use or come from. Each link is an `a` tag (or `e` for a specific version) with a marker in the fourth position, so `#a` finds every item that links to a given one, whatever the marker:

![Diagram: lineage links between items. A stem set, a clip and a finished track (kind 36787) point to a composition with the marker source. A remix composition points to it with remix. The composition points to a module listing with module and to a sample with sample. A preset points to the module listing with module. The listing points to its NIP-5D manifest with impl. A pack points to the sample with member.](/img/nostr-lineage.svg)

| Marker | Means | Example |
|---|---|---|
| `module` | uses this module | composition → module listing; preset → module |
| `sample` | uses this sample item | composition → sample |
| `preset` | uses this preset | composition → preset |
| `source` | was made from this | stem set → composition; clip → composition; sample bounced from a composition; finished track → composition |
| `remix` | is a derivative work of | composition → composition |
| `fork` | is a copy that diverged | composition → composition |
| `member` | contains | pack → its items, in order |
| `prev` | the previous version of this same item (on `e`) | composition → its older event id |
| `impl` | is implemented by | module listing → NIP-5D manifest |
| `repo` | has its source in | module listing → NIP-34 repository (kind `30617`) |

```jsonc
["a", "33572:<pubkey>:late-tram-home", "wss://relay.example", "source"]
["e", "<id of the version used>", "wss://relay.example", "source"]   // optional: pin the exact version
```

A derivative (`remix`, `fork`, a stem set by someone else) SHOULD add the upstream authors to its `zap` splits ([Social](/nostr/social#zaps-and-splits-nip-57)). This is a convention, not enforcement.

## Composition (kind 33572)

A whole song: the project and everything it needs to play.

```jsonc
{
  "kind": 33572,
  "content": "Eight bars of a late tram home. Felt keys through tape, dust on the drums.",
  "tags": [
    ["d", "late-tram-home"],
    ["title", "Late Tram Home"],
    ["file", "x 0a1b…", "size 48213", "m application/vnd.wubl.project+json", "path project.json", "role project"],
    ["file", "x 7be0…", "size 3072044", "m audio/wav", "path samples/c41d….wav", "role sample", "pcm c41d…", "dur 4.0", "rate 48000", "ch 2"],
    ["file", "x 1f9a…", "size 81920", "m text/html", "path modules/1f9a….html", "role module"],
    ["file", "x 5d0e…", "size 1302", "m application/json", "path modules.json"],
    ["file", "x 6c2f…", "size 611", "m application/json", "path samples.json"],
    ["file", "x 3e88…", "size 1840000", "m audio/ogg", "path renders/preview.ogg", "role preview", "dur 92.3"],
    ["x", "0a1b…"], ["x", "7be0…"], ["x", "1f9a…"], ["x", "5d0e…"], ["x", "6c2f…"], ["x", "3e88…"],
    ["server", "https://blossom.example"],
    ["via", "bittorrent", "magnet:?xt=urn:btmh:1220…&dn=Sandwich-Late.Tram.Home-SONG-84BPM-Am-WUBL-3f2a9c01d4e7"],
    ["a", "33570:<pubkey>:wobble", "wss://relay.example", "module"],
    ["i", "wubl:device:drums"], ["i", "wubl:device:poly"], ["k", "wubl:device"],
    ["L", "wubl"],
    ["l", "bpm:84", "wubl"], ["l", "key:am", "wubl"], ["l", "sig:4/4", "wubl"],
    ["l", "license:cc-by-sa-4.0", "wubl"], ["l", "rid:3f2a9c01d4e7", "wubl"],
    ["t", "wubl"], ["t", "wubl-song"], ["t", "lofi"],
    ["license", "CC-BY-SA-4.0"],
    ["duration", "92"],
    ["published_at", "1797379200"],
    ["alt", "wubl composition: Late Tram Home"]
  ]
}
```

**Files and layout.** The [bundle](/nostr/naming#bundle-layout) is the unpacked song file (`apps/studio/src/song-file.ts`): `project.json` (MUST, role `project`), `modules.json` and `modules/<hex>.html`, `samples.json` and `samples/<pcm>.<ext>`, and `addresses.json` and `blobs/<hex>`. Samples are the song file's 32-bit float WAV at `samples/<pcm>.wav`, with the `pcm` key, because `project.json` names them by the hash of that float PCM. A sample MAY instead be FLAC at `samples/<pcm>.flac` only when its float PCM round-trips exactly ([Two hashes for audio](/nostr/files#two-hashes-for-audio)). Most processed or generated audio doesn't, so it stays WAV. Optional extras are a packed `<rid>.wubl.zip` (role `bundle`), audio renders (`renders/…`, role `preview` or `render`) and a cover (role `cover`).

**Never published by default:** the project's agent conversations (`conversations.json`). They go in only when the author chooses, as in the song file.

**Links.** `a … module` for each published module, `i wubl:device:<id>` for each bundled one, and `a … sample` or `a … preset` for shared items it uses. That is how "songs that use this module" can be queried. A template is a composition labelled `type:template`.

### Big songs

An event holds about 150 `file` tags. Songs of 150 files or fewer list every file, and MAY add a [hashtree](/nostr/files#hashtree) when a file is over 2 MiB. A bigger song lists only `project.json` and MUST carry a `via hashtree` whose tree has every file, `project.json` included. `x` then holds only the hash of `project.json`. A client that doesn't know hashtree can show such a song but can't open it.

Its samples and audio clips travel in the tree only: wubl doesn't publish each one as an item of its own or link it with `a … sample`, because every item is another signature and the links would fill the event. Modules are still linked.

```jsonc
["file", "x 0a1b…", "size 88213", "m application/vnd.wubl.project+json", "path project.json", "role project"],
["x", "0a1b…"],
["via", "hashtree", "blossom:<root sha256>.bdir", "v 1", "files 212", "bytes 734003200"]
```

### Unlisted songs

An unlisted song opens only with its link. It is a composition event with nothing readable in it:

```jsonc
{
  "kind": 33572,
  "content": "",
  "tags": [
    ["d", "<32 random hex>"],
    ["via", "hashtree", "blossom:<root sha256>.bdir", "v 1", "enc rnd-v1"],
    ["server", "https://blossom.example"],
    ["alt", "An unlisted song. It opens with its link."]
  ]
}
```

- It MUST have exactly these tags (`server` may repeat) and empty content. It MUST NOT carry a title, `file`, `x`, `inline`, `t`, `L`, `l`, `a`, `i` or `p`. The `d` is random and never made from the project.
- It is not a listable item. Clients MUST NOT show it in a feed, a search or a profile. Clients that don't know this form reject it, because a listed composition needs a title and a `project.json`.
- Every blob, manifests included, is encrypted on its own with a fresh random key (`rnd-v1`). The parent manifest holds the keys of its children, and the link holds the key of the root.
- Its parts (samples, modules, clips, presets) are in the tree and are not published as items of their own.
- Blobs are uploaded as `application/octet-stream`, whatever they are.

**The link** puts everything after the `#`, which browsers never send to a server:

```text
https://wubl.one/app/#unlisted=<naddr of the event>&k=<root key>
```

- `k` is the 33-byte `rnd-v1` key as 66 lowercase hex characters, starting with `02`. `naddr` is NIP-19, with one or two relay hints.
- A client MUST NOT put the key in a path, a query, an event, a request or a log, and SHOULD remove the fragment from the address bar once it has read it.
- **A link can't be revoked.** Anyone who has it can open the song, pass it on and keep a copy. Deleting the event or the blobs is only a request. Publishing again makes a new key and a new link.

| Opening fails with | When |
|---|---|
| the key is missing | the link has no `k` |
| the key is wrong | `k` is malformed, or the root does not decrypt |
| parts are missing | no server has a blob with the hash a manifest names |
| the version is not supported | `v` or `enc` is unknown |

## Stem set (kind 33573)

A song split into parts that line up sample for sample.

::: tip Ships today
PUBLISH sends the stems of the tracks the musician ticks, rendered in the same pass as the [mix](/nostr/releases), as 16-bit 48 kHz WAV.
:::

```jsonc
{
  "kind": 33573,
  "content": "Stems for Late Tram Home. 24-bit, 48 kHz, all from bar 1.",
  "tags": [
    ["d", "late-tram-home-stems"],
    ["title", "Late Tram Home (stems)"],
    ["file", "x 11aa…", "size 52428800", "m audio/flac", "path stems/01-drums.flac", "role stem", "part drums", "dur 92.3", "rate 48000", "ch 2", "bits 24"],
    ["file", "x 22bb…", "size 31457280", "m audio/flac", "path stems/02-bass.flac", "role stem", "part bass", "dur 92.3", "rate 48000", "ch 2", "bits 24"],
    ["file", "x 33cc…", "size 41943040", "m audio/flac", "path stems/03-keys.flac", "role stem", "part keys", "dur 92.3", "rate 48000", "ch 2", "bits 24"],
    ["x", "11aa…"], ["x", "22bb…"], ["x", "33cc…"],
    ["via", "bittorrent", "magnet:?xt=urn:btih:…&xt=urn:btmh:1220…&dn=Sandwich-Late.Tram.Home-STEMS-84BPM-Am-FLAC-24BIT-48KHZ-WUBL-5e6f7a8b9c0d"],
    ["via", "usenet", "blossom:9f8e….nzb?xs=blossom.example&sz=48211", "group alt.binaries.sounds.flac"],
    ["a", "33572:<pubkey>:late-tram-home", "wss://relay.example", "source"],
    ["L", "wubl"], ["l", "bpm:84", "wubl"], ["l", "key:am", "wubl"],
    ["l", "license:cc-by-sa-4.0", "wubl"], ["l", "rid:5e6f7a8b9c0d", "wubl"],
    ["t", "wubl"], ["t", "wubl-stems"], ["t", "lofi"],
    ["license", "CC-BY-SA-4.0"],
    ["alt", "wubl stems: Late Tram Home, 3 parts"]
  ]
}
```

- Each stem is a file with role `stem` and a `part` key. Suggested part names are `drums`, `perc`, `bass`, `keys`, `synth`, `pad`, `lead`, `guitar`, `vocals`, `fx` and `master`, and others are fine.
- All stems MUST share sample rate and length and start at song time zero, so they line up when dropped in together. Their `dur`, `rate` and `ch` SHOULD be given.
- Paths are `stems/<nn>-<part>.<ext>` (`<nn>` is two digits), numbered from `01` in mix order.
- A stem set made from a wubl composition links it with `source`. Stems from anywhere else are just as valid without one.

## Clip (kind 33574)

A pattern or region small enough to ride inline: the unit people swap ("here's my bassline").

```jsonc
{
  "kind": 33574,
  "content": "Walking bass, two bars, for anything in A minor around 84.",
  "tags": [
    ["d", "tram-bass-a"],
    ["title", "Tram bass A"],
    ["file", "x 8d7c…", "size 1184", "m application/vnd.wubl.clip+json", "path clip.json"],
    ["file", "x 4e3f…", "size 212", "m audio/midi", "path clip.mid", "role midi"],
    ["x", "8d7c…"], ["x", "4e3f…"],
    ["inline", "8d7c…", "utf8", "{\"format\":\"wubl.clip/1\",\"ppq\":960,\"name\":\"Tram bass A\",\"lengthTicks\":7680,\"notes\":[{\"tick\":0,\"dur\":900,\"pitch\":45,\"vel\":0.8}]}"],
    ["inline", "4e3f…", "base64", "TVRoZAAAAAYAAAABA8BNVHJr…"],
    ["i", "wubl:device:poly"], ["k", "wubl:device"],
    ["a", "33572:<pubkey>:late-tram-home", "wss://relay.example", "source"],
    ["L", "wubl"], ["l", "bpm:84", "wubl"], ["l", "key:am", "wubl"], ["l", "bars:2", "wubl"], ["l", "type:notes", "wubl"],
    ["l", "rid:2a3b4c5d6e7f", "wubl"],
    ["l", "license:cc0-1.0", "wubl"],
    ["t", "wubl"], ["t", "wubl-clip"], ["t", "bass"],
    ["license", "CC0-1.0"],
    ["alt", "wubl clip: Tram bass A, 2 bars"]
  ]
}
```

`clip.json` is the engine's `Clip` (`packages/engine/src/project.ts`) without its `id`, plus the clock it was written at:

```ts
interface ClipFile {
  format: 'wubl.clip/1';
  ppq: 960;                 // PPQ in packages/engine/src/time.ts; ticks below are at this resolution
  name: string;
  lengthTicks: number;
  notes: Note[];            // tick, dur, pitch, vel, fx (note FX and p-locks: `p:<paramId>`)
  audio?: AudioClip;        // an audio clip: `sample` is a pcm id, and its file is in this event
  bpm?: number;             // the tempo it was written at, for display and audio warping
}
```

- `type:notes`, `type:drums` (pitches are drum voices: voice *i* is note 36 + *i*) or `type:audio`.
- An audio clip adds its sample as a file (role `sample`, with `pcm` equal to `audio.sample`). That file is too big to inline, so it goes on Blossom.
- `clip.mid` (Standard MIDI File, type 0, PPQ 960) is OPTIONAL, for other DAWs. `clip.json` wins on any difference.
- P-locks name the instrument's param ids, so a clip SHOULD name the module it was written for (`a … module` or `i wubl:device:<id>`).

## Sample (kind 33575)

One sound: a one-shot, a loop, a texture or a recording.

```jsonc
{
  "kind": 33575,
  "content": "Felt-piano chord, close mic, soft pedal.",
  "tags": [
    ["d", "felt-chord-am9"],
    ["title", "Felt chord Am9"],
    ["file", "x 7be0…", "size 912345", "m audio/flac", "path felt-chord-am9.flac", "role sample", "pcm c41d…", "dur 4.0", "rate 48000", "ch 2", "bits 24"],
    ["file", "x 9d8e…", "size 702", "m application/vnd.wubl.traits+json", "path traits.json", "role traits"],
    ["x", "7be0…"], ["x", "9d8e…"],
    ["inline", "9d8e…", "utf8", "{\"format\":\"wubl.traits/2\",\"sound_ms\":3870,\"attack_ms\":4,\"brightness\":0.41,\"noisiness\":0.12,…}"],
    ["server", "https://blossom.example"],
    ["traits", "2"],
    ["L", "wubl"], ["l", "type:one-shot", "wubl"], ["l", "cat:keys", "wubl"], ["l", "key:am", "wubl"],
    ["l", "bright:mid", "wubl"], ["l", "attack:hard", "wubl"], ["l", "tone:tonal", "wubl"], ["l", "len:long", "wubl"], ["l", "width:wide", "wubl"], ["l", "pitch:57", "wubl"],
    ["l", "license:cc-by-4.0", "wubl"], ["l", "rid:6d5c4b3a2f1e", "wubl"],
    ["root", "57"],
    ["t", "wubl"], ["t", "wubl-sample"], ["t", "piano"], ["t", "chord"],
    ["license", "CC-BY-4.0"],
    ["alt", "wubl sample: Felt chord Am9, one-shot, 4 s"]
  ]
}
```

- The example is a recording, so its FLAC decodes back to the exact float PCM and can claim `pcm` ([Two hashes for audio](/nostr/files#two-hashes-for-audio)).
- `type:one-shot`, `type:loop` (also `bpm` and `bars`), `type:sustained` or `type:recording`. The first three are the studio's own kinds (`KINDS` in `apps/studio/src/analysis/sample.ts`). A texture is a category: `cat:texture`.
- `root` is the MIDI note it plays at its recorded pitch, used when it is mapped onto a keyboard.
- **Licence is expected.** Samples get reused more than anything else. An item without a `license` tag MUST be treated as all rights reserved.
- Provenance (`samples.json` in the song file): `["generated", "<provider>", "<model or method>"]` for a commissioned or generated sound, and `a`/`e … source` with `["edit", "<how>"]` for an edit of another sample.
- What it sounds like is described below, in [Describing the sound](#describing-the-sound).

### Describing the sound

A sample MAY describe how it sounds, and SHOULD when the publishing client can measure it. The measurements are the studio's sample characterisation (`Traits` in `apps/studio/src/analysis/sample.ts`, issue #47), published two ways:

- **Facets for relays.** Coarse buckets as `l` facets, because relays match only exact values.
- **Numbers for ranking.** The full measurement as an inline `traits.json` (role `traits`, `format: "wubl.traits/<TRAITS_VERSION>"`). A client narrows a search with facets on the relay, then ranks by the exact numbers locally. That ranking is "sounds like this one".

| Facet | Values | From `Traits` (version 2) |
|---|---|---|
| `cat:` | `kick` `snare` `clap` `hat` `cymbal` `perc` `tom` `bass` `lead` `keys` `pad` `vocal` `fx` `drum-loop` `music-loop` `texture` | the category (`CATEGORIES`), only when its confidence is high |
| `bright:` | `dark` `mid` `bright` | `brightness` < 0.33, < 0.66, else |
| `attack:` | `soft` `medium` `hard` | `transient` < 0.33, < 0.66, else |
| `tone:` | `tonal` `mixed` `noisy` | `noisiness` < 0.33, < 0.66, else |
| `len:` | `short` `medium` `long` `very-long` | `sound_ms` < 250, < 1000, < 4000, else |
| `width:` | `mono` `narrow` `wide` | `width` < 0.05, < 0.5, else |
| `pitch:` | a MIDI note number | `root`, only when `pitch_confidence` ≥ 0.8 |
| `key:`, `bpm:` | as in [Facets](#facets) | only when `key_confidence` ≥ 0.6, or `bpm_confidence` ≥ 0.7 |

Rules:

- Every measured facet is optional. A facet whose measurement is below its confidence threshold is left out, not guessed.
- `["traits", "<version>"]` says which analyser version produced the facets and `traits.json`. Bucket boundaries belong to that version. A client compares numbers only between equal versions.
- Others can measure too. A curator or a better analyser publishes the same facets as a kind `1985` label ([Social](/nostr/social#labels-kind-1985-nip-32)), and clients weigh it by trust in the labeller. Human `t` tags (genre, use) win over measured facets in the UI.
- Loudness (`lufs`, `peak_dbfs`) is for ranking, not filtering, so it stays in `traits.json`.
- Not now: embedding vectors for neural similarity (NKBIP-02 kind `1987`) could be added later without changing any of this.

```jsonc
{"kinds":[33575], "#l":["cat:kick"], "limit":200}     // then keep attack:hard + bright:bright locally, or use "&l" where supported
{"kinds":[33576], "#l":["cat:clap"]}                  // packs that contain claps
```

## Pack (kind 33576)

A collection that travels as one: a sample pack, a drum kit, a preset bank, or a bundle of modules. It can list member items, carry files directly, or both. A pack of 400 one-shots does not need 400 events.

```jsonc
{
  "kind": 33576,
  "content": "Dusty kit: 24 one-shots and a keymap, from a 1970s practice-room kit.",
  "tags": [
    ["d", "dusty-kit"],
    ["title", "Dusty kit"],
    ["file", "x 90ab…", "size 211234", "m audio/flac", "path kick/kick-01.flac", "role sample", "pcm 1a2b…", "dur 0.6"],
    ["file", "x 91ac…", "size 198765", "m audio/flac", "path snare/snare-01.flac", "role sample", "pcm 2b3c…", "dur 0.5"],
    ["file", "x 92ad…", "size 2210", "m application/vnd.wubl.keymap+json", "path keymap.json", "role keymap"],
    ["x", "90ab…"], ["x", "91ac…"], ["x", "92ad…"],
    ["a", "33575:<pubkey>:felt-chord-am9", "wss://relay.example", "member"],
    ["via", "bittorrent", "magnet:?xt=urn:btmh:1220…&dn=Sandwich-Dusty.kit-PACK-FLAC-WUBL-0f1e2d3c4b5a"],
    ["via", "ipfs", "ipfs://bafybei…"],
    ["L", "wubl"], ["l", "type:drum-kit", "wubl"],
    ["l", "license:cc0-1.0", "wubl"], ["l", "rid:0f1e2d3c4b5a", "wubl"],
    ["t", "wubl"], ["t", "wubl-pack"], ["t", "drums"],
    ["license", "CC0-1.0"],
    ["alt", "wubl pack: Dusty kit, 24 sounds"]
  ]
}
```

- A pack SHOULD repeat the union of its members' `cat:` facets, so a pack can be found by what it contains. Per-file measurements go in each file's own `traits` inline file, or in `index.json` (as a `traits` object per entry) for big packs.
- `type:sample-pack`, `type:drum-kit` (with a `keymap.json`), `type:preset-bank` (members are presets), `type:module-bundle` or `type:mixed`.
- Members are listed in order, with `member`. In the bundle, each member's files sit under a folder named by that member's release name.
- **Big packs:** an event has to stay under 64 KiB, which is about 150 `file` tags with full audio keys. A bigger pack lists an `index.json` (role `index`: an array of `{ path, x, size, m, pcm?, dur? }`) as an ordinary file and puts only `index.json`'s hash in `x`. Its other files can then be found through the pack's own `via` locators, and through availability events, which do carry every `x`.

## Asset (kind 33577)

Everything else a studio uses, told apart by its `type` label. A new asset type needs no new kind: name it, document it here, and clients that don't know it show its title and files.

| `type:` | Files | Notes |
|---|---|---|
| `wavetable` | one WAV of single-cycle frames | `frames <n>` and `frame-size <samples>` keys on the file |
| `impulse-response` | one WAV or FLAC | for convolution reverbs; `dur` |
| `keymap` | `keymap.json` (`Keymap` in `packages/engine/src/keymap.ts`), inline | zones refer to samples by `pcm`. Those samples are files in the same event, or member samples. |
| `chain` | `chain.json`: an instrument and its effects with params, inline | refers to modules with `a … module` / `i`. Labelled `role:instrument` or `role:effect` for what it starts with. |
| `groove` | `groove.json`: swing and per-step timing and velocity offsets, inline | |
| `tuning` | a Scala `.scl` (and optional `.kbm`), inline | `text/plain` |
| `midi-map` | `midi-map.json`: controller → param bindings (MIDI learn), inline | refers to the module it maps |
| `theme` | `theme.json`, inline | studio colours |
| `conversation` | an exported agent conversation (`wubl-agent-conversations/1`) | only ever published by explicit choice |

```jsonc
{
  "kind": 33577,
  "content": "Small wooden room, 0.6 s.",
  "tags": [
    ["d", "wood-room"],
    ["title", "Wood room"],
    ["file", "x c0de…", "size 345678", "m audio/wav", "path wood-room.wav", "dur 0.6", "rate 48000", "ch 2"],
    ["x", "c0de…"],
    ["L", "wubl"], ["l", "type:impulse-response", "wubl"], ["l", "license:cc0-1.0", "wubl"], ["l", "rid:a1b2c3d4e5f6", "wubl"],
    ["t", "wubl"], ["t", "wubl-asset"], ["t", "reverb"],
    ["license", "CC0-1.0"],
    ["alt", "wubl asset: impulse response, Wood room"]
  ]
}
```

## Versions and deletion

All item kinds are addressable: republishing with the same `d` replaces the item, and relays keep only the newest version. Things that point at a version:

- an `["e", "<previous id>", <relay>, "prev"]` on the new version, so archives can walk history;
- `e … source` on a derivative, which pins the version it was made from;
- `wubl-event.json` in a bundle, which keeps the exact version those files belong to.

Older versions can drop off relays. Their files remain wherever they were mirrored, and the files are what matter. Deletion is NIP-09: a kind `5` with the item's `a` coordinate and `["k","<kind>"]`. It is a request that relays and clients honour, not a guarantee, so don't publish what must never be public ([Preferences](/nostr/preferences#unpublished-items)).
