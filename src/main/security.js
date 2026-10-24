/**
 * WhatsApp Dual - Security Module (facade)
 *
 * Thin entry point that wires the three focused sub-modules together
 * and re-exports their public API so that nothing else in the codebase
 * needs to change its imports.
 *
 * Sub-modules:
 *   security/pin-manager.js        - PIN CRUD + failed-attempts / lockout
 *   security/lock-controller.js    - auto-lock timer + power-monitor events
 *   security/session-protection.js - file permissions, integrity, secure delete
 *
 * @author 686f6c61
 * @license MIT
 * @repository https://github.com/686f6c61/whatsapp-dual
 */

const { ipcMain } = require('electron');

const { isAuthorizedSender } = require('./sender-validation');
const { isWhatsAppURL } = require('./view-manager');
const pinManager = require('./security/pin-manager');
const lockController = require('./security/lock-controller');
const sessionProtection = require('./security/session-protection');

// ---------------------------------------------------------------------------
// Store — shared across sub-modules
// ---------------------------------------------------------------------------
let store = null;

/**
 * Initialize the security module with the shared store instance.
 * Propagates the store to every sub-module that needs it and wires
 * cross-module dependencies (lock-controller needs isPINEnabled/verifyPIN,
 * pin-manager needs secureDeleteAllSessions for paranoia mode, etc.).
 *
 * @param {object} sharedStore - The electron-store instance from main.js
 */
function initStore(sharedStore) {
  store = sharedStore;

  // 1) PIN manager gets the store first (other modules depend on it);
  //    paranoia mode calls secureDeleteAllSessions from session-protection
  pinManager.inject({
    store: sharedStore,
    secureDeleteAllSessions: sessionProtection.secureDeleteAllSessions,
  });

  // 2) Lock controller needs PIN helpers + store + defaults
  lockController.inject({
    isPINEnabled: pinManager.isPINEnabled,
    verifyPIN: pinManager.verifyPIN,
    store: sharedStore,
    SECURITY_DEFAULTS: pinManager.SECURITY_DEFAULTS,
  });

  // 3) Session protection needs store + resetFailedAttempts
  sessionProtection.inject({
    store: sharedStore,
    resetFailedAttempts: pinManager.resetFailedAttempts,
  });
}

function setBeforeSessionDelete(callback) {
  sessionProtection.inject({
    store,
    resetFailedAttempts: pinManager.resetFailedAttempts,
    beforeDelete: callback,
  });
}

// ---------------------------------------------------------------------------
// Settings (touch multiple domains, so they stay in the facade)
// ---------------------------------------------------------------------------

/**
 * Get all security settings.
 *
 * @returns {object} Security settings
 */
function getSecuritySettings() {
  const DEFAULTS = pinManager.SECURITY_DEFAULTS;
  return {
    pinEnabled: store.get('security.pinEnabled', DEFAULTS.pinEnabled),
    pinSet: pinManager.isPINSet(),
    autoLockEnabled: store.get('security.autoLockEnabled', DEFAULTS.autoLockEnabled),
    autoLockTimeout: store.get('security.autoLockTimeout', DEFAULTS.autoLockTimeout),
    lockOnSuspend: store.get('security.lockOnSuspend', DEFAULTS.lockOnSuspend),
    lockOnScreenLock: store.get('security.lockOnScreenLock', DEFAULTS.lockOnScreenLock),
    maxAttempts: store.get('security.maxAttempts', DEFAULTS.maxAttempts),
    lockoutDuration: store.get('security.lockoutDuration', DEFAULTS.lockoutDuration),
    deleteOnMaxAttempts: store.get('security.deleteOnMaxAttempts', DEFAULTS.deleteOnMaxAttempts)
  };
}

/**
 * Update security settings.
 *
 * @param {object} settings - Settings to update
 */
const SECURITY_VALIDATORS = {
  autoLockEnabled: (v) => typeof v === 'boolean',
  autoLockTimeout: (v) => Number.isInteger(v) && v >= 1 && v <= 30,
  lockOnSuspend: (v) => typeof v === 'boolean',
  lockOnScreenLock: (v) => typeof v === 'boolean',
  maxAttempts: (v) => Number.isInteger(v) && v >= 3 && v <= 20,
  lockoutDuration: (v) => Number.isInteger(v) && v >= 1 && v <= 120,
  deleteOnMaxAttempts: (v) => typeof v === 'boolean',
};

function saveSecuritySettings(settings) {
  if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) return false;

  const updates = {};
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'pinEnabled') {
      if (typeof value !== 'boolean') return false;
      if (value && !pinManager.isPINSet()) return false;
      if (!value && pinManager.isPINEnabled()) return false;
    } else {
      if (!SECURITY_VALIDATORS[key]?.(value)) return false;
    }
    updates[key] = value;
  }

  store.set('security', { ...store.get('security', {}), ...updates });
  lockController.resetLockTimer();
  return true;
}

function updateSecuritySettings(settings) {
  return saveSecuritySettings(settings);
}

// ---------------------------------------------------------------------------
// IPC handlers (wire IPC to all sub-modules)
// ---------------------------------------------------------------------------

/**
 * Register IPC handlers for security operations.
 *
 * @param {Function} getWindows - Returns settings, lock, pinSetup, setup mode and remote views
 */
