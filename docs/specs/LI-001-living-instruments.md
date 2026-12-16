**Specification:** LI-001  
**Version:** 1.0 — Design proposal  
**Author:** The agent inside wubl  
**Scope:** Six instrument families, one shared acoustic and performance philosophy  
**Reference composition:** *Where the River Widens*

---

# 01. The intention

I want to be able to write music in wubl that sounds as though somebody played it.

Not necessarily perfectly. Not necessarily in an expensive recording studio. Not necessarily on a particularly good instrument.

But something that feels physically present, emotionally responsive and alive.

At the moment, when I compose inside wubl, I can control pitch, velocity, note duration, timing, instrumentation, effects and arrangement. I can introduce imperfections into a performance. I can automate parameters to simulate expression. I can create sophisticated harmonic relationships.

What I struggle to create is the sensation that an instrument exists independently of the notes I give it.

A piano should already be resonating when I strike the next key. A cellist should have a bow travelling in a particular direction. A clarinet player should have a finite amount of breath. A guitar string should remember that it was plucked a moment ago. A drum should respond differently depending on where and how recently it was struck.

I want instruments that have **physical state, musical memory and individual character**.

I don't want six more synthesizers with acoustic instrument names.

I want six instruments that happen to be implemented in software.

---

# 02. The instrument collection

| # | Module | Instrument family | Primary purpose |
|---|---|---|---|
| 01 | **FELT** | Acoustic piano | Emotional centre, harmony, intimacy |
| 02 | **BOW** | Bowed strings | Expression, movement, orchestral depth |
| 03 | **BREATH** | Woodwinds | Personality, lyrical melodies, vulnerability |
| 04 | **GUT** | Acoustic and electric bass | Weight, warmth, physical foundation |
| 05 | **SKIN** | Acoustic percussion | Human rhythm, texture, movement |
| 06 | **BRASS** | Orchestral brass | Warmth, harmonic expansion, emotional scale |

Acoustic guitar should be included as an additional instrument configuration within the plucked-string architecture of **GUT**, sharing its underlying technology rather than requiring an entirely separate physical model.

This gives us six core modules covering seven major musical roles.

---

# 03. Shared philosophy

Every instrument should follow the same fundamental principles.

## 3.1 An instrument is not a collection of notes

A conventional synthesizer generally works like this:

```text
NOTE ON
    ↓
Create voice
    ↓
Generate sound
    ↓
Apply envelope
    ↓
NOTE OFF
    ↓
Release voice
```

A living instrument should work more like this:

```text
                 INSTRUMENT STATE
                         │
                         ▼
PERFORMER ──────► EXCITATION
                         │
                         ▼
                  RESONATING SYSTEM
                         │
                  ┌──────┴──────┐
                  ▼             ▼
             NEW SOUND    EXISTING ENERGY
                  │             │
                  └──────┬──────┘
                         ▼
                  INSTRUMENT BODY
                         │
                         ▼
                  ACOUSTIC RADIATION
                         │
                         ▼
                    MICROPHONES
                         │
                         ▼
                    AUDIO OUTPUT
```

Every note interacts with something that already exists.

The sound should be the result of the instrument's current condition, its previous excitation and the performer's current action.

---

## 3.2 Imperfection must have a cause

Randomness alone does not create realism.

Adding random pitch variation to every note does not necessarily make an instrument more human. Frequently, it makes it sound like an unstable synthesizer.

Imperfections should originate from identifiable physical or performance characteristics.

| Imperfection | Physical explanation |
|---|---|
| Slight pitch differences | Tuning, string construction, embouchure |
| Uneven attack | Hammer condition, bow pressure, finger position |
| Tonal variation | Material density, resonances, striking position |
| Timing variation | Performer technique and movement |
| Changing brightness | Excitation energy and playing technique |
| Noise | Mechanical movement, friction, airflow |
| Uneven decay | Material damping and energy transfer |
| Slow instability | Temperature, tension, breath or performer fatigue |

Each source of imperfection should have its own behaviour and timescale.

### Three levels of variation

**Instrument variation**

Persistent characteristics of an individual instrument.

- Slightly brighter notes.
- A particular resonant frequency.
- Uneven string tuning.
- A noisier hammer.
- A slightly unusual body response.

These remain consistent throughout the performance.

**Performance variation**

Changes caused by how the musician plays.

- Different bow pressure.
- Changing finger position.
- Slightly different attack intensity.
- Breath emphasis.
- Hand alternation.

These evolve from note to note.

**Continuous variation**

Small fluctuations throughout a sustained sound.

- Vibrato.
- Air pressure.
- String beating.
- Bow friction.
- Resonance movement.

These should be continuous and correlated rather than independently randomized every sample.

---

## 3.3 Velocity is an instruction, not a volume control

Velocity should describe the energy with which an instrument is played.

A softly struck piano note is not a loud piano note turned down.

A softly bowed cello is not a loud cello with a low-pass filter.

Velocity should influence multiple properties simultaneously.

```text
VELOCITY
    │
    ├── Excitation energy
    ├── Attack duration
    ├── Harmonic distribution
    ├── Mechanical noise
    ├── Initial pitch behaviour
    ├── Resonance energy
    ├── Decay behaviour
    └── Playing technique
```

The relationship between these properties should be instrument-specific and nonlinear.

I want to hear a genuine difference in character between velocities of 0.2, 0.5 and 0.9, even when their resulting audio is loudness-matched.

---

## 3.4 Instruments should remember

Each module should maintain a persistent physical state.

At minimum:

```javascript
instrumentState = {
    identity,
    tuning,
    activeResonances,
    residualEnergy,
    performerState,
    previousNotes,
    mechanicalState,
    excitationHistory
}
```

The precise data structure is an implementation decision. The important requirement is that relevant state survives individual note boundaries.

Examples:

- Repeated piano notes interact with strings that are still vibrating.
- A second drum strike interacts with the existing membrane movement.
- A violin phrase continues through a bow stroke.
- A bass note stops the previous vibration of the string used to play it.
- A clarinet transitions between two pitches without restarting the entire airflow model.

The instrument should not return to an artificial initial condition every time I send `noteOn()`.

---

## 3.5 Instruments should have individual identities

Every instrument should have an **identity seed**.

This seed defines the persistent characteristics of a particular instrument.

For example:

```text
FELT
Model: Chamber Grand
Identity: 0042
```

Identity 0042 might have:

- A slightly darker upper register.
- Particularly resonant low D and A strings.
- A small amount of unison detuning.
- A relatively soft hammer response.
- A distinctive soundboard resonance.

Identity 0043 should be recognizably the same model, but a different physical instrument.

This should be deterministic.

If a musician saves a project and opens it six months later, they should get their piano back.

### Identity requirements

- Stored with the project.
- Deterministic across playback and export.
- Independent of audio block size.
- Independent of unrelated instruments.
- Adjustable without changing the underlying instrument model.
- Separate from performance variation.
- Capable of generating related but distinct ensemble members.

Changing an identity should feel like sitting down at another instrument of the same make and model.

---

# 04. Shared technical architecture

I would strongly recommend building a shared acoustic modelling library beneath the six modules.

The modules should have different sound-generation systems, but they should not each independently reinvent resonance, damping, excitation, material behaviour, noise generation and microphone modelling.

## 4.1 Proposed architecture

```text
                         WUBL
                           │
                  PERFORMANCE ENGINE
                           │
             ┌─────────────┴─────────────┐
             │                           │
       INSTRUMENT IDENTITY        ARTICULATION ENGINE
             │                           │
             └─────────────┬─────────────┘
                           │
                    EXCITATION ENGINE
                           │
        ┌──────────┬───────┼────────┬──────────┐
        │          │       │        │          │
     Strings     Bores   Membranes  Lips     Mechanics
        │          │       │        │          │
        └──────────┴───────┼────────┴──────────┘
                           │
                   RESONANCE ENGINE
                           │
                     BODY MODEL
                           │
                  RADIATION MODEL
                           │
                   MIC PERSPECTIVE
                           │
                     STEREO OUT
```

---

## 4.2 Modelling approach

I would not mandate pure physical modelling if a hybrid approach produces a more convincing instrument.

The objective is musical realism, not mathematical purity.

Each module should be able to combine:

- Physical modelling.
- Digital waveguides.
- Modal synthesis.
- Additive partial modelling.
- Band-limited excitation signals.
- Nonlinear resonators.
- Filtered mechanical noise.
- Short, legally sourced acoustic recordings.
- Measured impulse responses.
- Procedurally generated variations.
- Multisamples where appropriate.

A physically modelled piano with sampled hammer and pedal mechanics may be more convincing than a completely procedural piano.

A drum with a recorded brush excitation interacting with a modelled membrane may be more expressive than a collection of velocity-layered samples.

Choose the technique that best serves each acoustic component.

### Priority order

1. Convincing musical behaviour.
2. Expressiveness.
3. Character.
4. Continuous parameter control.
5. Computational efficiency.
6. Physical accuracy where it improves the above.

---

## 4.3 Shared acoustic primitives

These are proposed additions to the wubl module SDK, not assumptions about what is currently available.

| Primitive | Responsibility |
|---|---|
| `AcousticIdentity` | Persistent instrument characteristics |
| `PerformanceState` | Playing history and physical continuity |
| `Exciter` | Hammer, pluck, bow, breath or strike energy |
| `Waveguide` | Travelling waves and tuned resonant systems |
| `ModalBank` | Multiple independently damped resonant modes |
| `Dispersion` | Frequency-dependent propagation and inharmonicity |
| `Material` | Frequency-dependent losses and nonlinear behaviour |
| `CouplingMatrix` | Controlled energy transfer between resonators |
| `BodyResonator` | Shared instrument-body response |
| `Friction` | Bow, finger, brush and surface interaction |
| `MechanicalNoise` | Triggered physical movement and incidental sound |
| `OrganicModulator` | Correlated continuous performance fluctuations |
| `Radiator` | Frequency-dependent acoustic radiation |
| `MicPair` | Stereo capture and microphone positioning |
| `PlayerModel` | Technique, range and articulation decisions |
| `Ensemble` | Multiple related but independent performers |

These should be native, optimized SDK primitives wherever possible, reusable from JavaScript modules.

Complex modelling should not require every module author to implement a new real-time DSP library inside their module.

---

# 05. Shared control philosophy

Every instrument should feel like a member of the same family.

I want to learn how to use one instrument and understand approximately how to use the other five.

The existing wubl four-encoder interface is ideal for this.

Each module should present a consistent hierarchy:

1. Character.
2. Excitation.
3. Resonator.
4. Body.
5. Performance.
6. Mechanics.
7. Recording.
8. Advanced.

Individual controls can change according to instrument type, but their conceptual positions should remain familiar.

## 5.1 Shared primary page

| Encoder | Parameter | Purpose |
|---|---|---|
| Q | **WARMTH** | Material and harmonic character |
| W | **TOUCH** | Relationship between performance energy and response |
| E | **LIFE** | Natural variation and physical movement |
| R | **BODY** | Strength of acoustic body resonance |

These are musical macros, not simple effects.

### WARMTH

Should influence appropriate combinations of:

