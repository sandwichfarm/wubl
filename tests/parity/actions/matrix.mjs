import { PARITY } from '../../../apps/studio/src/agent/parity.ts';

const cell = value => String(value).replaceAll('|', '\\|');
const row = cells => '| ' + cells.map(cell).join(' | ') + ' |';

export function matrix({ platform, control, revision, after, extra, catalog, extensions, supplemental, approvalStillVisible }) {
  const totals = { exercised: 0, denialsOnly: 0, staticOnly: 0, personOnly: 0, personTested: 0, musician: 0, tool: 0, store: 0 };
  const registry = PARITY.map(({ area, action, tool }, index) => {
    const number = index + 1;
    const cases = after.flatMap((step, i) => step.rows.includes(number) ? [{ ...step, step: i + 1 }] : []);
    const hits = kind => cases.filter(c => c.kind === kind).map(c => c.step).join(', ') || '—';
    const played = cases.some(c => c.kind !== 'denial');
    for (const kind of ['musician', 'store', 'tool']) if (cases.some(c => c.kind === kind)) totals[kind]++;
    if (!tool) {
      totals.personOnly++;
      if (played) totals.personTested++;
    }
    if (played) totals.exercised++;
    else if (cases.length) totals.denialsOnly++;
    else totals.staticOnly++;
    return row([number, area, action, tool ?? 'Person only', hits('musician'), hits('store'), hits('tool'), hits('denial')]);
  });
  const title = control ? 'Reference control' : 'Reference and port';
  const lines = [
    '# ' + title + ' on ' + platform, '',
    'Compared with ' + revision + '. All ' + (after.length - supplemental.length) + ' common checkpoints matched.',
    extensions ? 'Checked ' + catalog.count + ' tool definitions. Validated the FLOW extensions on ' +
      extensions.tools.map(tool => '`' + tool + '`').join(', ') + ' separately.' : 'All ' + catalog.count + ' tool definitions matched.',
    ...(supplemental.length ? ['The final ' + supplemental.length + ' Workbench steps run only on the candidate.'] : []),
    'Numbers point to the replay steps below. Dashes in every step column mean only the registry covers the row here.',
    'Musician steps use the interface. Store steps use the musician’s edit API. Denials test a boundary.',
    'One accepted example exercises a row. Other gestures or options on that row may be untested.', '',
    totals.exercised + ' of ' + PARITY.length + ' rows exercised, including ' +
      totals.personTested + ' of ' + totals.personOnly + ' person-only rows. ' +
      totals.denialsOnly + ' denial-only rows and ' + totals.staticOnly + ' static-only rows.', '',
    totals.musician + ' rows used the UI, ' + totals.tool + ' used tools and ' + totals.store + ' used the store. Routes can overlap.', '',
    '| Row | Area | Action | Tool | Musician | Store | Tool call | Denial |',
    '| ---: | --- | --- | --- | --- | --- | --- | --- |', ...registry, '',
    '## Replay steps', '',
    '| Step | Route | Check |', '| ---: | --- | --- |',
    ...after.map((s, i) => row([i + 1, s.kind, s.label])), '',
  ];
  if (extra.length) lines.push(
    '## Additional checks on the port', '',
    'The port must protect every occurrence of a locked clip and enforce read-only team tools at dispatch.',
    'These checks run outside the comparison count.', '',
    '| After step | Tool | Expected denial |', '| ---: | --- | --- |',
    ...extra.map(s => row([s.after, s.selector, s.detail])), '',
  );
  lines.push('## Approval display', '',
    'After the local test job completed, the approval card was ' +
      (approvalStillVisible.before ? 'visible' : 'absent') + ' on the first run and ' +
      (approvalStillVisible.after ? 'visible' : 'absent') + ' on the second.',
    'Both runs recorded the musician’s approval and showed the approved result on reopening COMMISSIONS.', '');
  return { text: lines.join('\n'), totals };
}
