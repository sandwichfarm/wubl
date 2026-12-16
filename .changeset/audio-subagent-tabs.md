---
"@wubl/studio": patch
---

Audio models delegated to make sound now get a sound commission instead of a text request (no more 400 from openai/gpt-audio). OpenRouter models picked after start-up are looked up, so their SOUND role can be ticked; OpenRouter errors show the provider's own reason. Tabs that don't fit a pane (views, module pages) go into a ▾ menu instead of off the edge, and the sidebar can be dragged wider.