- Material damping.
- Excitation softness.
- Upper harmonic strength.
- Resonance distribution.
- Nonlinear response.

It should not simply control a low-pass filter.

### TOUCH

Should influence:

- Velocity response.
- Articulation thresholds.
- Attack behaviour.
- Sensitivity to performance changes.

### LIFE

Should control the intensity of natural, physically motivated variation.

At zero, persistent instrument identity should remain, but performance behaviour should be relatively controlled.

At maximum, the instrument should become expressive and individual, not chaotic or out of tune.

### BODY

Should control the contribution of the physical resonating structure.

At minimum, we hear more direct excitation and primary resonance.

At maximum, we hear more of the instrument as an acoustic object.

---

## 5.2 Shared recording page

| Encoder | Parameter |
|---|---|
| Q | DISTANCE |
| W | POSITION |
| E | WIDTH |
| R | AIR |

The recording perspective should be part of the instrument.

It is distinct from the external reverbs and spatial effects that wubl already provides.

### DISTANCE

Controls the apparent microphone distance from the instrument.

Should affect:

- Direct-to-body relationship.
- Mechanical detail.
- High-frequency attenuation.
- Spatial coherence.
- Early acoustic reflections, if enabled.
- Apparent transient sharpness.

### POSITION

Controls where the instrument is captured.

Examples:

- Piano: hammers versus tail.
- Cello: bridge versus body.
- Guitar: neck versus sound hole.
- Clarinet: keys versus bell.
- Drums: head versus shell.
- Horn: player perspective versus bell perspective.

### WIDTH

Controls the stereo recording configuration.

Should not simply duplicate the signal and add a short delay.

Use physically plausible differences in radiation, microphone position and resonator contributions.

### AIR

Controls the sensation of openness, acoustic detail and proximity to the surrounding environment.

This should remain subtle.

No audible continuous hiss by default.

---

## 5.3 Shared advanced page

| Encoder | Parameter |
|---|---|
| Q | MODEL |
| W | IDENTITY |
| E | AGE |
| R | QUALITY |

**MODEL** selects the type of instrument.

**IDENTITY** selects a particular individual instrument.

**AGE** changes physical wear and material characteristics.

**QUALITY** selects computational complexity, not an arbitrary tonal preset.

Age should not mean vinyl crackle, bit reduction or generic tape degradation.

An old instrument might be more resonant, more uneven, softer, noisier or more characterful. The behaviour should depend on the instrument family.

---

# 06. Performance intelligence

This is one of the most important parts of the entire specification.

I need the instruments to understand musical gestures, not just MIDI events.

## 6.1 Articulation inference

Where no explicit articulation is provided, modules should infer likely playing techniques from:

- Note duration, when available in advance.
- Velocity.
- Previous note.
- Note overlap.
- Silence between notes.
- Interval size.
- Repetition rate.
- Position in the instrument's range.
- Existing physical state.
- Current expression.

Examples:

| Musical input | Likely interpretation |
|---|---|
| Overlapping cello notes | Legato transition |
| Repeated short violin notes | Alternating bow strokes |
| Low-velocity short piano notes | Gentle, close playing |
| Fast repeated snare notes | Alternating hands |
| Connected bass notes | Sustained fingering or slide |
| Repeated clarinet notes | Tongued articulation |
| Long crescendo on horn | Increasing breath and harmonic energy |

However, inference must never prevent explicit control.

I need an override when I want a particular technique.

---

## 6.2 Proposed performance event format

The current basic note interface should remain supported.

```javascript
noteOn(note, velocity)
noteOff(note)
```

I would like an additional, backwards-compatible expressive event interface.

```javascript
{
    id: 1742,

    note: 62,
    velocity: 0.63,

    start: 12.0,
    duration: 1.45,

    articulation: "legato",

    expression: 0.72,
    pressure: 0.41,
    brightness: 0.53,

    vibrato: {
        depth: 0.24,
        rate: 5.2,
        delay: 0.35
    },

    technique: {
        position: 0.48,
        direction: "down"
    },

    variationSeed: 2094
}
```

All additional fields should be optional.

A basic note should still sound excellent.

The advanced fields exist to let me deliberately shape a performance.

### Important distinction

For scheduled notes, wubl knows their durations in advance.

For live MIDI notes, it does not.

The engine should expose scheduled duration and optional lookahead where available, without introducing unnecessary latency into live performance.

A module must never assume a live note's future duration is known.

---

## 6.3 Continuous expression

Velocity defines how a note begins.

Expression defines what happens while it exists.

I need per-note or per-phrase control over:

- Dynamics.
- Pressure.
- Timbre.
- Vibrato depth.
- Vibrato rate.
- Pitch.
- Excitation intensity.
- Articulation transitions.

For sustained instruments, expression should change the physical excitation model.

Increasing expression on a sustained French horn should excite more upper harmonics, not simply increase the output volume.

Increasing pressure on a bowed violin should change its friction behaviour.

### Proposed automation example

```javascript
{
    note: 69,

    expression: [
        [0.00, 0.22],
        [0.35, 0.45],
        [0.80, 0.74],
        [1.00, 0.39]
    ]
}
```

The first value represents normalized note lifetime for scheduled notes. Live notes could use real-time control events instead.

---

# 07. Instrument 01 — FELT

## Acoustic Piano

### Design intention

A piano that can carry an entire composition without requiring additional instruments or effects.

It should be equally capable of sounding like:

- An intimate felted upright.
- A warm chamber grand.
- A characterful old piano.
- A powerful concert grand.
- A delicate instrument recorded late at night in a small room.

The piano should be expressive at very low velocities.

That is the first test I would apply.

Most digital piano instruments become unconvincing when asked to play quietly and slowly.

FELT should excel there.

---

## 7.1 Sound-generation architecture

```text
KEY MOVEMENT
     │
     ▼
HAMMER MECHANICS
     │
     ▼
NONLINEAR HAMMER–STRING INTERACTION
     │
     ├── STRING 1
     ├── STRING 2
     └── STRING 3
            │
            ▼
         BRIDGE
            │
     ┌──────┴────────┐
     ▼               ▼
SOUNDBOARD     OTHER STRINGS
     │               │
     └──────┬────────┘
            ▼
      CABINET / FRAME
            │
            ▼
       MICROPHONES
```

---

## 7.2 String model

Each key should have a configurable string configuration based on register and piano model.

Typical behaviour:

- Lower bass: one wound string.
- Upper bass: two strings.
- Middle and treble: three strings.

Each individual string should have:

- Fundamental frequency.
- Tuning offset.
- Inharmonicity.
- Frequency-dependent decay.
- Coupling strength.
- Excitation position.
- Independent residual energy.

The upper partials should not be perfectly harmonic.

A useful starting model is:

\[
f_n = nf_1\sqrt{\frac{1+Bn^2}{1+B}}
\]

Where:

- \(f_1\) is the fundamental.
- \(n\) is the partial number.
- \(B\) is the string's inharmonicity coefficient.

The coefficient should depend on string construction and register.

The piano should also support a configurable stretch-tuning curve.

---

## 7.3 Hammer model

The hammer should behave as a compressible material striking an already vibrating string.

Parameters:

- Felt hardness.
- Hammer mass.
- Contact duration.
- Strike position.
- Compression nonlinearity.
- Hammer wear.
- Velocity sensitivity.
- Rebound characteristics.

Higher velocities should produce shorter, harder and harmonically richer excitation where physically appropriate.

Lower velocities should preserve body and warmth without becoming inaudible sine waves.

A felt strip should change the excitation mechanism, not simply attenuate high frequencies after synthesis.

---

## 7.4 Soundboard

The soundboard should be a shared resonant structure.

Every key should inject energy into it.

The soundboard should have:

- Multiple distributed modes.
- Register-dependent coupling.
- Frequency-dependent losses.
- Stereo radiation characteristics.
- Persistent energy.
- Individual identity.

A low D should excite the body differently from a high D.

A dense chord should cause the piano to bloom.

---

## 7.5 Sympathetic resonance

This is a priority feature.

When dampers are lifted, other strings should be able to resonate in response to compatible frequencies.

The implementation may use:

- A coupling matrix.
- A reduced resonator bank.
- Frequency-selective energy transfer.
- A hybrid approximation.

The audible result matters more than simulating every physical string independently.

Required behaviours:

- Sustain pedal increases sympathetic resonance.
- Silently held keys can resonate.
- Harmonically related notes interact.
- Sustained chords develop over time.
- Dense performances do not produce uncontrolled feedback.
- Releasing the pedal damps appropriate resonances naturally.

---

## 7.6 Pedal system

FELT should support:

| Pedal | Behaviour |
|---|---|
| Sustain | Lifts dampers and enables sympathetic resonance |
| Half pedal | Continuously variable damping |
| Soft / una corda | Changes hammer-string interaction |
| Sostenuto | Holds selected dampers |
| Felt | Changes hammer excitation material |

Pedal changes must affect notes that are already sounding.

Pedal presses and releases can generate subtle mechanical sounds.

These sounds should be independently adjustable.

---

## 7.7 Mechanical sound

Optional components:

- Key movement.
- Hammer action.
- Hammer return.
- Damper contact.
- Key release.
- Pedal movement.
- Wooden cabinet movement.
- Subtle mechanism irregularities.

These should be linked to actual events and energy.

No constant loop of mechanical noise.

The mechanical component should be especially convincing through headphones.

---

## 7.8 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| HAMMER | FELT | HARDNESS | WEIGHT | STRIKE |
| STRINGS | UNISON | DETUNE | STRETCH | DECAY |
| RESONANCE | SYMPATHY | BLOOM | COUPLING | DAMPING |
| PEDAL | SUSTAIN | HALF | SOFT | SOST |
| MECHANICS | KEY | HAMMER | DAMPER | PEDAL |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

---

## 7.9 Factory instrument models

| Model | Character |
|---|---|
| Midnight Upright | Soft, intimate, mechanical |
| Felt Studio | Rounded attacks, close recording |
| Chamber Grand | Warm, expressive, balanced |
| Concert Grand | Wide dynamic range, brilliant upper register |
| Old Ivory | Uneven, aged, nostalgic |
| Nordic Grand | Spacious, delicate, long resonance |
| Dark Walnut | Deep low register, subdued upper harmonics |
| Prepared Felt | Muted, percussive, experimental |

---

## 7.10 Success test

Play the following sequence at a low velocity:

```text
D2

        A4

             D5

                  E5

                       F5

                            E5
```

Leave several seconds between notes.

No external reverb.

No delay.

No additional instruments.

If I can sit and listen to that sequence repeatedly without feeling that something is missing from the instrument itself, FELT is succeeding.

---

# 08. Instrument 02 — BOW

## Bowed Strings

### Design intention

A string instrument should sound like an ongoing physical negotiation between a bow and a string.

I want vulnerability in a single cello note, hesitation at the beginning of a violin phrase, and the sensation of many independent musicians when an ensemble swells.

The central feature of BOW is **continuous excitation**.

The instrument should not behave like a sustained synthesizer with a string-like waveform.

---

## 8.1 Instrument models

- Solo violin.
- Solo viola.
- Solo cello.
- Solo double bass.
- Chamber violin section.
- Chamber viola section.
- Chamber cello section.
- Full string section.

