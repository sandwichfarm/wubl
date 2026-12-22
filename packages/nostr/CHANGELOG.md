# @wubl/nostr

## 0.4.0

### Minor Changes

- [#192](https://github.com/sandwichfarm/wubl/pull/192) [`2fcd5e9`](https://github.com/sandwichfarm/wubl/commit/2fcd5e91c7232641e53af68c6e76b1a69a913a3e) Thanks [@dskvr](https://github.com/dskvr)! - FEED: what the people you follow (or their follows, or everyone) publish and say about wubl songs, mixes, releases, stems, modules, presets, samples, clips and packs, newest first. A song and its mix are one card that plays the mix, with its timed comments on the waveform; react, comment at the playhead and zap from the card. Zaps go to the author's lightning address as an invoice; the zap request is never sent to a relay. A kind 0 profile now reads its `lud16` and `lud06` lightning addresses, and `isPrivateHost` is exported.

- [#191](https://github.com/sandwichfarm/wubl/pull/191) [`181155f`](https://github.com/sandwichfarm/wubl/commit/181155f9529db65ea4e11285398a7fc534160d28) Thanks [@dskvr](https://github.com/dskvr)! - PROFILE: a page for you and for anyone else, with their profile, latest note and article, and their projects, plus FOLLOW / UNFOLLOW. `NostrClient.authored()` reads one author's events of any kind straight from relays, checked but never put in the catalogue.

## 0.3.1

### Patch Changes

- [#189](https://github.com/sandwichfarm/wubl/pull/189) [`a0c54c3`](https://github.com/sandwichfarm/wubl/commit/a0c54c3bf973e58c8582af842c70386a52420a55) Thanks [@dskvr](https://github.com/dskvr)! - GLOBAL in DISCOVER keeps reading your own relays when you reach more than `maxAuthors` people through your follows. Your relay list was looked up last and fell off the end, so your own items disappeared.

## 0.3.0

### Minor Changes

- [#186](https://github.com/sandwichfarm/wubl/pull/186) [`15df9ef`](https://github.com/sandwichfarm/wubl/commit/15df9ef8351f2bbe1cfc46136708aa1bd9d849cc) Thanks [@dskvr](https://github.com/dskvr)! - PUBLISH can send a song's mix as a music track that nostr music apps play (MP3 and/or WAV, plus any audio file you attach, in a one-track single with a cover) and the stems of the tracks you tick. `track()` writes an `audio` tag and a `format:` facet for every rendition, so clients can tell and filter encodings; `audioFormat()` names a MIME type's encoding.

## 0.2.0

### Minor Changes

- [#175](https://github.com/sandwichfarm/wubl/pull/175) [`f8be7a4`](https://github.com/sandwichfarm/wubl/commit/f8be7a4988f894aeae80d48c7c9ac671a944d300) Thanks [@dskvr](https://github.com/dskvr)! - Discover shows song arrangements, note rolls and sample waveforms. Play a clip through an instrument on your tracks or seek through a sample before adding it. Choose whether to use the publisher’s waveform, draw it from verified audio, or let Auto use both.

## 0.1.1

### Patch Changes

- [#169](https://github.com/sandwichfarm/wubl/pull/169) [`c166004`](https://github.com/sandwichfarm/wubl/commit/c166004c45f7c703ca2aa2620f18ac213ca43418) Thanks [@dskvr](https://github.com/dskvr)! - Music keeps playing while you use DISCOVER and the other social features. Reading relays, checking signatures, ranking, opening shared items and publishing now run in a worker instead of interrupting the audio.

## 0.1.0

### Minor Changes

- [#159](https://github.com/sandwichfarm/wubl/pull/159) [`866f876`](https://github.com/sandwichfarm/wubl/commit/866f8769210a8d7dc9219b86d8b96167e34d4968) Thanks [@dskvr](https://github.com/dskvr)! - Adds hashtree bundles (`@wubl/nostr/hashtree`, the `via hashtree` tag, `treeTag`, `readTreeRef`) and unlisted songs (`readUnlisted`, `NostrClient.unlisted`). Read limits in `resolveFiles` now count silence instead of total time, with the new options `stallMs` and `bigHedgeMs`; a custom byte provider must call its `progress` argument while bytes arrive.

- [#166](https://github.com/sandwichfarm/wubl/pull/166) [`288d8fa`](https://github.com/sandwichfarm/wubl/commit/288d8fa14d5c702d37bae76975af8f92e5a82ef0) Thanks [@dskvr](https://github.com/dskvr)! - Discovery reads everyone, not just the people the first 20 relays cover. `maxRelays` now limits open connections: relays are picked in groups with applesauce's `selectOptimalRelays`, and each freed connection goes to the best group for people not read yet. Dead and silent relays are replaced. Signed in, `global` also reads your own write relays. Adds the `lookupRelays` setting and the `coverage` and `cycleMs` options, and removes `refresh`: every read is a full read. `browse` asks for wubl manifests in a filter of their own.

## 0.0.1

### Patch Changes

- [#144](https://github.com/sandwichfarm/wubl/pull/144) [`0a3a6da`](https://github.com/sandwichfarm/wubl/commit/0a3a6daf01497c1f032ca617745b04d96a5238d2) Thanks [@dskvr](https://github.com/dskvr)! - Reading GLOBAL together with FOLLOWS or +THEIR FOLLOWS now also reads each followed author's own relays, so second-hop items are no longer lost.
