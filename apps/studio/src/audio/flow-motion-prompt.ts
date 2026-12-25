/** Call both OS permission methods synchronously within Studio's own button click. */
async function permission() {
  const sensors = [window.DeviceOrientationEvent, window.DeviceMotionEvent];
  const decisions = await Promise.all(sensors.map(async sensor => {
    if (!sensor || !('requestPermission' in sensor)) return 'granted';
    if (typeof sensor.requestPermission !== 'function') return 'denied';
    return sensor.requestPermission();
  }));
  return decisions.every(result => result === 'granted');
}

/** No guest text, URLs, markup or callbacks enter the permission dialog. */
export function offerTilt(signal: AbortSignal, answer: (state: 'on' | 'off' | 'denied') => void) {
  const prompt = document.createElement('dialog');
  prompt.dataset.flowMotion = '';
  const title = document.createElement('h2');
  title.textContent = 'Share tilt with Torus?';
  prompt.setAttribute('aria-label', title.textContent);
  const detail = document.createElement('p');
  detail.textContent = 'Torus can use this device’s tilt while its controls are visible. Recording saves the resulting movements in the clip.';
  const allow = document.createElement('button');
  allow.textContent = 'Allow tilt';
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  prompt.append(title, detail, cancel, allow);
  function close() {
    prompt.close();
    prompt.remove();
  }
  function decline() {
    close();
    answer('off');
  }
  signal.addEventListener('abort', close, { once: true });
  prompt.addEventListener('keydown', e => e.stopPropagation());
  prompt.addEventListener('cancel', decline);
  cancel.addEventListener('click', decline);
  allow.addEventListener('click', e => {
    if (!e.isTrusted || !prompt.open) return;
    close();
    void permission().then(ok => answer(ok ? 'on' : 'denied'), () => answer('denied'));
  });
  document.body.append(prompt);
  prompt.showModal();
}
