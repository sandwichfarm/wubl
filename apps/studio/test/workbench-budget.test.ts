import { expect, it } from 'vitest';
import { definition as eq } from '../../../devices/fx-eq/src/device.ts';
import { definition as compressor } from '../../../devices/fx-comp/src/device.ts';
import { definition as saturation } from '../../../devices/fx-saturate/src/device.ts';
import { definition as transient } from '../../../devices/fx-transient/src/device.ts';
import { definition as imager } from '../../../devices/fx-imager/src/device.ts';
import { definition as convolve } from '../../../devices/fx-convolve/src/device.ts';
import { definition as limiter } from '../../../devices/fx-limit/src/device.ts';
import { testModule } from '../src/bench/suite.ts';
import { openDefinition } from './bench-definition.ts';

// Use the full workbench scenarios, with one file at a time and no V8 probes.
// The unit suites exercise the same signals under instrumentation.
for (const effect of [eq, compressor, saturation, transient, imager, convolve, limiter]) {
  it(`${effect.name} averages less than 1.5 ms per block in the workbench`, async () => {
    const { cpu } = await testModule(openDefinition(effect));
    expect(cpu.ms_per_block).toBeGreaterThan(0);
    expect(cpu.ms_per_block).toBeLessThan(1.5);
  }, 120_000);
}