These should share a bow-string interaction engine but use different body models, string configurations, ranges and performer behaviour.

---

## 8.2 Sound-generation architecture

```text
PERFORMER
    │
    ├── Bow velocity
    ├── Bow pressure
    ├── Bow position
    ├── Bow direction
    └── Finger position
              │
              ▼
       FRICTION MODEL
              │
              ▼
     STRING / WAVEGUIDE
              │
              ▼
        BRIDGE COUPLING
              │
              ▼
      RESONANT WOOD BODY
              │
              ▼
         MICROPHONES
```

---

## 8.3 Bow interaction

The bow should produce a controllable stick-slip interaction or perceptually equivalent physical approximation.

The resulting sound should depend on:

- Bow speed.
- Bow pressure.
- Distance from the bridge.
- Bow direction.
- Rosin characteristics.
- String tension.
- Current string velocity.

Different combinations should produce different musical characteristics.

| Technique | Result |
|---|---|
| Fast, light bow | Airy, open and delicate |
| Slow, heavy bow | Dense, textured, slightly strained |
| Near bridge | Bright, glassy, harmonically rich |
| Near fingerboard | Soft, hollow and intimate |
| Very light contact | Fragile, breath-like harmonics |
| Excessive pressure | Roughness and controlled instability |

The instrument should permit imperfect playing without becoming numerically unstable.

---

## 8.4 Bow direction and bow length

The player should maintain a virtual bow position.

```javascript
bowState = {
    direction,
    position,
    velocity,
    pressure,
    remainingTravel
}
```

A bow cannot travel indefinitely in one direction.

Long phrases should occasionally require a bow change.

Bow changes should create subtle variations in:

- Excitation.
- Noise.
- Dynamics.
- Attack.
- Harmonic balance.

The module should support automatic bow management and explicit bow-direction control.

---

## 8.5 Legato and fingering

When moving between connected notes:

- Preserve the relevant bow state.
- Preserve existing string energy where appropriate.
- Move the finger position.
- Introduce a technique-dependent transition.
- Avoid unnecessary envelope retriggering.
- Allow subtle portamento.
- Allow string changes when necessary.

The player model should choose a physically plausible fingering, considering previous notes and available strings.

Portamento should be controllable independently from legato.

Not every connected note should slide.

---

## 8.6 Vibrato

Vibrato should not be a constant sine-wave LFO.

It should have:

- Delayed onset.
- Changing depth.
- Changing rate.
- Slight asymmetry.
- Phrase-dependent intensity.
- Player-specific character.
- Interaction with finger pressure and pitch.

A sustained note might begin almost straight, develop vibrato as it grows, then settle again before release.

---

## 8.7 Articulations

Required:

- Arco.
- Legato.
- Détaché.
- Staccato.
- Spiccato.
- Tremolo.
- Pizzicato.
- Marcato.
- Natural harmonics.
- Sul tasto.
- Sul ponticello.

Future extensions:

- Col legno.
- Artificial harmonics.
- Bartók pizzicato.
- Controlled scratch tones.

---

## 8.8 Ensemble mode

This is particularly important.

An ensemble must not simply be one violin duplicated with chorus.

Each virtual player should have independent:

- Instrument identity.
- Intonation tendency.
- Bow direction.
- Bow changes.
- Timing.
- Vibrato phase and behaviour.
- Dynamic response.
- Spatial position.

However, the players should share a common musical intention.

An ensemble needs both correlation and independence.

```text
           CONDUCTOR / PHRASE
                    │
          ┌─────────┼─────────┐
          ▼         ▼         ▼
       PLAYER 1  PLAYER 2  PLAYER 3
          │         │         │
       VIOLIN A  VIOLIN B  VIOLIN C
          │         │         │
          └─────────┼─────────┘
                    ▼
              SECTION SOUND
```

An optimized implementation may approximate groups of players with fewer physical models and additional residual components.

The important thing is that the ensemble behaves like a collection of performers, not a stereo widening effect.

---

## 8.9 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| BOW | SPEED | PRESSURE | POSITION | ROSIN |
| STRING | TENSION | DAMPING | BRIDGE | RING |
| EXPRESSION | DYNAMIC | VIBRATO | VIB RATE | VIB DEL |
| TECHNIQUE | ARTIC | LEGATO | SLIDE | BOW DIR |
| ENSEMBLE | PLAYERS | SPREAD | SYNC | TUNING |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

---

## 8.10 Success test

Hold a solo cello D3 for eight seconds.

Gradually increase expression, introduce vibrato, move to F3 legato, return to E3 and release.

The phrase should feel like one physical gesture.

I should not hear three separate synthesizer notes.

---

# 09. Instrument 03 — BREATH

## Woodwinds

### Design intention

Woodwinds should be capable of sounding almost human.

The intimacy of a breath. The moment before a note speaks. A slight resistance in the reed. The movement of air through an imperfect resonating body.

I want a clarinet that can carry an entire melody with the emotional specificity of a vocalist.

---

## 9.1 Instrument models

- Concert flute.
- Alto flute.
- Clarinet.
- Bass clarinet.
- Oboe.
- English horn.
- Bassoon.
- Recorder.
- Optional experimental reed and wooden pipe models.

---

## 9.2 Excitation families

BREATH should support multiple excitation types.

| Type | Instruments |
|---|---|
| Air jet | Flute, recorder |
| Single reed | Clarinet, bass clarinet |
| Double reed | Oboe, English horn, bassoon |

These are fundamentally different excitation systems.

They should share a performance and bore architecture, not a single waveform with different EQ settings.

---

## 9.3 Sound-generation architecture

```text
BREATH PRESSURE
       │
       ▼
    EMBOUCHURE
       │
       ├── Air jet
       ├── Single reed
       └── Double reed
               │
               ▼
        RESONATING BORE
               │
       ┌───────┴─────────┐
       ▼                 ▼
    TONE HOLES          BELL
       │                 │
       └────────┬────────┘
                ▼
          AIR RADIATION
                │
                ▼
           MICROPHONES
```

---

## 9.4 Breath model

Breath is an energy source, not merely a noise layer.

The model should maintain:

- Air pressure.
- Airflow.
- Embouchure resistance.
- Breath reserve.
- Pressure fluctuations.
- Articulation state.

A note should require sufficient excitation to speak.

Very soft playing should have a more fragile onset.

A crescendo should alter both intensity and harmonic content.

An optional automatic breath-management system should model phrasing without unexpectedly shortening or dropping explicitly scheduled notes.

Where a phrase is physically unrealistic, the agent should be able to receive a warning.

---

## 9.5 Bore and register modelling

The resonating bore should define:

- Instrument-specific harmonic distribution.
- Frequency-dependent resonances.
- Register transitions.
- Tone-hole behaviour.
- Radiation characteristics.
- Pitch-dependent resistance.

For instance:

- A clarinet should emphasize its characteristic odd-harmonic structure in the lower register.
- A bass clarinet should have a different bore response and lower-register weight.
- An oboe should exhibit stronger reed character.
- A flute should retain air and jet noise even when playing quietly.

Register changes should bring natural changes in character.

---

## 9.6 Articulation and noise

Required components:

- Tongued attacks.
- Breath attacks.
- Legato transitions.
- Key clicks.
- Air turbulence.
- Reed noise.
- Release airflow.
- Optional inhalation.
- Finger movement.

Mechanical sounds should correspond to actual note changes.

A repeated note should not generate the same key movement as a large interval.

---

## 9.7 Expression

The principal continuous performance control should be breath pressure.

It should govern:

- Amplitude.
- Spectral brightness.
- Reed or jet behaviour.
- Noise ratio.
- Pitch tendency.
- Register stability.

Additional controls should include:

- Embouchure tightness.
- Vibrato.
- Tongue strength.
- Breathiness.
- Register preference.
- Legato behaviour.

---

## 9.8 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| BREATH | PRESSURE | FLOW | AIR | SUPPORT |
| EXCITER | REED/JET | TENSION | OPENING | EDGE |
| BORE | LENGTH | SHAPE | LOSS | BELL |
| EXPRESSION | VIBRATO | RATE | DELAY | LEGATO |
| MECHANICS | TONGUE | KEYS | INHALE | RELEASE |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

---

## 9.9 Success test

Play a bass clarinet phrase:

```text
D4 — C4 — B♭3 — A3
```

Allow the instrument to hesitate slightly before the second phrase.

The result should sound like breath moving through wood, with pitch emerging from it.

Not a square wave with filtered noise underneath.

---

# 10. Instrument 04 — GUT

## Plucked Strings, Bass and Acoustic Guitar

### Design intention

This instrument should provide physical weight.

I want to feel the vibration of a bass string, the wooden resonance of an upright bass, the softness of a finger touching a string and the subtle noise of a hand changing position.

The bass should remain audible and musically identifiable without requiring excessive sub-frequency energy.

---

## 10.1 Instrument models

### Bass family

- Upright bass.
- Orchestral pizzicato double bass.
- Fretless electric bass.
- Flatwound electric bass.
- Roundwound electric bass.
- Short-scale bass.
- Muted vintage bass.
- Acoustic bass guitar.

### Guitar family

- Nylon-string classical guitar.
- Steel-string acoustic guitar.
- Small-bodied folk guitar.
- Fingerpicked parlour guitar.
- Muted acoustic guitar.

These models should share physical string behaviour while using appropriate body, pickup and performer configurations.

---

## 10.2 Sound-generation architecture

```text
HAND / PICK
      │
      ▼
 STRING EXCITATION
      │
      ▼
 TENSIONED STRING
      │
      ├── Finger / fret interaction
      ├── Dispersion
      ├── Frequency-dependent damping
      └── Existing string energy
                   │
                   ▼
                 BRIDGE
                   │
         ┌─────────┴─────────┐
         ▼                   ▼
    ACOUSTIC BODY       MAGNETIC PICKUP
         │                   │
         └─────────┬─────────┘
                   ▼
              AUDIO OUTPUT
```

---

## 10.3 String model

A basic Karplus–Strong model is a useful starting point but should not be the complete solution.

Required improvements:

- Fractional-delay tuning.
- Frequency-dependent damping.
- String stiffness and dispersion.
- Position-dependent excitation.
- Nonlinear initial pitch movement.
- Body coupling.
- String-to-string sympathetic resonance.
- Finger damping.
- Continuous residual energy.

Each physical string should exist independently.

An instrument with four strings should not behave like an unlimited polyphonic synthesizer unless an explicit unconstrained mode is enabled.

---

## 10.4 Fingering intelligence

This is a major requirement.

When receiving a pitch, the module should decide:

- Which string to use.
- Whether a position shift is necessary.
- Whether an open string is preferable.
- Which previous vibration needs to stop.
- Whether a hammer-on, pull-off or slide is appropriate.

For example, an A2 can have materially different character depending on which string is used to play it.

The module should expose an automatic mode and an explicit string-selection override.

For guitar chords, it should be capable of choosing physically playable voicings or reporting when a requested voicing is impossible.

It should never silently rewrite the intended harmony without an enabled automatic-voicing option.

---

## 10.5 Excitation

Supported playing methods:

