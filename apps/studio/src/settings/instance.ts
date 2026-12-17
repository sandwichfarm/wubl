/** The studio's one Settings, on localStorage. Plain TypeScript, so tool modules can import it outside Svelte. */
import { studioRegistry } from './sections/index.ts';
import { browserKV } from './storage.ts';
import { Settings } from './store.ts';

export const settings = new Settings(studioRegistry(), browserKV());
