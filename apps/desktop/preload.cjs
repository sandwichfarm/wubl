const { contextBridge, ipcRenderer } = require('electron');

if (process.isMainFrame) {
  let subscribed = false;
  contextBridge.exposeInMainWorld('wublAudio', {
    start(receive) {
      if (subscribed) throw new Error('Audio already started');
      subscribed = true;
      ipcRenderer.on('audio:event', (_event, data) => {
        try { receive(data); }
        finally { if (data.t === 'clock') ipcRenderer.send('audio:ack'); }
      });
      return ipcRenderer.invoke('audio:start');
    },
    send(message) { ipcRenderer.send('audio:command',message); },
    input(arm) { return ipcRenderer.invoke('audio:input',arm); },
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
