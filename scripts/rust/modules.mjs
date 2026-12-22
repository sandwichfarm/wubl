// One web entry may expose the bindings of several Rust libraries. Select that
// same entry for a filtered rebuild and for instrumented execution.
export function wasmSources(pkg) {
  if (!pkg.targets.some(target => target.crate_types.includes('cdylib'))) return [];
  const linked = pkg.metadata?.wubl?.link ? pkg.dependencies.filter(dep => dep.path) : [];
  return [pkg.name, ...linked.map(dep => dep.name)];
}
