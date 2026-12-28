---
name: wubl-check
description: Verify a standalone FLOW file or historical Napplet module in headless Chromium and interpret conformance failures.
---

# Check a wubl module

```sh
wubl check <id|dir|file.html>        # build, then both passes
wubl check acid --json               # machine-readable
wubl check acid --no-upstream        # wubl protocol only
```

Runs headless only. Never open a visible browser.

## Standalone FLOW

Run `wubl check --flow trim.html --json` or `wubl check --flow processor.wasm --json`.
Check the original file, its `artifact.sha256`, the top-level `protocol: "flow"`
and every required check. The checker uses the actual isolated runtime. A
mismatched binding is an error. Preserve the file and fix the source instead
of trying a different binding. The outside-wubl notice and upstream Napplet
checks apply only to historical projects.

## Historical pass 1 checks the device protocol over NAP-FLOW

The `checkDevice` suite in `@wubl/device/conformance` runs against the **built
file** using a fresh frame per check. It checks for a valid hello within
5 seconds, a `ready` signal after `configure` and one matching `block` result
per `render` pull. Audio checks cover sample-exact note-on, silence before
notes, panic, finite and bounded output, determinism, note FX, sidechain and
the render budget.

The guest adapter lets older modules run on the same FLOW transport. A
passing check alone does not establish that the module uses FLOW directly.
For a new module built with `runDevice`, look for `module.transport` set to
`"flow"` in the JSON report. The guest adapter stamps `"legacy"` for
older builds. Missing or unfamiliar values leave the client type unknown.
This field is advisory. Ask before rebuilding, use editable source and
preserve the original artifact.

| Failure | Usual cause |
|---|---|
| no hello | the module awaits something before `runDevice`, or throws at boot |
| first sound at N, wanted 137 | oscillator starts at phase 0 (saw/square output 0): start at 0.25 |
| output without a note | DC offset, noise, or a sidechain passed straight through |
| two fresh instances differ | `Math.random`, time, or state shared between instances |
| render budget | too many voices or per-sample allocation; budget is per 512-frame block |

Warning only: **"outside wubl it shows the wubl module notice"**. A module that
doesn't use `@wubl/device`/`@wubl/sdk` should still say what it is outside wubl.

## Historical pass 2 runs upstream napplet conformance

`@napplet/conformance-cli`: sandbox without same-origin, boots after the
injected `window.napplet`, no forbidden globals, well-formed envelopes, only
the hello port, no navigation. Manifest checks are skipped until a manifest
exists. They run when deploying.

In vitest, `checkDevice(definition)` stays the fast inner loop. `wubl check` is the gate.
