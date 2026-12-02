import { runDevice } from '@wubl/device';
import { definition } from './device.ts';

// No surface: the shell draws every control.
runDevice(definition);
