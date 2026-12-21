/** The zap dialog's numbers: amounts, the custom field, and how long an invoice stays payable. Pure. */

/** The amount buttons, in sats; 500 is chosen when the dialog opens. */
export const ZAP_AMOUNTS = [21, 100, 500, 1000, 5000, 21_000] as const;
export const DEFAULT_ZAP = 500;
const MAX_SATS = 10_000_000;

/** The custom field: whole sats, 1 to 10 000 000; null for anything else. */
export function customSats(text: string): number | null {
  const t = text.trim().replace(/[\s_,]/g, '');
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_SATS ? n : null;
}

/** 83 000 ms → "1:23". Never negative. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const DEFAULT_EXPIRY_S = 3600, SIGNATURE_WORDS = 104, EXPIRY_TAG = 6;
/** A plausible lightning invoice: what a QR and a `lightning:` link may carry. */
export const isInvoice = (s: string) => /^ln[a-z0-9]{20,2000}$/i.test(s);

const number = (words: readonly number[]) => words.reduce((n, w) => n * 32 + w, 0);

/** When a BOLT 11 invoice stops being payable (ms), from its timestamp and expiry field; one hour from `now` if it can't be read. */
export function invoiceExpiry(invoice: string, now: number): number {
  const fallback = now + DEFAULT_EXPIRY_S * 1000, s = invoice.toLowerCase(), sep = s.lastIndexOf('1');
  if (!isInvoice(invoice) || sep < 0) return fallback;
  const words = [...s.slice(sep + 1, -6)].map((c) => CHARSET.indexOf(c));
  if (words.length < 7 + SIGNATURE_WORDS || words.includes(-1)) return fallback;
  const at = number(words.slice(0, 7));
  // A timestamp far from now is not one: show the default rather than an invoice that already expired.
  if (Math.abs(at * 1000 - now) > 86_400_000) return fallback;
  let expiry = DEFAULT_EXPIRY_S;
  for (let i = 7; i + 3 <= words.length - SIGNATURE_WORDS;) {
    const type = words[i]!, len = number(words.slice(i + 1, i + 3));
    if (type === EXPIRY_TAG) expiry = number(words.slice(i + 3, i + 3 + len));
    i += 3 + len;
  }
  return (at + expiry) * 1000;
}
