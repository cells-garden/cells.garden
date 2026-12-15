const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gardenDesktop', {
    dev: process.argv.includes('--garden-dev'),
    onCapture: callback => { ipcRenderer.on('garden:capture', () => callback()); },
    openGarden: () => ipcRenderer.send('garden:open'),
    resize: height => ipcRenderer.send('garden:resize', height),
    dismiss: () => ipcRenderer.send('garden:dismiss'),
});
