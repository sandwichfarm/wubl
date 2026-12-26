import { runDevice } from '@wubl/device/flow';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-500.css';
import '@fontsource/outfit/latin-600.css';
import '@fontsource/outfit/latin-700.css';
import './instrument/styles.css';
import { InstrumentApp } from './instrument/app.tsx';
import { CavityWorld } from './instrument/cavity.ts';
import { definition, session } from './device.ts';

runDevice(definition, {
  prepare: CavityWorld.prepare(),
  fullscreen(input) {
    session.fullscreen = input;
    session.receiveFullscreen?.(input);
  },
  motion: (input) => session.receiveMotion?.(input),
  capture: () => session.capture?.() ?? (session.player?.active ? session.player.snapshot() : null),
  surface(root, api) {
    root.id = 'root';
    root.style.width = root.style.height = '100%';
    // Playback needs no WebGL context or animation loop.
    const visible = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      visible.disconnect();
      createRoot(root).render(createElement(InstrumentApp, { api }));
    });
    visible.observe(root);
  },
});
