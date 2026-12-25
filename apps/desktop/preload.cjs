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
});
