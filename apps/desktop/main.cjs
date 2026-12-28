const { app, BrowserWindow, Menu, ipcMain, dialog, systemPreferences, clipboard, shell, net, safeStorage } = require('electron');
const { join } = require('node:path');
const { serve } = require('./server.cjs');
const { pushAccess } = require('./push.cjs');
const { supervise, devices, deviceId, PcmRoutes } = require('./bridge.cjs');
const { mcpEndpoint } = require('./mcp.cjs');
const { chatgptHost } = require('./chatgpt.cjs');
const { keystore } = require('./keystore.cjs');
const { installRelayPorts } = require('./relay.cjs');
const { installVerification } = require('./verification.cjs');

const testClock = process.env.WUBL_TEST_CLOCK === '1';
// A hidden test run must never reach the person's own keystore: on macOS each freshly built app would make the system
// ask for the Keychain password. The studio sees no keystore, and Chromium's own use of it is mocked.
const hiddenTest = process.env.WUBL_TEST_HIDDEN === '1';
if (hiddenTest) app.commandLine.appendSwitch('use-mock-keychain');
const osKeystore = hiddenTest ? { isEncryptionAvailable: () => false } : safeStorage;
const profile = app.getPath('userData');
let win, server, audio, mcp, chatgpt;
const calls = new Map();
let callSeq = 0;
function stop() { audio?.stop(); audio = undefined; }
// Why the audio engine stopped or restarted, kept in the profile folder (audio.log; the previous one is audio.log.1).
function audioLog(line) {
  const { appendFileSync, statSync, renameSync } = require('node:fs');
  const file = join(profile,'audio.log');
  try {
    if (statSync(file).size > 256 * 1024) renameSync(file,file + '.1');
  } catch {}
  try { appendFileSync(file,`${new Date().toISOString()} ${line}\n`); } catch {}
  console.error(`[wubl] ${line}`);
}

function logNetworkRequests() {
  if (process.env.WUBL_NET_LOG === '1') {
    // Diagnostics: how each OpenAI API request ends (no headers, no query, no bodies).
    const { appendFileSync } = require('node:fs');
    const file = join(profile,'net.log');
    const log = (kind,d,extra) => appendFileSync(file,`${new Date().toISOString()} ${kind} ${d.method} ${new URL(d.url).host}${new URL(d.url).pathname} ${extra}\n`);
    const f = { urls:['https://api.openai.com/*','https://auth.openai.com/*'] };
    const wr = require('electron').session.defaultSession.webRequest;
    wr.onCompleted(f,d => log('done',d,`status=${d.statusCode} acao=${Object.keys(d.responseHeaders || {}).some(k => k.toLowerCase() === 'access-control-allow-origin')} from=${d.webContentsId ? 'page' : 'main'}`));
    wr.onErrorOccurred(f,d => log('error',d,`err=${d.error} from=${d.webContentsId ? 'page' : 'main'}`));
  }
}

function installPushHandlers({ contents, url, trusted }) {
  const push = pushAccess(contents, url, async () => {
    const choice = await dialog.showMessageBox(win,{
      message:'Allow MIDI access for Ableton Push?',
      detail:'Web MIDI can read and send messages, including SysEx, on all MIDI ports. Wubl uses it for Push controls, lights and the display. USB display access is limited to Push 2 and 3.',
      buttons:['Cancel','Allow MIDI'],cancelId:0,defaultId:0,
    });
    return choice.response === 1;
  });
  ipcMain.handle('audio:reserve-push',(e,on) => {
    if (!trusted(e) || !audio || typeof on !== 'boolean') throw new Error('Invalid Push request');
    // Return an ordinary refusal as data so Electron does not prefix it with the IPC method name.
    return push.reserve(audio, on).then(() => null, error => error.message);
  });
  contents.on('did-start-navigation',(_e,_url,inPlace,main) => { if (main && !inPlace) { push.reset(); stop(); } });
  contents.on('render-process-gone',() => { push.reset(); stop(); });
  win.on('closed',() => { stop(); app.quit(); });
}

