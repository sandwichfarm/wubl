/** Live delivery after cold admission, independent of the two offline exports. */
import { checkProcessorScene, processorEngines } from './flow-processor.mjs';
import { verifyProcessorPlayback } from './fixtures/processor-readiness.mjs';

for (const name of processorEngines) {
  try {
    await checkProcessorScene(name, async page => ({ playback:await verifyProcessorPlayback(page) }));
  } catch (error) {
    // Keep every failed engine and still exercise the other browsers once.
    console.error(name, error);
    process.exitCode = 1;
  }
}
