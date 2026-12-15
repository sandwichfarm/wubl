---
title: "Outside wubl"
description: "How a module detects whether a wubl shell is running it, and the notice card it shows in another NIP-5D shell or a plain browser tab."
---

# Outside wubl

```ts
// packages/sdk/src/detect.ts
export type ShellKind = 'wubl' | 'nip5d' | 'standalone';

export function connectToWubl(opts: ConnectOptions): Connection;

export interface ConnectOptions {
  readonly module: NoticeModule;            // { name, role? }, named in the notice
  onChannel(handle: ChannelHandle): void;   // once per channel a shell opens
  readonly timeoutMs?: number;              // default 4000
  readonly notice?: boolean;                // default true
}

export interface Connection {
  readonly kind: Promise<ShellKind>;        // settles once
  close(): void;
}
```

A module is an ordinary NIP-5D napplet, so other NIP-5D shells may find and mount it, and anyone can open its HTML in a browser tab. None of them can play it. Instead of a blank frame, a module built with `@wubl/device` shows a card that says what it is and links to wubl. `runDevice` does this through `connectToWubl` from `@wubl/sdk`; the delay is `RunOptions.shellTimeoutMs`.

## Detection

A wubl shell opens a NAP-INC channel to every module it mounts. Nothing else does, so an opened channel is the positive signal.

| Situation | Decided | `kind` | Notice |
|---|---|---|---|
| no `window.napplet` (a plain tab) | at once | `standalone` | shown at once |
| `window.napplet` without `inc` | at once | `nip5d` | shown at once |
| NAP-INC present, a channel opens | on open | `wubl` | never shown, or removed |
| NAP-INC present, no channel within `timeoutMs` | after 4000 ms | `nip5d` | shown, removed if a channel opens later |

The module does nothing else outside wubl: it sends nothing, opens nothing, and the other shell keeps working as before.

## The notice

`renderWublNotice(module, where)` (`packages/sdk/src/notice.ts`) returns the card's markup and styles; `showWublNotice` mounts it as `#wubl-module-notice`, a fixed, full-frame layer, and `hideWublNotice` removes it. It uses wubl's brand tokens (`BRAND` in `packages/sdk/src/brand.ts`) and a font stack that falls back to system fonts, and needs no network.

It shows:

- the wubl wordmark and the four encoder colours;
- **`<name>` is an instrument for wubl.** (or an effect, or a module when no role is given);
- for `standalone`: "It makes sound inside wubl, the music workstation. Load it there by its address.";
- for `nip5d`: "It makes sound inside wubl, the music workstation. This app can show it, but it can't play it.";
- an **Open wubl ↗** link to `https://wubl.one`, and **What is a wubl module?** linking to `docs/modules.md` in the wubl repository (`LINKS` in `brand.ts`).

## Conformance

`wubl check` mounts the built file with no NAP-INC runtime and looks for `#wubl-module-notice` after 150 ms. If it is missing, the check "outside wubl it shows the wubl module notice" fails as a **warning**: the module still passes. A module SHOULD show the notice; one written without `@wubl/device` gets it by calling `connectToWubl` from `@wubl/sdk`, or by rendering its own element with that id.

## Discovery

Published modules carry the `["t","wubl"]` tag ([Publishing](/tooling/publishing#topics)), so a NIP-5D shell or client can filter wubl modules out of its own listings before ever mounting one. The notice is for the ones that get mounted anyway.
