# Mix tools

Issue #45, after [production.md](production.md): tone and width on every strip, dry/wet and mid/side on every effect
slot, latency compensation, and flatten (a frozen track to an audio clip for good).

## What

- **Strip HP / LP / W** on every track, group and return strip in MIX (the row under the sends). HP and LP are 12 dB/oct
  Butterworth filters, 20 Hz to 20 kHz. W is stereo width: 0% mono, 100% as is, 200% double the side. Drag a field
  up or down (⇧ for fine), double-click to reset (filter off, width 100%). A field that is doing something is lit.
  The master has no strip settings. The fields stay live on a frozen track.
- **Slot MIX and ST / M / S** on every effect's chain card (tracks, groups, returns, the master). MIX is a dry/wet blend
  that the studio does around the effect, so any effect can run in parallel. M or S sends the effect only the mid or
  only the side, and the rest passes untouched. Drag MIX, double-click it for 100% wet. The module menu has the same
  controls (Process ST / MID / SIDE, Mix to 100%, Mix to 50%). In MIX the slot's button is marked, e.g. `M 50%`.
  None of this applies to an instrument.
- **Latency**: a module may declare `latency` (frames, 0 to 48000) in its definition; it is sent in `hello`. The studio
  delays every other path into each sum (group, return, master) by the difference, so the paths line up. MIX shows
  `LAT 2.0 ms` on a strip whose chain has latency, and the card shows the module's own figure.
- **Flatten to audio**: in the track menu of a frozen track, next to Unfreeze. The track becomes an audio track: the
  sampler plays its frozen audio as one clip in slot 1, with one region from bar 1. Its modules, its clips and their
  automation go. Name, colour, fader, pan, sends, output, strip tone and width, and strip automation stay. It is one
  undo step.

Agent tools (rows in [parity.md](parity.md)):

- `set_track` takes `hpf_hz`, `lpf_hz` and `width` on a track, group or return. `null` or 0 turns a filter off, and
  `null` width is 1.
- `module` action `blend` takes `mix` (0 to 1) and/or `mode` (`stereo`, `mid`, `side`) on an effect.
- `track` action `flatten` works on a frozen track.
- `get_session` shows `hpf_hz` / `lpf_hz` / `width` when set, an effect's `mix` / `mode` when they are not the
  default, `latency_frames` / `latency_ms` on modules, chains and the master, and `mix_latency_*` for the whole mix.

## How it works

All of it runs in the TypeScript shell. The AudioWorklet and the Rust mixer are unchanged.

- `packages/engine/src/strip.ts` holds the DSP: an RBJ biquad, M/S width, delay lines, and the slot's mid/side input,
  output and blend.
- `apps/studio/src/audio/studio.ts` applies a strip's filters and width to the chain output before the bus sums and
  the mixer ring. The level taps, sidechains and the post-fx bounce/freeze tap still get the chain output from before
  the strip, so a frozen track does not get its strip twice.
- A slot is wrapped around its effect: mid or side in, recombined out, and blended with the dry signal delayed by the
  effect's own latency.
- `mixLatency` in `packages/engine/src/routing.ts` works out when each sum's inputs arrive and the delay on each edge.
  The MixGraph and the direct-to-master strips apply those delays.
- Freeze trims the chain's latency off the start of the render.
- `flattenTrack` in `apps/studio/src/audio-clips.ts` does the project edit. `store.flatten` resamples first if the
  studio rate and the store rate differ (both are 48 kHz today).

## Measured

From the unit tests (`packages/engine/test/strip.test.ts`, `apps/studio/test/flatten.test.ts`,
`apps/studio/test/agent-mix-tools.test.ts`):

- **Filters:** HP and LP are within 0.1 dB of −3.01 dB at the cutoff and within 0.1 dB flat in the passband. An octave
  below a 1 kHz HP is under −11 dB; two octaves above a 1 kHz LP is under −22 dB.
- **Width:** width 0 makes L and R exactly equal, and width 1 is the identity.
- **Slot mix:** mix 0 is exactly the dry signal, and mix 1 is exactly the wet signal.
- **Delays:** an impulse is delayed by exactly n frames. Impulses on two tracks into a group, two direct strips, and a
  return with its senders all line up to the sample. With no latency the graph sums to the same bytes as before.
- **Flatten:** the flattened clip plays the frozen sample at unity, untransposed, from frame 0, at song start, to its end.

From `tests/e2e/mix-tools.mjs` (headless Chromium, the starter song). The track was KEYS (a poly) with a reverb added:

- **Before HP / LP / W:** the track rendered with RMS 0.0472 and side RMS 0.0235.
- **HP, LP and W set by dragging the strip fields:** the drags gave HP 448 Hz, LP 3557 Hz and W 0%. The render had
  max |L − R| = 0 and RMS 0.0224.
- **Reverb slot at MID, 50%:** the side channel matched the reverb-bypassed render, with a residual of −139.5 dB. The
  whole signal differed by −12.3 dB, so the mid was processed.
- **Mix 0%:** the render was the same samples as the reverb bypassed (residual −∞ dB).
- **Latency:** a module written in the test (LAG96, `latency: 96`) put on KIT gave `chainLatency` 96 and `mixLatency`
  96. `get_session` reported 2 ms and the strip showed `LAT 2.0 ms`. KEYS, which has no latency of its own, rendered
  exactly 96 frames later with LAG96 on than with it bypassed, so the other paths were delayed to match.
- **Freeze then FLATTEN TO AUDIO:** the result was a sampler, no effects, one region at bar 1 and a 7-bar clip (4 bars
  of song plus the 4 s freeze tail, rounded up to a bar). Width 0.6 and HP 448 Hz stayed. A 4-bar post-fader render
  after flatten matched the frozen render with a residual of −123.5 dB at lag 0. One undo brought the frozen track back.

Screenshots (`WUBL_SHOTS=1`), in `docs/mix-tools/`:

- `strip-filters.png`: the MIX view with the HP / LP / W row; KEYS shows HP 448, LP 3.6k and W 0% lit.
- `slot-mix-ms.png`: the chain cards; the reverb shows MIX 50% with M selected.
- `latency.png`: `LAT 2.0 ms` on the KIT strip and on the LAG96 card.
- `flatten-menu.png`: the track menu of the frozen KEYS track, with Flatten to audio under Unfreeze.
- `flatten.png`: the timeline after flatten. KEYS is one 7-bar audio region played by the sampler.
- `min-viewport.png`: the MIX preset at 1180×600.

## Not in this change

- **Flatten plays from song start only.** The flattened clip is one long note at bar 1, so it sounds only when
  playback starts at or before bar 1. This is how every audio clip on the timeline already behaves: the scheduler
  does not start a note whose start is before the playhead. Fixing it needs a mid-note start for the sampler, for all
  audio regions.
- **Flatten is close, not bit-identical.** The sampler adds a 0.1 ms attack ramp and a 64-frame end fade. The e2e
  measured a residual of −123.5 dB. The clip covers the freeze's 4 s tail rounded up to a bar.
- **No bundled module declares latency yet.** LAT appears only with a module that sets `latency`, such as one written
  with the SDK's `Oversampler` or `Convolver`.
- **The whole mix plays late by `mixLatency` frames.** The playhead and the metronome are not offset to match.
- **Stems are aligned for latency only on direct strips.** Sidechain feeds are not compensated.
- **No automation for HP / LP / W or slot MIX.** They are not automation lanes yet.
- **The MIX preset is tight at the minimum viewport.** At 1180×600 its editor pane leaves the strips little height.
  That was already the case before this change, and the tone row adds one more row.
