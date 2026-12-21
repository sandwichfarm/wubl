// Keep useful file and line suffixes while removing local home and temporary directory prefixes.
const PRIVATE_PATH = /\/(?:Users\/[^/\s:]+|home\/[^/\s:]+|private\/tmp|tmp|(?:private\/)?var\/folders\/[^/\s:]+\/[^/\s:]+)(?:\/[^/\s:()]+)*/g;
export function redactDiagnostic(value) {
  if(typeof value!=='string') return value;
  return value.replace(PRIVATE_PATH,path=>`<private>/${path.split('/').at(-1)}`);
}
export function redactObject(value) {
  if(typeof value==='string') return redactDiagnostic(value);
  if(Array.isArray(value)) return value.map(redactObject);
  if(value && typeof value==='object') return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,redactObject(item)]));
  return value;
}
