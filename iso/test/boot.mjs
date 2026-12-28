// Boots a wubl live image in QEMU, headless, the way a person would: from a USB stick, through the
// firmware (SeaBIOS or OVMF) and the boot menu. Takes screenshots on the way, pulls the stick out
// once wubl is in memory, then drives the keyboard and mouse and records the sound card.
//
//   node iso/test/boot.mjs --iso iso/out/wubl-live-0.17.0-amd64.iso --firmware uefi --out test-results/iso/uefi
//
// QEMU never opens a window (-display none); screenshots come from QMP screendump. The boot test
// edits the default menu entry to add `wubl.test console=ttyS0,115200 console=tty0`, which turns on a reporter
// (/usr/lib/wubl/test-report) that prints the system's state as JSON lines on the second serial port.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createConnection } from 'node:net';
import { existsSync, mkdirSync, copyFileSync, lstatSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { processSamples, removalCheck, running } from '../boot-report.mjs';
import { flowPlayback } from '../flow-playback.mjs';
import { playback } from '../playback.mjs';

const { values: opt } = parseArgs({ options: {
  iso: { type: 'string' }, firmware: { type: 'string', default: 'uefi' }, out: { type: 'string', default: 'test-results/iso' },
  memory: { type: 'string', default: '4096' }, timeout: { type: 'string', default: '900' }, accel: { type: 'string' },
  'keep-stick': { type: 'boolean', default: false }, append: { type: 'string', default: '' },
  'drive-mode': { type: 'boolean', default: false }, offline: { type: 'boolean', default: false },
  'data-image': { type: 'string' }, flow: { type: 'boolean', default: false },
} });
if (!opt.iso) throw new Error('--iso is required');
if (!['bios', 'uefi'].includes(opt.firmware)) throw new Error('Choose bios or uefi');
if (opt.accel && !['kvm', 'tcg'].includes(opt.accel)) throw new Error('Choose kvm or tcg');
const dataImage = opt['data-image'] && resolve(opt['data-image']);
if (dataImage && (dataImage.includes(',') || !lstatSync(dataImage).isFile())) {
  throw new Error('--data-image must be a disposable regular file with no commas in its path');
}
if (opt.flow && (!dataImage || !opt.offline || opt.accel !== 'kvm' || opt['keep-stick'] || opt['drive-mode'])) {
  throw new Error('--flow requires --data-image, --offline, --accel kvm and removal of the boot drive');
}
const out = resolve(opt.out);
mkdirSync(out, { recursive: true });
const deadline = Date.now() + Number(opt.timeout) * 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(`[${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s]`, ...a);
const started = Date.now();

function firmware() {
  if (opt.firmware === 'bios') return [];
  const candidates = [
    ['/usr/share/OVMF/OVMF_CODE_4M.fd', '/usr/share/OVMF/OVMF_VARS_4M.fd'],
    ['/usr/share/ovmf/OVMF.fd', null],
    ['/opt/homebrew/share/qemu/edk2-x86_64-code.fd', '/opt/homebrew/share/qemu/edk2-i386-vars.fd'],
    ['/usr/local/share/qemu/edk2-x86_64-code.fd', '/usr/local/share/qemu/edk2-i386-vars.fd'],
  ];
  const found = candidates.find(([code]) => existsSync(code));
  if (!found) throw new Error('no OVMF firmware found');
  const [code, vars] = found;
  if (!vars) return ['-bios', code];
  const myVars = join(out, 'vars.fd');
  copyFileSync(vars, myVars);
  return ['-drive', `if=pflash,format=raw,readonly=on,file=${code}`, '-drive', `if=pflash,format=raw,file=${myVars}`];
}

const kvm = opt.accel ? opt.accel === 'kvm' : process.platform === 'linux' && existsSync('/dev/kvm');
const qmpPath = join(out, 'qmp.sock');
const serialPath = join(out, 'serial.log');
const reportPath = join(out, 'report.log');
const wavPath = join(out, 'sound.wav');
const args = [
  '-machine', `q35,accel=${kvm ? 'kvm' : 'tcg'}`, '-cpu', kvm ? 'host' : 'max', '-smp', '4', '-m', opt.memory,
  ...firmware(),
  '-display', 'none', '-device', 'VGA,edid=on,xres=1440,yres=900',
  '-device', 'qemu-xhci,id=xhci',
  '-drive', `if=none,id=stick,format=raw,readonly=on,file=${resolve(opt.iso)}`,
  '-device', 'usb-storage,bus=xhci.0,drive=stick,id=stickdev,removable=on,bootindex=0',
  '-device', 'usb-tablet,bus=xhci.0',
  '-audiodev', `wav,id=snd,path=${wavPath}`, '-device', 'intel-hda', '-device', 'hda-duplex,audiodev=snd',
  '-nic', opt.offline ? 'none' : 'user,model=virtio-net-pci',
  ...(dataImage ? ['-drive', `if=virtio,format=raw,file=${dataImage}`] : []),
  '-qmp', `unix:${qmpPath},server=on,wait=off`,
  '-serial', `file:${serialPath}`, '-serial', `file:${reportPath}`,
];
log('qemu-system-x86_64', kvm ? '(kvm)' : '(tcg: slow)', opt.firmware);
const qemu = spawn('qemu-system-x86_64', args, { stdio: ['ignore', 'inherit', 'inherit'] });
let exited = false;
qemu.on('exit', code => { exited = true; log('qemu exited', code); });

// ── QMP ──────────────────────────────────────────────────────────────────────────────────────────
let sock, buf = '';
const waiting = [];
async function qmpConnect() {
  for (let i = 0; i < 100 && !exited && !existsSync(qmpPath); i++) await sleep(100);
  if (exited) throw new Error('QEMU stopped before opening QMP');
  sock = createConnection(qmpPath);
  sock.setEncoding('utf8');
  sock.on('error', error => log('QMP disconnected', error.message));
  sock.on('close', () => {
    for (const reply of waiting.splice(0)) reply({ error: { desc: 'QMP closed' } });
  });
  sock.on('data', d => {
    buf += d;
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, n); buf = buf.slice(n + 1);
      const msg = JSON.parse(line);
      if ('return' in msg || 'error' in msg) waiting.shift()?.(msg);
    }
  });
  await once(sock, 'data');
  await qmp('qmp_capabilities');
}
function qmp(execute, args) {
  if (!sock?.writable) return Promise.reject(new Error('QMP unavailable'));
  return new Promise((res, rej) => {
    waiting.push(m => m.error ? rej(new Error(`${execute}: ${m.error.desc}`)) : res(m.return));
    sock.write(JSON.stringify(args ? { execute, arguments: args } : { execute }) + '\n');
  });
}
let shot = 0;
async function screenshot(name) {
  const file = join(out, `${String(++shot).padStart(2, '0')}-${name}.png`);
  await qmp('screendump', { filename: file, format: 'png' });
  log('screenshot', file);
  return file;
}
// Pixels of the wubl blue (#3D7BFF) on screen, from an uncompressed PPM frame.
async function blue() {
  const file = join(out, 'frame.ppm');
  await qmp('screendump', { filename: file, format: 'ppm' });
  const data = readFileSync(file);
  let at = 0;
  for (let fields = 0; fields < 4; ) { // P6, width, height, max: whitespace separated
    while (/\s/.test(String.fromCharCode(data[at]))) at++;
    while (!/\s/.test(String.fromCharCode(data[at]))) at++;
    fields++;
  }
  at++;
  let n = 0;
  for (let i = at; i + 2 < data.length; i += 3) if (data[i] === 61 && data[i + 1] === 123 && data[i + 2] === 255) n++;
  return n;
}
async function keys(...names) {
  for (const k of names) {
    await qmp('send-key', { keys: (Array.isArray(k) ? k : [k]).map(data => ({ type: 'qcode', data })) });
    await sleep(60);
  }
}
async function type(text) {
  const map = { ' ': 'spc', '=': 'equal', ',': 'comma', '.': 'dot', '-': 'minus', '/': 'slash', ':': ['shift', 'semicolon'], '_': ['shift', 'minus'] };
  for (const ch of text) {
    if (/[a-z0-9]/.test(ch)) await keys(ch);
    else if (/[A-Z]/.test(ch)) await keys(['shift', ch.toLowerCase()]);
    else await keys(map[ch]);
  }
}
async function click(x, y) { // x, y in 0..1 of the screen
  const abs = (axis, v) => ({ type: 'abs', data: { axis, value: Math.round(v * 32767) } });
  await qmp('input-send-event', { events: [abs('x', x), abs('y', y)] });
  await sleep(100);
  for (const down of [true, false]) {
    await qmp('input-send-event', { events: [{ type: 'btn', data: { down, button: 'left' } }] });
    await sleep(80);
  }
}

