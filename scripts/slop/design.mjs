/** DESIGN.md rule 5 (no gradients, no shadows) in the studio, and file names that say nothing. */

const VAGUE_NAME = /(^|[-.])(utils?|helpers?|misc|common|stuff|copy|old|v\d+|final|improved|enhanced|refactored)\.(svelte\.)?(ts|tsx|js|mjs|cjs|svelte)$/i;
const SHADOW = /(?:box-shadow|drop-shadow)\s*[:(]([^;]*)/g;
const GRADIENT = /(?:linear|radial|conic)-gradient\(([^;]*)/g;

/** A third non-zero length is a blur. Rings and edge marks have none and are fine. */
function isBlurred(shadow) {
  const lengths = shadow.replace(/\([^)]*\)/g, '').match(/(?<![\w#.-])-?[\d.]+(px|rem|em)?(?![\w%])/g) ?? [];
  return Number.parseFloat(lengths[2] ?? '0') > 0;
}

/** Stops in px draw a hard-edged pattern (grid lines, hatching), not a fade. */
const isFade = (gradient) => !/\dpx/.test(gradient);

function checkLine(text) {
  const problems = [];
  for (const [, value] of text.matchAll(SHADOW)) {
    if (isBlurred(value)) problems.push('A blurred shadow: wubl is flat (DESIGN.md rule 5). Separate surfaces with a 1px line.');
  }
  for (const [, value] of text.matchAll(GRADIENT)) {
    if (isFade(value)) problems.push('A gradient: wubl is flat (DESIGN.md rule 5). Use one colour from the tokens.');
  }
  return problems;
}

export function styleFindings(file, text) {
  return (text ?? '').split('\n').flatMap((row, index) =>
    checkLine(row).map((message) => ({ file, line: index + 1, rule: 'flat', key: `flat:${message}`, value: 1, message })));
}

const isStudioStyle = ({ path }) => /^apps\/studio\/src\/.*\.(svelte|css)$/.test(path);

export const styleChanges = (changes) => changes.filter(isStudioStyle).map((change) => ({
  added: change.added,
  before: styleFindings(change.path, change.before()),
  after: styleFindings(change.path, change.after()),
}));

export function vagueNames(changes) {
  return changes.filter(({ status, path }) => 'AR'.includes(status) && !/(^|\/)tests?\//.test(path) && VAGUE_NAME.test(path.split('/').at(-1)))
    .map(({ path }) => ({ file: path, line: 1, rule: 'vague-name', message: 'This file name does not say what is inside. Name it after what it does, or put the code where it is used.' }));
}
