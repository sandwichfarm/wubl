import assert from 'node:assert/strict';
import test from 'node:test';
import { installEditorCheck } from './editor-probe.mjs';

test('exactly one requested editor is visible with its hidden peer inert and collapsed', () => {
  const visible = { hidden:false, inert:false, offsetWidth:640, offsetHeight:80, matches:s => s === '.mix' };
  const hidden = { hidden:true, inert:true, offsetWidth:0, offsetHeight:0 };
  const check = (mode,...nodes) => {
    const root = {document:{querySelectorAll:() => nodes}};
    installEditorCheck(root);
    return root.__validEditor(mode);
  };
  assert.equal(check('MIX', visible, hidden),true);
  assert.equal(check('ARRANGE', visible, hidden),false);
  assert.equal(check('MIX', visible, {...hidden,inert:false}),false);
  assert.equal(check('MIX', visible, {...hidden,offsetWidth:1}),false);
  assert.equal(check('MIX', hidden, hidden),false);
  assert.equal(check('MIX', visible, hidden, hidden),false);
  assert.equal(check('MIX', visible),false);
});
