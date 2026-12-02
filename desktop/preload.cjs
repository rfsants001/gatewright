const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gatewright", {
  request: (method, params) => ipcRenderer.invoke("gate:request", method, params),
  chooseFolder: (options) => ipcRenderer.invoke("gate:folder", options),
  initialProject: () => ipcRenderer.invoke("gate:initial-project"),
  openTerminal: (askId) => ipcRenderer.invoke("gate:open-terminal", askId),
  copyCommand: (askId) => ipcRenderer.invoke("gate:copy-command", askId),
  onEvent(callback) {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on("gate:state", listener);
    return () => ipcRenderer.removeListener("gate:state", listener);
  },
});
