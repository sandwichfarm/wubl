import { runDevice } from '@wubl/device';
import { definition } from './device.ts';

// runDevice handles NAP-FLOW. The shell draws controls unless you add a surface.
runDevice(definition);
