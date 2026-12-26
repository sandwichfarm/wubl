import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { FLOW_GUIDE, FLOW_INSTRUMENT, readModuleDocument } from '@wubl/host/authoring';

it('keeps the complete published Workbench starter and its guide together', () => {
  const digest = createHash('sha256').update(FLOW_INSTRUMENT).digest('hex');
  expect(digest).toBe('dce6d2c9eaa40346a5c146ea91f612cbe8127f9d40a0f43e4616f2b9af36c60b');
  expect(FLOW_GUIDE).toContain(FLOW_INSTRUMENT);
  const html = FLOW_INSTRUMENT.replaceAll('\n', '\r\n').replace('SINE', 'Lead 🎹');
  const { title, source } = readModuleDocument(html);
  expect(title).toBe('Lead 🎹');
  expect(source).toContain('window.flow.define');
  expect(source).toBe(html.slice(html.indexOf('">') + 2, html.indexOf('</script>')));
});

it('keeps inspection inert and rejects a second or active script', () => {
  const statement = "throw Error('must never run while editing')";
  const html = '<title>Inert</title><script type="application/flow">' + statement + '</script>';
  expect(readModuleDocument(html)).toEqual({ title: 'Inert', source: statement });
  expect(() => readModuleDocument(html + html)).toThrow('Invalid FLOW document');
  expect(() => readModuleDocument(html.replace('application/flow', 'module'))).toThrow('Invalid FLOW document');
});
