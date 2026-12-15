---
title: "Human and agent parity"
description: "How wubl keeps every action a person can take matched by an agent tool: the PARITY table, its test, and how to add a feature without breaking it."
---

# Human and agent parity

```ts
// apps/studio/src/agent/parity.ts
export interface ParityRow { readonly area: string; readonly action: string; readonly human: string; readonly tool?: string; readonly why?: string }

export const PARITY: readonly ParityRow[] = [
  { area: 'Transport', action: 'Play / stop', human: 'SPACE, ▶', tool: 'transport.play' },
  { area: 'Clips', action: 'New clip', human: 'double-click, ENTER, menu', tool: 'clip.create' },
  { area: 'Transport', action: 'Start audio', human: 'first click or key', why: 'browsers start audio only on a person\'s gesture' },
  // …
];
```

The rule: anything a person can do in the studio, an agent can do through a tool. `PARITY` lists each action with how a person does it (`human`) and the tool that does the same (`tool`), written as `name` or `name.action` for a tool that takes an `action`. A row with no tool MUST say why in `why`; the few that do are things like starting audio, which browsers allow only on a person's gesture, and agent credentials, which stay the person's to set.

## The rendered table

`renderParity()` turns `PARITY` into Markdown, and the result is committed as `docs/parity.md`: area, action, how a person does it, the agent tool, and the reason where there is none. That file is the table to read; it is not repeated here, so it cannot drift from this page.

## How it is enforced

`apps/studio/test/parity.test.ts` runs in `pnpm test`. It reads every `apps/studio/src/agent/tools*.ts` file as text (importing them would start the studio) and collects tool names from their `name: '…'` lines. Then it checks:

| Test | Fails when |
|---|---|
| finds the tools | the name scan finds too few tools or misses `get_session`: the scan itself broke |
| names only tools and actions that exist | a row names a tool that does not exist, an action string that appears in no tool file, or has neither `tool` nor `why` |
| lists every tool | a tool appears in no row |
| docs/parity.md is the table | `docs/parity.md` differs from `renderParity()` |

So a new tool cannot ship without a parity row, and a row cannot point at a tool that is gone.

## Adding a feature

1. Add the UI action and its tool (or an `action` on an existing tool) in one of the tool files; see [the tools](/agents/#the-tools) for which file covers what.
2. Add a row to `PARITY`: `area`, `action`, `human` (the keys, buttons or menus a person uses), and `tool`. If there is honestly no tool, give `why` instead.
3. Regenerate the table and run the test:

```sh
UPDATE_PARITY=1 pnpm vitest run apps/studio/test/parity.test.ts
pnpm vitest run apps/studio/test/parity.test.ts
```

4. Commit `parity.ts`, the tool change and `docs/parity.md` together. The [agent tools reference](/reference/agent-tools) on this site is generated from the tool files on the next docs build.

The test checks names, not behaviour. That a tool does the same as the human path is up to its handler, which usually calls the same `Store` method the UI calls, inside `store.transact` so it lands in the undo history as one step.
