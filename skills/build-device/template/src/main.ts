import { runDevice } from '@wubl/device';
import { definition } from './device.ts';

// No surface: the shell draws every control. Add `{ surface(root, api) { … } }` to paint your own.
runDevice(definition);
