# gut

**GUT**: plucked strings, bass and acoustic guitar (LI-001 phase 2, #88).

This is a placeholder created by phase 0a so the workspace and lockfile are final. It has no `src/main.ts`, so `pnpm devices` does not bundle it and the studio does not list it.

It is to be built on the acoustic library in `@wubl/device` (`Waveguide` with `setContact`, `Exciter.pluck`, `BodyResonator`, `CouplingMatrix`, `MechanicalNoise` for fret and finger noise, `MicPair`, `PlayerModel` for fingering) and checked with `@wubl/device/verify`. See [docs/instruments](../../docs/instruments/README.md).
