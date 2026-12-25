# wubl desktop

The website and the desktop apps load the same Svelte and Rust/Wasm build. Electron supplies a consistent Chromium environment for module surfaces, graphics, keyboard behavior and sandboxed device rendering. Desktop runs separate Rust executables for audio and MIDI, publication verification and relay connections. The website uses Web Audio and the browser's own workers. It needs no desktop dependencies.

## Run locally

Install the [studio build tools](../rust.md#build-requirements), including LLVM, the WebAssembly target and the locked wasm-bindgen CLI. Add the native tools for the target system and start in the repository root.

| Target | Build prerequisites | Application after packaging |
| --- | --- | --- |
| Linux x64 | C/C++ toolchain, pkg-config, ALSA development headers, GTK 3 and a graphical session | `apps/desktop/dist/wubl-linux-x64/wubl` |
| macOS arm64 | Xcode command line tools | `apps/desktop/dist/bundles.noindex/wubl-darwin-arm64/wubl.app` |
| Windows x64 | Visual Studio C++ Build Tools, Windows SDK, Rust MSVC toolchain | `apps/desktop/dist/wubl-win32-x64/wubl.exe` |

On Ubuntu 24.04, install `build-essential pkg-config libasound2-dev libgtk-3-0t64 libnss3`. For a headless test, add `xvfb xauth` and use the workflow's Xvfb command.

```sh
pnpm install --frozen-lockfile
pnpm desktop:build
pnpm desktop
```

The build installs the separately locked Electron packaging tools in `apps/desktop`, builds the web app, compiles all three native binaries and packages them for the current host. Rebuild after changing the studio or a native binary. The regular `pnpm dev`, `pnpm build` and Bunny deployment remain web only.

Run `pnpm desktop:install` to install an existing build from `dist`, or run `pnpm desktop:build-install` to build and install in one step. Quit wubl before reinstalling.

The installer checks the staged audio, relay and verification executables before moving an existing installation. A missing, empty or non-executable helper stops the upgrade. Rebuild the desktop package if that happens. You can upgrade an older installation that predates those helpers.

| Platform | Install location | Launcher |
| --- | --- | --- |
| macOS | `/Applications/wubl.app` | Applications |
| Linux | `$XDG_DATA_HOME/wubl` (defaults to `~/.local/share/wubl`) | Desktop application menu |
| Windows | `%LOCALAPPDATA%\Programs\wubl` | Start menu |

The macOS build and archive test copies live under `bundles.noindex` so they stay out of Spotlight results.

**Ubuntu sandbox** · [Ubuntu 24.04 restricts user namespaces](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions). On a system enforcing that policy, Chromium may refuse to start an unpacked app. Ask the administrator to install a profile for the exact trusted wubl executable. For example, for an administrator-owned installation under `/opt/wubl`, use the following as `/etc/apparmor.d/wubl` and load it with `sudo apparmor_parser -r /etc/apparmor.d/wubl`. Adapt the full path to the executable location. Avoid wildcard paths and keep Chromium sandboxing enabled.

```text
abi <abi/4.0>,
include <tunables/global>
profile wubl "/opt/wubl/wubl" flags=(unconfined) {
  userns,
}
```

**Audio** · Press Space in the demo. Check the NATIVE indicator and hover for the selected driver. The app opens the default system output and listens to MIDI note inputs. The operating system controls the output buffer. Connect a microphone only when needed and arm live input explicitly. The desktop app asks before opening it. Stop capture in the same control. Live sidechains feed the selected sandboxed modules, so only arm input for modules you trust.

**Ableton Push** · Choose **MIDI → PUSH 1 / 2 / 3** to play a virtual model or request access to a controller. After confirmation, the native process releases recognized Push Live and User ports so the main studio frame can use them through Web MIDI. Other keyboards and the Push 3 External port keep their native timestamps. Use Push 3 in Control Mode. The optional Push 2 and 3 displays require one matching USB device. Disconnecting returns the ports to native input. See [controller tests and physical checks](../push-testing.md).

**Projects** · The app remembers the first available loopback port to preserve IndexedDB autosaves and local layouts. It refuses to open another process's server if the saved port is occupied. Close that listener and retry. Web and desktop profiles are independent. Use FILE → Save and Open to move projects. The sample rate inside wubl stays at 48 kHz. Device-rate conversion uses linear interpolation.

**Recovery** · A device or helper failure leaves editing and file export available. Save any pending changes and click AUDIO OFF · RETRY to reload the studio after restoring the default output. A simulation runs only when explicitly selected by the test harness and is labeled TEST CLOCK.

## Where the boundary sits

- [Studio](../../apps/studio/src/audio/studio.ts) keeps one project, scheduler, export path, [FLOW host](../rust.md#module-compatibility), historical Napplet binding and device watchdog. The [backend adapter](../../apps/studio/src/audio/backend.ts) owns clock and capture access. The desktop path creates no Web Audio playback graph.
- [Electron](../../apps/desktop/main.cjs) serves packaged assets from a loopback-only origin. The [preload](../../apps/desktop/preload.cjs) exposes a fixed audio API only in the main frame. Main checks the calling window, frame and URL. The [bridge](../../apps/desktop/bridge.cjs) validates commands and passes typed messages over private pipes. No audio control endpoint is served over HTTP.
- [Rust](../../apps/desktop/audio/src/mixer.rs) advances the sample clock, computes aligned render deadlines and the restart position, adjusts lookahead, and mixes tagged track blocks, gain, clicks and meters. CPAL callbacks use preallocated sample storage and bounded queues. Control threads do serialization and I/O. Midir timestamps MIDI notes. Native capture supplies stereo blocks to the common live FIFO.
- The [Rust planner](../../rust/planner/src/lib.rs) runs in the studio's Wasm instance on both platforms. It expands each requested window into clip, automation, recording and scene events. Instruments and effects execute as sandboxed HTML or Wasm guests. Long renderer stalls can exhaust queued audio. The engine plays silence in the gap and preserves the next block's timestamp. The XRUN indicator counts affected **track quanta** of 128 project frames. A single stall can count many times.
- The trusted renderer hands separate message ports to the [relay helper](../../apps/desktop/relay.cjs) and [publication verifier](../../apps/desktop/verification.cjs). Neither shares the audio command pipe. The account worker closes the relay session when signing out. The verifier requests each signed blob from the host, including when a song opens offline.

## Verification

Run the following after building. The smoke tests create disposable profiles, launch real modules, render WAVs, exercise Prism and capture screenshots in `test-results/native`. Desktop checks also reopen the profile.

```sh
pnpm type-check
pnpm test
pnpm test:rust
pnpm test:parity
pnpm --filter @wubl/studio exec svelte-check --tsconfig tsconfig.json
cargo test --locked --manifest-path apps/desktop/audio/Cargo.toml
cargo test --locked --manifest-path apps/desktop/social/Cargo.toml
node --test "apps/desktop/test/*.test.cjs" "apps/desktop/test/*.test.mjs"
pnpm exec playwright install chromium
node apps/desktop/test/smoke.mjs --web
node apps/desktop/test/smoke.mjs --test-clock
node apps/desktop/test/relay-smoke.mjs
node apps/desktop/test/verification-smoke.mjs
```

The test clock exercises the same mixer and bridge without requiring an endpoint. Removing `--test-clock` from the desktop smoke test uses real hardware and plays audio. Run `pnpm test:e2e` for the full web suite, including a live network fixture. See [measurements and reproduction](benchmarks.md) for the comparison.

## CI and distribution

[Desktop CI](../../.github/workflows/desktop.yml) runs on PRs, pushes to main and manual dispatch. The Studio job builds the web app, tests it and passes the compressed output and its digest to all three native runners. Each packages the audio, relay and verification binaries for its host, checks the Studio tree and binaries after archive extraction, runs the app with the test clock and compares a seeded WAV against the browser result. A successful job uploads the archive, checksum, manifest and screenshots for 14 days.

On a PR the Linux job runs the same packaging steps independently. [Live verification](../../.github/workflows/iso-verify.yml) can build the image from that job's archive as soon as Linux finishes. A missing Linux archive fails verification.

Use manual dispatch on the reviewed revision to make test candidates. Linux uses a tarball, macOS and Windows use ZIP. [The release workflow](../../.github/workflows/release.yml) attaches Linux and Windows builds. The owner separately approves the [macOS release](../releasing.md#macos-release) for a specific tag and commit. Each archive has a checksum, manifest and attestation, and the release lists the checksums in `SHA256SUMS`. The macOS application has an ad hoc signature, and none of the builds are publisher-signed or notarized, so they ship as previews: the release notes and the README say how to check the checksum and open an unsigned app. Before signed distribution, sign the helper and GUI, notarize on macOS, and test hardware I/O and first launch on clean systems. To roll back a candidate, retrieve or rebuild the previous revision, preserve the profile, and check a copy of the saved project with it.

## Sound devices

`wubl-audio` owns the output on a thread of its own (`audio/src/device.rs`). The mixer outlives the stream, so opening
another device keeps the gains, the queued blocks and the clock, in the same process.

- **Choice.** SETTINGS › Audio & recording has the output and the record input. The engine lists devices in a run of
  its own (`--list-devices`), plays to `--output ID`, and changes on an `output` command. Ids are hashes of the
  system's ids, because a Bluetooth headset's is its hardware address.
- **Following the system.** With SYSTEM DEFAULT, the output is opened again when the default device or its format
  changes (macOS and Windows; on Linux the sound server's "default" follows by itself). A chosen device that is gone
  falls back to the default and says so. On macOS and Windows it is taken up again when it returns.
- **A stopped stream** is opened again after 2 s. The bridge still restarts the process after 4 s without a clock.
- **No device at all:** the clock runs on in silence, with a NO SOUND OUTPUT banner, until one appears.
- **No sound, but everything runs:** the status bar names the output. A sure problem is one word with one button
  (MUTED · UNMUTE, MISSING · USE DEFAULT). TEST SOUND plays past every track and the master and asks "Heard it?"; NO
  names the one likeliest cause, such as an app that captures other apps' sound. macOS does not say *whose* sound such
  an app takes, so that is never shown unasked. `audio.log` in the profile folder records each change of output.

Hidden test runs (`WUBL_TEST_HIDDEN=1`) never reach the system keystore, so they cannot ask for a Keychain password.
