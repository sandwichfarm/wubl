# *Where the River Widens*

The reference composition of LI-001 (spec §18). Each living instrument has its own success test, and this piece puts all six tests into one short work in D minor so they can be heard together. It answers one question: do six musicians in one room sound as if they are listening to one another?

**The audio has not been heard.** Everything below was measured. Nobody has listened to it yet, and the checklist at the end is for the person who does.

| File | What it is |
|---|---|
| [`where-the-river-widens.wubl.json`](where-the-river-widens.wubl.json) | The song. Open it in the studio with FILE → Open. |
| [`compose.ts`](compose.ts) | The score that writes the song file. It checks the file with `checkProject` and asserts that each success-test passage is in it unchanged. |
| [`render.ts`](render.ts) | The offline render of the song file through the devices. |
| `river-full.mp3` / `.jpg` | The whole piece at full range, with its spectrogram. |
| `river-hpf150.mp3` / `.jpg` | The same render through a 150 Hz high-pass at the same gain, to stand in for a small speaker. |
| [`levels.json`](levels.json) | Peak and RMS for each track and each section. |
| [`render-reports.json`](render-reports.json) | What each instrument reported during the render. |
| [`check-performance.json`](check-performance.json) | `check_performance` on every clip, run in the built studio by the e2e test. |
| `river-timeline.png` | The studio timeline with the piece loaded. |

```sh
node scripts/instruments/run.mjs docs/instruments/river/compose.ts   # write the song file
node scripts/instruments/run.mjs docs/instruments/river/render.ts    # render it (WAVs in .spike/river)
pnpm build && WUBL_PORT=5337 node tests/e2e/instruments.mjs river     # open it in the studio, headless
```

## The form

The piece is at 72 BPM in 4/4. One bar lasts 3.33 s. It runs 66 bars, about 3:40, and the render adds a 6 s tail so the Mouth's pedal can ring out.

| Section | Bars | Time | Instruments | Success test it carries |
|---|---|---|---|---|
| **Source** | 1–8 | 0:00 | FELT alone | **§7.10.** D2, A4, D5, E5, F5, E5, played at velocity 0.18–0.22, about four seconds apart, with no pedal. These are the times and velocities of the FELT PR's render. |
| **Current** | 9–16 | 0:27 | FELT, GUT, SKIN (brushes) | **§10.14.** The D minor bass line, twice, on STUDIO FINGER. Its notes and velocities match the GUT PR's render. Quiet piano chords sit above it, and the brushes play a held sweep each bar, taps on 2 and 4, and a feathered kick. |
| **Bend** | 17–24 | 0:53 | BOW (solo cello), BREATH (bass clarinet) | **§8.10 then §9.9, as call and answer.** The cello's D3 is played on the G string and held 8 s, with DYNAMIC rising 30 → 92 and VIBRATO 5 → 75. It slurs to F3 and back to E3, then DYNAMIC falls to 55 and the note is released. These are the BOW PR's notes and automation. The bass clarinet answers from bar 21 with the BREATH PR's notes: D4 and C4 slurred, then a rest too short for a comfortable breath, so B♭3 and A3 come a little late. A low D2 on the cello, stopped on the C string, carries the music into Widening. |
| **Widening** | 25–56 | 1:20 | all six | **§11.19 and §12.13.** The §11.19 groove plays for 32 bars as a single one-bar clip under one region, with no fills and no automation. Under it, the bass line keeps turning. The strings hold a D minor chord from bar 29. At bar 33 the Four Horns enter behind that chord with the §12.13 chord (F4, D4, A3, D3), held 12 s. As in the BRASS PR's render, they play at velocity 1 while DYNAMIC rises 5 → 55 over 6 s and falls to 25. While the horns play, the strings' DYNAMIC holds at 40, the level the BRASS PR rendered them at. From bar 37 the strings move to a chorale on the bass line's harmony. The bass clarinet plays a countermelody in bars 41–48, and the horns join the chorale for the last eight bars. |
| **Mouth** | 57–66 | 3:07 | FELT, a single horn | **Restraint after density.** The §7.10 notes come back a bar apart with the pedal down, while a single horn answers. A low D minor chord is struck at bar 64 and released near the end of bar 65. The pedal stays down to the end, so the strings ring on after the keys are let go. |

