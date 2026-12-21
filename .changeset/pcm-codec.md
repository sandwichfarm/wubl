---
"@wubl/protocol": patch
---

Use typed-array base64 conversion where available for devices negotiating 16-bit PCM. The wire format and older browser fallback stay the same.
