/**
 * What each module kind is (instrument or effect), from its hello, remembered on this device. The Publish window
 * files presets and modules kept outside a song under the module's own role, so the same preset reads the same in a
 * song and in EVERYTHING OF MINE.
 */
export type ModuleRole = 'instrument' | 'effect';

const KEY = 'wubl.roles';
const storage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage);

function all(): Record<string, ModuleRole> {
  try {
    const v = JSON.parse(storage()?.getItem(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? v as Record<string, ModuleRole> : {};
  } catch { return {}; }
}

/** Remember a kind's role (from its hello). Cheap when unchanged. */
export function rememberRole(kind: string, role: string): void {
  if (role !== 'instrument' && role !== 'effect') return;
  const roles = all();
  if (roles[kind] === role) return;
  roles[kind] = role;
  try { storage()?.setItem(KEY, JSON.stringify(roles)); } catch { /* storage full: the default stays */ }
}

/** A kind's role if a hello for it has been seen on this device. */
export function rememberedRole(kind: string): ModuleRole | undefined {
  const r = all()[kind];
  return r === 'instrument' || r === 'effect' ? r : undefined;
}
