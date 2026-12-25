// The studio owns the lifetime of an iframe. This host instead owns a React
// root, so a second surface can reuse the same document after unmount.
import { createElement } from 'react';
import ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createDeviceCore } from '@wubl/device';
import { definition, session } from '../../../devices/torus/src/device.ts';
import { InstrumentApp } from '../../../devices/torus/src/instrument/app.tsx';
import '../../../devices/torus/src/instrument/styles.css';

const container = document.getElementById('root');
let root;
window.surface = {
  mount() {
    const core = createDeviceCore(definition, message => {
      if (message.type === 'param') this.lastParam = message;
    }, () => performance.now());
    const api = {
      view: core.view,
      setParam: core.setParam,
      saveState: state => { this.saved = JSON.parse(state); },
      gesture: value => { this.gesture = value; },
    };
    root = createRoot(container);
    root.render(createElement(InstrumentApp, { api }));
  },
  capture: () => session.capture?.() ?? null,
  failNextFlush() {
    const original = ReactDOM.flushSync;
    ReactDOM.flushSync = () => {
      ReactDOM.flushSync = original;
      this.flushFailed = true;
      throw Error('Synchronous commit unavailable');
    };
  },
  async pickPlusOnce(index) {
    const { TorusView } = await import('../../../devices/torus/src/instrument/view.ts');
    const original = TorusView.prototype.pickPlus;
    TorusView.prototype.pickPlus = () => {
      TorusView.prototype.pickPlus = original;
      return index;
    };
  },
  unmount() {
    root.unmount();
    root = null;
  },
};
window.surface.mount();