Each section is also a scene row in GROOVE (SOURCE … MOUTH), and a marker on the timeline.

### Tracks

| Track | Device | Settings | Fader / pan |
|---|---|---|---|
| FELT | `piano` | defaults (CONCERT GRAND), VOLUME +6 dB | +6 dB, C |
| BASS | `gut` | STUDIO FINGER | −7 dB, C |
| DRUMS | `skin` | defaults (DUST & SKIN) | −12 dB, C |
| CELLO | `bow` | SOLO CELLO (DYNAMIC 30, VIBRATO 5, then automated) | −7 dB, 20 % L |
| STRINGS | `bow` | the STRINGS preset (full section, divisi by range), DYNAMIC automated | −6 dB, 10 % R |
| BASS CL | `breath` | BASS CLARINET | −12 dB, 25 % R |
| HORNS | `brass` | FOUR HORNS, DYNAMIC 5 then automated | −24 dB, 15 % L |
| HORN | `brass` | DISTANT HORN (a single French horn), DYNAMIC 55 | −6 dB, 25 % L |

There are no effects on any track, on the returns or on the master (§18.2). The mix is made with faders and pans only. Two of the instruments are far from the others in level when they play the success-test settings:

- **FELT** needs +18 dB over the default track level (fader +6, plus +6 from its own VOLUME, which is its output level and not added processing), because the §7.10 velocities are ppp.
- **The Four Horns** sit at −24 dB. Over the horn entry (bars 33–36), their mean level at −9 dB was −21 dBFS against −36 for the strings, with both measured after the listening gain. At −24 dB they sit about 2.5 dB under the strings, which is what "behind the strings" asks.

A person should judge both balances by ear.

## Departures from the tests, and why

- **Tempo.** Every passage keeps its notes, velocities and durations. Passages written in seconds (§7.10, §8.10, §12.13) are converted to ticks at 72 BPM. The bass line and the groove are written in beats, so they play at the piece's tempo: the GUT PR rendered the line at 76 BPM and the SKIN PR rendered the groove at 84.
- **The bass line in Widening.** The groove divides each beat into six, and the bass line has one sixteenth that does not fit that grid: the B♭1 → F2 at beat 1¼ of its second bar. In Widening that note moves to beat 1⅓ so it lines up with the drummer. Current keeps the line exactly as written.
- **§12.13 has two parts, and the piece plays only one.** The spec places the horn chord behind the strings, so the chord alone is not in the piece. BRASS's own success-test render covers the chord alone.
- **The groove is not alone.** §11.19 asks for no effects, no fills and no automation, and the piece keeps all three. But where the SKIN test plays the groove by itself, here it plays under the other instruments. That is the point of Widening.
- **QUALITY.** Every instrument renders at its default, PLAY, so the render matches what the studio plays (§15.3: an export at a higher QUALITY must say so). This is why STRINGS approximates 4 of its 12 players (see *Reports* below). A RENDER-quality bounce would be a separate file, clearly named.
- **Brushes on the default kit.** The SKIN PR rendered its brush demo on SMALL HOURS. Here the drummer keeps one kit, DUST & SKIN, from the brushes through to the groove. In the drum stem the sweep stays audible between the taps, at 100 Hz–1 kHz. Each sweep is let go 2 % before the bar line, as in the SKIN demo, which leaves a short dip at each bar.

## Measured (offline render, before normalising)

These figures are from `levels.json` and are RMS in dBFS.

