import type { DeviceDefinition } from '@wubl/device';
import { definition } from '../src/device.ts';

/** prism with some defaults changed (how tests set a patch). */
export const withDefaults = (set: Record<string, number>): DeviceDefinition =>
  ({ ...definition, params: definition.params.map((p) => (p.id in set ? { ...p, default: set[p.id]! } : p)) });
