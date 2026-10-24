const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  security: {
    verifyPIN: (pin) => ipcRenderer.invoke('security:verifyPIN', pin),
    setPIN: (pin) => ipcRenderer.invoke('security:setPIN', pin),
    changePIN: (currentPIN, newPIN) => ipcRenderer.invoke('security:changePIN', currentPIN, newPIN),
    pinSetupComplete: () => ipcRenderer.send('security:pinSetupComplete'),
    skipPINSetup: () => ipcRenderer.send('security:skipPINSetup')
  },
  i18n: {
    getTranslations: () => ipcRenderer.invoke('i18n:getTranslations')
  }
});
