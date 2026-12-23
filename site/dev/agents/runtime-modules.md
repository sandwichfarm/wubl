---
title: "Modules written at runtime"
description: "How create_module and load_module turn an agent's JavaScript or HTML into a module: wrapping, quarantine, the played check, content addressing and storage."
---

# Modules written at runtime

```js
// the shape create_module expects (EXAMPLE_MODULE in apps/studio/src/agent/prompt.ts, abridged)
const { runDevice, Osc, Adsr, Svf, Smoother, VoiceAllocator, midiToHz } = wubl;

runDevice({
  name: 'SOFTSAW',
  role: 'instrument',
  params: [{ id: 'cutoff', name: 'CUTOFF', min: 80, max: 16000, default: 2200, curve: 'exp', unit: 'Hz' } /* … */],
  pages: [{ name: 'MAIN', params: ['cutoff', 'res', 'release', 'level'] }],
  create({ sampleRate }) {
    // …
    return { noteOn(note, vel) {}, noteOff(note) {}, panic() {}, param(id, value) {}, render(out, offset, frames) {} };
  },
});
```

An agent can add modules while the studio runs, with no repository and no build step. [`create_module`](/reference/agent-tools#create-module) takes plain JavaScript; [`load_module`](/reference/agent-tools#load-module) takes a complete single-file module HTML or a published address. Either way the module is checked in quarantine before it touches a track, and the reason comes back to the agent if it is refused.

## create_module

Input: `name` (≤ 24 characters), `code` (≤ 400000 characters), optional `track`.

1. `moduleHtml(name, code)` (`apps/studio/src/modules.ts`) wraps the code into one HTML file: a script element with the device SDK as the global `wubl` (`DEVICE_RUNTIME`, built from `packages/device/src/global.ts` by `scripts/build-devices.mjs`), then a script element with the code. The code must be plain JavaScript (no imports, no TypeScript) and must call `wubl.runDevice(definition)` exactly once.
2. `Store.loadBytes` runs the checks below on that HTML and, if it passes, stores and places it.

The tool's description carries the whole authoring guide (`MODULE_GUIDE` in `prompt.ts`: the definition shape, the SDK classes, the rules and a complete example), so any connected agent gets it with the tool list. The long form for authors working in the repository is [@wubl/device](/sdk/) and `skills/build-device/SKILL.md`.

## load_module

Input: either `html` (a complete single-file module, ≤ 8 MiB) with an optional `title`, or `address` (`naddr1…` or `nevent1…`), and an optional `track`.

- With `html`, it takes the same path as `create_module` from step 2: the quarantine and the played pass.
- With `address`, it calls `Store.loadAddress`, the same path as LOAD in the studio: resolve and verify the napplet (`resolveDevice`), then the quarantine without the played pass.
- A `sha256:…` value is refused with a pointer to [`add_module`](/reference/agent-tools#add-module): that module is already in the studio.

## Quarantine

`Studio.probeSource` (`apps/studio/src/audio/studio.ts`) mounts the module in a hidden frame on no track, never routed to the mixer, and always closes it afterwards. The steps and limits are the same as for LOAD ([Lifecycle](/protocol/lifecycle#quarantine-for-modules-loaded-from-outside)):

| Step | Limit | Refused with |
|---|---|---|
| mount and a valid `hello` | 8000 ms | `no handshake in 8 s`, or the `checkHello` reason |
| a common encoding | — | `no common encoding` |
| `ready`, then one `block` for a silent render | 1500 ms | `bad test render` |
| no extra `block` or `fault` | 60 ms grace | `bad test render` |

### The played pass

Modules that arrive as bytes (`create_module`, `load_module` with `html`) are then played: four more renders of 512 frames, each answered within 1500 ms.

- An instrument gets a note-on (note 60, velocity 0.8) at the start of the first played block.
- An effect gets a 220 Hz sine at amplitude 0.5 as `input`.

Refusals: `no block for a played render (t0 <n>)`, `output is not finite (NaN or Infinity) when played`, and `output too loud when played (peak <p>, must stay under 4)`. On success the result includes `peak`, the loudest sample. A peak of 0 means the module made no sound, which the guide tells the agent to fix.

The quarantine is not the full conformance suite: it does not check sample-exact onsets, determinism, panic or the render budget. A module written at runtime that misbehaves after placement is stopped like any other (see [Lifecycle](/protocol/lifecycle#what-the-shell-does-with-bad-input)). To hold a module to the full suite, build it in the repository and run `wubl check`.

## The result

On a refusal, the tool returns `{ ok: false, reason, verdict, fix }`. `verdict` is "a wubl module, but it failed the check" when a valid `hello` came back, else "not a wubl module". Nothing is stored and no track changes. (`load_module` by address returns `{ ok: false, reason, verdict }` with the LOAD wording.)

On success, `Store.loadBytes`:

1. hashes the HTML with SHA-256 and names the module `sha256:<hex>` (content addressed);
2. stores the bytes in IndexedDB `wubl-modules` (object store `bytes`) in this browser or app profile, kept apart from the projects database;
3. remembers it in the module list (shown with ✦, `source: 'written'` in [`list_modules`](/reference/agent-tools#list-modules));
4. places it on `track` (or the selected track) by the role its `hello` declared;
5. returns `{ ok: true, module, title, role, track, peak, params }` (the `installed` helper in `tools.ts`), with `module` the `sha256:` name, `track` counted from 1, `peak` rounded to three decimals, and `params` the declared ids, names and ranges, so the agent can go on with `set_param` and `write_clip`. When the peak is 0 a `note` says the module made no sound.

## Projects that use them

The project refers to the module by its `sha256:` kind. On load, `Studio.mountDevice` reads the bytes from `wubl-modules`. On another machine, or another profile, the same project shows the module as stopped with `module bytes are not on this machine` until the same bytes are loaded there, for example by passing the same HTML to `load_module`.

## Helping with an upgrade

Use [`get_session`](/reference/agent-tools#get-session) or [`describe_module`](/reference/agent-tools#describe-module) for the running instance. When the guest compatibility adapter identifies itself in the live handshake, these tools include `transport: "legacy"` and an `upgrade` hint. A module name, cached handshake or missing hint cannot establish how the instance connects. The marker is advisory and grants no permissions.

1. Offer to help and obtain explicit consent before changing anything.
2. Check [`get_module_source`](/reference/agent-tools#get-module-source) for editable Workbench code. Use a separate fork or ask for source if the original is only available as a built file. Keep signed publications and original bytes intact.
3. Rebuild with the current `wubl.runDevice` or the [direct Web binding](/protocol/#implementing-a-device-without-the-sdk).
4. For a built file, run `wubl-conformance path/to/device.html --json` with the matching toolchain. Check that the report passes and that `module.transport` is `"flow"`. In a checkout, use `node packages/conformance/bin/wubl-conformance.mjs` in place of `wubl-conformance`. The two agent tools above only flag legacy instances. A missing marker leaves the binding unconfirmed.
5. Compare the sound, controls and saved state in a separate instance before replacing the module in an arrangement.

## Safety

- The module sandbox permits only NAP-FLOW. It has no same-origin access, signer, network or storage.
- `create_module` and `load_module` are `consequential` in `tools.ts`. Only the WebMCP adapter passes that on (as `consequentialHint`); the built-in agent and the desktop MCP endpoint run them without a prompt of their own. See [Driving the studio](/agents/).
- Surface state (`state` with `id: 'surface'`) is accepted only from bundled modules, so a runtime module cannot write opaque data into the project.
