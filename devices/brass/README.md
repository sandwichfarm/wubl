# brass

**BRASS**: brass and horn sections (LI-001 phase 6, #92).

This is a placeholder created by phase 0a so the workspace and lockfile are final. It has no `src/main.ts`, so `pnpm devices` does not bundle it and the studio does not list it.

It is to be built on the acoustic library in `@wubl/device` (`Waveguide` bores, `BreathPerformer` for the player's air and endurance, `Radiator` for the bell, `Ensemble` for sections with part order, `PlayerModel`, `MicPair`) and checked with `@wubl/device/verify`. See [docs/instruments](../../docs/instruments/README.md).
