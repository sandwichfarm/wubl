import { DEFAULT_SETTINGS as D } from '../../sound/policy.ts';
import { field } from '../storage.ts';
import { amounts, defineSection, link, number, toggle } from '../types.ts';

/**
 * Fields of `wubl.sound`, the policy sound/policy.ts enforces. None declares `agent`, so all are hidden from agents:
 * policy.ts says nothing here may be changed by one, and nothing an agent reads shows it except as a decision.
 */
const at = (name: keyof typeof D) => field('wubl.sound', name);
const yes: readonly [string, string] = ['NO', 'YES'];

export const SOUND = defineSection({
  id: 'sound', title: 'Sound', order: 60,
  help: 'what may be generated, by whom, for how much',
  settings: {
    providers: link({ label: 'Providers', help: 'which sound providers are on, and their keys', button: 'GENERATE', context: 'SAMPLES › GENERATE' }),
    local_only: toggle({ label: 'Local only', help: 'refuse every remote provider', default: D.local_only, labels: yes, store: at('local_only'), context: 'SAMPLES › GENERATE' }),
    allow_remote: toggle({ label: 'Allow remote', help: 'let remote providers generate sounds', default: D.allow_remote, labels: yes, store: at('allow_remote'), context: 'SAMPLES › GENERATE' }),
    allow_audio_sharing: toggle({ label: 'Share audio', help: 'send audio (a reference, a candidate to refine) to a remote provider', default: D.allow_audio_sharing, labels: yes, store: at('allow_audio_sharing'), context: 'SAMPLES › GENERATE' }),
    max_candidates: number({ label: 'Max candidates', help: 'sounds one request may make', default: D.max_candidates, min: 1, max: 8, integer: true, store: at('max_candidates'), context: 'SAMPLES › GENERATE' }),
    max_refinements: number({ label: 'Max refinements', help: 'rounds of refining one candidate', default: D.max_refinements, min: 0, max: 20, integer: true, store: at('max_refinements') }),
    max_concurrent: number({ label: 'Max at once', help: 'requests in flight together', default: D.max_concurrent, min: 1, max: 8, integer: true, store: at('max_concurrent') }),
    max_duration_seconds: number({ label: 'Max length', help: 'longest sound a request may ask for', default: D.max_duration_seconds, min: 1, max: 300, integer: true, unit: 's', store: at('max_duration_seconds') }),
    max_cost_per_request: amounts({ label: 'Max cost per request', help: 'per unit; 0 means no limit set', default: D.max_cost_per_request, min: 0, max: 1_000_000, store: at('max_cost_per_request'), context: 'SAMPLES › GENERATE', keywords: ['money', 'spend', 'usd', 'credits'] }),
    max_cost_per_project: amounts({ label: 'Max cost per project', help: 'per unit; 0 means no limit set', default: D.max_cost_per_project, min: 0, max: 1_000_000, store: at('max_cost_per_project'), keywords: ['money', 'spend'] }),
    auto_approve: toggle({ label: 'Auto approve', help: 'approve every sound request that would wait for you (paid or uncertain cost); the cost limits still apply', default: D.auto_approve, labels: yes, store: at('auto_approve'), context: 'SAMPLES › GENERATE', keywords: ['approve', 'approval', 'commission', 'money'] }),
    preapproved_per_project: amounts({ label: 'Pre-approved per project', help: 'what an agent may spend on a project without asking each time (0 = always ask)', default: D.preapproved_per_project, min: 0, max: 1_000_000, store: at('preapproved_per_project'), context: 'SAMPLES › GENERATE', keywords: ['money', 'budget', 'approve'] }),
    candidate_storage_mb: number({ label: 'Candidate storage', help: 'space not-yet-adopted candidates may take', default: D.candidate_storage_mb, min: 8, max: 4096, integer: true, unit: 'MB', store: at('candidate_storage_mb') }),
    keep_days: number({ label: 'Keep candidates', help: 'days an unadopted candidate is kept', default: D.keep_days, min: 1, max: 365, integer: true, unit: 'days', store: at('keep_days') }),
    timeout_seconds: number({ label: 'Timeout', help: 'give up on a request after this long', default: D.timeout_seconds, min: 10, max: 1800, integer: true, unit: 's', store: at('timeout_seconds') }),
    require_known_licence: toggle({ label: 'Known licence only', help: 'refuse providers whose licence for commercial use is unknown', default: D.require_known_licence, labels: yes, store: at('require_known_licence') }),
    keep_prompts: toggle({ label: 'Keep prompts', help: 'keep the brief and prompt in each generated sample\'s provenance', default: D.keep_prompts, labels: yes, store: at('keep_prompts') }),
  },
});
