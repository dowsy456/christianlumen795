'use strict';
const { contextBridge, ipcRenderer } = require('electron');
ipcRenderer.on('chat-tray:visible', (_event, visible) => {
  if (document.documentElement) document.documentElement.dataset.trayVisible = visible ? '1' : '0';
});
contextBridge.exposeInMainWorld('chatTray', Object.freeze({ onState(callback) { ipcRenderer.on('chat-tray:state', (_event, state) => callback(state)); }, command: value => ipcRenderer.invoke('chat-tray:command', value) }));
