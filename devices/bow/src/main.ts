import { runDevice } from '@wubl/device/flow';
import { definition } from './device.ts';
import { surface } from './surface.ts';

runDevice(definition, { surface });
