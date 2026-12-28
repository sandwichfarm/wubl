# Profile and song compatibility

Run both builds on the same host. The runner creates a disposable profile for each platform and copies it only after the application exits. It never uses an installed user's profile. Browser runs use a muted headless browser and static files. Desktop runs use the hidden packaged application, a simulated audio clock and a mock keychain.

## Reproduce

Use [the build prerequisites](../../docs/rust.md#build-requirements) and prepare a detached copy of the pre-port build from the repository root. Keep it through the final comparison.

```sh
base="$(mktemp -d)/main"
git worktree add --detach "$base" 7023da45137667b2fc06129a4b33eb51a95f6f21
(cd "$base" && pnpm install --frozen-lockfile && pnpm desktop:build)
pnpm install --frozen-lockfile
pnpm desktop:build
pnpm exec playwright install chromium
node tests/parity/upgrade.mjs --reference="$base" --control
node tests/parity/upgrade.mjs --reference="$base"
```

For a web-only run use `pnpm build` in both trees and pass `--platform=web`. Use `--platform=desktop` to run only the packaged application. The default runs Chromium and the desktop application, including file transfers between them. To repeat the browser restart in Firefox, run `pnpm exec playwright install firefox` and add `--platform=web --browser=firefox`.

## What the comparison covers

The runner requires a clean reference checkout at the pinned revision above. The control uses the old build throughout. The normal run opens a copy of the old profile in the port, edits the song and opens a copy of that profile in the old application. Each source platform also shares files with every receiving platform in both directions. Each receiver gets a fresh profile.

| Area | Required behavior |
| --- | --- |
| Library | The origin, project ID, untouched demo, autosaves, stored layout and octave setting survive both restarts. The old build restores both named versions after rollback. |
| Playback | A local FUZZSAW built with the old SDK announces protocol 0.6.0. It and a stereo sample retain their content addresses and metadata. After streaming and sample delivery begin, the two distinct, non-silent post-effect stems match byte for byte. |
| Older device protocol | SWAP16 announces protocol 0.1.0 through its legacy inbound callback and offers only `i16b64`. The original host negotiates `i16b64` directly. The port identifies the legacy callback and negotiates only `f32` on its private FLOW session. The adapter inside the guest keeps the original `i16b64` contract. It must pass the probe and process stereo base64 blocks in both directions. The old and new builds must agree on every sample and the output SHA-256. |
| Permissions | An agent cannot edit in SUGGEST mode. A fresh profile keeps its own agent settings and still enforces the song's tempo lock. |
| Identity | The old app saves a generated Nostr identity with empty relay lists. Both restarts require a passphrase, reject an incorrect one and recover the same identity. The browser uses NIP-49. The desktop uses the shared passphrase vault. |
| Credentials | The encrypted account, vault, account settings and agent connection stay identical through both locked starts and unlocks. The connection's TEST button sends the recovered synthetic token to an in-memory Playwright response on the studio origin. |
| Conversations | The old build imports a synthetic chat. The next build adds another. Metadata, message bodies, project associations, model history and usage records survive rollback. |
| Ordinary save | The five decoded members match. Module metadata uses the exact field order from LOAD or the old importer as appropriate. The receiving profile remains signed out and imports no chat. |
| Opt-in save | Exporting with conversations adds only `conversations.json`. The receiver imports those chats into its new project without inheriting an account, vault or connection. The next ordinary save omits them again. |

After the archive checks, the receiver sets the disposable copy to 120 BPM so both takes last exactly 96,000 frames per bar. SWAP16 swaps the stereo channels and inverts the new left channel. The test checks the entire rendered bar against the dry sample stem quantized to signed 16-bit PCM. SWAP16 is a protocol fixture written for this test.

The runner writes one JSON record per source platform and exits nonzero on any failure. Each `guests` entry records the device protocol, the receiving host’s offered and negotiated encodings, the frame count and the audio digest. The test checks each host’s binding independently and compares the device protocol, frame count and digest across the two receivers. Compare member digests within the same run. The project and module metadata include creation times and generated IDs, and ZIP timestamps vary between saves.

The default comparison uses 14 application launches and eight fresh receivers. A browser-only run uses five launches and two fresh receivers. Physical audio hardware, OS keychain access and live services remain outside this fixture.

## The one-time migration prompt

A separate [agent test](../e2e/agent.mjs) opens a profile from before connections existed. It expects one migrated key and the offer to protect it. The original fixture wrote its dummy key while the first page was loading, then reloaded. In the first run against the new build the second page timed out waiting for that offer. A repeat passed.

The table counts visits that displayed “Found 1 key” after the test opened the Agent panel. We ran the [original](https://github.com/sandwichfarm/wubl/commit/7023da45137667b2fc06129a4b33eb51a95f6f21) and the [port](https://github.com/sandwichfarm/wubl/commit/4c5840f2a4883305d53841fe49dc3f020f0cd159) in fresh Chromium contexts. For each delayed case, start at 800 × 450 and enlarge to 1440 × 900 after preparing the key. Wait for Studio to open before any reload. Both applications migrate the key in the first eligible document. They offer protection once in that document.

| Sequence | Original | Port |
| --- | ---: | ---: |
| Seed during startup, then reload | 3/3 | 1/3 |
| Same, let the first document process the profile before reload | 0/3 | 0/3 |
| Seed a new context before opening the app | 3/3 | 3/3 |
| Same, hold startup below the minimum viewport size | 3/3 | 3/3 |

All [24 observations](../../docs/performance/rust/runs/profile-order.jsonl.gz) ended with one connection and no old key. The [test change](https://github.com/sandwichfarm/wubl/commit/0d6c956fc4e474fe5102d93b4d1c50f8ff576460) supplies local storage when creating the browser context. It still checks the prompt, verifies removal of the old key, uses the vault and reopens the encrypted connection. No account data or application behavior changed.

## Restoring a locked account

The [signed-out startup figures](../../docs/performance/rust/startup.md) describe a clean profile. We also reopened a protected profile at [403568a](https://github.com/sandwichfarm/wubl/commit/403568af8c19e032aec362ea683ca7afa4cf82f6). The page and the social worker each requested the community library before any interaction with the locked account. The static server sent `Cache-Control: no-store`. Each successful response carried 28,056 bytes of Wasm, or 12,711 bytes if compressed individually at gzip level 9. A host that caches hashed assets may transfer it only once.

| Browser | Page | Worker | Session | Result |
| --- | ---: | ---: | --- | --- |
| Chromium | 200 | 200 | Worker | Passed |
| Firefox | 200 | 200 | Worker | Passed |
| Chromium | 200 | 503 | Main thread | Recovered |
| Firefox | 200 | 503 | Main thread | Recovered with one reported worker error |

To repeat the fault, run the web comparison in each browser and wait three seconds in [the restored visit](upgrade/session.mjs) between startup and interacting with the account. Observe the page and worker resource entries and the [local file host](../../apps/desktop/server.cjs). Return HTTP 503 for just the second request for `community_bg-*.wasm` in that visit. Leave all other assets available. Check the [fallback warning](../../apps/studio/src/nostr/social-client.ts). Firefox reported the injected error as a page error, so the first fault run failed the ordinary zero-error check. The repeat allowed that specific error once and still rejected unexpected errors. The ordinary comparison always requires zero errors.

All four visits retained both song versions and both conversations and produced the same 96,000 legacy audio frames. This tests recovery when one worker asset is missing. The fallback can compete with playback for main-thread time. These visits did not measure audio scheduling or a full disconnection.
