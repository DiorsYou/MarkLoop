'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Minimal least-privilege preload bridge for floating desktop sticky windows.
 */
contextBridge.exposeInMainWorld('markloopSticky', {
  setAlwaysOnTop: (pinned) => ipcRenderer.invoke('desktop:sticky-set-pinned', Boolean(pinned)),
  close: () => ipcRenderer.invoke('desktop:sticky-close'),
});
