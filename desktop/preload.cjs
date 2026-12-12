const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gardenDesktop', {
    openGarden: () => ipcRenderer.send('garden:open'),
    resize: height => ipcRenderer.send('garden:resize', height),
    dismiss: () => ipcRenderer.send('garden:dismiss'),
});
