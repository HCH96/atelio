const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atelio', {
  /** 창의 한 부분을 보이는 그대로 찍는다. */
  capture: (rect) => ipcRenderer.invoke('capture', rect),
  notify: (note) => ipcRenderer.send('notify', note),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  onGo: (work) => ipcRenderer.on('go', (_, to) => work(to)),
});
