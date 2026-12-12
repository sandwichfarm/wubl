import { runDevice } from '@wubl/device';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/outfit/latin-400.css';
import '@fontsource/outfit/latin-500.css';
import '@fontsource/outfit/latin-600.css';
import '@fontsource/outfit/latin-700.css';
import './instrument/styles.css';
import { InstrumentApp } from './instrument/app.tsx';
import { definition } from './device.ts';

runDevice(definition, {
  surface(root, api) {
    root.id = 'root';
    root.style.width = root.style.height = '100%';
    // A clip alone needs no WebGL context, WASM world or animation loop.
    const visible = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      visible.disconnect();
      createRoot(root).render(createElement(InstrumentApp, { api }));
    });
    visible.observe(root);
  },
});
