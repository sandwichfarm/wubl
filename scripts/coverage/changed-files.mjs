import { ranges } from './rust-lines.mjs';

export function fraction(value) {
  const total = value.total ?? value.count;
  return value.covered + '/' + total;
}

function intervals(spans) {
  return spans.map(([first, last]) => first === last ? first : first + '–' + last).join(', ') || '—';
}

function webRows(files) {
  return Object.entries(files).filter(([, row]) => row.status !== 'unchanged').map(([file, row]) => ({
    file, status: row.status, all: row.lines, added: row.changedLines,
    gaps: ranges(row.missedChanged), unmapped: row.unmappedChanges,
  }));
}

function rustRows({ sourceLines, unmappedChanges }) {
  return sourceLines.files.filter(row => row.change).map(row => {
    const added = row.added ?? row;
    return {
      file: row.file, status: row.change, all: row, added,
      gaps: added.missing, unmapped: unmappedChanges[row.file],
    };
  });
}

// Keep the report portable. Raw LLVM exports and V8 maps can contain
// absolute build paths. Publish only inventory-relative names and counts.
export function changedFiles(report) {
  const rows = report.sourceLines ? rustRows(report) : webRows(report.files);
  const lines = rows.sort((a, b) => a.file.localeCompare(b.file)).map(row => [
    '| `' + row.file + '`', row.status, fraction(row.all), fraction(row.added),
    intervals(row.gaps), intervals(ranges(row.unmapped)) + ' |',
  ].join(' | '));
  return [
    'Source inventory SHA-256 `' + report.identity.sha256 + '`.',
    '',
    '| Source | Change | Full file | Added lines | Missed additions | Additions without a line counter |',
    '| --- | --- | ---: | ---: | --- | --- |',
    ...lines, '',
  ].join('\n');
}
