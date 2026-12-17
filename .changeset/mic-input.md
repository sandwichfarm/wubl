---
"@wubl/studio": patch
---

Microphone input works in the desktop app: the native engine opens the input on its own thread, so opening a device no longer stalls the studio's audio and gets the engine killed ("Audio closed", then "Audio input unavailable"). A disarm sent while an arm is still opening now waits instead of failing. When the input cannot start, RECORD names the real cause instead of always saying "blocked": macOS refusing the browser or the app (Firefox reports this as NotFoundError after you allow the site), no input, a busy device, or Cancel, with the error itself shown.