| Section | FELT | BASS | DRUMS | CELLO | STRINGS | BASS CL | HORNS | HORN | Mix RMS / peak |
|---|---|---|---|---|---|---|---|---|---|
| Source | −45.2 | | | | | | | | −45.2 / −19.1 |
| Current | −39.9 | −36.5 | −37.5 | | | | | | −32.9 / −13.4 |
| Bend | | | | −32.4 | | −36.1 | | | −30.9 / −8.5 |
| Widening | −38.3 | −36.6 | −41.2 | | −38.6 | −40.5 | −52.3 | | −31.6 / −10.9 |
| Mouth | −43.2 | | | | | | | −52.3 | −42.7 / −13.7 |

A section's figure is averaged over the whole section, so parts that play in only some of its bars read low: the bass clarinet plays 8 of Widening's 32 bars, the horns 12 s plus the last 8 bars, and the horn about half of the Mouth. The listening files are normalised to a −1 dBFS peak, and the 150 Hz version gets the same gain. Rendering 226 s of the piece in Node takes about 40 s.

**Reports.** Neither `check_performance` nor the render reports any `adjusted` or `infeasible` entry. STRINGS reports one `limited` entry: "4 of 12 players approximated at QUALITY PLAY". This is the BOW section's documented QUALITY behaviour at PLAY. Every other entry is `inferred`.

An earlier draft of the bass clarinet countermelody ran 32 beats without a rest. The device reported 17 `infeasible` entries for it ("phrase exceeds the player's breath; played as written"). The line was rewritten as five short phrases with breaths between them, so the reports caught the problem before anyone had to listen, as §13.3 intends.

**In the studio.** The e2e test opens the file in a fresh profile. All eight tracks stream (the six instruments, two of them on two tracks), `check_performance` runs on all 14 clips, and `module_health listen` hears every instrument in every section where it plays, with no underruns while listening.

## Listening checklist (for a person)

The automated checks show that the piece is loaded, playing and sounding. Only a listener can say whether it sounds played (§17.2). Listen to `river-full.mp3` on good headphones, then `river-hpf150.mp3` or a small speaker, and tick each item or write what failed.

**The piece (§18.3)**

- [ ] It feels like six musicians in one room who were listening to one another.
- [ ] The moment the horns arrive in **Widening** (bar 33, 1:47) feels like the river widening, not like a new layer of instruments.
- [ ] No instrument makes me think about software.
- [ ] On the small speaker the piece keeps its shape: the bass line still moves and can still be followed.

**Each success test, inside the piece (§17.2)**

- [ ] **FELT, §7.10 (Source, 0:00–0:27).** I can sit with the quiet D2 to E5 sequence without feeling that something is missing from the instrument itself: low-velocity expression, resonance, sympathetic bloom.
- [ ] **GUT, §10.14 (Current, 0:27–0:53).** The bass sounds like a musician playing a bass, both on headphones and on the small speaker. It loses weight on the small speaker but keeps its pitch, movement and personality, with no distortion needed.
- [ ] **SKIN, brushes (Current).** The sweep is continuous, with no loop seams.
- [ ] **BOW, §8.10 (Bend, 0:53–1:05).** The cello's D3 → F3 → E3 is one physical gesture, not three synthesizer notes.
- [ ] **BREATH, §9.9 (Bend, bar 21, 1:07).** The bass clarinet sounds like breath moving through wood with pitch emerging from it, and the hesitation before the second phrase is there.
- [ ] **SKIN, §11.19 (Widening, 1:20–3:07).** Across 32 bars the groove stays recognisable, but no two strokes are the same: it is a drummer, not two seconds of audio played sixteen times.
- [ ] **BRASS, §12.13 (Widening, bar 33, 1:47).** The horns appear first as warmth rather than as an event. The harmony opens continuously as the chord grows, with no crossfades or filter sweeps. Behind the strings the arrangement feels wider and deeper, not louder and busier.
- [ ] **FELT, Mouth (3:07–end).** After the final release the pedal resonance goes on, and the room settles rather than stopping.
- [ ] **The single horn, Mouth.** It sounds like one player, quiet and close.

Signed off by: ______________________ on __________
