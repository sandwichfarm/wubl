import { parseStrictDocument } from '@sandwichfarm/flow/strict';
import { FLOW_INSTRUMENT } from './flow-instrument.ts';

export { FLOW_INSTRUMENT };

/** Read the original restricted document without executing it or parsing it as DOM. */
export function readModuleDocument(html: string): { title: string; source: string } {
  const { title, source } = parseStrictDocument(html);
  return { title, source };
}

export const FLOW_GUIDE = `Use a plain title, an optional template and one <script type="application/flow"> block, in that order.
The host provides encoders from params and pages. An optional template can declare a section, label, range
input, button, output or canvas. Use control({ id, phase, value }) and flow.signal({ type: 'param', id, value })
on input. There is no DOM, network, storage, AudioContext, import or wubl global in this format.

Register once with window.flow.define. On each configure, reset all state and signal ready. Apply meta.events
in order at absolute frame t. Write count stereo frames, left then right, as Float32. Keep normal peaks under
one, never over four. An effect uses role 'effect' and reads new Float32Array(input.buffer) when meta.hasInput.
Sidechain samples, if requested and present, follow the main input. Always use the rate the host supplies.

Complete FLOW instrument
~~~html
${FLOW_INSTRUMENT}~~~`;