// ── serial reports ───────────────────────────────────────────────────────────────────────────────
function reports() {
  if (!existsSync(reportPath)) return [];
  return readFileSync(reportPath, 'utf8').split('\n').map(l => /\{"wubl":"report".*\}/.exec(l)?.[0]).filter(Boolean)
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
async function until(what, test, every = 1000) {
  while (Date.now() < deadline && !exited) {
    const r = reports().at(-1);
    if (r && test(r)) { log(what, JSON.stringify(r)); return r; }
    await sleep(every);
  }
  throw new Error(`timed out waiting for: ${what}\nlast report: ${JSON.stringify(reports().at(-1))}`);
}

const drive = opt['drive-mode'];
const result = { firmware: opt.firmware, accel: kvm ? 'kvm' : 'tcg', offline: opt.offline, drive, checks: {} };
try {
  await qmpConnect();
  const acceleration = await qmp('query-kvm');
  if (kvm && !acceleration.enabled) throw new Error('The guest did not start with KVM');
  // Boot menu: wait until it draws (the first frame with the logo's blue, which no firmware
  // screen has), screenshot it while the countdown runs, then add the test switches to the
  // default entry.
  while (await blue() < 2000) {
    if (Date.now() > deadline || exited) throw new Error('the boot menu never appeared');
    await sleep(250);
  }
  await sleep(1500); // let the countdown tick
  result.menu = await screenshot('boot-menu');
  if (drive) await keys('down');
  await keys('e'); await sleep(1500);
  // The editor shows setparams, a blank line, echo, then linux: go to the end of linux and append.
  await keys('down', 'down', 'down', ['ctrl', 'e']);
  // tty0 last: the last console= is /dev/console, where the loader draws.
  await type(` wubl.test console=ttyS0,115200 console=tty0${opt.append ? ' ' + opt.append : ''}`);
  await sleep(500);
  result.edit = await screenshot('boot-menu-edit');
  await keys(['ctrl', 'x']);

  // The loader: catch it while it copies, and once it says the stick can go.
  for (let i = 0; i < (kvm ? 20 : 120); i++) {
    await sleep(kvm ? 500 : 1500);
    const f = await screenshot('loader');
    if (i > 2 && statSync(f).size > 0 && reports().length) break;
  }
  const system = drive
    ? await until('running from the stick', r => !r.toram && r.usb && r.medium.startsWith('/dev/') && r.pipewire)
    : await until('system up and in memory', r => r.toram && r.medium === 'tmpfs' && r.pipewire);
  result.checks.toram = system.toram;
  result.checks.medium = system.medium;
  const up = await until('wubl running', running, 2000).catch(async e => {
    await screenshot('wubl-not-running'); throw e;
  });
  result.checks.sink = up.sink;
  await sleep(kvm ? 15000 : 60000); // first paint under software rendering
  result.studio = await screenshot('studio');

  if (!drive && !opt['keep-stick']) {
    result.checks.before_removal = reports().at(-1);
    const removed = removalCheck(result.checks.before_removal);
    await qmp('device_del', { id: 'stickdev' });
    log('pulled the stick out');
    result.checks.after_removal = await until('stick gone, wubl still running', removed, 2000);
    await sleep(3000);
    result.unplugged = await screenshot('studio-stick-removed');
  }

  // Input: the space bar starts the transport; the mouse clicks the middle of the screen first so
  // the studio has focus. Then listen to what reaches the sound card.
  await click(0.5, 0.5); await sleep(1000);
  const before = existsSync(wavPath) ? statSync(wavPath).size : 0;
  await keys('spc'); await sleep(kvm ? 8000 : 20000);
  result.playing = await screenshot('studio-playing');
  await keys('spc');
  const wav = readFileSync(wavPath);
  result.checks.sound = playback(wav, before);
  result.checks.processes = processSamples(reports());
  // Under TCG the modules cannot render in real time (they report STARVED), so silence there says
  // nothing about the audio path; with KVM it is a failure.
  if (result.checks.sound.peak_dbfs == null) {
    if (kvm) throw new Error('no sound reached the sound card');
    result.checks.sound.note = 'not measured: software emulation is too slow for real-time rendering';
  }
  if (opt.flow) result.checks.flow = flowPlayback(wav, before);

  // Close wubl: the session menu takes over the screen. Ctrl+Q quits builds that have a Quit
  // command; the ones without (the desktop menu has no File menu) close their window on Ctrl+W.
  for (const chord of [['ctrl', 'q'], ['ctrl', 'w']]) {
    await keys(chord);
    const tried = Date.now();
    while (Date.now() - tried < 15000 && reports().at(-1)?.studio) await sleep(1000);
    if (!reports().at(-1)?.studio) { result.checks.closed_with = chord.join('+'); break; }
  }
  await until('wubl closed', r => !r.studio, 1000);
  await sleep(3000);
  result.menu_after = await screenshot('session-menu');
  if (dataImage) {
    // Let the guest flush the profile and unmount the disposable data disk.
    await keys('p');
    while (!exited && Date.now() < deadline) await sleep(500);
    if (!exited || qemu.exitCode !== 0) throw new Error('The guest did not shut down cleanly');
  }
} catch (e) {
  result.error = String(e.stack || e);
  console.error(e);
  if (!exited) await screenshot('failure').catch(error => log('could not capture failure', error.message));
} finally {
  result.reports = reports().slice(-3);
  if (!exited) {
    try { await qmp('quit'); } catch { /* QEMU can exit as the command is sent. */ }
  }
  await sleep(1000);
  if (!exited) qemu.kill('SIGKILL');
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
  log('result', join(out, 'result.json'));
  process.exitCode = result.error ? 1 : 0;
}
