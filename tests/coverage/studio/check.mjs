// Run one area by passing its name or exercise the entire set in isolated profiles.
import { checkStudio } from './browser.mjs';
import { areas } from './paths.mjs';

const filter = process.argv.slice(2);
const cases = [];
for (const name of filter.length ? filter : areas) {
  if (!areas.includes(name)) throw Error('Unknown studio controls ' + name);
  cases.push(await import('./' + name + '.mjs'));
}
await checkStudio(cases);
