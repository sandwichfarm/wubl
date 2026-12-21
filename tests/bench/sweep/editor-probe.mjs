// Measure retained MIX and ARRANGE panes separately from the capacity sweep.
export function installEditorCheck(root = window) {
  root.__validEditor = mode => {
    const editors = [...root.document.querySelectorAll('.centrehost .mix,.centrehost .tlwrap')];
    const inactive = editors.filter(e => e.hidden && e.inert && !e.offsetWidth && !e.offsetHeight);
    const visible = editors.filter(e => !e.hidden && !e.inert && e.offsetWidth && e.offsetHeight);
    return editors.length === 2 && inactive.length === 1 && visible.length === 1 &&
      visible[0].matches(mode === 'MIX' ? '.mix' : '.tlwrap');
  };
}

export async function inspectEditors(page, variant) {
  if (variant !== 'check' && variant !== 'contain') throw Error('Expected EDITOR_AUDIT=check or contain');
  // Supply just the CSS part of the change to the earlier retention build.
  if (variant === 'contain') await page.addStyleTag({content:`
    .centrehost .mix[hidden],.centrehost .tlwrap[hidden] {
      display:flex !important; position:absolute !important;
      pointer-events:none; visibility:hidden; width:0; height:0;
      overflow:clip; inset:0; contain:strict; content-visibility:hidden;
    }`});
  await page.evaluate(installEditorCheck);
}
