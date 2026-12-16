# skin

**SKIN**: acoustic percussion and the drummer (LI-001 chapter 11, phase 3, #89). A kit built from the physics of heads, shells, bronze, wood and seeds, played by a modelled drummer with two hands and two feet. There are no samples. It sits beside `devices/drums`, which is unchanged, and maps its voices from note 36 in the same order for the first eight (KICK SNARE CH OH CLAP RIM TOM PERC). It costs about 0.3 ms per 512-frame block with eight voices sounding (0.27–0.43 across the kits; budget 1.5 ms). A struck object that has decayed below about −115 dBFS with nothing touching it is cleared and sleeps.

## Voices (note 36 up)

| 36 KICK | 37 SNARE | 38 CH | 39 OH | 40 CLAP | 41 RIM | 42 TOM (floor) | 43 PERC (conga) |
|---|---|---|---|---|---|---|---|
| **44 PH** (pedal) | **45 MTOM** | **46 HTOM** | **47 RIDE** | **48 CRASH** | **49 SHAKER** | **50 BRUSH** (tap) | **51 SWEEP** (held) |
| **52 FRAME** | **53 WOOD** | **54 TAMB** | **55 SWELL** (held mallet roll) | | | | |

## What is modelled

| Nuance | How |
|---|---|
| Membranes | Modal heads with circular-membrane Bessel ratios (10 modes at PLAY, 24 at RENDER); each mode's drive is its shape at the strike point, J_m(j·r), times the stick's contact patch, 2J₁(ka)/ka. A centre stroke excites only the axisymmetric modes. Air loading pulls the modes towards harmonic. |
| Strike position and hardness | Per stroke from the implement, the articulation (CENTRE / OFFCTR / EDGE / RIMSHOT / XSTICK) or the per-note POS: the mode balance changes continuously. Contact time comes from the implement and velocity (stick, brush, felt, mallet, hand). |
| Tension modulation | A hard stroke starts sharp and settles over its decay (pitch glide on the first modes). A soft one barely moves. |
| Re-strikes | They add to the motion already ringing, never restart it. The stick meets the head wherever it is moving. |
| Shell and air | Resonant head coupled to the batter through the trapped air (a bounded 2×2 coupling), shell modes, and the air column of the depth. |
| Kick | Beater types (felt, wood, rubber, mallet, hand), buried or rebounding (REBOUND, or BURIED per note), and the resonant front head. |
| Snare wires | Driven by the resonant head's motion through a contact threshold: almost nothing from a ghost, dense under a backbeat, continuous in between. The kick's air reaches them too (sympathetic buzz). |
| Brushes | A tap is up to 32 bristle contacts spread over milliseconds plus a slide. A held SWEEP is continuous friction (pressure from velocity, the path from the PTH note fx: circle, counter-circle, arc, line) with direction-dependent colour. |
| Cymbals | Dense inharmonic modal plates (40 modes at PLAY, 96 at RENDER) with radiation efficiency below the coincidence frequency (low modes ring in the metal but are quiet in the air). Continuous regions from bell to bow to edge, inharmonic bell partials, a wash that blooms after the strike, CHOKE (hand damping plus the hand's own contact), and a mallet SWELL that builds until released. |
| One hi-hat | A single pair of plates with a continuous opening. OPEN is a parameter, so a pattern can open over eight bars. CH, OH and PH move the same foot: a closed stroke or the pedal chokes the open hat, the pedal alone is the chick (harder when stamped), and SPLASH closes and reopens it. Plate collisions (the sizzle) depend on the gap and on how hard it is hit. |
| Particles | A shaker as many grains with momentum: the accent comes after the hand moves, the return differs from the push, and one movement carries into the next. Tambourine jingles are a jingle bank driven by the same particles. |
| Hands and wood | Conga and frame drum played by hand (soft, broad contact), claps (several people, cavity and crack), a wood block (free-bar modes and cavity). |
| Kit coupling | Kick → snare wires and toms, floor tom → mid → high (a chain with no loop, so it cannot feed back), set by COUPLING. |
| Microphones | An internal mixer: close mics, overheads (a `MicPair` hearing the kit as three places: the hat side, the middle, the ride side), a room (4-line FDN) and BLEED between close mics, plus DISTANCE / POSITION / WIDTH / AIR. |
| Identity and age | Every drum's imperfections are seeded by IDENTITY. AGE dulls heads and trashes cymbals. Variation per stroke is seeded by the note, its place in the phrase and the per-note VAR, so editing one note never changes another. |

## The drummer

`src/drummer.ts` resolves what is written into strokes, never sound:

- **Four limbs and a second player.** The kick is the right foot and PH the left. Time-keeping goes to the dominant hand (DOMINANT RIGHT/LEFT, so a left-handed drummer mirrors), and the backbeat and ghosts to the other. Other drums alternate on the sixteenth grid, so hand choice is stable. Hand percussion (shaker, frame, conga, wood, tamb, claps) is a second player with no limb constraints. HND per note forces a hand.
- **FREE / ASSIST / HUMAN** (PLAYER). FREE plays everything as written and reports what a person could not play as `infeasible`, with a suggestion. ASSIST fixes minor problems (moves a stroke to the free hand, drops a time-keeping stroke when three hands are needed). HUMAN fixes everything: it plays a stroke late when the limb needs a few milliseconds more, turns a too-fast repeat into a rebound, or leaves it out. Every change is an `adjusted` entry with its note and frame; the studio places it by bar and beat in the clip. On live input, PLAIN notes and a phrase's first stroke, HUMAN never delays: a stroke the limb cannot reach in time is played on time but softer.
- **Pocket.** Each voice has its own lateness (the snare well behind the kick and hat at POCKET +50; negative POCKET pushes), with spread, phrase drift, fill acceleration, shaker push and pull, and SWING. Timing moves only **delay**, only during scheduled playback, and never the phrase's first stroke. Live input is never delayed.
- **Reading velocity.** With AUTO on: below ~0.32 is a ghost (low stick, off-centre, the other hand), above 0.86 an accent (a rimshot on the snare at full velocity and ACCENT ≥ 60), a quick double on one hand is a rebound, and snare repeats under 55 ms are a buzz. Each reading is reported as `inferred`, once per phrase. AUTO OFF or the PLAIN articulation plays literally.
- **Reports** (protocol 0.6): `hello.performance` declares range 36–55, the 18 articulations through the `art` note fx, polyphony (four limbs, unconstrained), the model, identity and performer params. The drummer's `PlayerModel` collector is the processor's `reports`.

## Controls

CHARACTER (WARMTH, TOUCH, LIFE, BODY) · KIT (MODEL, SIZE, DAMPING, COUPLING) · PERFORM (POCKET, SWING, ENERGY, MOVEMENT) · HANDS (DOMINANT, REBOUND, GRIP, ACCENT) · PLAYER (PLAYER, AUTO, STICKS, VOLUME) · KICK · SNARE · HATS (OPEN, PRESSURE, SIZE, WEIGHT) · TOMS · CYMBALS · BRUSH · SHAKER · MICS (CLOSE, OVERHEAD, ROOM, BLEED) · RECORD (DISTANCE, POSITION, WIDTH, AIR) · ADVANCED (MODEL, IDENTITY, AGE, QUALITY). Per-note fx: ART (articulation), POS (strike position), HND (hand), PTH (sweep path), VAR (variation seed).

The eleven factory kits are presets and MODEL options: SMALL HOURS (brushes, jazz club), TIMBER, BLACK ROOM, DUST & SKIN (default), CHAMBER (mallets), LOOSE POCKET, FEATHER, OLD STUDIO, RIVERBED, WIDE KIT, SOFT HANDS (hand percussion).

## Checks

- `test/kit.test.ts`: `verifyInstrument` on the kick, the snare, the brushed snare, and the hi-hat under the HUMAN performer (with `carriesState`, since the drummer remembers each limb's last stroke).
- `test/conformance.test.ts`: `checkDevice` and the render budget for every kit and at SKETCH.
- `test/physics.test.ts`: measured behaviour (mode ratios, centre vs off-centre, contact hardness, tension glide, re-strikes, wire engagement, buried vs rebound kick, beaters, continuous hat opening, chokes, chick, cymbal regions, roll, wash bloom, swell, shaker lag and momentum, sweep, coupling).
- `test/drummer.test.ts`: the drummer without rendering (`checkPerformance`). FREE adjusts nothing, every ASSIST/HUMAN change has an entry, playable grooves need none, delays only, hands, stability, and reports through the protocol.
- `scripts/render-demos.ts`: the §11.19 success test and demos into `docs/instruments/skin/`, with `success-test.json` (the strokes differ while the groove holds).

## Deferred

- Pages that follow the selected voice (a per-voice editor). That needs studio support; for now there are per-family pages.
- Multi-out (separate close / overhead / room outputs to the mixer). The internal mixer stands in.
- Real-kit measurements for the physics targets (the tests check behaviour and direction, not numbers measured from recordings).
- Coupling between every pair of drums (snare ↔ toms, cymbals ↔ drums), stick-on-stick and rimclick variants, and cymbal stands and hardware rattle.
- Pocket timing is not reported per stroke. Inferred readings are reported once per phrase, per kind.
