---
title: "Modules written at runtime"
description: "Write one FLOW document, test it in Studio and compare a local fork with a historical module."
---

# Modules written at runtime

Use **BENCH › + FLOW** to paste or edit a single [FLOW](https://flow.wubl.one/) HTML document. It runs locally without a compiler. **AUDITION** renders a short preview off the mixer. **SAVE HTML** downloads the document. **ADD TO TRACK** checks it in quarantine, then places it on the selected track.

## create_module

Give [`create_module`](/reference/agent-tools#create-module) a `name` up to 24 characters, `format: "flow"`, the complete file in `code` and an optional `track` counted from 1. This effect halves the incoming signal.

```html
<!doctype html>
<title>Half</title>
<script type="application/flow">
window.flow.define({
  profile: 'wubl.audio/1', type: 'hello', protocol: '0.6.0',
  transport: 'flow', encodings: ['f32'],
  name: 'Half', role: 'effect', params: [], pages: []
}, {
  signal(event) {
    if (event.type === 'configure') flow.signal({ type: 'ready' })
  },
  process({ input, output, meta, count }) {
    const out = new Float32Array(output.buffer)
    const source = new Float32Array(input.buffer)
    for (let i = 0; i < 2 * count; i++) {
      out[i] = meta.hasInput ? source[i] * 0.5 : 0
    }
  }
})
</script>
```

The document can also have a `<template>` between the title and script for controls. Studio supplies encoders from `params` and `pages`. To process automation, handle `meta.events` in order when the absolute event time `t` reaches `start + frame`. Each stereo frame has two consecutive Float32 samples, left then right.

Use the same `format` and `code` with `test_module`, `profile_module` or `analyse_module` to check a draft before installation. `compare_modules` takes the installed module as A and the draft as B. Pass `attach: ["audio"]` to hear both at matched loudness. The tool description includes the complete SINE instrument from the Workbench editor.

### Historical JavaScript

Older clients omit `format` or pass `"javascript"` to create a Workbench module with the global `wubl` SDK. Supply plain JavaScript up to 400,000 characters, with one call to `wubl.runDevice(definition)`. Studio keeps that source separately from the generated HTML wrapper. Existing songs retain their original bytes and binding.

## load_module

Give [`load_module`](/reference/agent-tools#load-module) exactly one of these inputs and optionally a `track`.

- `html` contains a complete restricted FLOW document. The document limit is 1 MiB. An optional `title` can accompany it.
- `address` identifies a published module. Studio verifies the signed event, its binding and the artifact before quarantine. Supplying a different guest greeting cannot change the binding.

For a local module ID, use [`add_module`](/reference/agent-tools#add-module).

## Quarantine

Studio mounts an isolated instance with the same admission checks used on a track. It closes the instance after the test. The processor has no access to the studio DOM, signer, network or storage. Copying an application module into a draft gives it no application privileges.

| Check | Limit |
|---|---|
| Mount and receive a valid device description | 8 seconds |
| Choose a common encoding, configure, receive ready and render one silent block | 1.5 seconds for ready and the block |
| Check for an extra reply or a fault | 60 milliseconds |
| Play a new local instrument or effect | Four blocks of 512 frames, 1.5 seconds each |

The played check sends an instrument a held note at MIDI 60 with velocity 0.8. An effect receives a 220 Hz sine at amplitude 0.5. Every sample must be finite and the peak may reach 4. A peak of zero means the module was silent. Run [`test_module`](/reference/agent-tools#test-module) for further checks such as determinism and block-size independence.

## The result

Invalid tool inputs and malformed drafts return an error. When admission fails, Studio reports the reason and leaves the track unchanged. On success the agent receives the module ID, title, role, track, peak and parameter specifications. An instrument replaces the one on that track. An effect joins the chain.

Studio hashes the exact HTML with SHA-256. Local FLOW documents use `flow:<hex>`, historical wrappers use `sha256:<hex>`. IndexedDB keeps the module bytes and available source in this browser profile. A saved `.wubl.zip` carries the installed module to another profile for offline use.

## Helping with an upgrade

[`get_session`](/reference/agent-tools#get-session) and [`describe_module`](/reference/agent-tools#describe-module) can flag a historical instance. Check `binding`, the hash and the signed event ID when present. A historical direct guest can already report `transport: "flow"`. Its transport is a diagnostic.

1. Ask whether the musician wants a local port. Call [`get_module_source`](/reference/agent-tools#get-module-source) on the track and chain to read the installed version. If editable source is unavailable, obtain it from the author. Signed originals stay read-only.
2. Keep the role, parameter IDs, ranges, defaults, note effects, sample and sidechain support. Give [`patch_module`](/reference/agent-tools#patch-module) the track, chain, `fork: true`, `format: "flow"` and the complete rewrite in `code`. The musician confirms the new local fork in Studio. Every track still plays the original.
3. Call `compare_modules` with the original track and chain, the returned ID in `module_b` and `attach: ["audio"]`. In **BENCH › SOURCE**, **A/B** plays the same order.
4. To offer a switch, call `patch_module` again with only `track`, `chain` and the new local ID in `adopt_fork`. Studio verifies the controls, exercises the new processor with the current settings and compares the two renders. Opaque saved processor state requires a separate migration.
5. The musician approves or declines the switch. Approval keeps the slot ID, parameter values, automation and MIDI mappings. Undo restores the original. Other slots and signed publications stay unchanged.

The same workflow is available in **BENCH › SOURCE** through **FORK AS FLOW**, **FORK** and **SWITCH THIS SLOT**.
