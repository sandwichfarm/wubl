// Start both downloads while the rest of the studio loads. A native bridge
// or a window behind the size gate has no use for a Web mixer yet.
import { prepareEngine } from '@wubl/engine/worker';
import { fitsNow } from '../viewport.ts';
import { prepareMixer } from './worklet.ts';

prepareEngine();
if (!window.wublAudio && fitsNow()) prepareMixer();
