/** A param's name as the automation UI shows it. A module may repeat a name (drums: TUNE on every voice), so a
 * repeated one is qualified by its id: `kick_tune` → KICK TUNE, an id that does not end in the name → its whole id. */
export function paramLabel(list: readonly { device: string; param: string; name: string }[], o: { device: string; param: string; name: string }): string {
  const dup = list.some((x) => x.device === o.device && x.param !== o.param && x.name === o.name);
  if (!dup) return o.name;
  const id = o.param;
  const tail = o.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  const head = id.toLowerCase().endsWith(tail) ? id.slice(0, id.length - tail.length).replace(/[_.\-\s]+$/, '') : id;
  return head ? `${head.replace(/[_.-]+/g, ' ').toUpperCase()} ${o.name}` : o.name;
}