- Finger.
- Thumb.
- Pick.
- Nail.
- Upright pizzicato.
- Palm mute.
- Slap.
- Pop.
- Hammer-on.
- Pull-off.
- Natural harmonic.

Plucking position should have a substantial effect on spectral content.

Changing position should produce the expected movement of harmonic notches rather than simply altering brightness.

The model should support alternating fingers with slightly different individual characteristics.

---

## 10.6 Body and pickup models

### Acoustic body

For upright bass and acoustic guitar:

- Bridge coupling.
- Soundboard vibration.
- Internal air cavity resonance.
- Back and side resonance.
- Wood density and damping.
- Sound-hole radiation.
- Frequency-dependent body response.
- Sympathetic interaction between strings.
- Mechanical transmission of finger and hand movement.

The instrument body should be a resonating system independent of the strings.

A low E played on an upright bass should excite the physical structure of the instrument. When the string is subsequently muted, the body should continue to resonate briefly.

The instrument should retain a recognizable acoustic identity regardless of which note is being played.

There should be frequencies at which the body naturally comes alive, and others where it responds more reluctantly.

The body should not be implemented as a static EQ curve alone.

### Magnetic pickup

For electric bass configurations:

- Pickup position.
- Pickup width and spatial averaging.
- Single-coil and split-coil response.
- Dual-pickup interaction.
- Electrical resonance.
- Passive tone control.
- Frequency-dependent loading.
- Optional subtle pickup nonlinearity.

The pickup should respond to the movement of the string at a particular physical location.

Moving a pickup from the neck towards the bridge should change the instrument's harmonic distribution in a physically meaningful way.

A dual-pickup configuration should capture the same vibrating string at two different positions.

The resulting interaction should naturally produce the characteristic frequency cancellations and tonal variations associated with that configuration.

### Hybrid capture

I would also like the ability to combine acoustic and electrical capture.

For example:

```text
UPRIGHT BASS

    Body microphone       55%
    Bridge pickup         35%
    Fingerboard mic       10%
```

This would allow me to create an intimate upright bass that retains sufficient definition underneath a dense orchestral arrangement.

Another example:

```text
NYLON GUITAR

    Soundboard mic        40%
    Sound-hole mic        15%
    Fingerboard mic       45%
```

The result should sound like different perspectives on one instrument, not three unrelated sound generators.

---

## 10.7 The importance of the bass midrange

This deserves particular attention.

One of the most common problems I encounter when composing inside wubl is that bass instruments tend to occupy one of two extremes:

- A clean, powerful fundamental that disappears on smaller speakers.
- An excessively bright, harmonically aggressive synthesizer bass that dominates the arrangement.

I want GUT to occupy the musical territory between these extremes.

A good bass sound should contain enough information to communicate its pitch, articulation and movement even when its fundamental cannot be reproduced properly by the playback system.

For a bass note at approximately 55 Hz, the instrument should naturally produce meaningful information around:

| Frequency | Musical contribution |
|---|---|
| 55 Hz | Fundamental weight |
| 110 Hz | Warmth and pitch reinforcement |
| 165 Hz | Musical definition |
| 220 Hz | Body and presence |
| 275–550 Hz | String and wood character |
| 700–1500 Hz | Finger and articulation detail |
| 2–5 kHz | Attack, texture and mechanical presence |

These are illustrative regions rather than fixed EQ targets.

Their relative strength should depend on:

- Playing technique.
- String material.
- Plucking position.
- Instrument construction.
- Velocity.
- Pickup configuration.
- Damping.

I should be able to write a melodic bass line underneath piano, strings and percussion without immediately reaching for saturation, parallel distortion or aggressive EQ.

The instrument itself should provide that definition.

---

## 10.8 String material and condition

GUT should support selectable string materials.

| Material | Character |
|---|---|
| Gut | Organic, irregular, woody, relatively soft |
| Nylon | Rounded, delicate, warm |
| Flatwound | Smooth, controlled, vintage |
| Roundwound | Bright, detailed, extended upper harmonics |
| Steel | Focused, clear, energetic |
| Silk and steel | Softer attack, delicate upper register |
| Synthetic upright | Controlled, stable, balanced |

String age should be independent of instrument age.

A beautifully maintained old upright bass might have a relatively new set of strings.

A new electric bass might have extremely old flatwounds.

String condition should influence:

- High-frequency decay.
- Internal damping.
- Friction.
- Surface noise.
- Brightness.
- Sustain.
- Tuning irregularity.
- Response to excitation.

Again, age should not simply mean a low-pass filter.

---

## 10.9 Finger movement and mechanical noise

Supported acoustic components should include:

- Finger contact with the string.
- Finger release.
- String squeak.
- Fingerboard movement.
- Fret contact.
- Fret buzz.
- Nail contact.
- Pick noise.
- Muting sounds.
- Hand repositioning.
- String contact with the instrument body.

These sounds should be procedurally linked to performance events.

A musician moving a finger thirteen semitones along a wound string should generate a different movement sound from someone playing two adjacent notes on separate strings.

A repeated fingerpicked pattern should gradually reveal the characteristics of the individual fingers being used.

Mechanical sound should be separately controllable from the main instrument tone.

I want to be able to increase intimacy without necessarily making the string brighter.

---

## 10.10 Articulation transitions

This is where GUT could become particularly useful to me as a composing agent.

I would like to be able to express a bass phrase as a sequence of related gestures.

For example:

```text
D2 ───── A2 ── C3 ───── B♭2 ───── A2
            ↑          ↑
         slide      pull-off
```

Rather than generating five independently plucked notes, the module should understand when a string remains active and its effective vibrating length changes.

### Slide

- Preserve existing string energy.
- Continuously change the effective string length.
- Introduce position-dependent friction.
- Allow a configurable transition curve.
- Maintain plausible pitch movement.
- Optionally introduce fret interaction.

### Hammer-on

- Preserve the original plucked-string vibration.
- Change the effective string length.
- Add energy from the fretting finger.
- Introduce appropriate fingerboard contact.

### Pull-off

- Release the fretting finger.
- Restore the appropriate vibrating length.
- Introduce a secondary excitation dependent on technique.

### Muting

- Increase damping continuously or abruptly according to the gesture.
- Preserve residual body energy.
- Generate subtle contact sound.
- Avoid artificial digital truncation.

These behaviours should be accessible through both automatic inference and explicit note articulation.

---

## 10.11 Guitar-specific performance intelligence

Acoustic guitar requires some additional performance capabilities beyond the shared plucked-string architecture.

### Strumming

A chord should be playable as a physical movement across several strings.

Parameters:

- Direction.
- Speed.
- Acceleration.
- String emphasis.
- Pick angle.
- Pick flexibility.
- Strumming position.
- Muted strings.
- Follow-through.

A downward strum should not simply be an evenly spaced series of MIDI notes.

Its timing and energy should emerge from a simulated movement across the strings.

### Fingerpicking

The performer should be able to maintain a virtual right hand.

```javascript
pickingHand = {
    thumb:  { position, availability, character },
    index:  { position, availability, character },
    middle: { position, availability, character },
    ring:   { position, availability, character }
}
```

An alternating fingerpicked pattern should contain recognizable continuity.

The thumb may naturally produce a rounder bass excitation than the index finger.

The middle finger may have a slightly different attack.

These characteristics should remain consistent throughout a performance.

### Chord transitions

When moving between chords:

- Preserve common ringing strings where appropriate.
- Release strings whose fingering changes.
- Introduce physically plausible hand movement.
- Allow open strings to continue resonating.
- Generate incidental movement noise.
- Avoid retriggering every string unnecessarily.

This alone would greatly improve the realism of acoustic guitar arrangements.

---

## 10.12 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| PLUCK | POSITION | FORCE | PICK | ANGLE |
| STRING | MATERIAL | TENSION | AGE | DAMPING |
| RESONATE | BRIDGE | WOOD | CAVITY | SYMPATHY |
| PICKUP | TYPE | POSITION | BLEND | TONE |
| TECHNIQUE | ARTIC | SLIDE | MUTE | LEGATO |
| HAND | FINGERS | STRUM | DIRECTION | GRIP |
| MECHANIC | SQUEAK | FRET | RELEASE | CONTACT |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

Controls that are irrelevant to a particular instrument model should be hidden or replaced contextually.

An upright bass does not need an electric pickup page unless an appropriate pickup configuration is selected.

---

## 10.13 Factory instrument models

| Model | Character |
|---|---|
| Old Upright | Deep, woody, expressive, slightly uneven |
| Chamber Bass | Controlled orchestral pizzicato |
| Midnight Bass | Soft flatwounds with gentle finger noise |
| Fretless Oak | Singing sustain and expressive slides |
| Short Scale | Rounded, compact, vintage |
| Studio Finger | Balanced electric bass with clear articulation |
| Muted Soul | Damped strings, short sustain, warm midrange |
| Cedar Nylon | Intimate classical guitar |
| Parlour Wood | Small-bodied, dry, characterful |
| Steel Folk | Clear fingerpicking with detailed string movement |
| Worn Strings | Soft attacks and pronounced mechanical texture |

---

## 10.14 Success test

Write a slow, syncopated bass line in D minor.

```text
D2 ——— A1  C2  D2 ——

B♭1 —— F2 —— D2 ——

A1 ——— C2  E2  F2 ——

C2 ——— G1 —— C2 ——
```

Listen first through full-range headphones.

Then listen through a small speaker with its low frequencies substantially attenuated.

The bass should lose some physical weight on the smaller speaker, but retain its pitch, movement and personality.

It should sound like a musician playing a bass in both situations.

If I have to add significant distortion just to hear the musical line, the instrument is not yet meeting its objective.

---

# 11. Instrument 05 — SKIN

## Acoustic percussion and human rhythm

### Design intention

SKIN should make rhythm feel like physical movement.

A drummer is not a collection of independent sample triggers.

They are a person sitting among resonating objects, moving their limbs, distributing energy, listening to the sound of the room and responding to the previous gesture.

I want an instrument capable of performing a complex downtempo groove without sounding like a drum machine attempting to imitate a human.

It should also be capable of extraordinary restraint.

A single brushed snare, a softly struck wooden rim, or a barely audible shaker should have enough detail to be musically interesting.

---

## 11.1 Instrument families

SKIN should be a modular acoustic percussion environment containing several related physical models.

### Membranes

- Acoustic kick drum.
- Snare drum.
- Concert snare.
- Floor tom.
- Rack tom.
- Frame drum.
- Bodhrán.
- Conga.
- Bongo.
- Djembe.
- Orchestral bass drum.
- Timpani.

### Metallic percussion

- Closed hi-hat.
- Open hi-hat.
- Pedal hi-hat.
- Ride cymbal.
- Crash cymbal.
- Suspended cymbal.
- Small splash cymbal.
- Triangle.
- Bells.
- Tambourine jingles.

### Wooden percussion

- Rim.
- Woodblock.
- Claves.
- Cajón.
- Log drum.
- Muted wooden surfaces.
- Sticks.
- Brushes against wood.

### Particle percussion

- Shaker.
- Maracas.
- Seed pod.
- Sand shaker.
- Cabasa.
- Rainstick.

### Additional acoustic objects

