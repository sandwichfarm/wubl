// Which providers and models a real-model bench run uses, read from the environment. Pure: no network, no browser.
//
// A provider takes part when its key variable is set. BENCH_MODELS picks models ("provider:model", comma separated;
// the model part may itself contain ':' and '/', as OpenRouter ids do); a keyed provider BENCH_MODELS does not name
// runs its default model. BENCH_STUB=1 swaps every real endpoint for a local stub: a plumbing self-test, never a
// measurement.

/**
 * The providers the bench can drive, as apps/studio/src/agent/providers.ts defines them (id, endpoint, default
 * model; a unit test keeps these in step). Ollama is keyless: OLLAMA_BASE_URL enables it and is the endpoint the run
 * uses (http://127.0.0.1:11434/v1 for a default local server), its tokens are free (`local`: cost 0). Custom
 * endpoints are left out.
 */
export const BENCH_PROVIDERS = [
  { id: 'anthropic', keyVar: 'ANTHROPIC_API_KEY', baseURL: 'https://api.anthropic.com', defaultModel: 'claude-opus-5-5', api: 'anthropic' },
  { id: 'openrouter', keyVar: 'OPENROUTER_API_KEY', baseURL: 'https://openrouter.ai/api/v1', defaultModel: 'openrouter/auto', api: 'chat' },
  { id: 'openai', keyVar: 'OPENAI_API_KEY', baseURL: 'https://api.openai.com/v1', defaultModel: 'gpt-5', api: 'chat' },
  { id: 'gemini', keyVar: 'GEMINI_API_KEY', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-pro', api: 'chat' },
  { id: 'xai', keyVar: 'XAI_API_KEY', baseURL: 'https://api.x.ai/v1', defaultModel: 'grok-4', api: 'chat' },
  { id: 'groq', keyVar: 'GROQ_API_KEY', baseURL: 'https://api.groq.com/openai/v1', defaultModel: 'openai/gpt-oss-120b', api: 'chat' },
  { id: 'mistral', keyVar: 'MISTRAL_API_KEY', baseURL: 'https://api.mistral.ai/v1', defaultModel: 'mistral-large-latest', api: 'chat' },
  { id: 'deepseek', keyVar: 'DEEPSEEK_API_KEY', baseURL: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat', api: 'chat' },
  { id: 'ollama', keyVar: 'OLLAMA_BASE_URL', baseURL: 'http://localhost:11434/v1', defaultModel: 'qwen3', api: 'chat', keyless: true, local: true },
];

/** What OLLAMA_BASE_URL may be: a bare host ("http://127.0.0.1:11434") gets the OpenAI-compatible /v1 path. */
export function ollamaEndpoint(v) {
  const u = String(v ?? '').trim().replace(/\/+$/, '');
  if (!u) return '';
  return /\/v1$/.test(u) ? u : `${u}/v1`;
}

export const KEY_VARS = BENCH_PROVIDERS.map((p) => p.keyVar);
export const STUB_BASE = 'https://stub.wubl.test';

/** "anthropic:claude-opus-5-5, openrouter:google/gemini-2.5-pro:free" → [{ provider, model }]. Splits on the first ':' only. */
export function parseModels(spec) {
  if (!spec || !spec.trim()) return [];
  const out = [];
  for (const raw of spec.split(',')) {
    const item = raw.trim();
    if (!item) continue;
    const at = item.indexOf(':');
    if (at <= 0) throw new Error(`BENCH_MODELS entry "${item}" must be provider:model`);
    const provider = item.slice(0, at).trim(), model = item.slice(at + 1).trim();
    if (!BENCH_PROVIDERS.some((p) => p.id === provider)) throw new Error(`BENCH_MODELS: unknown provider "${provider}" (one of ${BENCH_PROVIDERS.map((p) => p.id).join(', ')})`);
    if (!model) throw new Error(`BENCH_MODELS entry "${item}" has no model`);
    out.push({ provider, model });
  }
  return out;
}

const list = (v, all) => {
  if (!v || !v.trim()) return [...all];
  const xs = v.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = xs.filter((x) => !all.includes(x));
  if (bad.length) throw new Error(`unknown ${bad.join(', ')} (one of ${all.join(', ')})`);
  return xs;
};

/**
 * Everything a run needs from the environment. `targets` is empty when no provider has a key (and no stub): the
 * caller then skips. Keys stay in `targets[i].key` only; nothing else here carries them.
 */
export function parseEnv(env, { tasks = [], variants = [] } = {}) {
  const stub = env.BENCH_STUB === '1';
  const repeats = Math.max(1, Math.min(10, Number.parseInt(env.BENCH_REPEATS ?? '1', 10) || 1));
  const turnTimeoutMs = Math.max(10_000, Number.parseInt(env.BENCH_TURN_TIMEOUT_MS ?? '600000', 10) || 600_000);
  const cfg = {
    stub,
    repeats,
    turnTimeoutMs,
    tasks: list(env.BENCH_TASKS, tasks),
    variants: list(env.BENCH_VARIANTS, variants),
    effort: env.BENCH_EFFORT || 'medium',
    port: env.BENCH_PORT || '4395',
    outDir: env.BENCH_OUT || 'bench-results',
    pricesFile: env.BENCH_PRICES || '',
    targets: [],
    missing: [],
  };
  if (stub) {
    // Both request paths the studio has: Claude's Messages API and the OpenAI chat-completions loop.
    cfg.targets = [
      { provider: 'anthropic', model: 'stub-claude', key: 'sk-ant-stub', baseURL: STUB_BASE, api: 'anthropic' },
      { provider: 'openai', model: 'stub-chat', key: 'sk-stub', baseURL: `${STUB_BASE}/v1`, api: 'chat' },
    ];
    return cfg;
  }
  const keyed = BENCH_PROVIDERS.filter((p) => (env[p.keyVar] ?? '').trim());
  cfg.missing = BENCH_PROVIDERS.filter((p) => !(env[p.keyVar] ?? '').trim()).map((p) => p.keyVar);
  const wanted = parseModels(env.BENCH_MODELS);
  for (const p of keyed) {
    const models = wanted.filter((w) => w.provider === p.id).map((w) => w.model);
    for (const model of models.length ? models : [p.defaultModel]) {
      // A keyless provider's variable is its endpoint, not a key: nothing secret is sent.
      if (p.keyless) cfg.targets.push({ provider: p.id, model, key: '', baseURL: ollamaEndpoint(env[p.keyVar]), api: p.api, local: !!p.local });
      else cfg.targets.push({ provider: p.id, model, key: env[p.keyVar].trim(), baseURL: '', api: p.api });
    }
  }
  // BENCH_MODELS naming a provider without a key: said, not silently dropped.
  cfg.unkeyed = [...new Set(wanted.filter((w) => !keyed.some((p) => p.id === w.provider)).map((w) => w.provider))];
  return cfg;
}

/** The skip line printed (and written to the report) when there is nothing to run. */
export function skipMessage(cfg) {
  const extra = cfg.unkeyed?.length ? ` BENCH_MODELS names ${cfg.unkeyed.join(', ')} but no key for it is set.` : '';
  return `skipped: no provider keys (set ${KEY_VARS.join(', ')}; optionally BENCH_MODELS=provider:model,...). No model was called and no browser was launched.${extra}`;
}

/** Hide a key wherever it might appear in text we keep (error messages from a provider, for one). */
export function redact(text, keys) {
  let s = String(text ?? '');
  for (const k of keys) if (k && k.length >= 6) s = s.split(k).join(`…${k.slice(-4)}`);
  return s.replace(/(sk-(?:ant-|or-)?[A-Za-z0-9_-]{6})[A-Za-z0-9_-]{10,}/g, '$1…').replace(/(AIza[A-Za-z0-9_-]{4})[A-Za-z0-9_-]{20,}/g, '$1…');
}