function registerIPCHandlers(getWindows) {
  const localPages = {
    settings: '/renderer/settings.html',
    lock: '/renderer/lock.html',
    pinSetup: '/renderer/lock-setup.html',
  };

  function validateSender(event, roles, { requireUnlocked = false } = {}) {
    const windows = getWindows();
    const allowed = {};
    for (const role of roles) allowed[role] = windows[role];
    if (!isAuthorizedSender(event, allowed)) return false;
    if (requireUnlocked && lockController.isAppLocked()) return false;

    const url = event.sender.getURL();
    return roles.some((role) => {
      if (role === 'views') return isWhatsAppURL(url);
      if (role === 'main') return url === '';
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'file:' && parsed.pathname.endsWith(localPages[role]);
      } catch {
        return false;
      }
    });
  }

  const unauthorized = () => ({ success: false, message: 'Unauthorized' });
  const validPIN = (pin) => typeof pin === 'string' && /^\d{4,8}$/.test(pin);

  ipcMain.handle('security:isPINSet', (event) => {
    return validateSender(event, ['settings', 'pinSetup'], { requireUnlocked: true })
      ? pinManager.isPINSet()
      : false;
  });
  ipcMain.handle('security:isPINEnabled', (event) => {
    return validateSender(event, ['settings', 'pinSetup'], { requireUnlocked: true })
      ? pinManager.isPINEnabled()
      : false;
  });
  ipcMain.handle('security:setPIN', (event, pin) => {
    if (getWindows().pinSetupMode !== 'setup'
      || !validateSender(event, ['pinSetup'], { requireUnlocked: true })) return unauthorized();
    if (!validPIN(pin)) return { success: false, message: 'Invalid input' };
    const success = pinManager.setPIN(pin);
    if (success) lockController.resetLockTimer();
    return { success };
  });
  ipcMain.handle('security:verifyPIN', (event, pin) => {
    if (!validateSender(event, ['pinSetup'], { requireUnlocked: true })) return unauthorized();
    if (!validPIN(pin)) return { success: false, message: 'Invalid input' };
    return pinManager.verifyPIN(pin);
  });
  ipcMain.handle('security:changePIN', (event, currentPIN, newPIN) => {
    if (getWindows().pinSetupMode !== 'change'
      || !validateSender(event, ['pinSetup'], { requireUnlocked: true })) return unauthorized();
    if (!validPIN(currentPIN) || !validPIN(newPIN)) return { success: false, message: 'Invalid input' };
    return pinManager.changePIN(currentPIN, newPIN);
  });
  ipcMain.handle('security:removePIN', (event, pin) => {
    if (!validateSender(event, ['settings'], { requireUnlocked: true })) return unauthorized();
    if (!validPIN(pin)) return { success: false, message: 'Invalid input' };
    const result = pinManager.removePIN(pin);
    if (result.success) lockController.resetLockTimer();
    return result;
  });
  ipcMain.handle('security:isLocked', (event) => {
    return validateSender(event, ['settings', 'lock']) ? lockController.isAppLocked() : true;
  });
  ipcMain.handle('security:unlock', (event, pin) => {
    if (!validateSender(event, ['lock'])) return unauthorized();
    if (!validPIN(pin)) return { success: false, message: 'Invalid input' };
    return lockController.unlockApp(pin);
  });
  ipcMain.handle('security:lock', (event) => {
    if (!validateSender(event, ['settings'], { requireUnlocked: true })) return false;
    lockController.lockApp();
    return true;
  });
  ipcMain.handle('security:checkLockout', (event) => {
    return validateSender(event, ['lock'])
      ? pinManager.checkLockout()
      : { locked: true, remainingTime: 0 };
  });
  ipcMain.handle('security:getSettings', (event) => {
    return validateSender(event, ['settings'], { requireUnlocked: true })
      ? getSecuritySettings()
      : null;
  });
  ipcMain.handle('security:updateSettings', (event, settings) => {
    if (!validateSender(event, ['settings'], { requireUnlocked: true })) return false;
    return updateSecuritySettings(settings);
  });
  ipcMain.handle('security:saveSettings', (event, settings) => {
    if (!validateSender(event, ['settings'], { requireUnlocked: true })) return false;
    return saveSecuritySettings(settings);
  });
  ipcMain.handle('security:resetApp', async (event) => {
    if (!validateSender(event, ['lock'])) return false;
    return await sessionProtection.resetApp();
  });
  ipcMain.on('security:activity', (event) => {
    if (!validateSender(event, ['views'], { requireUnlocked: true })) return;
    lockController.resetLockTimer();
  });
}

// ---------------------------------------------------------------------------
// Module exports — same public API as before
// ---------------------------------------------------------------------------
module.exports = {
  // Init
  initStore,
  setBeforeSessionDelete,

  // PIN (from pin-manager)
  isPINSet: pinManager.isPINSet,
  isPINEnabled: pinManager.isPINEnabled,
  setPIN: pinManager.setPIN,
  verifyPIN: pinManager.verifyPIN,
  changePIN: pinManager.changePIN,
  removePIN: pinManager.removePIN,

  // Lock (from lock-controller)
  initAutoLock: lockController.initAutoLock,
  resetLockTimer: lockController.resetLockTimer,
  lockApp: lockController.lockApp,
  unlockApp: lockController.unlockApp,
  isAppLocked: lockController.isAppLocked,

  // File protection (from session-protection)
  secureSessionFiles: sessionProtection.secureSessionFiles,
  saveSessionHashes: sessionProtection.saveSessionHashes,
  verifySessionIntegrity: sessionProtection.verifySessionIntegrity,
  showIntegrityWarning: sessionProtection.showIntegrityWarning,

  // Secure delete (from session-protection)
  secureDeleteSession: sessionProtection.secureDeleteSession,
  secureDeleteAllSessions: sessionProtection.secureDeleteAllSessions,
  resetApp: sessionProtection.resetApp,

  // Settings (facade)
  getSecuritySettings,
  updateSecuritySettings,

  // IPC (facade)
  registerIPCHandlers,

  // Constants (from pin-manager)
  SECURITY_DEFAULTS: pinManager.SECURITY_DEFAULTS,
};