function installAudioHandlers({ contents, url, trusted }) {
  const binary = join(process.resourcesPath, process.platform === 'win32' ? 'wubl-audio.exe' : 'wubl-audio');
  ipcMain.handle('audio:start',(e,output = null) => {
    if (!trusted(e) || audio || !deviceId(output)) throw new Error('Invalid audio session');
    audio = supervise(binary,testClock,event => {
      if (!contents.isDestroyed() && contents.getURL() === url) contents.send('audio:event',event);
    },{log:audioLog,output});
    return audio.ready;
  });
  ipcMain.handle('audio:restart',e => {
    if (!trusted(e) || !audio) throw new Error('Invalid audio session');
    return audio.restart();
  });
  ipcMain.handle('audio:devices',e => {
    if (!trusted(e)) throw new Error('Invalid audio session');
    return devices(binary,testClock);
  });
  ipcMain.handle('audio:output',(e,device) => {
    if (!trusted(e) || !audio || !deviceId(device)) throw new Error('Invalid output device');
    audio.output(device);
  });
  ipcMain.handle('audio:unmute',e => { if (!trusted(e) || !audio) throw new Error('Invalid audio session'); audio.unmute(); });
  let inputRequest = 0;
  ipcMain.handle('audio:input',async(e,arm,device = null) => {
    if (!trusted(e) || !audio || typeof arm !== 'boolean' || !deviceId(device)) throw new Error('Invalid input request');
    const session = audio;
    const request = ++inputRequest;
    // A disarm or a new selection revokes both outstanding permission prompts.
    const checkCurrent = () => {
      if (request !== inputRequest) throw new Error('Input request superseded');
      if (session !== audio || !trusted(e)) throw new Error('Session closed');
    };
    if (arm) {
      const choice = await dialog.showMessageBox(win,{message:'Use the microphone for recording takes and live sidechains?',buttons:['Cancel','Enable input'],cancelId:0,defaultId:0});
      checkCurrent();
      if (choice.response !== 1) throw new Error('Microphone access declined');
      if (process.platform === 'darwin' && !(await systemPreferences.askForMediaAccess('microphone')))
        throw new Error('Microphone permission denied');
    }
    checkCurrent();
    await session.input(arm,device);
  });
}

function installMixerPort({ contents, trusted }) {
  const workerTokens = new PcmRoutes();
  ipcMain.on('audio:command',(e,m) => {
    if (!trusted(e)) return;
    workerTokens.update(m);
    audio?.send(m);
    // Both lanes now converge on the same ordered pipe to the native mixer.
    if (audio && m?.t === 'pcmOpen' && workerTokens.accepts({t:'blk',track:m.track,token:m.token,t0:m.t0 ?? 0})) {
      contents.send('audio:event',{t:'pcmReady',track:m.track,token:m.token});
    }
  });
  // A dedicated PCM-only lane from a host worker. The normal encoder still checks every block.
  const mixerPorts = new Set();
  const closePorts = () => { workerTokens.clear(); for (const p of mixerPorts) p.close(); mixerPorts.clear(); };
  contents.on('render-process-gone',closePorts);
  contents.on('destroyed',closePorts);
  contents.on('did-start-navigation',(_e,_url,inPlace,main) => { if (main && !inPlace) closePorts(); });
  ipcMain.on('audio:mixer-port',(e) => {
    if (!trusted(e) || e.ports.length !== 1 || mixerPorts.size >= 16) {
      for (const port of e.ports) port.close();
      return;
    }
    const [port] = e.ports;
    mixerPorts.add(port);
    port.on('close', () => mixerPorts.delete(port));
    port.on('message', ({data}) => {
      if (mixerPorts.has(port) && workerTokens.accepts(data)) audio?.send(data);
    });
    port.start();
  });
  ipcMain.on('audio:ack',e => { if (trusted(e)) audio?.acknowledge(); });
}

