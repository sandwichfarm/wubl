import { describe, expect, it } from 'vitest';
import { inputProblem } from '../src/audio/input-problem.ts';

const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:162.0) Gecko/20100101 Firefox/162.0';
const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Linux x86_64; rv:162.0) Gecko/20100101 Firefox/162.0';
const web = (userAgent: string) => ({ native: false, userAgent });
const desktop = { native: true, userAgent: CHROME_MAC };

describe('inputProblem', () => {
  it('Firefox on macOS: NotFoundError after Allow is macOS refusing Firefox, not the site being blocked', () => {
    const p = inputProblem('NotFoundError', 'The object can not be found here.', web(FIREFOX_MAC));
    expect(p.kind).toBe('system');
    expect(p.fix).toContain('System Settings › Privacy & Security › Microphone: turn on Firefox');
    expect(p.detail).toBe('NotFoundError: The object can not be found here.');
  });
  it('Chromium: "Permission denied by system" is the system, a plain refusal is the site', () => {
    expect(inputProblem('NotAllowedError', 'Permission denied by system', web(CHROME_MAC)).kind).toBe('system');
    const site = inputProblem('NotAllowedError', 'Permission denied', web(CHROME_MAC));
    expect(site.kind).toBe('blocked');
    expect(site.title).toBe('MICROPHONE BLOCKED');
  });
  it('only a refusal says blocked', () => {
    expect(inputProblem('NotFoundError', 'Requested device not found', web(CHROME_MAC)).kind).toBe('missing');
    expect(inputProblem('NotFoundError', 'The object can not be found here.', web(FIREFOX_LINUX)).kind).toBe('missing');
    expect(inputProblem('OverconstrainedError', '', web(CHROME_MAC)).kind).toBe('missing');
    expect(inputProblem('NotReadableError', 'Could not start audio source', web(CHROME_MAC)).kind).toBe('busy');
    expect(inputProblem('NotSupportedError', 'sample-rate', web(FIREFOX_MAC)).kind).toBe('failed');
  });
  it('the desktop app: Cancel, the system refusing, no device, anything else', () => {
    const ipc = (m: string) => `Error invoking remote method 'audio:input': Error: ${m}`;
    expect(inputProblem('Error', ipc('Microphone access declined'), desktop).kind).toBe('declined');
    expect(inputProblem('Error', ipc('Microphone permission denied'), desktop).fix).toContain('turn on wubl');
    expect(inputProblem('Error', ipc('No default microphone'), desktop).kind).toBe('missing');
    const other = inputProblem('Error', ipc('Audio closed'), desktop);
    expect(other.kind).toBe('failed');
    expect(other.detail).toBe(ipc('Audio closed'));
  });
});
