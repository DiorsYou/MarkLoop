'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Minimal least-privilege preload bridge for floating desktop sticky windows.
 */
contextBridge.exposeInMainWorld('markloopSticky', {
  setAlwaysOnTop: (pinned) => ipcRenderer.invoke('desktop:sticky-set-pinned', Boolean(pinned)),
  close: () => ipcRenderer.invoke('desktop:sticky-close'),
  onUpdate: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        handler(payload);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:sticky-update', listener);
    return () => {
      ipcRenderer.removeListener('desktop:sticky-update', listener);
    };
  },
});
