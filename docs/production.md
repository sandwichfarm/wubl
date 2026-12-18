# Production infrastructure

Follow-up to #45. The studio was built around eight tracks, two effects per chain and two returns. Those limits
are lifted, and three new tools fill the gaps the agent kept hitting on bigger arrangements: group buses, strip
automation and freeze.

| | Before | Now |
|---|---|---|
| Tracks | 8, fixed | 1–64, including groups. Add, delete or duplicate tracks. |
| Effects per track | 2 | 8 |
| Group buses | none | group tracks, nestable, with their own effects (8), fader, pan, mute, solo and sends |
| Returns | A, B | up to 8 (A–H); add and remove |
| Effects per return / master | 2 | 8 |
| Output routing | every track to the master | each track or group to the master or any group (loops refused) |
| Automation | module params | module params, plus each strip's volume, pan and sends (tracks, groups, returns) |
| Freeze | none | freeze / unfreeze a track: its timeline is rendered once and its modules unload |

## How it works

**Ring layout by capacity.** The mixer (the AudioWorklet in the browser, the Rust mixer in the desktop app) has one
ring per chain. Tracks use 0–63, returns use 64–71 and the master chain outputs to 72. The layout is independent of how
many tracks a project has, so adding a track never moves another chain's index. The browser mixer allocates a ring
on its first block, so the unused capacity costs no memory.

**Instant faders where possible, render-ahead sums elsewhere.** A strip that goes straight to the master, whose
volume and pan are not automated, while the master chain is idle, is summed by the mixer with its fader: its fader
acts at once, as before. Everything else is summed in the shell by the `MixGraph` (`packages/engine/src/routing.ts`),
render-ahead like the effects: children into their groups through their faders, sends into the returns, and the
rest into the master ring. Every sum runs in ring order, so an export is the same bytes as playback. The mixer gets
a per-ring `direct` mask instead of the old single `bus` flag; rings that are summed elsewhere are still metered.

**Groups are tracks.** A group track has no instrument and no clips. Its input is the sum of the tracks whose
`output` names it; its own chain, fader, pan, mute, solo and sends follow. Soloing a group lets everything inside it
play; soloing a track keeps the groups it plays through open. Returns stay solo-safe.

**Strip automation.** A lane whose `device` is `mix:<track or return id>` automates that strip: `volume` (dB),
`pan` (−1..1) or `send:<return id>` (dB). The scheduler plays these lanes like module params (while the track plays
its timeline; a return's while the song sounds). The shell applies them with a gain ramp across each 512-frame block,
so moves are smooth and the export follows them, stems included.

**Freeze.** Freezing renders the track's chain output (instrument and effects, before the fader) with the export
renderer, stores it as a hidden sample, and plays that wherever the song plays. The track's
modules unload, so their CPU and their frames are freed. Its fader, pan, sends, output and strip automation still
apply. Only the timeline is frozen: a frozen track's GROOVE clips don't play, and its modules and clips can't be
edited until it is unfrozen. Unfreezing drops the audio and loads the modules again.

The render is isolated: only the track and the tracks its instrument hears as a sidechain play, from the song start
to the end of the track's last region plus a 10 s tail (trimmed back to the last sound). No other track, group,
return or the master chain runs, so a one-bar part in a six-minute song renders in moments. Playback stops while it
renders; the ✕ on the FREEZING badge cancels it and leaves the track as it was. A render fails only when no module
has handed back a block for 5 s (a slow render that keeps answering runs to the end); a stall, or a module still
starting, is retried once. A failed freeze names the module and stage, says how far it got and whether every module
is running again, and changes nothing.

## Measured

See the PR for the numbers from `packages/engine/test/bus-budget.test.ts` (the shell's sums for 28 tracks in 4
groups, 8 returns and a master chain, per block) and `tests/e2e/production.mjs`.

## Not in this change

Mid/side processing, per-strip HPF/LPF and width, per-slot dry/wet, latency compensation and flatten followed in
[mix-tools.md](mix-tools.md) (issue #45).
