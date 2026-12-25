const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('atelio', {
  /** 창의 한 부분을 보이는 그대로 찍는다. */
  capture: (rect) => ipcRenderer.invoke('capture', rect),
  /** 게임 자리를 0.125초마다 담아 방금 전 8초를 기억한다. 자리가 없으면 그만둔다. */
  watch: (rect) => ipcRenderer.send('watch', rect),
  /** 창이 따로 뜨는 게임을 붙일 자리와, 앱 창이 움직였다는 소식 */
  place: (rect) => ipcRenderer.invoke('place', rect),
  front: () => ipcRenderer.send('front'),
  onWindow: (work) => { const hear = (_, name) => work(name); ipcRenderer.on('window', hear); return () => ipcRenderer.removeListener('window', hear); },
  rewind: () => ipcRenderer.invoke('rewind'),
  notify: (note) => ipcRenderer.send('notify', note),
  pickFolder: (title) => ipcRenderer.invoke('pick-folder', title),
  onGo: (work) => ipcRenderer.on('go', (_, to) => work(to)),
});
