import { runDevice } from '@wubl/device/flow';
import { op1Surface } from '@wubl/op1/module';
import { screen } from '@wubl/op1/screens/dsynth';
import { definition, T1, SHIFT } from './device.ts';

runDevice(definition, { surface: op1Surface(screen, { t1: T1, shift: SHIFT, params: definition.params }) });
