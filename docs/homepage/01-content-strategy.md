# wubl.one homepage: content strategy

Status: **draft for approval** (step 1 of 3: content strategy → mockups → implementation).

## What the page is for

wubl.one is the front door. The page has three jobs and nothing else:

1. **Wow** the visitor in the first screen. It should look and sound like an instrument, not a SaaS landing page.
2. **Show the most important things wubl does**, in a few groups, with one clear idea per group. Completeness is not the goal: that belongs to the **Features** page (data first) and the **Tour** (visuals first), which come later.
3. **Send people on**: to the studio, the download, the docs, and later Features and Tour.

The studio moves from `/` to **`/app/`**. The homepage takes `/`.

## Who arrives, and what each one needs to see

| Visitor | Arrives with | Must leave knowing | Next step |
|---|---|---|---|
| **Curious musician** | a link, no DAW habits | it plays in the browser, now, free, no account | OPEN THE STUDIO |
| **Producer** (Live, OP-1, M8) | a workflow they love | clips on the bar, four encoders, a real timeline and mixer, desktop audio | DOWNLOAD / OPEN |
| **Module builder** | wants to make instruments | every instrument is a sandboxed module; SDK, CLI and conformance exist | DEV DOCS |
| **Agent-curious** | has heard "agent-native" | an agent can do nearly everything a person can, and you can undo its turn | GUIDE: agent |

## The primary message

> **wubl — music software you can reshape.**
> Launch clips on the bar, play four encoders, arrange a song, and build the instruments yourself. In your browser, on your desktop, and with an agent if you want one.

Alternatives for the headline, to pick from in review: *"An instrument that runs anywhere."* · *"Malleable music."* · *"Play it. Arrange it. Rebuild it."*

Rule for every line: it has to be true on `main` today, and numbers come from the source at build time (module count from `devices/*/package.json`, agent parity from `apps/studio/src/agent/parity.ts`, latest version from the release). Nothing is typed in by hand.

## Above the fold

- The **headline and one sentence**, set large in Space Grotesk.
- **Understated destinations**: mono, uppercase text links with an arrow, in the encoder colours, not big buttons:
  `OPEN THE STUDIO ↗` (`/app/`) · `DOWNLOAD` (detects macOS / Windows / Linux, links the latest release asset) · `DOCS` (docs.wubl.one) · `GITHUB`.
- A **SOUND** toggle (off by default; browsers only let audio start on a click). Once it's on, scrolling drives the music.
- **The illustration**: one closed, flat vector loop, a waveform wrapped into a ring and split into the four encoder colours (blue, green, white, orange). It breathes slowly, as if an LFO were playing it. It is the seed of every later visual: as you scroll, it unfolds into the first section and keeps transforming from section to section until it closes into a ring again at the foot.
- A thin **status bar** at the bottom edge, as in the studio (rule 6, "show the machine"): BAR · BEAT on the left, the current section as a SCENE name, and the version and module count on the right. The page shows its own clock.

## The scroll is a song

The whole page is one GSAP timeline scrubbed by scroll (ScrollTrigger), so scroll position *is* the song position. Each group is a **scene**. Scenes change on the bar, as a launch does in wubl, so the motion follows the product's own rule: things don't drift in, they *arrive and land on the beat*. That is where the motion comes from: it is what launching a clip looks like, and it isn't decoration.

Every transition is a fold: the last scene's shapes don't fade out. They are the raw material of the next scene, and they reshape into it.

## The groups

Seven scenes. Each has one claim, at most three features it explains on purpose, an illustration that *is* that idea, and a sound role. Everything else waits for Features and Tour.

### 1 · PLAY: "Launch it on the bar."
- **Clips and scenes.** Loops in slots; launching waits for the next bar so everything lands in time.
- **Four encoders, four colours.** Q W E R are always blue, green, white and orange. Hold a key and turn.
- **Keyboard first.** Every action has a key; the mouse works everywhere too.

