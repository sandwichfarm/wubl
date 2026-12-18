// Grant only the packaged studio's main frame, only during an explicit Push session.
// A module iframe, service worker or another origin never inherits this access.
function pushAccess(contents, url, confirm) {
  let granted = false, active = false, generation = 0;
  let pending = Promise.resolve();
  let display;
  const studioOrigin = new URL(url).origin;
  const currentStudio = () => !contents.isDestroyed() && contents.getURL() === url;
  const pushDisplay = device => device.vendorId === 0x2982 && [0x1967, 0x1969].includes(device.productId);
  const allowed = (sender, permission, details) =>
    active && sender === contents && currentStudio() &&
    details?.isMainFrame === true && details.requestingUrl === url &&
    ['midi','midiSysex','usb'].includes(permission);
  const session = contents.session;
  session.setPermissionRequestHandler((sender, permission, done, details) =>
    done(allowed(sender, permission, details)));
  session.setPermissionCheckHandler((sender, permission, origin, details) =>
    origin === url && allowed(sender, permission, details));
  // Electron otherwise caches device grants for the whole session, including after disconnect.
  session.setDevicePermissionHandler(({ deviceType, device, origin }) =>
    active && currentStudio() && deviceType === 'usb' && origin === studioOrigin &&
    !!display && device.deviceId === display.deviceId && device.productId === display.productId && pushDisplay(device));
  session.on('usb-device-revoked', (_event, { device }) => {
    if (device.deviceId === display?.deviceId) display = undefined;
  });
  session.on('select-usb-device', (event, { frame, deviceList }, done) => {
    event.preventDefault();
    if (!active || !currentStudio() || !frame || frame !== contents.mainFrame || frame.url !== url)
      return done();
    const matches = deviceList.filter(pushDisplay);
    // Chromium applies the requested model filter. Never guess between matching units.
    const { deviceId, productId } = matches.length === 1 ? matches[0] : {};
    display = deviceId ? { deviceId, productId } : undefined;
    done(display?.deviceId);
  });
  function release() { active = false; display = undefined; }
  return {
    reset() { release(); granted = false; generation++; },
    reserve(audio, on) {
      const current = generation;
      const check = () => {
        if (current !== generation || !currentStudio())
          throw new Error('Studio closed');
      };
      const run = async () => {
        check();
        if (on && !granted) {
          if (!await confirm()) throw new Error('MIDI permission declined');
          check();
          granted = true;
        }
        if (!on) release();
        await audio.reservePush(on);
        check();
        active = on;
      };
      // A panel closed during confirmation must release the ports after the pending handoff.
      const request = pending.then(run);
      pending = request.catch(() => {});
      return request;
    },
  };
}

module.exports = { pushAccess };
