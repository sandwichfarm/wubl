---
name: wubl-check
description: Use to verify a wubl module (instrument or effect) before it is loaded or published - runs `wubl check`, which builds the module and runs wubl's device-protocol conformance over NAP-INC plus upstream napplet-conformance, both in headless Chromium. Explains how to read and fix each failure.
---

# Check a wubl module

```sh
wubl check <id|dir|file.html>        # build, then both passes
wubl check acid --json               # machine-readable
wubl check acid --no-upstream        # wubl protocol only
```

Runs headless only. Never open a visible browser.

## Pass 1: wubl protocol over NAP-INC

The same suite as `checkDevice` in `@wubl/device/conformance`, run against the
**built file** through a real NAP-INC channel, one fresh frame per check:
hello within 5 s, a valid hello, `configure` answered by `ready`, exactly one
`block` per `render`, sample-exact note-on, silence before notes, panic, finite
and bounded output, determinism, note FX, sidechain, and the render budget.

| Failure | Usual cause |
|---|---|
| no hello | the module awaits something before `runDevice`, or throws at boot |
| first sound at N, wanted 137 | oscillator starts at phase 0 (saw/square output 0): start at 0.25 |
| output without a note | DC offset, noise, or a sidechain passed straight through |
| two fresh instances differ | `Math.random`, time, or state shared between instances |
| render budget | too many voices or per-sample allocation; budget is per 512-frame block |

Warning only: **"outside wubl it shows the wubl module notice"**. A module that
doesn't use `@wubl/device`/`@wubl/sdk` should still say what it is outside wubl.

## Pass 2: napplet conformance (upstream, unchanged)

`@napplet/conformance-cli`: sandbox without same-origin, boots after the
injected `window.napplet`, no forbidden globals, well-formed envelopes, only
the hello port, no navigation. Manifest checks are skipped until a manifest
exists. They run when deploying.

In vitest, `checkDevice(definition)` stays the fast inner loop. `wubl check` is the gate.