function installAgentHandlers({ contents, url, trusted }) {
  // Connect an agent: the local MCP endpoint relays each tool call to this window and waits for its answer.
  const failCalls = reason => { for (const [, p] of calls) p.reject(new Error(reason)); calls.clear(); };
  contents.on('did-start-navigation',(_e,_url,inPlace,main) => { if (main && !inPlace) failCalls('Studio reloaded'); });
  mcp = mcpEndpoint({ profile, call: (name, input) => new Promise((resolve, reject) => {
    if (contents.isDestroyed() || contents.getURL() !== url) return reject(new Error('Studio is not open'));
    const id = ++callSeq;
    const timer = setTimeout(() => { calls.delete(id); reject(new Error('Studio did not answer in 120 s')); }, 120000);
    calls.set(id, { resolve: r => { clearTimeout(timer); resolve(r); }, reject: e => { clearTimeout(timer); reject(e); } });
    contents.send('agent:call', { id, name, input });
  }) });
  ipcMain.on('agent:result',(e,m) => {
    if (!trusted(e) || !m || !Number.isSafeInteger(m.id)) return;
    const p = calls.get(m.id);
    if (!p) return;
    calls.delete(m.id);
    p.resolve(m.ok === true ? { ok: true, result: m.result, ...(Array.isArray(m.media) ? { media: m.media } : {}) } : { ok: false, error: String(m.error ?? 'failed') });
  });
  // The page has no clipboard permission. Copy from here instead.
  ipcMain.handle('agent:copy',(e,text) => {
    if (!trusted(e) || typeof text !== 'string' || text.length > 1 << 22) throw new Error('Invalid copy');
    clipboard.writeText(text);
  });
  // The studio's own right-click menu: the window's edit commands on the focused field or the selection, as the
  // Edit menu runs them (the page itself cannot read or write the clipboard).
  const EDIT = new Set(['copy','cut','paste','selectAll']);
  ipcMain.handle('edit:run',(e,action) => {
    if (!trusted(e) || !EDIT.has(action)) throw new Error('Invalid edit');
    contents[action]();
  });
  ipcMain.handle('agent:mcp',async(e,on,tools) => {
    if (!trusted(e) || typeof on !== 'boolean') throw new Error('Invalid agent request');
    if (!on) { mcp.stop(); failCalls('Endpoint turned off'); return null; }
    return mcp.start(tools);
  });
}

function installCredentials(trusted) {
  // The system keystore (keystore.cjs) seals the studio's vault key, which seals every secret the studio keeps. The key
  // leaves the main process only to this window. `legacy`: nostr keys from before, for the studio to move over.
  const keys = keystore({dir:join(profile,'keystore'),legacyDir:join(profile,'nostr-keys')},osKeystore);
  const ks = (name,fn) => ipcMain.handle(`keystore:${name}`,(e,...a) => { if (!trusted(e)) throw new Error('Invalid keystore request'); return fn(...a); });
  ks('available',() => keys.available());
  ks('save',key => keys.save(key));
  ks('open',() => keys.open());
  ks('remove',() => keys.remove());
  ks('legacy-open',pubkey => keys.legacy.open(pubkey));
  ks('legacy-remove',pubkey => keys.legacy.remove(pubkey));
  // Sign in with ChatGPT: the host id, the sealed sign-in files (0600) and the loopback callback (chatgpt.cjs).
  chatgpt = chatgptHost(join(profile,'chatgpt'),{openExternal:u => shell.openExternal(u),fetch:(u,o) => net.fetch(u,o)});
  const cg = (name,fn) => ipcMain.handle(`chatgpt:${name}`,(e,...a) => { if (!trusted(e)) throw new Error('Invalid ChatGPT request'); return fn(...a); });
  cg('host',() => chatgpt.hostId());
  cg('read',id => chatgpt.read(id));
  cg('write',(id,data) => chatgpt.write(id,data === null ? null : JSON.parse(JSON.stringify(data))));
  cg('listen',() => chatgpt.listen());
  cg('open',url => chatgpt.open(url));
  cg('reopen',url => chatgpt.reopen(url));
  cg('cancel',() => chatgpt.cancel());
  cg('usage',() => chatgpt.usage());
  cg('auth',r => chatgpt.auth(r));
  // Plan API calls: the reply streams back to the page that asked, as chatgpt:api:event messages.
  ipcMain.handle('chatgpt:api',(e,req) => {
    if (!trusted(e)) throw new Error('Invalid ChatGPT request');
    const wc = e.sender;
    return chatgpt.api(req,(id,ev) => { if (!wc.isDestroyed()) wc.send('chatgpt:api:event',id,ev); });
  });
  cg('api-abort',id => chatgpt.abortApi(id));
}

