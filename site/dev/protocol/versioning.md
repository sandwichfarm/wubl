---
title: "Versioning"
description: "How the device protocol is versioned, what the shell checks in hello, and what changed from 0.1 to 0.6."
---

# Versioning

```ts
// packages/protocol/src/index.ts
export const PROTOCOL_VERSION = '…'; // see the message reference for the current value

export function major(v: string): number {
  return Number.parseInt(v.split('.')[0] ?? '', 10);
}

// in checkHello:
if (!isStr(m.protocol) || major(m.protocol) !== major(PROTOCOL_VERSION)) return `protocol ${String(m.protocol)} unsupported`;
```

The current version is shown on the [message reference](/reference/messages).

## What is checked

- `hello.protocol` and `configure.protocol` are semver strings. Each side sends its own `PROTOCOL_VERSION`: the SDK puts it in `hello`, the studio puts it in `configure`.
- The shell accepts a `hello` only when its major version equals the shell's. Otherwise `checkHello` returns `protocol <v> unsupported` and the device is stopped with `bad hello: protocol <v> unsupported`.
- Nothing else is compared. The shell does not negotiate a version and does not gate features by minor version: it gates them by what the `hello` declares (`noteFx`, `sidechain`, `samples`, `reports`). The SDK does not read `configure.protocol`.

## Compatibility rules

Within a major version:

- A new minor version MUST be backward compatible: every message a device of an earlier minor sends stays valid, and the shell sends an older device nothing it did not ask for.
- New capabilities are opt-in through new optional `hello` fields. A device that does not declare one never receives the matching message fields or events.
- Both sides MUST ignore fields and message types they do not know. The JSON Schemas allow extra fields for this reason, and `createDeviceCore.handle` and `Studio.onDeviceMessage` skip unknown `type`s.

A change that breaks these rules needs a new major version, which current shells will refuse.

## Identifying the binding

The application protocol stays at `0.6.0` on [NAP-FLOW](/protocol/#transport). Direct clients should include `transport: 'flow'` in `hello`. For an older build, a compatibility adapter inside the guest translates its existing API calls to FLOW and adds `transport: 'legacy'` to its outgoing `hello`. The original bytes, hashes and publication stay intact. There is only one transport on the wire.

This optional field is advisory. Missing or unfamiliar values leave the client type unknown. No marker grants permissions. See [helping with an upgrade](/agents/runtime-modules#helping-with-an-upgrade).

## History

From the header comment of `packages/protocol/src/index.ts`.

| Version | Added | Device opts in with |
|---|---|---|
| 0.1 | the base protocol: the handshake (`hello` → `configure` → `ready`), one `block` per `render`, events at absolute frames; everything not listed under 0.2 or 0.3 | — |
| 0.2 | per-note effects: `hello.noteFx` and the `fx` render event, sent at the note-on's frame after `param` events and before the `on`. Parameter locks, handled by the shell with plain `param` events | `noteFx: NoteFxSpec[]` |
| 0.3 | sidechain input: `render.sidechain`, the same encoding and length as `block.pcm`, frame-aligned; absent means silence. Delivered to instruments | `sidechain: true` |
| 0.4 | samples: `sample.load` / `sample.drop` and the `zone` render event, sent before the note-on that plays one | `samples: true` |
| 0.5 | the `data` render event: module-defined data on the note clock, opaque to the protocol. It replaces the Torus-only `torus` kind | — (the shell sends it only to modules whose format it knows) |
| 0.6 | performance descriptions and reports (LI-001 §13): `hello.performance` describes range, articulations, expression, performer modes and polyphony; the device→shell `report` message carries what the device inferred, adjusted, played although infeasible, or was limited in, sent before the `block` of its render | `performance: PerformanceSpec`, `reports: true` |

Each minor is backward compatible with every earlier one: a device declares only what it knows, and receives (or may send) only what it declared. A 0.1 device declares no note FX, sidechain, samples or reports, and nothing changes for it.

The `capture` message serves modules that draw a surface; the header comment does not assign it to a version.

## Changing the protocol

The protocol's source of truth is `packages/protocol/src/index.ts`. The [message reference](/reference/messages), [types](/reference/types) and [JSON Schemas](/reference/schemas) are generated from it on every docs build, so a field added there appears in the docs in the same deploy. Add the new version to the header comment, bump `PROTOCOL_VERSION`, extend `checkHello` for any new `hello` field, and add conformance checks to `runChecks` in `packages/device/src/conformance.ts` for any new behaviour.
