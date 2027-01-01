'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Exposes the narrow, typed DesktopBridge contract defined in
 * `packages/shared/src/index.ts` onto `window.learningOSDesktop`.
 */
contextBridge.exposeInMainWorld('learningOSDesktop', {
  isDesktop: true,
  platform: process.platform,
  pickFiles: () => ipcRenderer.invoke('desktop:pick-files'),
  pickFolder: () => ipcRenderer.invoke('desktop:pick-folder'),
  revealInExplorer: (localPath) => ipcRenderer.invoke('desktop:reveal', localPath),
  floatSticky: (sticky) => ipcRenderer.invoke('desktop:float-sticky', sticky),
  listCaptureSources: () => ipcRenderer.invoke('desktop:list-capture-sources'),
  selectCaptureSource: (sourceId) => ipcRenderer.invoke('desktop:select-capture-source', sourceId),
  captureCurrentView: () => ipcRenderer.invoke('desktop:capture-app-view'),
  getCloseBehavior: () => ipcRenderer.invoke('desktop:get-close-behavior'),
  setCloseBehavior: (behavior) => ipcRenderer.invoke('desktop:set-close-behavior', behavior),
  setWindowBackgroundColor: (hex) => ipcRenderer.invoke('desktop:set-window-bg', hex),
  onCloseRequested: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = () => {
      try {
        handler();
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:close-requested', listener);
    return () => {
      ipcRenderer.removeListener('desktop:close-requested', listener);
    };
  },
  respondCloseRequest: (decision) => ipcRenderer.invoke('desktop:respond-close-request', decision),
  onCloseBehaviorChanged: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, behavior) => {
      try {
        handler(behavior);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:close-behavior-changed', listener);
    return () => {
      ipcRenderer.removeListener('desktop:close-behavior-changed', listener);
    };
  },
  onContextAction: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        handler(payload);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:context-action', listener);
    return () => {
      ipcRenderer.removeListener('desktop:context-action', listener);
    };
  },
  openDesktopPet: (pet) => ipcRenderer.invoke('desktop:pet-open', pet),
  updateDesktopPet: (pet) => ipcRenderer.invoke('desktop:pet-update-state', pet),
  closeDesktopPet: () => ipcRenderer.invoke('desktop:pet-close-from-main'),
  isDesktopPetOpen: () => ipcRenderer.invoke('desktop:pet-is-open'),
  onDesktopPetEvent: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        handler(payload);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:pet-event', listener);
    return () => {
      ipcRenderer.removeListener('desktop:pet-event', listener);
    };
  },
  getTunnelStatus: () => ipcRenderer.invoke('desktop:tunnel-status'),
  startTunnel: (opts) => ipcRenderer.invoke('desktop:tunnel-start', opts),
  stopTunnel: () => ipcRenderer.invoke('desktop:tunnel-stop'),
  pickTunnelBinary: () => ipcRenderer.invoke('desktop:tunnel-pick-binary'),
  onTunnelStatusChanged: (handler) => {
    if (typeof handler !== 'function') return () => {};
    const listener = (_event, status) => {
      try {
        handler(status);
      } catch {
        // Ignore renderer callback errors
      }
    };
    ipcRenderer.on('desktop:tunnel-status-changed', listener);
    return () => {
      ipcRenderer.removeListener('desktop:tunnel-status-changed', listener);
    };
  },
});
