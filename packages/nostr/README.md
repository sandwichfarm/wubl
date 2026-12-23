# @wubl/nostr

A private Rust and TypeScript package for [the WUBL sharing schemas](../../site/dev/nostr/index.md).
It has no studio, renderer, host or engine imports. Importing the package, constructing
a client, building an event and reviewing it are all independent of publishing.

The [community crate](../../rust/community) checks event sizes and timestamps, decides
which revisions and deletions win, applies private relay policy, budgets subscriptions
and selects outboxes. The worker runs these rules locally as WebAssembly. The native
relay transport also checks publication kinds and envelope sizes with the same crate.
TypeScript copies untrusted wire fields into plain objects for signature checks
and uses Applesauce v7, RxJS, nostr-tools and a shared SQLite schema.
The same client runs in a browser and in a Node host. A browser build imports
`@wubl/nostr/web` for sql.js WASM. A native Node host imports `@wubl/nostr/native`
for `node:sqlite`. Sign-in lives behind a separate `@wubl/nostr/sigport` import.

```mermaid
flowchart TB
    Settings["Account settings"] --> Planner["Rust outbox selection"]
    Settings --> Signing["Review and signer"]
    Commands["Builder or migration"] --> Signing
    Signing <--> Sigport["Sigport"]
    Signing -->|verified signature| Publish["Explicit publish"]
    Planner --> Pool["RelayIO"]
    Publish --> Pool
    Pool -->|events| Verify["Envelope, filter and schema checks"]
    Verify --> Store["Verified catalogue"]
    Publish -->|accepted| Store
    Store -->|contacts, relay lists, crates| Planner
    Store --> Rows["Rows and metadata"]
    Store --> Plan["File plans"]
    Plan -->|opt-in readers| Bytes["Size and SHA-256 checks"]
    Store --- Memory["Memory"]
    Store --- SQLite["SQLite"]
    SQLite --- Web["sql.js WASM"]
    SQLite --- Native["node:sqlite"]
```

## Discover and annotate

```ts
import { NostrClient, Settings, browse, kinds, type FeedChange } from '@wubl/nostr'

function samples(pubkey: string, render: (change: FeedChange) => void) {
  const settings = new Settings(pubkey)
  const client = new NostrClient({ settings })
  const query = browse({
    kinds: [kinds.sample], topics: ['ambient'],
    facets: ['key:am', ['type:loop', 'type:one-shot']], bpm: [80, 90],
  })
  const stream = client.discover(query, { sources: ['network', 'curated'], live: true })
  const sub = stream.subscribe(render)
  return () => { sub.unsubscribe(); client.close() }
}
```

Each subscription starts its own read and captures a settings snapshot. Subscribe once
and share the stream if multiple consumers need it. `discover` emits verified cache hits
and concurrent relay responses as they arrive. No sorting pass waits for all relays.

| Change | Consumer action |
| --- | --- |
| `insert` | Append `row`. Keep `row.key` and its monotonically assigned `slot`. |
| `update` | Patch that key in place. A better trust score or newer revision keeps the slot. |
| `remove` | Remove only this key. Deletions, expiry or a replacement outside the filter can cause this. |
| `relay` | Record this relay's phase, outcome and counts. EOSE ends catch-up on one subscription. |

`capacity` defaults to 1,000 visible rows. An existing row can update when the window is
full. Use `since` and `until` to request another window. Every read asks for the whole page
again: a relay can receive an old event at any time, so an earlier answer is never used as a
starting point. Use `offline: true` for a catalogue snapshot that
ignores all network routes and hints. Unsubscribe, abort the supplied `signal`, or close
the client to end ongoing work. Live feeds stay open past EOSE while relays remain connected.

- `global` is the default. `following` uses the owner's contacts. `network` adds a second
  hop. `curated` joins configured `authors`, individual `crates` and the WUBL crates
  of `curators`. Combine sources for their union. An empty selection produces no results.