async function open() {
  logNetworkRequests();
  server = await serve(join(__dirname, 'studio'), profile);
  const url = server.origin + '/';
  win = new BrowserWindow({
    show:!hiddenTest,
    title:'wubl',icon:join(__dirname,'icon.png'),width:1440,height:900,useContentSize:true,backgroundColor:'#0a0a0c',autoHideMenuBar:true,
    webPreferences:{
      preload:join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,
      additionalArguments: [
        ...(process.env.WUBL_SINK_WORKER === '1' ? ['--wubl-sink-worker'] : []),
        ...(process.env.WUBL_RUNTIME_WORKER === '1' ? ['--wubl-runtime-worker'] : []),
      ],
      nodeIntegrationInSubFrames:false,webviewTag:false,webSecurity:true,backgroundThrottling:false,
    },
  });
  const contents = win.webContents;
  const trusted = e => !contents.isDestroyed() && e.sender === contents &&
    e.senderFrame === contents.mainFrame && e.senderFrame.url === url;
  // No new windows. A link in an agent reply (http, https or mailto only) opens in the system browser instead,
  // and FEED's zap invoice (lightning: and a bolt11 invoice, nothing else) in the person's wallet.
  contents.setWindowOpenHandler(({url:to}) => {
    if (/^(https?:\/\/|mailto:|lightning:ln[a-z0-9]{20,2000}$)/i.test(to)) void shell.openExternal(to);
    return {action:'deny'};
  });
  contents.on('will-navigate',e => e.preventDefault());
  contents.on('will-attach-webview',e => e.preventDefault());
  installPushHandlers({ contents, url, trusted });
  installAudioHandlers({ contents, url, trusted });
  installMixerPort({ contents, trusted });
  installRelayPorts({ ipcMain, contents, trusted });
  installVerification({ ipcMain, contents, trusted });
  installAgentHandlers({ contents, url, trusted });
  installCredentials(trusted);
  await win.loadURL(url);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',() => { if (win) { win.restore(); win.focus(); } });
  app.on('before-quit',() => { stop(); server?.close(); mcp?.stop(); chatgpt?.close(); });
  app.whenReady().then(() => {
    // Set the menu rather than rely on a default: the Edit menu is what makes ⌘C ⌘X ⌘V ⌘A (and undo in text
    // fields) work in the window. No File menu (its Close would quit) and no reload (it would drop the session).
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{role:'appMenu'}] : []),
      {role:'editMenu'},
      {label:'View',submenu:[{role:'toggleDevTools'},{type:'separator'},{role:'resetZoom'},{role:'zoomIn'},{role:'zoomOut'},{type:'separator'},{role:'togglefullscreen'}]},
      {role:'windowMenu'},
    ]));
    return open();
  }).catch(e => {
    dialog.showErrorBox('wubl could not start',e.code === 'EADDRINUSE' ?
      'The saved local studio port is busy. Close the other listener and retry to keep access to your projects.' : e.message);
    app.quit();
  });
}
