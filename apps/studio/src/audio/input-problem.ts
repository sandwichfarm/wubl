/**
 * Why the live input did not start, in words a person can act on. Only a refusal for this site is "blocked": the
 * other failures (the operating system refusing the browser or the app, no input, a busy or broken device) each get
 * their own card, with the browser's own error kept as the detail.
 *
 * Firefox on macOS answers NotFoundError ("The object can not be found here.") after the person clicks Allow when
 * macOS has not given Firefox itself the microphone (WebRTCParent.sys.mjs denyRequestNoPermission → MediaManager
 * maps getUserMedia:response:noOSPermission to NotFoundError). It also stores no site permission then, so the site's
 * permission panel shows nothing. Chromium says NotAllowedError "Permission denied by system" in the same case.
 */
export type InputProblemKind = 'blocked' | 'system' | 'declined' | 'missing' | 'busy' | 'failed';

export interface InputProblem {
  kind: InputProblemKind;
  title: string;
  body: string;
  fix: string;
  /** The error as the browser or the app gave it, e.g. "NotFoundError: The object can not be found here." */
  detail: string;
}

export interface InputHost {
  /** The desktop app (input through the native engine). */
  native: boolean;
  /** navigator.userAgent, to name the browser and the system. */
  userAgent: string;
}

function browserName(ua: string): string {
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'the browser';
}

export function inputProblem(name: string, message: string, host: InputHost): InputProblem {
  const detail = name && name !== 'Error' ? `${name}: ${message}` : message;
  const mac = /Mac OS X|Macintosh/.test(host.userAgent);
  const settings = mac ? 'System Settings › Privacy & Security › Microphone' : 'the system privacy settings for the microphone';
  if (host.native) {
    if (/declined/i.test(message)) return { kind: 'declined', title: 'INPUT NOT ENABLED', body: 'The input was not enabled: Cancel was chosen.', fix: 'Press TRY AGAIN and choose Enable input.', detail };
    if (/permission denied/i.test(message)) return { kind: 'system', title: 'THE SYSTEM BLOCKS THE MICROPHONE', body: 'wubl may not use the microphone.', fix: `${settings}: turn on wubl, then try again.`, detail };
    if (/input is not connected/i.test(message)) return { kind: 'missing', title: 'NO INPUT FOUND', body: 'The chosen input is not connected.', fix: 'Connect it, or pick another input above, then try again.', detail };
    if (/no default microphone/i.test(message)) return { kind: 'missing', title: 'NO INPUT FOUND', body: 'The system has no default input device.', fix: 'Connect a microphone or choose an input in the system sound settings, then try again.', detail };
    return { kind: 'failed', title: 'INPUT FAILED', body: 'The input could not start.', fix: 'Try again. If it keeps failing, choose another input in the system sound settings.', detail };
  }
  const browser = browserName(host.userAgent);
  if ((name === 'NotAllowedError' && /system/i.test(message)) || (name === 'NotFoundError' && browser === 'Firefox' && mac)) {
    const firefox = name === 'NotFoundError';
    return {
      kind: 'system',
      title: mac ? 'MACOS BLOCKS THE MICROPHONE' : 'THE SYSTEM BLOCKS THE MICROPHONE',
      body: firefox
        ? 'Firefox found no microphone it may use. It says this when macOS has not allowed Firefox the microphone, even after you allow this site (or when no input is connected).'
        : `This site is allowed, but ${browser} itself may not use the microphone.`,
      fix: `${settings}: turn on ${browser}, then quit and reopen ${browser} and try again.`,
      detail,
    };
  }
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return { kind: 'blocked', title: 'MICROPHONE BLOCKED', body: `${browser === 'the browser' ? 'The browser' : browser} said no for this site.`, fix: 'Click the icon at the left of the address bar, set Microphone to Allow, then try again.', detail };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { kind: 'missing', title: 'NO INPUT FOUND', body: name === 'OverconstrainedError' ? 'The chosen input is not there any more.' : `${browser === 'the browser' ? 'The browser' : browser} found no microphone.`, fix: 'Connect a microphone or pick another input, then try again.', detail };
  }
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
    return { kind: 'busy', title: 'THE MICROPHONE WOULD NOT OPEN', body: 'The input is allowed, but the device could not be opened: another app may hold it, or it failed.', fix: 'Close other apps that use it or pick another input, then try again.', detail };
  }
  return { kind: 'failed', title: 'INPUT FAILED', body: 'The input could not start.', fix: 'Try again, or pick another input.', detail };
}
