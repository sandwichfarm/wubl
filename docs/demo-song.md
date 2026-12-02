# The demo song: *late tram home*

An 80-bar downtempo piece (88 BPM, 40 % swing, D minor, about 3:40) that opens on the TIMELINE the first time the studio runs. It shows what wubl does that a loop can't: a full arrangement with an intro, verses, lifts, a break and an outro, and eight tracks of first-party modules. Source: [`apps/studio/src/demo.ts`](../apps/studio/src/demo.ts).

![The demo song on the timeline](screenshots/demo-song.png)

## Brief and research

The brief was lofi and downtempo, in the spirit of Polaroit, State Azure and Two Lanes. What the three share, and what the song borrows:

- **Two Lanes** (a Berlin duo) builds tracks on acoustic piano over analogue synths and minimal beats, with a melancholic, longing piano. The song is led by a felt piano.
- **State Azure** is ambient-leaning downtempo: lush synth pads, ethereal melodies and a cinematic sense of space. The song has wide reverb pads and a gliding, echoing lead for the lifts.
- **Polaroit**: I couldn't find a reliable profile. The one match (a Mixgraph page for "pølaroit") describes a groove-driven electronica producer, and I can't confirm it is the same artist. The lofi side of the brief covers the rest: swung, dusty drums, a tine electric piano with tremolo, tape wobble and vinyl crackle.

It is one piece in that blend, not a copy of any track. Lofi tempos usually fall between 60 and 92 BPM; this one is at 88, with a 16th swing of about 60 %.

Sources: [Two Lanes on Metal Magazine](https://metalmagazine.eu/en/post/two-lanes), [Stereofox interview with Two Lanes](https://stereofox.com/interviews/interview-with-two-lanes), [State Azure on LiveOne](https://www.liveone.com/artist/state-azure), [State Azure on SoundCloud](https://soundcloud.com/state-azure), [a "pølaroit" profile on Mixgraph, unconfirmed](https://www.mixgraph.io/artists/p-laroit), [Native Instruments on lofi hip hop](https://blog.native-instruments.com/lo-fi-hip-hop/).

## Form

| Bars | Section | What happens |
|---|---|---|
| 1–8 | INTRO | Vinyl dust, then the felt piano plays the motif alone over left-hand fifths. Pad and ticking hats come in at bar 5. |
| 9–24 | VERSE | The dusty kit, sine bass and tine EP comp enter. The piano answers with fragments of the motif an octave up. |
| 25–32 | LIFT | New chords (Gm9 Am7 B♭maj7 C9). Open hats, the piano moves to broken chords, the pad blooms and the lead states the hook softly. The bell arp joins at bar 29. |
| 33–40 | BREAK | The kick drops and rimshots take over. The bass holds roots, borrowed E♭ chords colour the harmony and the piano plays the bridge melody. |
| 41–56 | VERSE 2 | The kit comes back busier and the bass walks. The arp runs throughout, and the lead sings the motif and an answer from bar 49. |
| 57–72 | LIFT 2 | Everything at once, with a clap layer on the backbeat. The lead plays the full hook twice. |
| 73–80 | OUTRO | The drums thin out to rimshots and stop at bar 77. Keys, piano and pad fade by velocity and end on a held D minor (add 9). |

Every scene row in GROOVE is one section (INTRO, VERSE, LIFT, BREAK, VERSE 2, LIFT 2, FILL, OUTRO), so the same material can be jammed live as well as arranged. One-bar drum fills (FILL row) close each section.

## Harmony

The progressions are defined once as data (`PROG`), and the bass, comp, pad, arp and piano parts are all derived from them, so no part can drift out of key. The voicings are rootless and stay around C4; the bass carries the roots.

- **A** (intro, verses): B♭maj9 · Am9 · Dm9 · C9sus4
- **B** (lifts): Gm9 · Am7 · B♭maj7 · C9
- **Bridge**: E♭maj9 · Dm9 · E♭maj7♯11 · C9sus4
- **Outro**: A twice, ending on Dm9 held for two bars

The tests check that every pitched note is in D natural minor, with E♭ only in the bridge and B only over Am9 (`apps/studio/test/demo.test.ts`).

## Tracks and modules

| Track | Module | Chain | Role |
|---|---|---|---|
| DRUMS | drums | fx-tape (saturation, a little crush) | swung kit: kick, snare, hats, rim, perc, all on the grid so STEPS shows every hit |
| BASS | poly | none | sine and triangle sub, driven a little |
| KEYS | **keys** (EP) | **fx-tape** (wow, flutter) · fx-reverb | tine electric piano with tremolo, rolled chords |
| PIANO | **keys** (FELT) | fx-reverb | the motif, bridge melody and broken-chord ostinato |
| PAD | poly (unison saws) | fx-reverb (large) | slow-attack chords |
| ARP | **keys** (BELL) | fx-delay (3/16 ping-pong) | glassy sixteenths |
| LEAD | poly (saw and square, glide) | fx-delay (3/8) · fx-reverb | the hook |
| DUST | **dust** | none | vinyl crackle, pops, hiss and rumble under the whole song |

Three modules are new for this song (bold above):

- **keys** is a 10-voice struck keyboard with three models. EP is a 1:1 FM tine with a bark that settles to a TONE-set floor, plus a tine partial. FELT has six stretched partials, a detuned second string and a hammer thump. BELL is a 3.5:1 FM bell. All three decay like struck strings (low notes ring longer), and a shared tremolo pans the bus before a gentle drive.
- **fx-tape** is a cassette. WOW and FLUTTER come from a modulated delay that runs only as deep as they need. It also has SAT (soft, slightly asymmetric), AGE (the band narrows), CRUSH (a sample-rate hold) and HISS. At MIX 0 it passes the input through unchanged.
- **dust** is the room a record plays in. Hold any note and it plays crackle, pops, surface hiss and rumble, with velocity setting the level.

All three pass conformance. Render cost in Node is about 0.07 ms per block for dust and fx-tape, 0.13 ms for keys in EP or BELL and 0.39 ms in FELT, against a 1.5 ms budget.

## Mix, measured

The numbers come from a headless export (`tests/e2e/demo.mjs` checks the peak and level on every run):

- **Whole song:** peak −1.8 dBFS with nothing clipped; RMS −19.1 dBFS.
- **Section RMS:** INTRO −26, VERSE −20, LIFT −18.5, BREAK −22, VERSE 2 −18.5, LIFT 2 −18, OUTRO −22 dBFS. That is the intended arc: quiet open, two builds, a dip for the break and a soft landing.
- **Real-time play:** 16 modules in one studio play through LIFT 2, where every track sounds, with no underruns at a 40 ms horizon.
- **Determinism:** two exports give identical bytes.

These are measurements, not listening notes. Tune by ear from here.

## Changing it

The song is plain code: edit `demo.ts`, then `pnpm dev`, then FILE → Demo song. Keep `pnpm vitest run apps/studio/test/demo.test.ts` green; it catches unknown params, out-of-range values, empty regions and wrong notes.
