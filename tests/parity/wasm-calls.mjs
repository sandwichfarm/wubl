// esbuild injects this local WebAssembly binding into the untimed validation
// bundle only. Keep the actual module, imports, memory and function results.
const runtime = globalThis.WebAssembly;
export const wasmCalls = new Map();

function observe(name, fn) {
  return (...args) => {
    const result = fn(...args);
    wasmCalls.set(name, (wasmCalls.get(name) ?? 0) + 1);
    return result;
  };
}

class CountedInstance extends runtime.Instance {
  get exports() {
    if (!this.observed) {
      this.observed = { ...super.exports };
      for (const [name, value] of Object.entries(this.observed)) {
        if (typeof value === 'function' && !name.startsWith('__')) this.observed[name] = observe(name, value);
      }
    }
    return this.observed;
  }
}

export const WebAssembly = Object.create(runtime, { Instance: { value: CountedInstance } });