*Visual:* the ring unrolls into a grid of hollow squares. Clips fly in from outside the frame and snap into slots on the downbeat, filling as they play, with a progress bar. Four encoder rings turn underneath, one per colour.
*Sound:* the drum stem launches on the next bar when the scene arrives.

### 2 · ARRANGE: "Jam it, then make it a song."
- **The timeline.** The clips you launched become regions in lanes: move them, trim them, loop them.
- **Record your launches.** With ● armed, a jam is written straight onto the timeline.
- **Tempo and automation.** Ramps, jumps, and drawn parameter curves; scenes can launch the next one.

*Visual:* the grid shears sideways into horizontal lanes; squares stretch into regions; a loop brace closes over a section; an automation line draws itself.
*Sound:* bass enters; the loop brace is audible (the section repeats while it's on screen).

### 3 · SOUND: "Every instrument is a module."
- **{N} instruments and effects included**, among them a wavetable synth (prism), a modelled piano, a 3D spatial synth (torus) and two dozen OP-1-style engines and effects.
- **Each module runs sealed off on its own.** If one crashes, the song keeps playing and the track says so.
- **Load more by address.** wubl checks a module before it plays and draws the same controls for every one.

*Visual:* regions fold into sealed tiles, a cube or hexagon for each module, that dock into a chain. Inside the prism tile, wavetable frames stack. Hovering a tile plays that module's note.
*Sound:* the keys/pad stem enters; tiles audition on hover.

### 4 · MIX: "Route it, mix it, export it."
- **Returns, sends and a master chain.** Share one reverb across tracks.
- **A mixer that shows the levels.**
- **Export the song, a scene, the loop or stems**, deterministically: the export sounds exactly like playback.

*Visual:* tiles become nodes, and signal lines route them through A/B returns into a master. Faders rise into place. The illustration converges, many lines into one.
*Sound:* the full mix; scrolling through the scene opens a send, so the reverb tail blooms and closes.

### 5 · ENGINE: "Same song, same bytes."
- **One sample clock.** Every note carries a sample time; nothing plays "when a message arrives".
- **It tells you when it's late.** Horizon, latency, underruns and module health are always on screen.
- **Browser or native.** The same studio runs on a native Rust audio engine on desktop.

*Visual:* the lines collapse into a single ruler of 512-frame blocks ticking past a playhead, with a horizon window running ahead of it. The status bar at the foot of the page lights up as this is explained.
*Sound:* the mix ducks to a metronome tick that sits exactly on the visual blocks.

### 6 · AGENT: "An agent can play it too."
- **{X} of {Y} actions have an agent tool**: the agent places modules, writes clips and mixes.
- **It listens.** The agent reads levels and analysis ("ears"), and you can undo everything it did in one turn.
- **Any agent.** The built-in one, a browser agent (WebMCP) or a local one over MCP on desktop.

*Visual:* tool-call lines (`clip.create`, `write_clip`, …) type themselves in mono, then each one becomes the shape it makes: notes appear in a roll, a fader moves. One "undo turn" folds it all back.
*Sound:* the phrase the agent "writes" plays; the undo plays it in reverse, briefly.

### 7 · BUILD: "Make your own instruments."
- **An SDK, a CLI and conformance**: `wubl` builds, checks and publishes a module.
- **Published packages** on JSR and npm.
- **Publish it, and anyone can load it** by address.

*Visual:* a few lines of a device definition fold, line by line, into a new tile that flies back up into the hero ring. The ring closes.
*Sound:* the new module's single note resolves the song.

### Foot: "Open it."
The ring is whole again, with every destination at rest: Studio, Download (three OS links + version), Docs (Guide, Dev), Features and Tour (see the open question), GitHub, and the licence (MIT). Requirements are stated plainly: desktop Chromium for the web studio (at least 1180 × 600), and the desktop app in preview and unsigned.

## Sound strategy

wubl is a sound engine, so the page plays music, and **every sound on it is rendered by wubl**:
- **Stems** of a short loop (e.g. 8 bars of the demo song *late tram home*: drums, bass, keys, texture), exported with wubl's own STEMS export and committed as small compressed files. That is literally "same song, same bytes".
- The page runs a tiny Web Audio scheduler. Scenes bring stems in and out **on the bar**, like launches in the studio. Scroll position moves a few parameters (filter, send) between scenes.
- **Off by default.** One SOUND toggle above the fold, which stays in the header. Hover tones on module tiles only play once sound is on.
- Honest note: headless checks prove that signal plays and stays in sync, not that it sounds good. You will have to listen.

## Visual rules (from DESIGN.md, adapted)

- Black ground `#0A0A0C`, saturated flat colour, **no gradients, no shadows**. "Fluid" comes from **motion and morphing**, not shading: one vector body that bends, unfolds and refolds.
- Everything is **SVG**: shapes, lines, type-as-paths where useful. Screenshots don't belong here; they are for Features and Tour.
- Colour carries meaning: Q W E R colours for the encoders, track colours for clips, health colours in the status bar.
- Space Grotesk for words, JetBrains Mono for every number, key and label.
- 60 fps or it doesn't ship; only transforms and SVG attributes are animated.
- `prefers-reduced-motion`: no scrubbed motion; each scene shows its settled state and cross-fades.
- Without JavaScript, all content and links are plain HTML, readable top to bottom.

## Voice

Short, concrete, second person, present tense. Name things as the studio does (clip, scene, timeline, encoder, module). The page never says "napplet", "NIP-5D", "NAP-INC", "kehto" or "kernl", and no hype words ("revolutionary", "powerful", "seamless"). Each claim comes with a mechanism ("launches wait for the bar"), not an adjective.

## Destinations

| Link | Target now | Later |
|---|---|---|
| OPEN THE STUDIO | `/app/` | — |
| DOWNLOAD | latest GitHub release asset for the visitor's OS | — |
| DOCS | `https://docs.wubl.one/` (+ guide/dev) | — |
| FEATURES | *(open question)* | `/features/` |
| TOUR | *(open question)* | `/tour/` |
| GITHUB | `https://github.com/sandwichfarm/wubl` | — |

## Moving the studio to `/app/`

- **Compose, don't move.** `apps/studio/dist` stays as it is, because the desktop app, about 40 e2e scripts and the benchmarks read it. A new `apps/web` package builds the homepage, and a compose step writes `dist-site/` with the homepage at `/` and a copy of the studio at `/app/`. The studio already builds with `base: './'`, so it is relocatable.
- **deploy.yml** uploads the composed directory, and its live check looks for the studio bundle at `$SITE_URL/app/`, plus the homepage at `/`.
- **ci.yml** gains a job that builds the composed site and checks it: root and `/app/` both serve, the studio boots from `/app/` headless, and the homepage has no dead internal links.
- **Old URLs:** the homepage forwards `/?starter` and any studio query or hash to `/app/` with the same query. `404.html` sends `/app` and unknown paths sensibly. Songs are stored per origin, so they stay where they are.
- **Links that point at the studio** move to `/app/`: the docs (`site/shared/config.ts`, guide pages, portal), `packages/sdk/src/brand.ts` (the "open in wubl" card, with a changeset), the README, and the too-small gate's text.

## Open questions for review

1. **Headline**: the draft above, or one of the alternatives?
2. **FEATURES and TOUR links** don't exist yet. Options: (a) show them as muted "SOON" labels, not links; (b) point them at the docs for now (the guide's tour page and the reference) and swap them later; (c) leave them out.
3. **Phones**: the studio needs at least 1180 × 600. On a small screen, should OPEN THE STUDIO stay a link (the studio's own too-small screen takes over), or change to "Open on a computer" with a copy-link?
4. **Sound source**: stems rendered from the demo song (recommended), or a new short loop written for the page?
5. **Seven scenes**: ENGINE is the most technical one. Keep it as its own scene, or fold it into MIX?
