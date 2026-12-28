import { runDevice } from '@wubl/device/flow';
import { definition } from './device.ts';

// No surface: the shell draws every control and the WAVE editor.
runDevice(definition);
