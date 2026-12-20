/**
 * Every section the studio registers. To add settings: declare a section next to the feature (see agent.ts for the
 * shape) and add it here. The window, the agent's `settings` tool, FIND and export pick it up; a guard test checks
 * every declaration (apps/studio/test/settings.test.ts).
 */
import { SettingsRegistry } from '../registry.ts';
import { AGENT } from './agent.ts';
import { AUDIO } from './audio.ts';
import { CONNECT } from './connect.ts';
import { KEYS } from './keys.ts';
import { LAYOUT } from './layout.ts';
import { SHARING } from './sharing.ts';
import { SOUND } from './sound.ts';

export const SECTIONS = [AUDIO, KEYS, LAYOUT, AGENT, CONNECT, SHARING, SOUND] as const;

export function studioRegistry(): SettingsRegistry {
  const r = new SettingsRegistry();
  for (const s of SECTIONS) r.register(s);
  return r;
}
