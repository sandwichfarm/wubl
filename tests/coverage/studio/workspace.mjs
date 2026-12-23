import { workspaceProjects } from './workspace-projects.mjs';
import { workspaceLayout } from './workspace-layout.mjs';
import { workspaceKeys } from './workspace-keys.mjs';
import { workspaceEdits } from './workspace-edits.mjs';
import { workspaceNavigation } from './workspace-navigation.mjs';
import { workspaceMenus } from './workspace-menus.mjs';
import { workspaceRender } from './workspace-render.mjs';
import { audioRecovery } from './workspace-recovery.mjs';

// The runner blocks network and hardware. Keep edit commands inside this page too.
export async function configure(page) {
  await page.addInitScript(() => {
    window.scratch = { text: '', estimates: 0 };
    Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined });
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async text => { window.scratch.text = text; },
      readText: async () => window.scratch.text,
    } });
    document.execCommand = action => {
      if (action !== 'copy') return false;
      window.scratch.text = getSelection().toString();
      return true;
    };
    navigator.storage.estimate = async () => {
      window.scratch.estimates++;
      throw new DOMException('Storage information unavailable', 'SecurityError');
    };
  });
}

export async function exercise(page) {
  await workspaceProjects(page);
  await workspaceLayout(page);
  await workspaceKeys(page);
  await workspaceEdits(page);
  await workspaceNavigation(page);
  await workspaceMenus(page);
  await workspaceRender(page);
  await audioRecovery(page);
}
