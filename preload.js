const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wb', {
  chooseDocument: () => ipcRenderer.invoke('choose-document'),
  chooseImage: () => ipcRenderer.invoke('choose-image'),
  openDocumentPath: (filePath) => ipcRenderer.invoke('open-document-path', filePath),
  ocrImage: (filePath) => ipcRenderer.invoke('ocr-image', filePath),
  readImage: (filePath) => ipcRenderer.invoke('read-image', filePath),
  saveBoard: (payload, defaultName) => ipcRenderer.invoke('save-board', payload, defaultName),
  openBoard: () => ipcRenderer.invoke('open-board'),
  exportPng: (dataUrl) => ipcRenderer.invoke('export-png', dataUrl),
  exportFiles: (options) => ipcRenderer.invoke('export-files', options),
  win: {
    minimize: () => ipcRenderer.send('win-minimize'),
    maximize: () => ipcRenderer.send('win-maximize'),
    close: () => ipcRenderer.send('win-close'),
    setAlwaysOnTop: (flag) => ipcRenderer.send('win-always-on-top', flag),
    setFullscreen: (flag) => ipcRenderer.send('win-fullscreen', flag),
    resize: (width, height) => ipcRenderer.send('win-resize', width, height),
    getBounds: () => ipcRenderer.invoke('win-get-bounds'),
    onState: (callback) => {
      ipcRenderer.on('window-state', (_event, state) => callback(state));
    },
  },
});