- `maxRelays` limits simultaneous connections. Rust selects the relays covering the most
  authors, breaking ties in favor of open relays and then the first remaining mention.
  Parity tests compare the selections against Applesauce v7's `selectOptimalRelays`.
  When a relay answers, fails, or sends nothing for ten
  seconds, its slot goes to the best group for the authors not reached yet, until each one has
  been read on two of their relays or has none left. A live feed stays on the first group and
  goes round the others again every `cycleMs` (one minute). Pass `coverage` to follow progress.
- `RelayLiveness` is shared by all reads of a client, so a relay that just failed is not picked
  again until its backoff ends. Configured relays are always asked.
- Signed in, `global` also reads your own write relays, which is where your publishes go.
- The planner starts with cached routes and configured relays. It batches directory changes
  (longer as the graph grows) and adds work as verified NIP-02, NIP-51 and NIP-65 data arrives. It queries
  authors' write relays for their events and their read relays for interactions. Search
  text goes to configured search relays and the owner's kind 10007 set. The cache matches
  all search words in content, title, artist or topics. Relay search uses NIP-50 semantics.
- `browse` pushes one selective label group to the relay, then checks the other WUBL
  labels locally. Values in a group are alternatives. `modules`, `presetsFor`, `related`,
  `byPointer`, `byCoordinate`, `byReleaseName`, `byHash`, `authorInfo`, `repositoryContext`,
  `forkFamily` and `handlersFor` return queries for the same client. Release IDs help
  locate candidates. Supply the expected coordinate when known.
- `client.context(entry)` produces a running summary. `client.contexts(entries)` batches
  an entire page, emits an initial summary per key, then updates only affected keys.
  `context('wubl:device:poly')` handles external targets. Use `count(query)` for raw
  per-relay NIP-45 estimates. Overlapping counts cannot be added reliably.
- Trust is a local annotation. The owner scores 1, configured curators 0.9 and direct
  contacts 0.8. Each distinct second-hop endorsement adds 0.2 up to 0.7. Reports and
  labels count as trusted at 0.75. Reactions and reposts count the latest per author.
  Receipt claims require independent provider and invoice validation through
  `matchesProvider`. Payment and settlement are outside this package.

## Build, review, sign and publish

```ts
import { NostrClient, Settings, file, item, type Review } from '@wubl/nostr'
import { sessionSigning, signIn } from '@wubl/nostr/sigport'

async function prepareSample(wav: Uint8Array, review: Review) {
  const session = signIn()
  await session.detect()
  await session.choose('extension')
  const owner = session.getState().active!.pubkey
  const settings = new Settings(owner)
  const signer = sessionSigning(session, settings, review)
  const client = new NostrClient({ settings })
  const unsigned = item(owner, {
    type: 'sample', subtype: 'one-shot', d: 'felt-c', title: 'Felt C',
    files: [file(wav, { m: 'audio/wav', role: 'sample', path: 'felt.wav' })],
  })
  const signed = await signer.sign(unsigned)
  return {
    signed,
    publish: () => client.publish(signed),
    close: () => { client.close(); session.destroy() },
  }
}
```

The caller chooses an available adapter. The example uses an extension. Remote and
passkey adapters are also registered by default. Session persistence is opt-in. Inject
a `Signing` account accessor directly to use another compatible signer. The example
only describes bytes. A file needs a usable provider, local copy or verified inline
payload for another reader to fetch it.

```mermaid
sequenceDiagram
    participant C as Caller
    participant S as Signing
    participant R as Review callback
    participant A as Active account
    C->>S: Validated template
    opt Prompt enabled for this account and operation
        S->>R: Exact public template or private scope
        R-->>S: Approve or decline, optional skip next
    end
    alt Declined or cancelled
        S-->>C: Cancelled
    else Approved or previously skipped
        S->>A: Check identity and request signature
        A-->>S: Signed event
        S->>S: Check owner, original ID and signature
        S->>S: Remember skip after success
        S-->>C: Signed event
    end
```

