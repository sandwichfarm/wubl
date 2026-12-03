import { runDevice } from '@wubl/device';
import { definition } from './device.ts';
import { surface } from './surface/index.ts';

runDevice(definition, { surface });
