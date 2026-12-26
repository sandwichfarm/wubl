# Content strategy for docs.wubl.one

This file is the brief for anyone, person or agent, who writes or edits the docs. Read it before you add a page.

## One domain, three sites

| Path | Site | Reader | Accent |
|---|---|---|---|
| `/` | portal (`site/portal`) | anyone; sends them to one of the two suites | both |
| `/guide/` | user guide (`site/guide`, VitePress) | musicians, and the agents that help them | orange `#FF6B1A` (R) |
| `/dev/` | developer docs (`site/dev`, VitePress) | module authors, integrators, and coding agents | blue `#3D7BFF` (Q) |

Both suites share one theme (`site/shared`): the wubl black ground, Space Grotesk and JetBrains Mono, no gradients and no shadows, and a status-bar footer. A suite is recognisable by its accent, its badge (GUIDE or DEV), and its density. The guide is roomy prose, and the developer docs set navigation and headings in mono and pack more onto a page.

## The guide (`/guide/`)

**Reader:** someone who wants to make music in wubl. They may never have used a DAW, or they may know Live well. Some are agents helping a musician, and they need the same facts in the same words.

**Tone:** second person, present tense and short sentences. Lead with what the reader is about to do. Name keys and on-screen labels exactly as the studio shows them (`SPACE`, `FILE → New project`, `LOAD`). Be friendly without being chatty: no exclamation marks and no "simply" or "just".

**Words** · An instrument or effect is a **module**. Keep implementation names including "napplet", "NIP-5D", "NAP-FLOW", "kehto" and "kernl" out of the guide. The check rejects these names. Use "studio" for the app, and "track", "clip", "scene", "region", "timeline" and "encoder" as the studio uses them.

**Shape (Diátaxis):**
- **Start:** a tutorial that takes the reader from nothing to a result, with numbered steps. Each tutorial says how long it takes and what the reader will have at the end.
- **Guides:** how-to pages, one task each, titled with a verb ("Arrange on the timeline").
- **Concepts:** explainers that answer "why does it work like this?", with no steps.
- **Reference:** generated from the studio's source (every key, every bundled module). Don't edit these pages by hand.

## The developer docs (`/dev/`)

**Reader:** someone building a module, a tool or an agent integration, or reading the protocol to implement it elsewhere. Many readers are coding agents, so every claim must be exact and checkable.

**Tone:** precise, neutral and dense. State contracts with MUST, SHOULD and MAY when they are normative. Show types, message shapes and commands before prose about them. Name the source file that defines each thing.

**Words** · "Module" is the product word and "device" is the code word (`@wubl/device`, `DeviceDefinition`, `runDevice`). Teach standalone FLOW with `window.flow.define` and the `wubl.audio/1` profile first. Reserve `@wubl/device/flow` for application-pinned builds. Label the historical NIP-5D Web projection, NAP-FLOW, `runDevice` template and `window.napplet.flow` examples explicitly.

**Shape:**
- **Start:** build, check and publish a first module.
- **Protocol:** overview, lifecycle, timing and the render horizon, encodings, versioning. Written by hand, and it links to the reference for exact fields.
- **SDK, CLI and tooling, agents, architecture:** written pages.
- **Reference:** generated at build time from `packages/protocol`, `packages/cli`, `apps/studio/src/agent/tools.ts` and `devices/*`: messages, events, JSON Schemas, CLI help and agent tools. Don't edit these pages by hand.

## Pictures

Show the screen the steps talk about. A how-to page gets a picture of the view or dialog it names, a tutorial gets one after each step that changes the screen, and a concept page gets a diagram when a picture says it faster than prose.

- **Screenshots** live in `guide/public/img` as WebP and come from `tests/e2e/docs-screenshots.mjs`, which drives the built studio headless, one section per page. Re-run a section when its screen changes (`pnpm build && node tests/e2e/docs-screenshots.mjs tour first`), and don't edit a shot by hand. Crop to the pane or dialog being discussed: a whole studio squeezed into the text column can't be read.
- **Diagrams** are hand-written SVG in the same folder, on the wubl black ground with the studio's colours and mono type, with no gradients or shadows.
- **Alt text** says what the picture shows, with the labels as the studio shows them, because agents reading the Markdown twin get only the alt text. The check fails an image with short alt text or a missing file.
- **Captions** are an italic line straight after the image, and are optional. Link a whole-studio shot to itself so readers can open it full size: `[![alt](/img/x.webp)](/img/x.webp)`.

## No drift

- **Reference pages are generated on every build** (`site/scripts/generate.mjs`) and never committed. A change to the protocol, the CLI, the agent tools, the keymap or a bundled module changes the docs in the same deploy.
- **Prose is checked against the source** (`site/scripts/check.mjs`, run in CI on every PR). Backticked agent tool names, protocol message types, `wubl` subcommands and bundled module names must exist in the code. The guide must not use implementation words. Every page needs a title, a description, one `<h1>`, a canonical URL, JSON-LD and a Markdown twin. VitePress fails the build on dead links.
- **Shared facts come from one place:** the protocol version, module count and key list are imported from source, never typed into prose.
- **Document `main` only.** Features on open branches get their pages in the PR that merges them.
- **Proposed designs are the exception.** A data design that is agreed before it is built (the [nostr section](dev/nostr/index.md)) is documented under its own sidebar group. Every page in it opens with a `Status: proposed design` warning and marks what ships today. `scripts/check-nostr.mjs` checks its examples mechanically, and runs as part of `pnpm check`.

## Agent-ready and SEO

- Every page has a Markdown twin at the same path with `.md` (served as `text/markdown`).
- `/llms.txt` indexes both suites. `/guide/llms.txt`, `/dev/llms.txt`, `/guide/llms-full.txt` and `/dev/llms-full.txt` hold each suite, as an index and in full.
- `/robots.txt` allows search and AI agents by name and points to `/sitemap.xml`, a sitemap index of the three sites.
- Each page has `<link rel="canonical">`, Open Graph tags and JSON-LD (`TechArticle` or `HowTo` and a `BreadcrumbList`, plus `WebSite` and `SoftwareApplication` on the homes). The HTML is semantic: landmarks, one `<h1>`, a heading order and real links.
- The page `description` in frontmatter is a full sentence of up to 160 characters that says what the reader will get.
