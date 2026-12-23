// One web entry may expose the bindings of several Rust libraries. Select that
// same entry for a filtered rebuild and for instrumented execution.
export function wasmSources(pkg) {
  if (!pkg.targets.some(target => target.crate_types.includes('cdylib'))) return [];
  const linked = pkg.metadata?.wubl?.link ? pkg.dependencies.filter(dep => dep.path) : [];
  return [pkg.name, ...linked.map(dep => dep.name)];
}

// Public Rust APIs invoked directly by the host, alongside the JS bindings.
// Each integration test runs as a separate wasm-bindgen binary.
export const wasmTests = [
  { crate: 'wubl-mixer', test: 'mix', mode: 'wasm-mixer' },
  { crate: 'wubl-planner', test: 'parameters', mode: 'wasm-planner' },
];
