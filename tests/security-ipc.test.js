import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const handlers = {};
let security;
let Store;

function contents(id, url) {
  let currentURL = url;
  return {
    id,
    isDestroyed: () => false,
    getURL: () => currentURL,
    setURL: (value) => { currentURL = value; },
  };
}

const settingsWC = contents('settings', 'file:///app/src/renderer/settings.html');
const setupWC = contents('setup', 'file:///app/src/renderer/lock-setup.html');
const lockWC = contents('lock', 'file:///app/src/renderer/lock.html');
const viewWC = contents('view', 'https://web.whatsapp.com/');
const destroyedWC = { id: 'dead', isDestroyed: () => true, getURL: () => '' };
const strangerWC = contents('rogue', 'file:///app/src/renderer/settings.html');

const windowsMap = {
  settings: { webContents: settingsWC },
  pinSetup: { webContents: setupWC },
  pinSetupMode: 'setup',
  lock: { webContents: lockWC },
  views: [{ webContents: viewWC }],
  dead: { webContents: destroyedWC },
};

const settingsEvent = { sender: settingsWC };
const setupEvent = { sender: setupWC };
const lockEvent = { sender: lockWC };
const viewEvent = { sender: viewWC };

beforeAll(() => {
  const electron = require_('electron');
  electron.ipcMain.handle = (channel, fn) => { handlers[channel] = fn; };
  electron.ipcMain.on = (channel, fn) => { handlers[channel] = fn; };
  security = require_('../src/main/security.js');
  Store = require_('electron-store');
});

beforeEach(() => {
  global.__testStoreData = new Map();
  windowsMap.pinSetupMode = 'setup';
  settingsWC.setURL('file:///app/src/renderer/settings.html');
  security.initStore(new Store());
  security.registerIPCHandlers(() => windowsMap);
  require_('../src/main/security/lock-controller.js').resetLockState();
});

describe('security IPC role authorization', () => {
  it('rejects unknown and destroyed senders', () => {
    expect(handlers['security:setPIN']({ sender: strangerWC }, '1234')).toEqual({
      success: false,
      message: 'Unauthorized',
    });
    expect(handlers['security:setPIN']({ sender: destroyedWC }, '1234')).toEqual({
      success: false,
      message: 'Unauthorized',
    });
  });

  it('allows PIN creation only from an active setup flow', () => {
    expect(handlers['security:setPIN'](lockEvent, '1234').success).toBe(false);
    expect(handlers['security:setPIN'](settingsEvent, '1234').success).toBe(false);
    expect(handlers['security:setPIN'](viewEvent, '1234').success).toBe(false);
    expect(handlers['security:setPIN'](setupEvent, '1234')).toEqual({ success: true });
    expect(security.isPINSet()).toBe(true);

    windowsMap.pinSetupMode = 'change';
    expect(handlers['security:setPIN'](setupEvent, '5678').success).toBe(false);
    expect(security.verifyPIN('1234').success).toBe(true);
  });

  it('rejects a known window after navigation to an unexpected origin', () => {
    settingsWC.setURL('https://attacker.example/');
    expect(handlers['security:getSettings'](settingsEvent)).toBeNull();
    expect(handlers['security:saveSettings'](settingsEvent, {})).toBe(false);
  });

  it('does not authorize remote views or lock for privileged operations', async () => {
    expect(handlers['security:saveSettings'](viewEvent, { autoLockTimeout: 10 })).toBe(false);
    await expect(handlers['security:resetApp'](viewEvent)).resolves.toBe(false);
    expect(handlers['security:saveSettings'](lockEvent, { autoLockTimeout: 10 })).toBe(false);
    expect(handlers['security:changePIN'](lockEvent, '1234', '5678').success).toBe(false);
    expect(handlers['security:unlock'](settingsEvent, '1234').success).toBe(false);
  });

  it('validates PIN format after authorizing the sender', () => {
    expect(handlers['security:setPIN'](setupEvent, 1234)).toEqual({
      success: false,
      message: 'Invalid input',
    });
    expect(handlers['security:setPIN'](setupEvent, '12a4')).toEqual({
      success: false,
      message: 'Invalid input',
    });
    expect(handlers['security:verifyPIN'](setupEvent, '123456789')).toEqual({
      success: false,
      message: 'Invalid input',
    });
  });
});

