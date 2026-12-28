'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Minimal least-privilege preload bridge for the frameless transparent
 * always-on-top desktop pet window.
 */
contextBridge.exposeInMainWorld('petBridge', {
  setPosition: (x, y) => ipcRenderer.send('desktop:pet-set-position', { x, y }),
  getPosition: () => ipcRenderer.invoke('desktop:pet-get-position'),
  savePosition: (x, y) => ipcRenderer.invoke('desktop:pet-save-position', { x, y }),
  openContextMenu: () => ipcRenderer.invoke('desktop:pet-context-menu'),
  focusMain: () => ipcRenderer.invoke('desktop:pet-focus-main'),
  closePet: () => ipcRenderer.invoke('desktop:pet-close'),
  notifyPoked: () => ipcRenderer.send('desktop:pet-poked'),
  switchNextMascot: () => ipcRenderer.invoke('desktop:pet-switch-next'),
  sendChat: (payload) => ipcRenderer.invoke('desktop:pet-chat', payload),
  setChatExpanded: (expanded) => ipcRenderer.invoke('desktop:pet-set-chat-expanded', Boolean(expanded)),
  openSettings: () => ipcRenderer.invoke('desktop:pet-open-settings'),
  onPowerState: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        handler(payload);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:pet-power', listener);
    return () => {
      ipcRenderer.removeListener('desktop:pet-power', listener);
    };
  },
  onOpenChat: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = () => {
      try {
        handler();
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:pet-open-chat', listener);
    return () => {
      ipcRenderer.removeListener('desktop:pet-open-chat', listener);
    };
  },
  onUpdate: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        handler(payload);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:pet-update', listener);
    return () => {
      ipcRenderer.removeListener('desktop:pet-update', listener);
    };
  },
});
