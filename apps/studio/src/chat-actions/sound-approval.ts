/**
 * The first in-chat action: a sound commission of the agent's that needs the musician's approval (a paid or
 * uncertain-cost request), approved or cancelled right in the chat. The same commission stays in
 * SAMPLES › COMMISSIONS; both read jobs.ts, so a decision in one shows in the other.
 *
 * With "Auto approve sample commissions" on (a setting of the musician's, never an agent's), nothing waits: the card
 * still appears, settled, so what was spent stays in view and the box can be unticked.
 */
import type { Store } from '../state.svelte.ts';
import type { Commission } from '../sound/jobs.ts';
import { ACTIVE } from '../sound/jobs.ts';
import { defineAction, goneView, type ActionView, type ChatActionRef } from './registry.ts';

export const SOUND_APPROVAL = 'sound.approval';
const KIND = 'SAMPLE COMMISSION';

const costOf = (c: Commission): string => (c.estimate ? (c.estimate.cost === null ? 'cost unknown' : `≈ ${c.estimate.cost} ${c.estimate.unit}`) : 'no estimate');
const sizeOf = (c: Commission): string => `${c.sent.count} × ${c.sent.duration_seconds.toFixed(1)} s`;

/** The chat action for an agent's commission, when there is one to show: it waits for approval, or was auto-approved. */
export function soundApprovalRef(c: Commission): ChatActionRef | null {
  if (c.by !== 'agent' || !c.approval) return null;
  if (c.status !== 'awaiting_approval' && !c.approval.approved?.auto) return null;
  return { type: SOUND_APPROVAL, ref: c.id, key: c.idempotency_key, title: KIND, summary: `${c.brief.name} · ${c.provider} · ${sizeOf(c)} · ${costOf(c)}`.slice(0, 400) };
}

/** A per-request or per-project limit is set for this commission's unit. */
function capped(store: Store, c: Commission): boolean {
  const s = store.sound?.settings;
  const unit = c.estimate?.unit;
  return !!s && !!unit && ((s.max_cost_per_request[unit] ?? 0) > 0 || (s.max_cost_per_project[unit] ?? 0) > 0);
}

function find(store: Store, a: ChatActionRef): Commission | null {
  const sw = store.sound;
  if (!sw) return null;
  void sw.version;
  const c = sw.jobs.get(a.ref);
  return c && (!a.key || c.idempotency_key === a.key) ? c : null;
}

function outcome(c: Commission): { text: string; tone: 'ok' | 'warn' | 'bad' } {
  const by = c.approval?.approved ? (c.approval.approved.auto ? 'AUTO-APPROVED' : 'APPROVED') : '';
  const p = c.progress && ACTIVE.has(c.status) ? ` ${c.progress.completed}/${c.progress.requested}` : '';
  const ready = c.candidates.filter((x) => x.sample).length;
  switch (c.status) {
    case 'cancelled': return { text: by ? `${by} · CANCELLED` : 'CANCELLED', tone: 'warn' };
    case 'failed': return { text: `${by ? `${by} · ` : ''}FAILED${c.error ? `: ${c.error.message}` : ''}`, tone: 'bad' };
    case 'expired': return { text: 'EXPIRED', tone: 'warn' };
    case 'ready': case 'partially_completed': return { text: `${by} · READY · ${ready} candidate${ready === 1 ? '' : 's'}`, tone: 'ok' };
    default: return { text: `${by} · ${c.status.replace('_', ' ')}${p}`, tone: 'ok' };
  }
}

export const soundApproval = defineAction({
  type: SOUND_APPROVAL,
  view(store, a): ActionView {
    const c = find(store, a);
    if (!c) return goneView(a, 'this commission is not in this browser any more');
    const open = c.status === 'awaiting_approval';
    const o = open ? null : outcome(c);
    return {
      state: open ? 'open' : 'settled',
      kind: KIND,
      headline: c.brief.name,
      lines: [
        `${c.provider} · ${sizeOf(c)} · ${costOf(c)}${c.sent.audio ? ' · sends audio' : ''}`,
        ...(open && c.approval ? [c.approval.reason] : []),
      ],
      detail: { label: 'PROMPT', text: `${c.sent.prompt}${c.sent.negative ? `\n\nnot: ${c.sent.negative}` : ''}` },
      ...(o ? { outcome: o.text, tone: o.tone } : {}),
      buttons: open ? [{ id: 'approve', label: 'APPROVE', primary: true, hint: 'Send this request to the provider' }, { id: 'cancel', label: 'CANCEL', hint: 'Nothing is sent' }] : [],
      options: [{ id: 'auto', label: 'Auto approve sample commissions', on: !!store.sound?.settings.auto_approve, hint: `From now on an agent's paid or uncertain-cost sound requests go ahead without asking. ${capped(store, c) ? 'Your cost limits still apply.' : `No cost limit is set${c.estimate ? ` for ${c.estimate.unit}` : ''}: set one in SETTINGS › Sound.`} Also in SETTINGS › Sound and SAMPLES › GENERATE.` }],
      // On a request it let through, the box stays in view, to untick it there.
      ...(c.approval?.approved?.auto ? { optionsInView: true } : {}),
      reveal: 'SHOW IN SAMPLES',
    };
  },
  press(store, a, button) {
    const c = find(store, a);
    if (!c || c.status !== 'awaiting_approval') return;
    if (button === 'approve') return store.sound.jobs.approve(c.id);
    if (button === 'cancel') return store.sound.jobs.cancel(c.id);
  },
  option(store, _a, id, on) {
    if (id === 'auto') store.sound.setSettings({ auto_approve: on });
  },
  reveal(store, a) {
    store.sound.reveal(a.ref);
    store.setLayout((l) => ({ ...l, right: { open: true, view: 'samples' } }));
  },
});