describe('security settings contracts', () => {
  it('updates valid settings from settings only', () => {
    expect(handlers['security:updateSettings'](settingsEvent, { autoLockTimeout: 10 })).toBe(true);
    expect(security.getSecuritySettings().autoLockTimeout).toBe(10);
    expect(handlers['security:updateSettings'](setupEvent, { autoLockTimeout: 20 })).toBe(false);
  });

  it('rejects the whole payload when any value is invalid', () => {
    expect(handlers['security:saveSettings'](settingsEvent, {
      autoLockTimeout: 15,
      pinEnabled: 'yes',
    })).toBe(false);
    expect(security.getSecuritySettings().autoLockTimeout).not.toBe(15);
  });

  it('cannot enable PIN before one exists', () => {
    expect(handlers['security:saveSettings'](settingsEvent, { pinEnabled: true })).toBe(false);
    expect(security.getSecuritySettings().pinEnabled).toBe(false);
  });

  it('allows re-enabling an existing PIN but requires removePIN to disable it', () => {
    handlers['security:setPIN'](setupEvent, '1234');
    const store = new Store();
    store.set('security', { ...store.get('security'), pinEnabled: false });

    expect(handlers['security:saveSettings'](settingsEvent, { pinEnabled: true })).toBe(true);
    expect(handlers['security:saveSettings'](settingsEvent, { pinEnabled: false })).toBe(false);
    expect(security.isPINEnabled()).toBe(true);

    expect(handlers['security:removePIN'](settingsEvent, '1234').success).toBe(true);
    expect(handlers['security:saveSettings'](settingsEvent, { pinEnabled: false })).toBe(true);
    expect(security.isPINEnabled()).toBe(false);
  });
});

describe('security:lockNow (unified manual lock handler)', () => {
  // Every case creates its own fresh windows and re-initializes security,
  // so the shared fixture above cannot leak senders or lock state between
  // tests.
  function freshSetup() {
    const setupWC_ = { isDestroyed: () => false, getURL: () => 'file:///app/src/renderer/lock-setup.html' };
    const settingsWC_ = { isDestroyed: () => false, getURL: () => 'file:///app/src/renderer/settings.html' };
    const lockWC_ = { isDestroyed: () => false, getURL: () => 'file:///app/src/renderer/lock.html' };
    const viewWC_ = { isDestroyed: () => false, getURL: () => 'https://web.whatsapp.com/' };
    const map = {
      settings: { webContents: settingsWC_ },
      pinSetup: { webContents: setupWC_ },
      pinSetupMode: 'setup',
      lock: { webContents: lockWC_ },
      views: [{ webContents: viewWC_ }],
    };
    security.initStore(new Store());
    security.registerIPCHandlers(() => map);
    const ev = (wc) => ({ sender: wc });
    return {
      setup: ev(setupWC_),
      settings: ev(settingsWC_),
      lock: ev(lockWC_),
      view: ev(viewWC_),
    };
  }

  it('locks from settings only when unlocked, authorized and PIN is enabled', () => {
    const w = freshSetup();
    expect(handlers['security:setPIN'](w.setup, '1234')).toEqual({ success: true });
    expect(handlers['security:lockNow'](w.settings)).toBe(true);
    expect(security.isAppLocked()).toBe(true);
  });

  it('rejects unauthorized senders', () => {
    const w = freshSetup();
    expect(handlers['security:setPIN'](w.setup, '1234')).toEqual({ success: true });
    expect(handlers['security:lockNow'](w.setup)).toBe(false);
    expect(handlers['security:lockNow'](w.view)).toBe(false);
    expect(handlers['security:lockNow'](w.lock)).toBe(false);
    expect(security.isAppLocked()).toBe(false);
  });

  it('rejects the lock request while the app is already locked', () => {
    const w = freshSetup();
    expect(handlers['security:setPIN'](w.setup, '1234')).toEqual({ success: true });
    expect(handlers['security:lockNow'](w.settings)).toBe(true);
    expect(handlers['security:lockNow'](w.settings)).toBe(false);
  });

  it('locks again after unlocking with the PIN', () => {
    const w = freshSetup();
    expect(handlers['security:setPIN'](w.setup, '1234')).toEqual({ success: true });
    expect(handlers['security:lockNow'](w.settings)).toBe(true);
    expect(security.isAppLocked()).toBe(true);
    expect(handlers['security:unlock'](w.lock, '1234').success).toBe(true);
    expect(security.isAppLocked()).toBe(false);
    expect(handlers['security:lockNow'](w.settings)).toBe(true);
  });
});
