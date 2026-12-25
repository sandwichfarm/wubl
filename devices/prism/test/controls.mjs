import { hbar, Ui } from '../src/surface/kit.ts';

// Isolate the same bar with a percentage and a signed amount. The current
// matrix only uses signed amounts, which fill from the centre.
const target = document.querySelector('main');
const params = { fmix: 25, fpan: -50 };
const ui = new Ui({
  view: () => ({ params }),
  setParam(id, value) { params[id] = value; redraw(); },
}, target);

function redraw() {
  if (ui.poll()) for (const update of ui.frame) update();
}

target.append(hbar(ui, 'fmix'), hbar(ui, 'fpan'));
redraw();
