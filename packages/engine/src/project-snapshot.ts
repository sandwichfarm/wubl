import type { Project } from './project.ts';

/**
 * Snapshots are opaque to the Rust context reader. Run the caller's full
 * project check and retain all its fields and references except the context.
 */
export function snapshotReader(check: (p: unknown) => Project | null) {
  return (value: unknown) => {
    const valid = check(value);
    if (!valid) return undefined;
    const { context: _context, ...project } = valid;
    return project;
  };
}
