/**
 * wubl in a terminal: brand colours as 24-bit ANSI, honouring NO_COLOR and
 * non-TTY output. Node-only helpers (no DOM), shared by every wubl CLI.
 */
import { BRAND } from './brand.ts';

type Env = { readonly NO_COLOR?: string; readonly FORCE_COLOR?: string };
const env = ((globalThis as { process?: { env?: Env; stdout?: { isTTY?: boolean } } }).process ?? {}) as { env?: Env; stdout?: { isTTY?: boolean } };

export let color: boolean = env.env?.FORCE_COLOR ? env.env.FORCE_COLOR !== '0' : !env.env?.NO_COLOR && !!env.stdout?.isTTY;
export function setColor(on: boolean): void { color = on; }

const rgb = (hex: string): string => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(';');
type Paint = (s: string | number) => string;
const wrap = (open: string, close: string): Paint => (s: string | number) => (color ? `\x1b[${open}m${s}\x1b[${close}m` : String(s));
const fg = (hex: string): Paint => wrap(`38;2;${rgb(hex)}`, '39');
const bg = (hex: string): Paint => wrap(`48;2;${rgb(hex)}`, '49');

/** Brand painters: each wraps a string in a 24-bit colour when colour is on. */
export const c: {
  readonly orange: Paint; readonly blue: Paint; readonly green: Paint; readonly white: Paint; readonly yellow: Paint;
  readonly pink: Paint; readonly text: Paint; readonly muted: Paint; readonly line: Paint; readonly bold: Paint; readonly dim: Paint;
  readonly onOrange: (s: string) => string; readonly onCard: Paint;
} = {
  orange: fg(BRAND.orange), blue: fg(BRAND.blue), green: fg(BRAND.green), white: fg(BRAND.white),
  yellow: fg(BRAND.yellow), pink: fg(BRAND.pink), text: fg(BRAND.text), muted: fg(BRAND.muted), line: fg(BRAND.line2),
  bold: wrap('1', '22'), dim: wrap('2', '22'),
  onOrange: (s: string) => (color ? `\x1b[48;2;${rgb(BRAND.orange)}m\x1b[38;2;${rgb(BRAND.ground)}m\x1b[1m${s}\x1b[22m\x1b[39m\x1b[49m` : s),
  onCard: bg(BRAND.card),
};

/** Visible width of a string with ANSI codes. */
export const width = (s: string): number => s.replace(/\x1b\[[0-9;]*m/g, '').length;
export const pad = (s: string, n: number): string => s + ' '.repeat(Math.max(0, n - width(s)));

/** The four encoder dots, Q W E R. */
export const dots = (): string => (color ? [BRAND.encoders[0], BRAND.encoders[1], BRAND.encoders[2], BRAND.encoders[3]].map((h) => fg(h)('●')).join(' ') : '● ● ● ●');

/** `wubl` wordmark line: ` wubl ` on orange, then the tool name and the encoder dots. */
export function banner(tool: string, version?: string): string {
  return `\n ${c.onOrange(' wubl ')} ${c.bold(c.text(tool))}${version ? ' ' + c.muted('v' + version) : ''}   ${dots()}\n`;
}

/** A section heading: uppercase mono label with a rule. */
export function section(title: string, cols = 56): string {
  const label = title.toUpperCase().split('').join('');
  return `\n ${c.muted(label)} ${c.line('─'.repeat(Math.max(4, cols - label.length - 2)))}`;
}

export const ok = (s: string): string => ` ${c.green('✓')} ${s}`;
export const bad = (s: string): string => ` ${c.pink('✗')} ${s}`;
export const warn = (s: string): string => ` ${c.yellow('!')} ${s}`;
export const skip = (s: string): string => ` ${c.muted('–')} ${c.muted(s)}`;
export const info = (s: string): string => ` ${c.blue('›')} ${s}`;
export const field = (k: string, v: string, w = 12): string => `   ${c.muted(pad(k, w))} ${v}`;

/** The credit line every wubl tool prints in --version and help. */
export function credit(upstream: string): string {
  return ` ${c.muted('built on')} ${c.text(upstream)} ${c.muted('· napplet/napplet, MIT · github.com/napplet/napplet')}`;
}
