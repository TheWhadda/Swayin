const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('cacheSetup', action => ipcRenderer.invoke('cache-setup',action));
