---
layout: home
title: wubl for developers
description: Build and verify a standalone FLOW instrument or effect, work on a historical SDK project and publish a signed module.
hero:
  name: wubl for developers
  text: Build a module that plays on wubl's clock.
  tagline: Studio schedules stereo audio in sample frames. Write one restricted HTML document or compile a WebAssembly processor. Historical Napplet projects keep their original binding.
  actions:
    - theme: brand
      text: Your first module →
      link: /start/first-module
    - theme: alt
      text: Standalone audio profile
      link: /protocol/standalone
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

In Studio, choose **BENCH › + FLOW** to edit and audition a complete instrument offline. To check a file from a repository checkout, use the [first module guide](/start/first-module) and the [FLOW audio profile](/protocol/standalone).

```sh
pnpm install --frozen-lockfile
pnpm build:flow
pnpm exec playwright install chromium
pnpm wubl check --flow tests/tooling/fixtures/gain.html --json
```

The [standalone FLOW site](https://flow.wubl.one/) documents the protocol shared by HTML and WebAssembly hosts. The [historical SDK](/sdk/) covers existing TypeScript modules.

Every reference page on this site is generated from the code on each deploy. Making music rather than code? The [user guide](https://docs.wubl.one/guide/) is the place to start.
