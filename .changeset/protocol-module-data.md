---
"@wubl/protocol": minor
"@wubl/device": minor
"@wubl/engine": patch
"@wubl/studio": patch
---

Protocol 0.5: Torus is no longer defined in the protocol. Its performance types and validators (`TorusBody`, `TorusScene`, `TorusCommand`, `validTorusPattern`, …) move out of `@wubl/protocol` into the Torus module (`@wubl/device-torus/performance`). The Torus-only `torus` render event becomes a generic `{ kind: 'data', data }` event whose payload the module defines and validates, and the SDK's `DeviceProcessor.torus()` hook becomes `data(data: unknown)`. Saved projects are unchanged.
