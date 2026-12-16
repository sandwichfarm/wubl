---
"@wubl/protocol": minor
"@wubl/device": minor
"@wubl/studio": patch
---

Modules can declare factory presets in `hello.presets`. The field is optional and additive, so the protocol version does not change. The studio now lists them after INIT in PARAMS › PRESET, in BROWSER search, and in the agent `presets` tool. Before this, piano's twelve pianos, prism's patches and squash's LIGHT/MEDIUM/HEAVY lived only inside each module's own surface, so agents (and the PARAMS menu) saw nothing but INIT. Factory presets can't be overwritten. `checkHello` validates them: names must be upper case and unique, and every value must name a param and be in its range.
