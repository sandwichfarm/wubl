---
title: "Outside wubl"
description: "What happens outside Studio and when the historical Napplet SDK shows the module notice."
---

# Outside wubl

A restricted [FLOW document](/protocol/standalone) has an inert script. It stays inactive in a plain tab. Compiled Wasm needs a compatible host. Application-pinned HTML uses only `window.flow` and stays inactive when that API is absent. None of these paths requires an outside-wubl notice.

## Historical SDK

```ts
// packages/sdk/src/detect.ts
export type ShellKind = 'wubl' | 'nip5d' | 'standalone';

export function connectToDeviceFlow(opts: FlowConnectOptions): Connection;

export interface FlowConnectOptions {
  readonly module: NoticeModule;            // { name, role? }, named in the notice
  onFlow(handle: FlowHandle): void;         // once for each matching device flow
  readonly timeoutMs?: number;              // default 4000
  readonly notice?: boolean;                // default true
}

export interface Connection {
  readonly kind: Promise<ShellKind>;        // settles once
  close(): void;
}
```

Other NIP-5D shells can mount a module, and anyone can open its HTML in a browser tab. Playback needs a compatible host. When no matching flow arrives, a module built with `@wubl/device` shows a card that identifies the module and links to wubl. `runDevice` uses `connectToDeviceFlow` from `@wubl/sdk`. Set the delay with `RunOptions.shellTimeoutMs`.

## Detection

Studio's [historical guest adapter](/protocol/#historical-nap-flow) offers one local `wubl.device` handle inside the frame. `connectToDeviceFlow` compares the format, tick rate and capacity with `WUBL_FLOW`. The historical values remain 48,000 ticks per second and capacity 256. The private standalone FLOW session accepts one outstanding Work request for that adapter.

In another shell, `connectToDeviceFlow` closes handles for other formats or settings and keeps listening. The compatibility entry point `connectToWubl` delegates to this function when you supply `onFlow`.

| Situation | Decided | `kind` | Notice |
|---|---|---|---|
| no `window.napplet` (a plain tab) | at once | `standalone` | shown at once |
| `window.napplet` without `flow` | at once | `nip5d` | shown at once |
| a matching flow opens before the timeout | on open | `wubl` | hidden |
| FLOW present, no matching handle within `timeoutMs` | after 4000 ms by default | `nip5d` | shown until a matching flow opens |

A later match still removes the notice and calls `onFlow`. The `kind` promise keeps its first result. Call `connection.close()` to stop listening and remove the notice. This detection runs entirely in the frame and requires no network.

## The notice

`renderWublNotice(module, where)` (`packages/sdk/src/notice.ts`) returns the card's markup and styles; `showWublNotice` mounts it as `#wubl-module-notice`, a fixed, full-frame layer, and `hideWublNotice` removes it. It uses wubl's brand tokens (`BRAND` in `packages/sdk/src/brand.ts`) and a font stack that falls back to system fonts, and needs no network.

It shows:

- the wubl wordmark and the four encoder colours;
- **`<name>` is an instrument for wubl.** (or an effect, or a module when no role is given);
- for `standalone`: "It makes sound inside wubl, the music workstation. Load it there by its address.";
- for `nip5d`: "It makes sound inside wubl, the music workstation. This app can show it, but it can't play it.";
- an **Open wubl ↗** link to `https://wubl.one`, and **What is a wubl module?** linking to `docs/modules.md` in the wubl repository (`LINKS` in `brand.ts`).

## Conformance

`wubl check` mounts the built file without a runtime and looks for `#wubl-module-notice` after 150 ms. Its absence produces a warning. A module SHOULD show the notice through `runDevice`, `connectToWubl` or its own element with that ID.

## Discovery

Published modules carry the `["t","wubl"]` tag ([Publishing](/tooling/publishing#topics)), so a NIP-5D shell or client can filter wubl modules out of its own listings before ever mounting one. The notice is for the ones that get mounted anyway.
