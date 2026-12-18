// Inject before Studio boots. Web MIDI calls and USB transfers are the only boundaries
// replaced. This fixture deliberately imports nothing from the controller implementation.
export function virtualPorts({ sysex = true, midi = true, productId = 0x1967 } = {}) {
  if (window !== window.top) return;
  const bus = window.rig = {
    requests: [], writes: [], access: null, usb: [], frames: 0, display: null,
    noteEvents: [], opened: [], failedOutput: false, tornCable: false,
    identity: 'ok', brightness: 0, padMode: 1,
    input(id, ...data) {
      const input = bus.access.inputs.get(id);
      if (!input?.onmidimessage) throw new Error('No listener on ' + id);
      input.onmidimessage(new MIDIMessageEvent('midimessage', { data: new Uint8Array(data) }));
    },
    press(id, cc) { bus.input(id, 176, cc, 127); bus.input(id, 176, cc, 0); },
    cable(id, connected) {
      const access = bus.access;
      const port = access.inputs.get(id) ?? access.outputs.get(id);
      port.state = connected ? 'connected' : 'disconnected';
      access.onstatechange?.({ port });
    },
  };

  function port(id, name, output = false) {
    return {
      id, name, state: 'connected', connection: 'closed', type: output ? 'output' : 'input',
      async open() {
        if (output && bus.failedOutput) throw new Error('Output in use');
        if (this.connection === 'open') return this;
        bus.opened.push(id);
        this.connection = 'open';
        bus.access.onstatechange?.({ port: this });
        return this;
      },
      async close() { this.connection = 'closed'; },
      send(data) {
        if (!output || this.connection !== 'open' || this.state !== 'connected') throw new Error('Cannot send to ' + id);
        if (!sysex && data[0] === 240) throw new Error('Missing permission for SysEx');
        bus.writes.push([id, ...data]);
        const third = id === 'p3' || id === 'user3';
        if (!third && id !== 'p2' && id !== 'user') return;
        const reply = bytes => queueMicrotask(() => bus.input(id, ...bytes));
        if (data[0] === 240 && data[1] === 126 && bus.identity !== 'silent') {
          reply((bus.identity === 'ok') === third
            ? [240,126,1,6,2,0,33,29,105,50,3,0,1,0,91,0,0,0,0,0,0,3,1,20,4,247]
            : [240,126,1,6,2,0,33,29,103,50,2,0,1,0,60,0,0,0,0,0,0,1,247]);
        } else if (third && data[6] === 31 && bus.padMode !== null) {
          reply([240,0,33,29,1,1,31,bus.padMode,247]);
        } else if (third && data[6] === 30) {
          bus.padMode = data[7];
        } else if (data[6] === 10) {
          reply(data);
        } else if (data[6] === 9) {
          reply([240,0,33,29,1,1,9,bus.brightness & 127,bus.brightness >> 7,247]);
        } else if (data[6] === 8) {
          bus.brightness = data[7] + 128 * data[8];
        }
      },
    };
  }
  Object.defineProperty(navigator, 'requestMIDIAccess', {
    value: async (options = {}) => {
      bus.requests.push(!!options.sysex);
      if (!midi || (options.sysex && !sysex)) throw new DOMException('MIDI denied', 'NotAllowedError');
      const inputs = new Map(), outputs = new Map();
      for (const [id, name] of [
        ['p1', 'Ableton Push Live Port'], ['p2', 'Ableton Push 2 Live Port'],
        ['user', 'Ableton Push 2 User Port'], ['keys', 'Studio keys'],
        ['p3', 'Ableton Push 3 Live Port'], ['user3', 'Ableton Push 3 User Port'], ['external', 'Ableton Push 3 External Port'],
      ]) {
        inputs.set(id, port(id, name));
        outputs.set(id, port(id, name, true));
      }
      bus.oldAccess = bus.access;
      return bus.access = { inputs, outputs, sysexEnabled: !!options.sysex };
    },
  });

  // Assemble display bytes received on endpoint 1, discarding incomplete frames.
  let pixels = null, offset = 0;
  const device = {
    vendorId: 0x2982, productId, opened: false, configuration: null,
    async open() { bus.usb.push('open'); this.opened = true; },
    async selectConfiguration(n) { bus.usb.push(['configure', n]); this.configuration = n; },
    async claimInterface(n) { bus.usb.push(['claim', n]); },
    async releaseInterface(n) { bus.usb.push(['release', n]); },
    async close() { bus.usb.push('close'); this.opened = false; },
    async transferOut(endpoint, data) {
      if (bus.tornCable) throw new Error('USB cable removed');
      if (endpoint !== 1) throw new Error('Wrong USB endpoint');
      if (!pixels) {
        if (data.length !== 16 || data[0] !== 255 || data[1] !== 204 || data[2] !== 170 || data[3] !== 136 || data.slice(4).some(Boolean)) {
          throw new Error('Wrong frame header');
        }
        pixels = new Uint8Array(327680);
        offset = 0;
      } else {
        if (data.length !== 16384) throw new Error('Wrong display block size');
        pixels.set(data, offset);
        offset += data.length;
        if (offset === pixels.length) { bus.display = pixels; bus.frames++; pixels = null; }
      }
      return { status: 'ok', bytesWritten: data.length };
    },
  };
  Object.defineProperty(navigator, 'usb', { value: {
    async requestDevice({ filters }) { bus.usb.push(filters); return device; },
  } });
}

/** Independently unswizzle all 153,600 displayed pixels and check them against the
 * live preview, to the nearest representable channel value. Return the actual wire
 * image for review. Runs in the browser, no production encoder or decoder imports. */
export function unpackDisplay() {
  const canvas = document.createElement('canvas');
  canvas.width = 960; canvas.height = 160;
  const ctx = canvas.getContext('2d');
  const preview = document.querySelector('[data-push-screen]').getContext('2d').getImageData(0, 0, 960, 160);
  const unpacked = ctx.createImageData(960, 160);
  const data = window.rig.display;
  const mask = [231, 243, 231, 255];
  let mismatch = 0, lit = 0;
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 1024; x++) {
      const index = (y * 1024 + x) * 2;
      const lo = data[index] ^ mask[index % 4], hi = data[index + 1] ^ mask[index % 4 + 1];
      if (x >= 960) {
        if (hi || lo) throw new Error('Non-blank row padding');
        continue;
      }
      const i = 4 * (y * 960 + x);
      const r = (lo & 31) * 8;
      const g = ((lo >> 5) + (hi & 7) * 8) * 4;
      const b = hi & 248;
      unpacked.data.set([r, g, b, 255], i);
      if (r + g + b > 240) lit++;
      if (r !== (preview.data[i] & 248) || g !== (preview.data[i + 1] & 252) || b !== (preview.data[i + 2] & 248)) mismatch++;
    }
  }
  ctx.putImageData(unpacked, 0, 0);
  return { mismatch, lit, png: canvas.toDataURL().split(',')[1] };
}