`progress$` identifies each operation and stage. Skipping bypasses only the local review.
The signer still owns authorization. An account change, abort, forged result or modified
template fails the operation. AUTH uses `signer.auth` through an explicitly configured
`applesauce({ authenticate })` adapter. A zap request goes to its payment callback.
Neither goes through `client.publish`.

Subscribe to `client.publish(signed)` only after a separate send decision. Each relay
reports `accepted`, `rejected`, `timeout` or `failed`. The first acceptance stores the
event. `cacheFailed` preserves a successful acknowledgement if the local write fails.
Use `publicationSummary(results)` for one event and retry with
`client.publish(signed, { relays: summary.retry })`. The same signature is reused.
Cancellation stops further client work. It cannot recall frames already sent.

## Data and trust boundaries

- `parseEvent` and `parseSidecar` check canonical event IDs and Schnorr signatures.
  Streaming starts immediately using Applesauce's verifier while the local
  libsecp256k1 WebAssembly module loads. Hosts can load it ahead of time with
  `await warmupVerification()`. If compilation fails, the original verifier stays
  active. A failed signature check always rejects the event.
  Copying wire fields discards inherited and memoized verification state. The signed
  envelope is under 64 KiB, tolerates at most ten minutes of future clock skew, and
  obeys expiration. Unknown event kinds never enter the catalogue. Descriptions,
  labels, relay notices and display names remain untrusted text.
- The catalogue picks the newest coordinate and breaks ties by lowest ID. It checks
  deletion authority and keeps signed tombstones. An item address deletion covers
  revisions through the deletion time. The memory and SQLite paths share these rules.
  Cold SQLite rows are verified again. The verified cache holds up to 1,024 entries.
- Use `client.discover(availabilityFor(entry, owner))` to populate location hints.
  `planFiles(entry, { catalog: client.catalog, reader: owner, trust: client.trust() })`
  groups duplicate bytes by hash and size. `resolveFiles` accepts the same options plus
  `settings: client.settings`, `local` and explicit `providers`. It emits each verified
  file or a missing reason independently. The defaults are four files in flight, at
  most two overlapping attempts per file, a 250 ms head start and 64 MiB per file.
  Increase `maxBytes` for larger assets. The consumer owns any verified output buffers.
- Time limits count silence, not transfer time, and do not depend on how many servers are
  listed. A read is given up after 15 s without progress (`stallMs`), a file after
  `timeoutMs` without progress from any location. A file over 1 MiB gets its second read
  only after 5 s of silence (`bigHedgeMs`), so a steady transfer is never fetched twice.
  A custom provider must call its fourth argument, `progress`, whenever bytes arrive.
- `providers: { blossom: httpBytes, https: httpBytes }` enables HTTP(S) downloads.
  Native applications that enforce DNS-based policies should inject a connection-aware
  reader. The built-in checks cover literal hosts and local names. Redirects, ambient
  credentials and referrers are disabled for the HTTP provider. IPFS, torrents and
  Usenet accept injected byte readers. This package never starts an upload or seeds.
- A file needs a matching byte count and SHA-256. Corrupt inline data can be recovered
  elsewhere. Check decoded stereo 48 kHz float32 PCM separately with `verifyPCM`.
  Bundle paths are NFC, limited to 4,096 characters and 255 bytes per segment, and
  checked for collisions and traversal. The signed file list excludes transport
  sidecars. Nested JSON extension data is bounded to 64 levels.
- `tagManifest` preserves an unsigned NIP-5D template's capability tags. Module discovery
  reports bindings and provenance. Execution, quarantine, asset decoding, source
  checkout, and permission to load code belong to the eventual host. A valid signature
  or a trusted author alone is insufficient to run a module.

## Settings and migrations

