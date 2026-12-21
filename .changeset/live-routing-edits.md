---
"@wubl/studio": patch
"@wubl/engine": patch
"@wubl/host": patch
---

Keep in-flight audio tied to the processor that received the request when moving tracks. Whole tracks finish their pending effects and delay compensation before switching mixer positions. Removing a processor cancels its own requests and releases dependent sidechains and bus inputs.

Cancel queued startup renders when playback restarts between mixer clock updates, including clip and scene launches.

The optional sink worker now handles dry/wet and mid/side inserts that have no processing delay. The worker and Studio share the same mixing code.
