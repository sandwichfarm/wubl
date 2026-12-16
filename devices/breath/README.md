# breath

**BREATH**: woodwinds (LI-001 phase 5, #91).

This is a placeholder created by phase 0a so the workspace and lockfile are final. It has no `src/main.ts`, so `pnpm devices` does not bundle it and the studio does not list it.

It is to be built on the acoustic library in `@wubl/device` (`Waveguide` bores, open or closed with `reflection: -1`, `BreathPerformer` for air and effort, `Exciter.noise` for tonguing and breath, `MechanicalNoise` for keys, `PlayerModel`, `Radiator`, `MicPair`) and checked with `@wubl/device/verify`. See [docs/instruments](../../docs/instruments/README.md).
