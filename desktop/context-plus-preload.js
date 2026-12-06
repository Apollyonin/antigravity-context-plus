'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('contextPlusBridge', {
  copyText: (text) => ipcRenderer.invoke('acp:copy-text', String(text ?? '')),
  closeWindow: () => ipcRenderer.send('acp:close-editor')
});