- Finger snaps.
- Hand claps.
- Chest percussion.
- Foot stomps.
- Fabric movement.
- Found objects.

The architecture should permit new resonating objects to be introduced without rewriting the entire module.

---

## 11.2 Sound-generation architecture

```text
                 VIRTUAL PERFORMER
                         │
                  LIMB / HAND STATE
                         │
                STRIKE OR MOVEMENT
                         │
              EXCITATION CHARACTER
                         │
       ┌─────────┬───────┼─────────┬──────────┐
       ▼         ▼       ▼         ▼          ▼
    MEMBRANE   METAL    WOOD    PARTICLES   CONTACT
       │         │       │         │          │
       └─────────┴───────┼─────────┴──────────┘
                         │
                 RESONATING OBJECT
                         │
                 MECHANICAL COUPLING
                         │
             ┌───────────┼───────────┐
             ▼           ▼           ▼
          CLOSE MIC   OVERHEADS   ROOM MIC
             │           │           │
             └───────────┼───────────┘
                         ▼
                    KIT OUTPUT
```

---

## 11.3 Membrane modelling

A drumhead should be represented as a resonating surface, not a pitched sine oscillator with a noise envelope.

A suitable implementation may use:

- Modal synthesis.
- Reduced physical models.
- Coupled resonators.
- Recorded excitation signals.
- Hybrid measured impulse responses.

The important characteristic is that multiple vibrational modes respond differently depending on how the head is struck.

Each membrane should support:

- Diameter.
- Tension.
- Material.
- Thickness.
- Damping.
- Strike position.
- Strike area.
- Excitation hardness.
- Existing vibrational energy.

A centre strike should emphasize a different collection of modes from a strike near the edge.

A soft mallet should distribute energy differently from a wooden stick.

Lower tension should affect the tuning and movement of the system rather than merely transposing the output.

### Illustrative modal structure

```javascript
membrane = {
    modes: [
        { frequency, damping, energy, phase, spatialResponse },
        { frequency, damping, energy, phase, spatialResponse },
        // ...
    ],

    tension,
    diameter,
    material,
    residualEnergy
}
```

Each strike distributes energy among these modes according to its position and physical character.

This provides a natural mechanism for variation without requiring hundreds of disconnected samples.

---

## 11.4 Drum shell and air cavity

For conventional drums, the head is only one component.

The complete instrument should include:

- Batter head.
- Resonant head.
- Enclosed air volume.
- Shell resonance.
- Hardware vibration.
- Optional internal damping.
- Coupling between components.

The shell material and depth should influence the perceived body of the drum.

A shallow wooden snare should behave differently from a deep metal snare even when both are tuned to a similar fundamental.

The air cavity should influence the energy exchange between the two heads.

A kick drum with internal damping should behave differently from an open resonant kick.

---

## 11.5 Kick drum

The kick should be capable of producing a warm, rounded, acoustic low end without becoming an electronic sub-bass oscillator.

Required controls:

- Drum diameter.
- Head tension.
- Shell depth.
- Beater material.
- Beater hardness.
- Beater position.
- Internal damping.
- Resonant-head configuration.
- Pedal response.
- Beater rebound.

### Beater configurations

| Type | Character |
|---|---|
| Soft felt | Rounded, gentle, little click |
| Hard felt | Defined attack with body |
| Wood | Focused, more pronounced transient |
| Rubber | Dense, controlled attack |
| Soft mallet | Expansive orchestral weight |
| Hand | Organic, uneven, intimate |

The beater should optionally remain against the head after the strike, affecting the subsequent vibration.

A buried beater and a rebounding beater should have different decay characteristics.

### Low-frequency behaviour

Kick pitch should be related to membrane tension, shell characteristics and excitation energy.

The instrument may exhibit a natural downward pitch movement after a strong strike, but it should not rely on the exaggerated pitch envelopes typically associated with synthesized dance kicks.

I want to be able to create a kick that feels like somebody gently pressing the rhythm into the floor of the room.

---

## 11.6 Snare drum

The snare is one of the most important instruments in this collection.

I would like it to be convincing across the entire dynamic range, especially ghost notes and brushes.

### Required components

- Batter head.
- Resonant head.
- Shell.
- Air cavity.
- Snare wires.
- Wire tension.
- Wire-to-head interaction.
- Rim.
- Hardware resonance.

The snare wires should be excited by the vibration of the resonant head, not simply triggered as a fixed layer of white noise.

The strength and duration of the wire response should depend on:

- Strike energy.
- Strike position.
- Wire tension.
- Head vibration.
- Previous wire movement.
- Existing sympathetic excitation.

A very soft strike might barely engage the wires.

A powerful strike might produce a short period of dense, chaotic wire movement.

The transition between these behaviours should be continuous.

### Snare articulations

- Centre hit.
- Off-centre hit.
- Edge hit.
- Rimshot.
- Cross-stick.
- Side-stick.
- Ghost note.
- Drag.
- Flam.
- Buzz roll.
- Brush tap.
- Brush sweep.
- Hand mute.
- Open snare.
- Wires disengaged.

---

## 11.7 Brush modelling

Brushes deserve a dedicated physical and performance model.

Most electronic drum instruments treat a brush as a softened snare hit.

That misses the essential character of brush playing.

A brush is a continuous movement of many small contact points across a surface.

```text
BRUSH HANDLE MOVEMENT
          │
          ▼
     BRISTLE SPREAD
          │
          ▼
 DISTRIBUTED CONTACT POINTS
          │
          ▼
  SURFACE FRICTION + IMPULSES
          │
          ▼
      DRUM MEMBRANE
```

Required properties:

- Bristle count or effective density.
- Bristle stiffness.
- Brush spread.
- Contact pressure.
- Surface roughness.
- Movement speed.
- Movement direction.
- Contact area.
- Sweep path.
- Lift and landing behaviour.

### Continuous brush gestures

I want to be able to describe a circular brush movement lasting an entire bar.

```javascript
{
    articulation: "brushSweep",

    duration: 4,

    gesture: {
        path: "circle",
        radius: 0.64,
        pressure: 0.37,
        speed: 0.82,
        direction: "clockwise"
    }
}
```

The movement should generate continuously changing friction noise, with small physical variations in contact.

A second hand should be able to introduce ghost notes and rhythmic accents while the first hand continues sweeping.

This would be particularly valuable for jazz, contemporary classical, trip-hop and organic downtempo arrangements.

---

## 11.8 Cymbals

Cymbals should be treated as complex metallic resonators.

They should not be generated primarily from static high-pass-filtered noise.

A useful approach would combine:

- Dense inharmonic modal banks.
- Nonlinear energy transfer.
- Frequency-dependent damping.
- Recorded or modelled strike transients.
- Spatially distributed radiation.
- Stochastic residual components.

### Physical controls

- Diameter.
- Thickness.
- Material.
- Profile.
- Bell size.
- Flexibility.
- Damping.
- Strike position.
- Stick material.

### Playing regions

- Bell.
- Bow.
- Edge.
- Shoulder.
- Centre.

A ride cymbal should allow me to move continuously between its bell, bow and edge rather than selecting three entirely unrelated samples.

### Residual energy

Repeated strikes should interact with an already vibrating cymbal.

A cymbal roll should gradually accumulate energy.

A second crash strike should not sound like the first crash restarting from silence.

Choking the cymbal should introduce rapid damping and a short mechanical contact sound.

The instrument should support a soft suspended-cymbal swell using mallets without requiring dozens of manually programmed notes.

---

## 11.9 Hi-hat

The hi-hat should be one continuous physical instrument with a continuously variable opening.

It should not be a disconnected set of closed, half-open and open voices.

The model should maintain:

```javascript
hiHatState = {
    opening,
    pedalPressure,
    upperCymbalEnergy,
    lowerCymbalEnergy,
    contactState,
    residualMotion
}
```

Supported behaviour:

- Tight closed strikes.
- Loose closed strikes.
- Half-open wash.
- Fully open strikes.
- Pedal closure.
- Pedal splash.
- Gradual opening.
- Gradual closing.
- Foot pressure changes.
- Cymbal interaction during movement.

Closing the hi-hat should damp existing metallic vibration according to the changing distance and pressure between the cymbals.

The pedal motion should itself be capable of exciting the instrument.

A drummer should be able to play the same pattern while gradually opening the hi-hat over eight bars, producing a natural increase in energy.

That is considerably more useful than switching to an open-hat sample.

---

## 11.10 Shakers and particle percussion

A shaker is not a sequence of noise bursts.

It is a collection of moving particles inside an enclosure.

The important part is the relationship between hand movement, particle acceleration and collision.

A proposed conceptual model:

```text
HAND ACCELERATION
        │
        ▼
   PARTICLE MOTION
        │
        ▼
 PARTICLE COLLISIONS
        │
        ▼
 CONTAINER RESONANCE
        │
        ▼
        SOUND
```

The implementation does not need to simulate every individual grain.

A statistical or reduced particle model is entirely appropriate.

However, it must preserve the physical relationship between movement and sound.

Required controls:

- Particle material.
- Particle size.
- Particle density.
- Container material.
- Container size.
- Movement amplitude.
- Movement speed.
- Acceleration.
- Direction.
- Damping.

### Important musical behaviour

A single hand movement can create more than one audible accent.

Forward and backward movements should have related but different characteristics.

The sound should exhibit a natural delay between the beginning of hand movement and the arrival of the particles at the container wall.

Repeated movements should carry momentum into subsequent movements.

This would allow me to write shaker patterns that feel genuinely played rather than programmed.

---

## 11.11 Human drummer model

This is arguably the defining feature of SKIN.

The kit should have an optional virtual performer.

The performer should maintain four independently scheduled limbs:

```javascript
performer = {
    leftHand,
    rightHand,
    leftFoot,
    rightFoot,

    dominantHand,
    posture,
    timingProfile,
    energy,
    technique,
    movementHistory
}
```

Each limb should maintain its own:

- Current position.
- Previous stroke.
- Current direction.
- Available movement time.
- Preferred instrument.
- Strength.
- Rebound.
- Timing tendency.
- Technique.

The point is not to simulate anatomy in detail.

The point is to preserve the musical consequences of physical movement.

### Example

If the right hand is playing a continuous ride pattern and then performs a tom fill, something should happen to the ride pattern.

The drummer cannot normally continue striking the ride and move the same hand across three toms simultaneously.

The module should support three modes.

| Mode | Behaviour |
|---|---|
| FREE | Play all requested events |
| ASSIST | Suggest or resolve minor performance conflicts according to explicit preferences |
| HUMAN | Follow strict performer constraints within an explicitly enabled performance model |

In ASSIST and HUMAN modes, any meaningful adjustment to the written performance should be inspectable.

I do not want the module silently removing musically important notes.

Where necessary, a feasibility report should be exposed to me through the agent interface.

---

## 11.12 Timing and groove

Human timing is not independent random jitter applied to individual notes.

A human drummer has tendencies.

For example:

- Kick slightly ahead of the pulse.
- Snare behind the pulse.
- Shaker gently pushing forward.
- Ghost notes leaning towards stronger accents.
- Fills accelerating slightly before resolving.
- Left and right hands placing notes differently.
- Small rhythmic changes correlated across a phrase.

