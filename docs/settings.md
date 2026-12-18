# Settings

Every preference that belongs to the musician, not the song, is **declared once** and read by every surface: the
SETTINGS window (⚙ in the header, ⌘, anywhere), the controls that already live in context, the agent's `settings` tool
(built-in agent, WebMCP and the desktop MCP endpoint alike), FIND, and settings export/import. It follows the same
idea as DESIGN.md rule 3: a module declares its parameters and the shell draws them.

Code: `apps/studio/src/settings/`. Tests: `apps/studio/test/settings.test.ts` (unit and guard),
`tests/e2e/settings.mjs` (headless, end to end).

## How it fits together

```mermaid
flowchart LR
  subgraph declare["1 · Features declare (pure data)"]
    A[sections/audio.ts]:::d
    K[sections/keys.ts]:::d
    L[sections/layout.ts]:::d
    G[sections/agent.ts]:::d
    C[sections/connect.ts]:::d
    S[sections/sound.ts]:::d
  end
  R[(SettingsRegistry<br/>registry.ts)]
  ST[Settings store<br/>store.ts]
  KV[(localStorage<br/>today's wubl.* keys)]
  B[bind.ts<br/>live values in the studio]
  W[live.svelte.ts<br/>rev + watchBound]
  declare --> R --> ST
  ST <-->|slots: raw · flag · json · field| KV
  B -->|read / write / options / run| ST
  ST --> W
  W --> UI[SETTINGS window<br/>ui/Settings.svelte]
  W --> CTX[controls in context<br/>data-setting=…]
  ST --> T[agent tool `settings`<br/>agent/tools-settings.ts]
  T --> CH[built-in agent]
  T --> WM[WebMCP]
  T --> MCP[desktop MCP]
  ST --> F[FIND · export / import]
  classDef d fill:#16161B,stroke:#2A2A32,color:#EDEDF0
```

- **Declaration** (`types.ts`): kind (`toggle`, `choice`, `number`, `text`, `device`, `amounts`, `link`, `action`),
  default, range, label, help, where it also lives (`context`), keywords, its storage slot, and **agent access**.
- **Registry** (`registry.ts`): checks every declaration at startup (ids, words, a default its own kind accepts) and
  validates values.
- **Store** (`store.ts`, plain TypeScript): `get`, `set(id, value, actor)`, `reset`, `revert`, `export`, `import`,
  `agentView`, `subscribe`. A setting is either kept by the store or **bound** to a value the studio already holds
  (the metronome, the agent's mode). Then reads go to the studio, writes go through the studio's own setter, and the
  slot keeps a copy so it survives a reload.
- **Slots** (`storage.ts`) read and write the keys and shapes people already have (`wubl.agentMode`,
  `wubl.agent.team`'s fields, `wubl.sound`'s fields, '1'/'0' flags), so nobody loses a preference. New settings go to
  fields of one `wubl.settings` object.
- **Live bridge** (`live.svelte.ts`): ticks the window when a kept value changes, and writes a bound value back to
  its slot when a contextual control changes it.

## Agent access

```mermaid
flowchart TD
  call["settings · set {id, value}<br/>(actor: agent)"] --> mode{SUGGEST mode?}
  mode -- yes --> r0[refused: SUGGEST changes nothing]
  mode -- no --> acc{declared access}
  acc -- hidden / unknown --> r1["'there is no setting …'<br/>(hidden ones don't exist for agents)"]
  acc -- read --> r2["'… is the musician's to set<br/>(SETTINGS › Section › Label, or the …)'"]
  acc -- write --> v{valid for its kind?}
  v -- no --> r3[refused with what would fit]
  v -- yes --> ok[applied through the studio's setter<br/>kept · flashed · REVERT in SETTINGS]
```

Undeclared access means **hidden**. Writable today: count-in, metronome, audio horizon, keyboard octave and velocity.
Readable: the agent's mode, budget and team, WebMCP and the MCP endpoint, output, record input and monitoring. Hidden: the
sound policy (`sound/policy.ts`: nothing there may be changed by an agent), key vault and connections.

## Adding a setting

1. Declare it in the feature's section under `settings/sections/` (or add a section and list it in
   `sections/index.ts`):

   ```ts
   count_in: choice({
     label: 'Count-in', help: 'bars the metronome clicks before a take that starts with the song',
     options: [0, 1, 2, 4], labels: { 0: 'OFF', 1: '1 BAR', 2: '2 BARS', 4: '4 BARS' }, default: 1,
     agent: 'write', context: 'RECORD view',
   }),
   ```

2. If the studio already holds the value, bind it in `settings/bind.ts`
   (`settings.bind('audio.count_in', { read, write })`); otherwise read it with `settings.get(id)` where it is used.
3. Mark the control in context with `data-setting="<id>"`: right-click then offers it in SETTINGS.
4. If agents may write it, extend the access guard in `settings.test.ts`. The musician approves that line.

The window, the agent tool, FIND and export need no changes.
