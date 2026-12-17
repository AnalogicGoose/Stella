'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('panelHost', {
  onContent: fn => {
    const listener = (_event, content) => fn(content);
    ipcRenderer.on('panel:content', listener);
    return () => ipcRenderer.removeListener('panel:content', listener);
  },
  close: () => ipcRenderer.send('panel:close'),
  pin: on => ipcRenderer.send('panel:pin', on === true),
  fit: height => ipcRenderer.send('panel:fit', Number(height)),
  openLink: url => ipcRenderer.invoke('panel:link', String(url)),
});
