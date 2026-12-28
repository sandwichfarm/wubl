---
name: wubl-module
description: Use FIRST when asked to make, build, generate, port, check or publish an instrument or effect for wubl, the music workstation (a "wubl module"). Routes idea → sound design → build-wubl-device → wubl-check → wubl-deploy, or `wubl make` through a napplet CVM. Use instead of the napplet-make/design/build skills for anything that makes sound in wubl.
---

# Make a wubl module

A wubl module is an instrument or effect. A standalone [FLOW](https://flow.wubl.one/)
module is a restricted HTML document or a self-contained Wasm processor. Historical
Napplet modules use a separate compatibility binding.

**Say "module" to musicians, never "napplet"** (code and architecture docs may say napplet).

## Route

1. **Pick the path.**
   - For one editable file, use the [standalone effect](https://flow.wubl.one/guide/author.html#complete-gain-document) or Studio’s **BENCH › + FLOW**. Keep the whole document, including the title and single inert script. The same file works in `create_module` with `format: "flow"`.
   - Historical TypeScript DSP, in this repo: `wubl new <id> [--effect]`, then load **build-wubl-device** (skills/build-device) and follow it.
   - Generated from an idea: `wubl make "<idea>" [--effect] --cvm <cvm.json>` sends the idea, wrapped in the wubl device contract, to a napplet CVM, then fetches the verified file and runs conformance. Use `--print` first to show the framed idea. The account must already be funded; never fund or spend on the user's behalf.
2. **Design the sound before code**: role (instrument receives notes; effect receives `ctx.input`), the four most important controls (page 1 → encoders Q W E R, blue green white orange), voices for drums, note FX, sidechain. Keep param names ≤ 8 chars, uppercase.
3. **Check** using **wubl-check**. Use `wubl check --flow <file>` for standalone artifacts or `wubl check <id>` for a historical project.
4. **Publish** with **wubl-deploy**: always `--dry-run` first, and only publish when the user asks.

## What a module can use

For standalone HTML use `window.flow.define` and the `wubl.audio/1` profile.
Use the caller’s borrowed output during `process` and apply events at their
absolute frames. The restricted runner has no DOM, imports or global SDK.
Never turn an imported script into a trusted application build.

### Historical Napplet projects

Use `runDevice` from `@wubl/device` to connect a historical module. The injected Web
binding supplies FLOW, so module authors can use the existing workspace
packages. A generator with a fixed scaffold can use local TypeScript types
for `window.napplet.flow` as described by `wubl make "<idea>" --print`.

The studio grants only `flow`. Its Web binding uses [Web payload and buffer transfer draft #166](https://github.com/napplet/naps/pull/166).
The module SDK also describes domains a standalone host can expose.

| NAP | for | revision |
|---|---|---|
| NAP-FLOW | control signals and clocked render pulls | [NAP-FLOW at 6a8139cd](https://github.com/napplet/naps/blob/6a8139cd79629c8c0c44ac62d8e10f3d4ffd9de8/naps/NAP-FLOW.md) (draft) |
| NAP-THEME | following host colours | napplet/naps@005a70f (merged) |
| NAP-RESOURCE | remote samples (reserved) | napplet/naps#80@ae5b9c6 (draft) |

No relays, signing, storage, outbox, network, workers or AudioContext. If a
feature seems to need one, it is a spec gap: stop and ask.

## Upstream skills

- **napplet-icon**: use as is, for the module's icon.
- **napplet-ui**: do not apply. Module surfaces are fixed-size instrument panels (`surface: { w, h }`), not responsive applets.
- **napplet-sdk / -interop / -design / -make / -build / -test / -port***: superseded here. They describe social, OUTBOX-first napplets.

`wubl skills add` installs this set (wubl's skills + napplet-icon).
