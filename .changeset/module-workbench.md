---
"@wubl/studio": minor
"@wubl/protocol": minor
"@wubl/device": minor
---

A module workbench: agents (and the BENCH pane) can read a written module's source, patch it into a new version that replaces the old one on every track, and test, profile and analyse any module in quarantine. The tests check silence, DC offset, clicks, aliasing, tuning, frequency response, MIX 0, stability at parameter extremes, level, CPU, determinism and block-size invariance. Devices report their render time per block (`block.ms`).
