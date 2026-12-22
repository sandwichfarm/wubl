const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  let subscribed = false;
  window.addEventListener('message', e => {
    if (!e.isTrusted || e.source !== window || e.origin !== window.location.origin) return;
    if (e.data?.type === 'wubl.mixer.attach' && e.ports.length === 1) {
      ipcRenderer.postMessage('audio:mixer-port', null, [e.ports[0]]);
    } else if (e.data?.type === 'wubl.verify.attach' && e.ports.length === 1) {
      ipcRenderer.postMessage('nip5d:verify-port', null, [e.ports[0]]);
    } else if (e.data?.type === 'wubl.relay.attach' && e.ports.length === 2) {
      ipcRenderer.postMessage('relay:port', e.data.owner, [e.ports[0], e.ports[1]]);
    }
  });
  contextBridge.exposeInMainWorld('wublRelay', true);
  contextBridge.exposeInMainWorld('wublVerification', true);
  contextBridge.exposeInMainWorld('wublAudio', {
    sinkWorker: process.argv.includes('--wubl-sink-worker'),
    runtimeWorker: process.argv.includes('--wubl-runtime-worker'),
    /** `output`: the kept output device's id, or null for the system default. */
    start(receive, output = null) {
      if (subscribed) throw new Error('Audio already started');
      subscribed = true;
      ipcRenderer.on('audio:event', (_event, data) => {
        try { receive(data); }
        finally { if (data.t === 'clock') ipcRenderer.send('audio:ack'); }
      });
      return ipcRenderer.invoke('audio:start',output);
    },
    send(message) { ipcRenderer.send('audio:command',message); },
    async reservePush(on) {
      const error = await ipcRenderer.invoke('audio:reserve-push', on);
      if (error) throw new Error(error);
    },
    input(arm, device = null) { return ipcRenderer.invoke('audio:input',arm,device); },
    /** The sound devices there are: { outputs, inputs }. */
    devices() { return ipcRenderer.invoke('audio:devices'); },
    /** Play to this output (null: the system default). An `output` event says where the sound goes then. */
    /** Lift the system's mute from the output that plays. */
    unmute() { return ipcRenderer.invoke('audio:unmute'); },
    output(device) { return ipcRenderer.invoke('audio:output',device); },
    /** Start the audio engine again now (RETRY): resolves to whether a restart began. */
    restart() { return ipcRenderer.invoke('audio:restart'); },
  });
  // Plan API replies stream back by request id; each request's listener is registered before it is sent.
  const apiListeners = new Map();
  ipcRenderer.on('chatgpt:api:event', (_e, id, ev) => {
    const fn = apiListeners.get(id);
    if (!fn) return;
    if (ev?.type !== 'chunk') apiListeners.delete(id);
    fn(ev);
  });
  contextBridge.exposeInMainWorld('wublChatGPT', {
    /** This install's `ext_agent_host_id`, made once before the first sign-in. */
    host() { return ipcRenderer.invoke('chatgpt:host'); },
    /** A connection's sealed sign-in record (or null), kept in a 0600 file. */
    read(id) { return ipcRenderer.invoke('chatgpt:read', id); },
    write(id, data) { return ipcRenderer.invoke('chatgpt:write', id, data); },
    /** Start the 127.0.0.1 callback listener; resolves to its port. */
    listen() { return ipcRenderer.invoke('chatgpt:listen'); },
    /** Open the system browser at OpenAI's authorize URL; resolves to the callback's query. */
    open(url) { return ipcRenderer.invoke('chatgpt:open', url); },
    reopen(url) { return ipcRenderer.invoke('chatgpt:reopen', url); },
    cancel() { return ipcRenderer.invoke('chatgpt:cancel'); },
    /** Open ChatGPT's usage settings in the system browser. */
    usage() { return ipcRenderer.invoke('chatgpt:usage'); },
    /** A request to OpenAI's sign-in endpoints, made by the main process: { url, method, body } → { status, body }. */
    auth(req) { return ipcRenderer.invoke('chatgpt:auth', req); },
    /**
     * A ChatGPT plan API call (GET /v1/models or POST /v1/responses), made by the main process:
     * { id, path, method, token, body } → { status, headers }; the body arrives as onEvent({ type: 'chunk', data }), then 'end' or 'error'.
     */
    api(req, onEvent) {
      const id = req?.id;
      apiListeners.set(id, onEvent);
      return ipcRenderer.invoke('chatgpt:api', req).catch(e => { apiListeners.delete(id); throw e; });
    },
    apiAbort(id) { apiListeners.delete(id); return ipcRenderer.invoke('chatgpt:api-abort', id); },
  });
  contextBridge.exposeInMainWorld('wublKeystore', {
    /** True when the OS keystore can seal the studio's vault key (not on Linux's basic_text backend). */
    available() { return ipcRenderer.invoke('keystore:available'); },
    /** Keep the vault key: 32 bytes, base64. */
    save(key) { return ipcRenderer.invoke('keystore:save', key); },
    /** The vault key, or null when none is kept. */
    open() { return ipcRenderer.invoke('keystore:open'); },
    remove() { return ipcRenderer.invoke('keystore:remove'); },
    /** Nostr keys kept one file per pubkey before the vault held them: read and removed, never written. */
    legacy: {
      open(pubkey) { return ipcRenderer.invoke('keystore:legacy-open', pubkey); },
      remove(pubkey) { return ipcRenderer.invoke('keystore:legacy-remove', pubkey); },
    },
  });
  contextBridge.exposeInMainWorld('wublEdit', {
    /** The window's own copy, cut, paste or select all, for the studio's right-click menu. */
    run(action) { return ipcRenderer.invoke('edit:run', action); },
  });
  let answering = false;
  contextBridge.exposeInMainWorld('wublAgent', {
    /** Turn the local MCP endpoint on (with the studio's tool list) or off. Resolves to { url, token } or null. */
    mcp(on, tools) { return ipcRenderer.invoke('agent:mcp', on, on ? tools : undefined); },
    /** Put the endpoint's URL, token or setup command on the clipboard. */
    copy(text) { return ipcRenderer.invoke('agent:copy', text); },
    /** Answer the endpoint's tool calls: `run(name, input)` resolves to { ok, result } or { ok: false, error }. */
    serve(run) {
      if (answering) throw new Error('Already answering');
      answering = true;
      ipcRenderer.on('agent:call', async (_event, m) => {
        let r;
        try { r = await run(m.name, m.input); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
        let result = r.ok ? r.result : undefined;
        try { result = JSON.parse(JSON.stringify(result ?? null)); } catch { r = { ok: false, error: 'result is not JSON' }; }
        const media = r.ok && Array.isArray(r.media) ? r.media.filter((x) => x && typeof x.data === 'string').map((x) => ({ type: x.type, mime: x.mime, data: x.data })) : undefined;
        ipcRenderer.send('agent:result', { id: m.id, ok: r.ok, result, error: r.error, ...(media && media.length ? { media } : {}) });
      });
    },
  });
}