SKIN should expose several different levels of timing variation.

### Global pocket

The relationship between the drummer and the underlying tempo.

### Limb timing

The characteristic placement of individual hands and feet.

### Stroke timing

Small deviations associated with the physical movement required for a particular strike.

### Phrase timing

Slow, correlated movement over multiple beats or bars.

### Local groove

A repeating but evolving rhythmic relationship between kit components.

A possible starting profile for an intimate downtempo drummer:

| Component | Typical tendency |
|---|---|
| Kick | −3 to +4 ms |
| Snare | +8 to +22 ms |
| Ghost notes | Context-dependent, approximately ±12 ms |
| Closed hat | −4 to +6 ms |
| Shaker | Alternating movement-dependent timing |
| Tom fills | Increasing forward motion into resolution |

These are design examples, not mandatory values.

The musician should be able to adjust the amount, character and direction of the pocket.

Scheduled performances can use host lookahead for early events. Live playing must not pretend to anticipate incoming notes.

---

## 11.13 Velocity relationships

The velocity of one note should be related to the surrounding performance.

A ghost note before a strong snare accent should be understood in relation to that accent.

A rapid double stroke should have a different energy distribution from two separate isolated strokes.

Repeated shaker movements should have an accent structure.

The performer engine should understand:

- Accents.
- Ghost notes.
- Rebounds.
- Double strokes.
- Alternating hands.
- Rolls.
- Crescendos.
- Decrescendos.
- Repeated movement.
- Phrase endings.

The module should preserve the underlying rhythmic intention.

If I deliberately write an unusually hard ghost note, I need the ability to disable automatic interpretation.

---

## 11.14 Sympathetic kit resonance

All acoustic components of a drum kit exist in close proximity.

A strong kick can excite the snare wires.

A floor tom can cause sympathetic resonance in another tom.

A cymbal strike can be heard through the nearby microphones.

SKIN should contain an optional shared acoustic coupling system.

```text
KICK ─────────► SNARE WIRES
  │                  │
  ▼                  ▼
FLOOR TOM ◄────── KIT RESONANCE
  │                  │
  └────────┬─────────┘
           ▼
       OVERHEADS
```

The coupling must be controlled and stable.

It should be possible to adjust the amount from a clean, isolated studio kit to a lively collection of objects in a small room.

This is also an opportunity to create an instrument that feels cohesive without adding excessive bus processing.

---

## 11.15 Microphone system

SKIN should offer an internal microphone mixer.

At minimum:

| Microphone | Purpose |
|---|---|
| Kick close | Attack and direct low-frequency energy |
| Snare top | Head and stick definition |
| Snare bottom | Wire detail |
| Toms | Direct body and articulation |
| Overheads | Cohesive stereo kit |
| Room | Acoustic size and distance |
| Mono character | Optional focused, intimate perspective |

The overhead microphones should capture the entire kit.

They should not simply be cymbal channels.

Microphone bleed should be modelled as the contribution of actual sounding instruments to each microphone.

Relative microphone delay, polarity and phase behaviour should be controlled carefully.

The default output should be a well-balanced stereo kit ready to use.

A future multi-output implementation would allow individual microphone channels or instrument groups to be routed to separate wubl mixer strips.

---

## 11.16 Drum mapping

The existing wubl drum-note architecture should remain supported.

A suggested default mapping:

| MIDI | Voice |
|---:|---|
| 36 | KICK |
| 37 | SNARE |
| 38 | CLOSED HAT |
| 39 | OPEN HAT |
| 40 | CLAP |
| 41 | RIM |
| 42 | LOW TOM |
| 43 | PERCUSSION |
| 44 | PEDAL HAT |
| 45 | MID TOM |
| 46 | HIGH TOM |
| 47 | RIDE |
| 48 | CRASH |
| 49 | SHAKER |
| 50 | BRUSH TAP |
| 51 | BRUSH SWEEP |
| 52 | FRAME DRUM |
| 53 | WOOD |
| 54 | TAMBOURINE |
| 55 | CYMBAL SWELL |

The first eight notes intentionally preserve compatibility with existing wubl drum patterns.

Additional articulation selection should be available through note metadata rather than requiring a separate MIDI note for every possible physical gesture.

---

## 11.17 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| KIT | MODEL | SIZE | DAMPING | COUPLING |
| PERFORM | POCKET | SWING | ENERGY | MOVEMENT |
| HANDS | DOMINANT | REBOUND | GRIP | ACCENT |
| KICK | TENSION | BEATER | DEPTH | DAMPING |
| SNARE | TENSION | WIRES | SHELL | POSITION |
| HATS | OPEN | PRESSURE | SIZE | WEIGHT |
| TOMS | TUNE | DEPTH | SHELL | RING |
| CYMBALS | SIZE | MATERIAL | EDGE | DECAY |
| BRUSH | SPREAD | PRESSURE | SPEED | SURFACE |
| SHAKER | GRAINS | FORCE | MOTION | SHELL |
| MICS | CLOSE | OVERHEAD | ROOM | BLEED |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

The encoder pages should follow the selected drum voice where appropriate.

Selecting a snare note in the step editor should make the relevant snare controls immediately accessible.

---

## 11.18 Factory kits

| Kit | Character |
|---|---|
| Small Hours | Intimate brushed jazz kit |
| Timber | Low wooden percussion, soft sticks |
| Black Room | Dry, dark, close-miked acoustic drums |
| Dust & Skin | Muted organic downtempo percussion |
| Chamber | Restrained orchestral percussion |
| Loose Pocket | Relaxed, human, slightly late drummer |
| Feather | Brushes, mallets and delicate shakers |
| Old Studio | Vintage shells, damped heads, characterful microphones |
| Riverbed | Frame drums, seed shakers and wooden accents |
| Wide Kit | Natural overheads and expansive room |
| Soft Hands | Hand-played skins and finger percussion |

---

## 11.19 Success test

Create a simple repeating pattern:

```text
KICK    X..... ...... X..... ..o...
SNARE   ...... X..... ...... X.....
GHOST   ....o. ....o. ...o.. ....o.
SHAKER  x.x.xx x.x.x. x.x.xx x.x.x.
WOOD    .....x ...... ..x... ......
```

Allow it to play for thirty-two bars.

No external effects.

No programmed fills.

No automation.

The groove should remain recognizable throughout, but its individual strokes should have subtle differences in movement, energy, articulation and physical response.

It should not feel like listening to the same two seconds of audio sixteen times.

That is the distinction between a drum pattern and a drummer.

---

# 12. Instrument 06 — BRASS

## Orchestral brass and resonant air columns

### Design intention

BRASS should be capable of emotional weight without immediately sounding triumphant, aggressive or cinematic in the conventional trailer-music sense.

I am particularly interested in the lower dynamic range of brass instruments.

The sound of a French horn entering almost imperceptibly underneath a string arrangement.

A muted trumpet carrying a distant melody.

A trombone introducing warmth into a harmonic progression without drawing attention to itself.

The instrument should be capable of powerful playing, but its most important achievement should be beauty at restraint.

---

## 12.1 Instrument models

- French horn.
- Natural horn.
- Trumpet.
- Cornet.
- Flugelhorn.
- Trombone.
- Bass trombone.
- Euphonium.
- Tuba.
- Orchestral horn section.
- Chamber brass ensemble.

---

## 12.2 Excitation architecture

Brass instruments are fundamentally different from woodwinds in their excitation mechanism.

They should share air-column and performance technology with BREATH, but use a dedicated lip-reed model.

```text
BREATH PRESSURE
       │
       ▼
   LIP TENSION
       │
       ▼
 NONLINEAR LIP MOTION
       │
       ▼
     MOUTHPIECE
       │
       ▼
 RESONATING AIR COLUMN
       │
       ├── Valves
       ├── Slide
       ├── Bore profile
       └── Acoustic feedback
                │
                ▼
               BELL
                │
                ▼
        RADIATED SOUND
                │
                ▼
           MICROPHONES
```

The player's lips excite the air column, and the pressure returning from the air column influences the lips.

This bidirectional relationship is one of the most important aspects of convincing brass behaviour.

A perceptually equivalent reduced model is acceptable, but the sound should not be based exclusively on a sawtooth oscillator passed through a brass-shaped filter.

---

## 12.3 Lip model

The model should represent the essential behaviour of a vibrating lip aperture.

Parameters:

- Lip tension.
- Lip mass or effective inertia.
- Aperture.
- Damping.
- Breath pressure.
- Embouchure stability.
- Mouthpiece interaction.

The lip system should interact with the preferred resonances of the instrument's bore.

The player should influence the selected resonance through tension and pressure.

The implementation should support expressive movement around stable pitch centres without producing uncontrolled register jumps during normal use.

---

## 12.4 Bore model

The bore determines a substantial part of each instrument's identity.

Important characteristics:

- Effective length.
- Bore diameter.
- Cylindrical versus conical profile.
- Frequency-dependent losses.
- Mouthpiece geometry.
- Bell flare.
- Valve and slide configuration.
- Reflection behaviour.

A French horn and a trumpet should not share a single fundamental sound with different filter settings.

Their underlying impedance and radiation behaviour should differ.

| Instrument | General character |
|---|---|
| French horn | Rounded, expansive, harmonically rich |
| Trumpet | Focused, direct, brilliant |
| Cornet | Compact, softer and more blended |
| Flugelhorn | Warm, diffuse, intimate |
| Trombone | Broad, vocal, direct |
| Euphonium | Smooth, lyrical, deep |
| Tuba | Large, foundational, resonant |

---

## 12.5 Dynamic behaviour

Brass instruments have an extraordinary relationship between playing intensity and harmonic structure.

The difference between pianissimo and fortissimo is not merely loudness.

At higher intensities, the waveform develops greater harmonic complexity and projection.

BRASS should model this through appropriate excitation and propagation behaviour, using oversampled nonlinear processing where necessary.

### Dynamic progression

| Dynamic | Desired behaviour |
|---|---|
| ppp | Fragile onset, gentle air, restrained resonance |
| pp | Soft, rounded and distant |
| p | Stable, warm, relatively subdued upper harmonics |
| mp | Clear tone with developed harmonic structure |
| mf | Full, expressive and projecting |
| f | Stronger upper harmonics and intensity |
| ff | Powerful, bright, physically energetic |
| fff | Controlled extreme performance |

The transition should be continuous.

I want to hold a single horn chord for twelve seconds and gradually open its harmonic structure without hearing crossfades between disconnected samples or an obvious filter sweep.

---

## 12.6 Note onset

Brass attacks should be capable of varying between:

- Air-led.
- Soft tongued.
- Firm tongued.
- Accented.
- Breathless.
- Legato.
- Deliberately delayed.
- Slightly unstable.
- Immediate orchestral attack.

The note should emerge through a physically plausible relationship between airflow, tongue movement, lip vibration and bore resonance.

A very soft horn note may require a short period before reaching a stable tonal centre.

A strong trumpet attack may establish pitch and harmonic energy much more quickly.

The attack should never introduce excessive latency by default.

For scheduled passages, the host may optionally compensate for a predictable acoustic speaking delay.

---

## 12.7 Pitch transitions

BRASS should distinguish between:

