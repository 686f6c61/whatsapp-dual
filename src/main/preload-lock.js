/**
 * WhatsApp Dual - Lock Screen Preload Script
 *
 * @author 686f6c61
 * @license MIT
 * @repository https://github.com/686f6c61/whatsapp-dual
 *
 * This preload script provides secure IPC communication between
 * the lock screen renderer process and the main process.
 * It exposes only the necessary security APIs via contextBridge.
 */

const { contextBridge, ipcRenderer } = require('electron');

// =============================================================================
// Expose Security API to Renderer
// =============================================================================

contextBridge.exposeInMainWorld('electronAPI', {
  security: {
    unlock: (pin) => ipcRenderer.invoke('security:unlock', pin),
    checkLockout: () => ipcRenderer.invoke('security:checkLockout'),
    resetApp: () => ipcRenderer.invoke('security:resetApp')
  },

  // i18n operations (Q8 — lock screen translations)
  i18n: {
    getTranslations: () => ipcRenderer.invoke('i18n:getTranslations')
  },

  // Preferences needed to paint the lock screen (theme)
  ui: {
    getPreferences: () => ipcRenderer.invoke('ui:getPreferences'),
    onThemeChanged: (callback) => {
      ipcRenderer.removeAllListeners('settings:themeChanged');
      ipcRenderer.on('settings:themeChanged', (_event, theme) => callback(theme));
    }
  }
});
