import { scopeOf } from './throttle-targets.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

/** Parse every record, retaining the file and line in errors. */
export function readInputs(files) {
  const rows=[];
  for(const file of files) {
    const raw=readFileSync(file);
    const lines=(String(file).endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8').split(/\r?\n/);
    for(const [index,line] of lines.entries()) {
      if(!line.trim()) continue;
      try {
        const row=JSON.parse(line);
        if(!row || typeof row!=='object' || Array.isArray(row)) throw Error('expected a JSON object');
        rows.push(row);
      } catch(error) { throw Error(`${file}:${index+1}: ${error.message}`); }
    }
  }
  return rows;
}

/** A single output can hold different durations and song layouts at the same trial number. */
export function rowsAtPoint(rows, arms, point) {
  const criteria = Object.entries(point);
  return rows.filter(r => arms.includes(r.arm) && criteria.every(([k,v])=>(k==='throttleScope'?scopeOf(r):r[k])===v));
}