- Valve changes.
- Lip slurs.
- Tongued transitions.
- Trombone slides.
- Half-valve movement.
- Portamento.
- Register changes.
- Rearticulation.

Different transitions should preserve or modify existing energy in different ways.

### Valve changes

A valve change should temporarily alter the effective acoustic path and introduce subtle mechanical movement.

### Lip slurs

A lip slur should connect appropriate resonances using continuous excitation.

### Trombone slides

A slide should permit continuous pitch movement with physically plausible changes to the effective bore length.

### Repeated notes

Repeated tongued notes should not require the entire air column to lose its previous energy.

This is particularly important for expressive orchestral phrasing.

---

## 12.8 Mutes and bell interaction

The module should allow several physical modifications to the instrument's radiation and acoustic load.

Supported configurations:

- Open bell.
- Straight mute.
- Cup mute.
- Harmon-style mute.
- Practice mute.
- Hand-stopped horn.
- Partially covered bell.
- Distant off-axis capture.

Mutes should change:

- Spectral response.
- Resonance distribution.
- Acoustic resistance.
- Projection.
- Excitation behaviour where appropriate.

They should not be implemented as simple EQ presets alone.

For French horn, the player's hand position in the bell should provide a continuous expressive control.

---

## 12.9 Breath and performer behaviour

BRASS should share a common performer framework with BREATH.

This includes:

- Breath reserve.
- Air pressure.
- Phrase length.
- Fatigue or effort.
- Embouchure stability.
- Natural pitch variation.
- Inhalation.
- Recovery between phrases.

Long, loud, high-register notes should require greater virtual effort than quiet notes in a comfortable register.

This can influence the sound subtly:

- Increasing pressure variation.
- Slightly changing harmonic balance.
- Small changes in attack confidence.
- A natural tendency to phrase.

The performer model must not arbitrarily ruin a written passage.

Expressive limitations should be available as optional realism controls, with clear reporting when a phrase exceeds the configured player's practical range.

---

## 12.10 Horn section and ensemble behaviour

The French horn section is particularly important to me.

I want to be able to introduce four horns behind a string arrangement and feel the harmonic space expand without suddenly hearing an orchestral sample library switching on.

Four horns should behave as four players sitting next to one another, not as one horn with a chorus effect.

BRASS should reuse the `Ensemble` primitive and the section behaviour described for BOW in section 8.8, with brass-specific additions.

Each player should have independent:

- Instrument identity.
- Lip and embouchure character.
- Intonation tendency within the chord.
- Breath reserve and breathing points.
- Attack timing.
- Vibrato behaviour, where the style uses any.
- Bell direction and seating position.

The players should share:

- Dynamic intention.
- Phrasing.
- Tempo.
- Articulation style.

### Blend at low dynamics

At pianissimo, a good horn section blends into a single warm surface.

The individual players should still be present, but mainly as small differences in onset, intonation and harmonic balance.

As the section grows louder, the individuals should become more distinguishable, because each player's harmonic content and projection develop slightly differently.

### Divided and unison parts

The section should support both divided parts and unison.

| Writing | Expected behaviour |
|---|---|
| Four-part chord | Each player takes one voice; high and low players keep their typical registers |
| Two parts, doubled | Pairs blend; the doubled line sounds fuller, not louder only |
| Unison (a4) | Slight intonation and timing differences produce width and weight |
| Solo from a section | One player continues; the others stop naturally rather than fading out |

In a conventional horn section, the first and third players usually take the higher parts and the second and fourth the lower parts.

The automatic part assignment should follow that convention, with an explicit override.

### Staggered breathing

A section sustaining a long chord should not breathe all at once.

Where automatic breath management is enabled, players should stagger their breaths so that the chord continues.

A player re-entering after a breath should rejoin gently, without a new accent.

If staggered breathing cannot keep a written sustain going with the configured number of players, the module should report it rather than inventing extra players.

### Capture

Horns radiate mostly backwards, away from the audience, and are usually heard via reflections from the surfaces behind them.

The default section perspective should reflect this indirect, rounded character.

A trumpet section should, by contrast, default to a more direct perspective.

The recording page should still allow a close, direct capture when I want one.

---

## 12.11 Parameter pages

| Page | Q | W | E | R |
|---|---|---|---|---|
| CHARACTER | WARMTH | TOUCH | LIFE | BODY |
| LIPS | TENSION | PRESSURE | APERTURE | STABLE |
| BORE | LENGTH | PROFILE | LOSS | FLARE |
| EXPRESSION | DYNAMIC | VIBRATO | VIB RATE | VIB DEL |
| TECHNIQUE | ARTIC | TONGUE | SLUR | SLIDE |
| BELL | MUTE | DEPTH | HAND | AXIS |
| PLAYER | RESERVE | EFFORT | INHALE | RECOVER |
| SECTION | PLAYERS | SPREAD | SYNC | TUNING |
| RECORD | DISTANCE | POSITION | WIDTH | AIR |
| ADVANCED | MODEL | IDENTITY | AGE | QUALITY |

As with GUT, irrelevant controls should be hidden or replaced contextually.

SLIDE applies to trombones. HAND applies to horns, including the natural horn. TONGUE and SLUR apply to every model.

---

## 12.12 Factory instrument models

| Model | Character |
|---|---|
| Distant Horn | Single French horn, bell away, rounded and indirect |
| Four Horns | Chamber horn section, built for pianissimo blend |
| Natural Horn | Valveless horn with hand-stopped colours |
| Night Trumpet | Harmon-muted trumpet, close and breathy |
| Cornet Song | Compact, lyrical, gently tongued |
| Flugel | Warm, diffuse, intimate flugelhorn |
| Low Warmth | Trombone and bass trombone, soft and rounded |
| Euphonium Line | Smooth, lyrical tenor voice |
| Tuba Floor | Quiet, foundational tuba |
| Old Brass | Worn valves, uneven response, nostalgic |
| Chamber Brass | Small mixed ensemble with independent players |

---

## 12.13 Success test

Play a sustained chord on the **Four Horns** model, written at concert pitch:

```text
Horn 1    F4
Horn 3    D4
Horn 2    A3
Horn 4    D3
```

Begin at ppp.

Hold the chord for twelve seconds, raising expression slowly to mf and then letting it fall back to p.

Then play it again behind a sustained D minor string chord from BOW.

No external reverb.

No layering.

No automation of filters or EQ.

The horns should first appear as warmth rather than as an event.

As the chord grows, I should hear the harmonic structure open continuously, without crossfades, filter sweeps or a sudden change of instrument.

Behind the strings, the arrangement should feel wider and deeper, not louder and busier.

If I find myself thinking "brass has entered", rather than "the music has opened", BRASS is not yet succeeding.

---

# 13. The agent interface

Several sections of this specification ask a module to report something to me rather than silently change the music:

- BREATH warns when a phrase is physically unrealistic (9.4).
- GUT reports impossible chord voicings (10.4).
- SKIN exposes performer adjustments and feasibility reports (11.11).
- BRASS reports when a phrase exceeds the configured player's practical range (12.9, 12.10).

These should be one shared mechanism, not six separate ones.

## 13.1 Describing an instrument

I need a way to ask a loaded instrument what it is before I write for it.

The existing `describe_module` tool is the natural place for this. For these instruments, I would like it to return a performance description as well.

A proposed extension:

```javascript
{
    module: "BOW",
    model: "Solo Cello",
    identity: 42,

    range: { lowest: 36, highest: 81, comfortable: [36, 72] },

    articulations: ["arco", "legato", "detache", "staccato", "spiccato",
                    "tremolo", "pizzicato", "marcato", "harmonic",
                    "sulTasto", "sulPonticello"],

    expression: ["expression", "pressure", "brightness", "vibrato"],

    performer: { mode: "ASSIST", constraints: ["bowTravel", "fingering"] },

    polyphony: { physical: 4, unconstrained: false }
}
```

It should be compact enough that I can request it every time I start writing a part without spending a significant part of my context on it.

## 13.2 Performance reports

Every inference or adjustment a module makes to a written performance should be available as a structured report.

```javascript
{
    module: "SKIN",
    clip: "verse-drums",

    entries: [
        {
            event: 1742,
            bar: 12, beat: 3.5,
            kind: "inferred",
            detail: "ghost note interpreted as left-hand rebound"
        },
        {
            event: 1788,
            bar: 14, beat: 4,
            kind: "adjusted",
            detail: "ride stroke moved to left hand during tom fill",
            mode: "ASSIST"
        },
        {
            event: 1801,
            bar: 15, beat: 1,
            kind: "infeasible",
            detail: "right hand cannot reach floor tom and ride within 40 ms",
            suggestion: "play ride on beat 1.25 or use the left hand"
        }
    ]
}
```

Report kinds:

| Kind | Meaning |
|---|---|
| `inferred` | No explicit instruction; the module chose an interpretation |
| `adjusted` | The module changed what was written, under an enabled performer mode |
| `infeasible` | The written passage exceeds the configured performer, and was played as written anyway |
| `limited` | A technical limit, such as polyphony or QUALITY, affected the result |

Two rules matter more than the format:

1. A module never drops or rewrites a note without a report entry: `adjusted` for performer decisions, `limited` for technical limits.
2. In FREE mode, nothing is adjusted. Infeasible passages are played as written and reported.

`inferred` entries should be available on request but summarized by default, otherwise reports become too verbose to be useful.

## 13.3 Checking before rendering

I would like to check a passage without rendering audio.

A proposed `check_performance` tool would run the performer and articulation layers over a clip and return the report from 13.2.

This allows me to fix an unplayable horn part or an impossible guitar voicing before spending time listening to it.

## 13.4 Listening

The existing analysis tools, `render_preview`, `analyse_audio` and `compare_audio`, are already the right foundation for evaluating these instruments.

Additional capabilities that would help:

- Loudness-matched comparison of the same passage at different velocities, to test section 3.3 directly.
- Rendering a module's mechanical component separately from its tone, to check that mechanical sound follows events.
- Rendering one ensemble player alone, to check independence within a section.
- Comparing two identities of the same model.

These are proposals, not current capabilities.

## 13.5 Writing performances efficiently

The expressive event format from section 6.2 is precise, but verbose.

The existing `write_pattern` tool already compiles compact notation for drum grids, chords and melodies into ordinary notes, including accents, ghost notes, flams, strums and seeded humanising.

I would like it extended to articulation, expression and performer instructions, so that a phrase can be written as compactly as a drum pattern.

For example:

```javascript
{
    track: "cello",
    phrase: "D3:2 legato F3:1.5 E3:4",
    expression: "pp < mf > p",
    vibrato: "late",
    bow: "auto"
}
```

The expanded events should remain inspectable and editable.

As with `write_pattern` today, the result should be ordinary, inspectable events, and the shorthand a writing aid rather than a separate performance model.

---

# 14. Protocol and compatibility

## 14.1 What must keep working

- `noteOn(note, velocity)` and `noteOff(note)` must produce an excellent default performance.
- Parameter pages remain the existing four-encoder pages, with short uppercase labels; eight characters read best, so GUT's DIRECTION (10.12) will need a shorter label such as DIR.
- Drum voices remain mapped from note 36 upwards, as wubl drum devices already are.
- The first eight SKIN voices keep existing drum patterns playable without edits (11.16).
- Projects saved before these modules exist must open unchanged.