`Settings(pubkey, storage?)` accepts a synchronous local storage adapter. Defaults live
in `defaultSettings`. Changes validate before persistence and observation through
`changes$`. Use `update` for a group of edits, `setSkip(types, boolean)` for bulk prompt
changes and `reset()` for the account defaults. `promptTypes` enumerates individual
event operations, migrations, conversations, drafts and private preference actions.
An explicit edit during an outstanding review wins over its pending skip choice.

| Group | Defaults and boundaries |
| --- | --- |
| Network | Four bootstrap relays matching the host, three lookup relays asked only for profiles, follows and relay lists, 60 s per request, 20 relays open at once per read, 5,000 events per catch-up or minute of live traffic. Configured local `ws://` endpoints work. Indirect private hosts need `allowPrivateHints`. Blocked relays take precedence. |
| Discovery | Up to 1,000 authors in the trust graph; past that, the second hop keeps those most of your follows follow. Manual authors, crates and curators start empty. |
| Files | Ordered transports, optional providers and `giveBack: false`. Measured labels use 0.8 confidence for category and pitch, 0.6 for key and 0.7 for tempo. |
| Signing | Review enabled for every operation. Private and search relay lists start empty. |

`storagePreferences` encodes public transport capabilities. Private settings use
`signer.savePreferences` per concern. Drafts use `saveDraft`, `openPrivate` and
`deleteDraft`. Encrypted settings and drafts are signed only after NIP-44 self-encryption.
Their identifiers and envelope tags are public to the chosen relays. Use opaque draft
identifiers. The client confines private reads, writes and corresponding deletions to
`privateRelays`. Never put secrets in local settings or public event fields.

The SQLite application ID and `user_version` guard an ordered list of transactional
index upgrades. Web persistence is explicit. Pass `{ locateFile, persistence: { load, save } }`
to `openWebCatalog`, await `flush()` before closing, or use `export()` for a portable
snapshot. Callers close injected catalogues and relay adapters. The client closes its
own defaults.

For signed schema changes, `client.migrations()` scans the owner's WUBL events on
request. `planMigration(raw, pubkey)` also works offline. A missing release ID can be
reconstructed. An old `type:texture` sample needs an explicit new subtype. Pass the
choice to `planMigration`, then call `signMigration(plan, signing, { currentId })` with
the scan's guard. A newer revision or deletion invalidates the preview. The original
signed event is preserved and the replacement points to it with `prev`. Sending the
replacement remains a separate decision.

## Verification

Run from the repository root with Node 26, a frozen pnpm install, Rust's
`wasm32-unknown-unknown` target and `wasm-bindgen-cli` matching the version in
[`rust/Cargo.lock`](../../rust/Cargo.lock). Each package command builds just
`wubl-community` before using its generated bindings. Run `build:community` directly
when importing the package from an unbundled script in a clean checkout.

```sh
pnpm --filter @wubl/nostr build:community
pnpm --filter @wubl/nostr type-check
pnpm --filter @wubl/nostr test:coverage
pnpm --filter @wubl/nostr test:browser
pnpm --filter @wubl/nostr bench --relay
cargo llvm-cov --manifest-path rust/Cargo.toml -p wubl-community --summary-only
```

Vitest requires 100% statement, branch, function and line coverage of the
TypeScript sources and exercises the compiled module. The
generated bindings in `src/generated/` are build output. The Rust coverage command
uses `cargo-llvm-cov` and `llvm-tools-preview` to measure the source of the module.

The browser smoke test runs classic and ES module builds in separate Chromium
contexts. Each uses a temporary IndexedDB and a guest signer. Playwright serves
every asset locally and verifies that only SQLite needs a separate Wasm request.
The benchmark checks 500 signed clips and 400 matches on memory, native and
WASM SQLite. The optional relay leg uses two loopback WebSockets, one silent, and
40 duplicate frames. The benchmark reports signature verifier startup separately.
Storage timings exclude opening the database and loading SQLite WASM.
Relay timings start at subscription and include connection setup. All fixtures
are local. The repository's `pnpm test` also includes the package's unit tests.
