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
}