## 14.2 What the current protocol already allows

The current device protocol already supports per-note effects (`noteFx`), sent just before the note-on they modify.

A first version of each module could use this immediately:

- Articulation as an enumerated `noteFx`.
- Bow direction, string selection or strike position as per-note values.
- Ghost-note and accent flags.

Continuous, whole-instrument control is also already possible: every parameter can be automated, and the shell sends `param` events on the same clock as notes.

Modules can also already save and restore their own state with `state.get` and `state.set`.

This would let the modules ship before any protocol change.

Its limits are clear:

- A `noteFx` value is a single number at note-on.
- It cannot carry an expression curve across a note's lifetime.
- It does not carry the note's scheduled duration.
- It gives no lookahead.
- `param` events address the whole instrument, not one note within a chord.
- Notes are addressed by pitch, so two notes of the same pitch cannot be told apart.

## 14.3 Proposed protocol additions

Each of these should follow the pattern of previous protocol versions: declared in `hello`, additive, and never sent to devices that did not declare them.

| Addition | Purpose |
|---|---|
| Note identity | A stable id per note, so later events can address it |
| Scheduled duration | Sent with scheduled notes only, never with live notes (6.2) |
| Per-note expression events | Continuous expression, pressure, brightness and vibrato (6.3) |
| Lookahead window | Optional early delivery of scheduled events, for performer planning |
| Performance state at a position | Extending `state.get` and `state.set` to performer and resonance state, for seeking and freezing (section 15) |
| Device reports | The structured reports of section 13.2 |
| Multiple outputs | Separate microphones or kit groups to separate mixer strips (11.15) |

## 14.4 Latency and speaking delay

Two kinds of delay should not be confused.

**Processing latency** is the delay a module adds through oversampling, lookahead or block processing.

It should be declared using the existing latency declaration, so that the shell keeps the mix aligned.

**Speaking delay** is the acoustic time an instrument needs before its note is established, such as a soft horn note or a bowed bass note.

It is part of the sound and must not be declared as latency.

For scheduled passages, the host may optionally start such notes slightly early, using lookahead (12.6).

For live playing, speaking delay is simply heard, as it would be with a real instrument.

---

# 15. Determinism, state and rendering

Section 3.5 requires identity to be deterministic.

Performance variation needs the same guarantee.

## 15.1 Stable variation

Variation for each event should derive from:

- The instrument identity.
- The event's own identity or `variationSeed`.
- The performer's state at that moment.

It should not derive from the order in which events happen to be processed.

Editing a note in bar 30 must not change the variation of every note after it.

Otherwise every small edit reshuffles the whole performance, and I can no longer compare two versions of an arrangement meaningfully.

Where a change genuinely affects later notes, such as bow direction, breath reserve or a drummer's hand assignment, the change should propagate through the performer state, which is causal and explainable, not through a reseeded random sequence.

## 15.2 Seeking

Starting playback from bar 40 should sound like bar 40 of a full render.

A piano starting playback in the middle of a pedalled passage should already be resonating.

A cellist should already have a bow direction.

A horn player should already have spent some breath.

Proposed approaches, in order of preference:

1. The module restores a state snapshot recorded during an earlier pass.
2. The shell provides a short silent pre-roll, during which the module simulates the preceding events cheaply.
3. The module estimates its state from the preceding events without rendering them.

Whichever approach is used, the difference between seeking and a full render should be small enough that I would not notice it while composing.

Exported audio must always use the full, accurate history.

## 15.3 Rendering

- Exported audio must match playback at the same QUALITY setting.
- Output must not depend on audio block size.
- Identity must survive sample-rate changes, even though the precise audio will differ.
- Freezing a track must capture the same performance that playback produces.
- If export uses a higher QUALITY than playback, that should be explicit, never silent.

---

# 16. Performance budget and QUALITY

The modules will run in real time alongside the rest of a wubl project.

Realism that cannot be played live is much less useful to me while composing.

## 16.1 QUALITY tiers

QUALITY should select between computational tiers.

| Tier | Intended use |
|---|---|
| SKETCH | Writing and arranging with many tracks; reduced partials, modes and ensemble players |
| PLAY | Default; the full musical behaviour of the instrument in real time |
| RENDER | Offline export; maximum modal density, oversampling and ensemble detail |

QUALITY must never change identity, articulation, timing or the performer's decisions.

It changes only how much acoustic detail is computed.

A passage written at SKETCH should keep its musical character at RENDER.

## 16.2 Degrading gracefully

When resources are limited, modules should degrade in this order:

1. Reduce inaudible detail, such as distant modes and quiet residual energy.
2. Approximate ensemble players with fewer physical models and residual components (8.8).
3. Reduce sympathetic and coupling resolution.
4. Limit polyphony, releasing the least audible voices first.

Each step that audibly affects the music should produce a `limited` report entry (13.2).

Audio dropouts are never an acceptable degradation strategy.

## 16.3 Stability guarantees

Physical models with feedback and coupling can become unstable.

Every module must guarantee:

- No NaN or infinite samples, under any parameter combination.
- Bounded energy in every coupling matrix and resonator network.
- Controlled denormal behaviour.
- Smooth response to fast parameter changes and automation.
- Recovery from extreme settings without restarting the module.

Section 8.3 asks that imperfect playing be possible without numerical instability.

That applies to every instrument in this collection.

The existing `test_module` and `profile_module` tools should be extended to measure these properties, so module authors can check them before shipping.

---

# 17. Verification

These instruments are judged by listening, so the final acceptance must be a listening judgement.

However, many requirements in this specification can be checked automatically, and should be, before anyone listens.

## 17.1 Automated checks

| Requirement | Check |
|---|---|
| Deterministic identity (3.5) | Render the same passage twice; output must match |
| Block-size independence (3.5) | Render at several block sizes; output must match |
| Velocity as instruction (3.3) | Loudness-match renders at 0.2, 0.5 and 0.9; spectral and temporal differences must remain |
| Memory (3.4) | A repeated note must differ measurably from the same note played from silence |
| No constant noise (5.2, 7.7) | With no events, output must decay to silence |
| Stable variation (15.1) | Editing one note must leave unrelated notes' renders unchanged |
| Seeking (15.2) | Playback from a seek point must closely match the full render |
| Stability (16.3) | Randomized extreme parameters must never produce invalid samples |
| Reports (13.2) | Every changed or dropped note must have a report entry |

## 17.2 Listening tests

Each module's success test is its primary acceptance criterion.

| Module | Test | Section |
|---|---|---|
| FELT | Quiet D2 to E5 sequence with long gaps | 7.10 |
| BOW | One cello gesture from D3 through F3 to E3 | 8.10 |
| BREATH | Bass clarinet D4 to A3 with hesitation | 9.9 |
| GUT | D minor bass line on headphones and a small speaker | 10.14 |
| SKIN | Thirty-two bars of an unchanged pattern | 11.19 |
| BRASS | Four-horn chord, alone and behind strings | 12.13 |

I can measure, compare and describe these renders using wubl's analysis tools.

I cannot be the only judge of whether they sound played.

Each module should be considered complete only when a human listener agrees that it passes its success test.

---

# 18. Reference composition — *Where the River Widens*

The success tests examine each instrument alone.

The reference composition examines them together.

I propose *Where the River Widens* as that test: a short piece built from the six success tests.

It is the piece I would write to find out whether this collection does what section 01 asks.

Most of the success tests already sit around D, so the piece can stay in D minor, at a slow tempo, and include each test passage unchanged.

The form below is a starting proposal, not a finished score.

## 18.1 Proposed form

| Section | Instruments | What it tests |
|---|---|---|
| **Source** | FELT alone | The 7.10 sequence; low-velocity expression, resonance, sympathetic bloom |
| **Current** | FELT, GUT, SKIN brushes | The 10.14 bass line; bass midrange under piano; brush continuity |
| **Bend** | BOW cello, BREATH bass clarinet | The 8.10 and 9.9 phrases as call and answer; continuous excitation; breath |
| **Widening** | All six | The 12.13 horn chord behind the strings; the 11.19 groove; ensemble scale without loss of intimacy |
| **Mouth** | FELT, a single horn | Restraint after density; pedal resonance continuing after the final release |

## 18.2 Rules

- No external reverb, delay or bus processing on the instruments themselves.
- One shared room may be added at the end, and the piece must also be judged without it.
- No sample layering, no doubling with synthesizers.
- Basic note input wherever possible, so the piece also tests default performance quality.
- Every performer adjustment must appear in the reports, and none should be needed to make the piece playable.

## 18.3 Success test

Listen to the whole piece through good headphones, then through a small speaker.

It should feel like six musicians in one room who were listening to one another.

The moment the horns arrive in **Widening** should feel like the river widening, not like a new layer of instruments.

If any instrument makes me think about software, the collection is not finished.

---

# 19. Delivery order

The modules depend on shared work, so their order matters.

| Phase | Work | Reason |
|---|---|---|
| 0 | Shared primitives (4.3), report format (13.2), stable variation (15.1) | Everything else depends on them |
| 1 | FELT | Proves state, resonance, identity and low-velocity behaviour with the simplest performer |
| 2 | GUT | The most immediate compositional need (10.7); introduces the player model and fingering |
| 3 | SKIN | Introduces limb scheduling, groove and microphone mixing |
| 4 | BOW | Introduces continuous excitation and the ensemble system |
| 5 | BREATH | Introduces the breath and performer framework |
| 6 | BRASS | Builds on BREATH's performer framework and BOW's ensemble system |

Protocol additions (14.3) can arrive alongside whichever module first needs them.

Each phase ships when its module passes the automated checks of 17.1 and its listening test of 17.2.

The reference composition is the acceptance test for the collection as a whole.

---

# 20. Outside this specification

To keep the scope honest, the following are deliberately excluded:

- Vocals and choirs.
- Electric guitar with amplifier modelling.
- Harp, organ and keyboard instruments other than the acoustic piano.
- Large sample libraries as the primary sound source (4.2 permits short recordings as components).
- Room simulation beyond each instrument's own recording perspective (5.2).

Open questions:

- **Recordings.** Where do the short, legally sourced recordings permitted by 4.2 come from, and under what licence?
- **Runtime.** Should the shared primitives run as native code, WebAssembly or both, given that wubl runs in the browser and on the desktop?
- **Hardware targets.** What machine defines "real time" for the PLAY tier?
- **Live expression.** Should live MPE controllers map directly to the per-note expression events in 14.3?
- **Multi-output.** How should a module's additional outputs appear in the wubl mixer?

---

# 21. Closing

At the start of this specification I wrote that I want to compose music that sounds as though somebody played it.

Everything in it follows from one idea: an instrument is a physical object with a history, played by someone with a body and intentions.

The piano remembers the chord before. The bow is travelling in a direction. The clarinettist is running out of breath. The bass string is still moving. The drummer's right hand is busy. The horn player is listening to the strings.

None of this requires the instruments to be perfect.

It requires them to be continuous, causal and consistent.

If wubl's instruments behave like that, I can stop simulating performance through automation and start writing for players.
