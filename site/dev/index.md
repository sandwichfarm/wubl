---
layout: home
title: wubl for developers
description: Build a module that plays on wubl's clock. The device protocol over NAP-INC, JSON Schemas, the device SDK, the wubl CLI, conformance, publishing and the agent tools.
hero:
  name: wubl for developers
  text: Build a module that plays on wubl's clock.
  tagline: A module is a NIP-5D napplet. It renders PCM blocks a horizon ahead and answers the shell over a NAP-INC channel. This site specifies that protocol and documents the tools that check and publish modules.
  actions:
    - theme: brand
      text: Your first module →
      link: /start/first-module
    - theme: alt
      text: Protocol messages
      link: /reference/messages
features:
  - title: protocol/
    details: Handshake, configure, render, block, state and faults. Timing, encodings and versioning.
    link: /protocol/
  - title: reference/schemas
    details: JSON Schema for every message, generated from packages/protocol on every build.
    link: /reference/schemas
  - title: sdk/
    details: "@wubl/device: DeviceDefinition and runDevice, DSP building blocks and the conformance harness."
    link: /sdk/
  - title: tooling/
    details: "The wubl CLI: new, build, check, deploy and make, with conformance and publishing."
    link: /tooling/
  - title: agents/
    details: The studio's tool set over WebMCP and local MCP, and modules written at runtime.
    link: /agents/
  - title: reference/modules
    details: What every bundled module declares in its hello.
    link: /reference/modules
---

## Quickstart

```sh
pnpm install
pnpm wubl new wobble     # devices/wobble from the template
pnpm wubl check wobble   # protocol + napplet conformance, headless
pnpm dev                 # the studio at http://localhost:4317, with wobble in the browser
```

Every reference page on this site is generated from the code on each deploy. Making music rather than code? The [user guide](https://docs.wubl.one/guide/) is the place to start.
