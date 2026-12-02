const { contextBridge, ipcRenderer, webUtils } = require("electron");
contextBridge.exposeInMainWorld("chatOllamaDesktop", {
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  // The path of a file the user dropped or chose; only files they picked.
  pathForFile: (file) => webUtils.getPathForFile(file),
});
