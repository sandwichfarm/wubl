import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest } from '../../../apps/desktop/asset-digest.mjs';

// A macOS resource seal changes when Studio or its helper changes. Verify the
// actual bundle, then compare its launcher code using a separate scratch file.
// Every sample still binds the original signed executable's own digest.
export function runtimeIdentity(desktop) {
  const bundle = join(desktop, 'wubl.app');
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', bundle]);
  const contents = join(bundle, 'Contents');
  const temp = mkdtempSync(join(tmpdir(), 'flow-runtime-'));
  try {
    const file = join(temp, 'wubl');
    copyFileSync(join(contents, 'MacOS/wubl'), file);
    execFileSync('/usr/bin/codesign', ['--remove-signature', file]);
    const framework = join(contents, 'Frameworks/Electron Framework.framework/Versions/A/Electron Framework');
    return { program:digest(file), framework:digest(framework) };
  } finally {
    rmSync(temp, { recursive:true, force:true });
  }
}
