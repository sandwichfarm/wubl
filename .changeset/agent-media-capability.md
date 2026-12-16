---
"@wubl/studio": patch
---

The agent sends spectrogram images and rendered audio only to models that take them. A model that refuses media (a text-only Ollama model answers 400 "model does not support multimodal requests") no longer ends the turn: the same request goes once more with a short text note in place of each attachment, the AGENT panel says so, and that model is not sent that kind again this session. Claude still gets images and a note instead of audio; DeepSeek gets notes. A connection's new MEDIA setting (AUTO, TEXT, IMAGES, IMG+AUDIO) overrides the choice.
