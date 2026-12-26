import assert from 'node:assert/strict';

// Only well-known, path-free values may enter the public evidence. Preserve
// switch order and duplicate switches because their precedence can matter.
const labeled = new Set([
  '--autoplay-policy','--disable-features','--enable-features','--headless',
  '--blink-settings','--force-color-profile','--password-store','--use-angle','--use-gl',
  '--disable-blink-features','--enable-blink-features','--window-size','--ozone-platform',
]);

export function publicFlags(args) {
  return args.filter(arg => /^--[\w-]+(?:=|$)/.test(arg)).map(arg => {
    const name = arg.split('=',1)[0];
    if (name === arg) return name;
    if (labeled.has(name) && /^[-\w=+.,]*$/.test(arg)) return arg;
    return name+'=<redacted>';
  });
}

export function effectiveFlags(args) {
  const flags = publicFlags(args);
  assert.ok(flags.includes('--mute-audio') && !flags.includes('--no-sandbox'));
  return flags;
}
