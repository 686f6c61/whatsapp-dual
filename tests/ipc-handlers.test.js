import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require_ = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function contents(url) {
  return { isDestroyed: () => false, getURL: () => url };
}

describe('ipc-handlers', () => {
  const handlers = {};
  const settingsWebContents = contents('file:///app/src/renderer/settings.html');
  const lockWebContents = contents('file:///app/src/renderer/lock.html');
  const setupWebContents = contents('file:///app/src/renderer/lock-setup.html');
  const settingsEvent = { sender: settingsWebContents };
  let i18n;
  let windowManager;
  let security;
  let closePINSetupScreen;
  let notifySettings;

  beforeEach(() => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    const electron = require_('electron');
    electron.ipcMain.handle = (channel, fn) => { handlers[channel] = fn; };
    electron.ipcMain.on = (channel, fn) => { handlers[channel] = fn; };
    i18n = require_('../src/shared/i18n.js');

    closePINSetupScreen = vi.fn();
    notifySettings = vi.fn();
    settingsWebContents.send = notifySettings;
    windowManager = {
      getSettingsWindow: () => ({
        isDestroyed: () => false,
        webContents: settingsWebContents,
      }),
      getLockWindow: () => ({ isDestroyed: () => false, webContents: lockWebContents }),
      getPINSetupWindow: () => ({ isDestroyed: () => false, webContents: setupWebContents }),
      getPINSetupMode: () => 'setup',
      getMainWindow: () => null,
      closePINSetupScreen,
    };
    security = {
      isAppLocked: () => false,
      isPINSet: () => true,
      isPINEnabled: () => true,
      lockApp: vi.fn(),
    };

    const { registerIPCHandlers } = require_('../src/main/ipc-handlers.js');
    registerIPCHandlers({
      store: { get: (_key, fallback) => fallback, set: () => {} },
      windowManager,
      viewManager: {},
      security,
      rebuildMenus: () => {},
    });
  });

  it('returns real translations for a valid available language', () => {
    const result = handlers['i18n:getTranslationsForLanguage'](settingsEvent, 'es');
    const esFromDisk = JSON.parse(fs.readFileSync(path.join(__dirname, '../locales/es.json'), 'utf8'));
    expect(result).toEqual(esFromDisk);
  });

  it('blocks path traversal payloads and falls back to current translations', () => {
    const fallback = i18n.getAllTranslations();
    const payloads = ['../package', '../../package', '..', 'en/../../package', '/etc/passwd', 'en\0', '..%2Fpackage'];
    for (const lang of payloads) {
      const result = handlers['i18n:getTranslationsForLanguage'](settingsEvent, lang);
      expect(result, `payload "${lang}" escaped locales/`).not.toHaveProperty('name', 'whatsapp-dual');
      expect(result).toEqual(fallback);
    }
  });

  it('rejects non-string and unknown language values', () => {
    const fallback = i18n.getAllTranslations();
    for (const lang of [null, undefined, 42, {}, ['es'], true, 'xx']) {
      expect(handlers['i18n:getTranslationsForLanguage'](settingsEvent, lang)).toEqual(fallback);
    }
  });

  it('ignores requests from unknown senders and unexpected origins', () => {
    const fallback = i18n.getAllTranslations();
    expect(handlers['i18n:getTranslationsForLanguage']({ sender: contents('file:///app/src/renderer/settings.html') }, 'es'))
      .toEqual(fallback);
    const remoteSettings = contents('https://attacker.example/');
    const remoteEvent = { sender: remoteSettings };
    const original = windowManager.getSettingsWindow;
    windowManager.getSettingsWindow = () => ({ isDestroyed: () => false, webContents: remoteSettings });
    expect(handlers['i18n:getTranslationsForLanguage'](remoteEvent, 'es')).toEqual(fallback);
    windowManager.getSettingsWindow = original;
  });

  it('accepts setup completion only from the setup window', () => {
    handlers['security:pinSetupComplete']({ sender: lockWebContents });
    expect(closePINSetupScreen).not.toHaveBeenCalled();

    handlers['security:pinSetupComplete']({ sender: setupWebContents });
    expect(closePINSetupScreen).toHaveBeenCalledOnce();
    expect(notifySettings).toHaveBeenCalledWith('security:pinSetupDone');
  });

  it('does not close setup when locked, without a flow, or without a new PIN', () => {
    windowManager.getPINSetupMode = () => null;
    handlers['security:skipPINSetup']({ sender: setupWebContents });
    expect(closePINSetupScreen).not.toHaveBeenCalled();

    windowManager.getPINSetupMode = () => 'setup';
    security.isPINSet = () => false;
    handlers['security:pinSetupComplete']({ sender: setupWebContents });
    expect(closePINSetupScreen).not.toHaveBeenCalled();

    security.isAppLocked = () => true;
    handlers['security:skipPINSetup']({ sender: setupWebContents });
    expect(closePINSetupScreen).not.toHaveBeenCalled();
  });
});

describe('settings:save and startup settings', () => {
  const handlers = {};
  const settingsWebContents = {
    isDestroyed: () => false,
    getURL: () => 'file:///app/src/renderer/settings.html',
    send: vi.fn(),
  };
  const settingsEvent = { sender: settingsWebContents };
  const fakeSecurity = {
    isAppLocked: () => false,
    isPINSet: () => true,
    isPINEnabled: () => true,
    lockApp: vi.fn(),
  };

  beforeEach(() => {
    for (const key of Object.keys(handlers)) delete handlers[key];
    const electron = require_('electron');
    electron.ipcMain.handle = (channel, fn) => { handlers[channel] = fn; };
    electron.ipcMain.on = (channel, fn) => { handlers[channel] = fn; };
    electron.app.setLoginItemSettings = vi.fn();
  });

  function registerWith(storeValues = {}, windowOverrides = {}) {
    const storeData = { ...storeValues };
    const store = {
      get: (key, fallback) => (key in storeData ? storeData[key] : fallback),
      set: (key, value) => { storeData[key] = value; },
    };
    const windowManager = {
      getSettingsWindow: () => ({ isDestroyed: () => false, webContents: settingsWebContents }),
      getLockWindow: () => null,
      getMainWindow: () => null,
      getPINSetupWindow: () => null,
      getPINSetupMode: () => null,
      ...windowOverrides,
    };
    const { registerIPCHandlers } = require_('../src/main/ipc-handlers.js');
    registerIPCHandlers({
      store,
      windowManager,
      viewManager: {},
      security: fakeSecurity,
      rebuildMenus: vi.fn(),
    });
    return { storeData, setLoginItemSettings: require_('electron').app.setLoginItemSettings };
  }

  it('persists nothing when any value in the payload is invalid', () => {
    const { storeData } = registerWith();
    const ok = handlers['settings:save'](settingsEvent, { language: 'es', defaultAccount: 'nope' });
    expect(ok).toBe(false);
    expect(storeData.language).toBeUndefined();
    expect(storeData.defaultAccount).toBeUndefined();
  });

  it('applies openAsHidden only when startWithSystem is enabled', () => {
    const { storeData, setLoginItemSettings } = registerWith({
      startWithSystem: false,
      startMinimized: false,
    });
    expect(handlers['settings:save'](settingsEvent, { startMinimized: true })).toBe(true);
    expect(storeData.startMinimized).toBe(true);
    expect(setLoginItemSettings).toHaveBeenLastCalledWith({
      openAtLogin: false,
      openAsHidden: false,
    });

    expect(handlers['settings:save'](settingsEvent, { startWithSystem: true })).toBe(true);
    expect(setLoginItemSettings).toHaveBeenLastCalledWith({
      openAtLogin: true,
      openAsHidden: true,
    });
  });

  it('notifies open windows when the theme changes', () => {
    const themeSent = [];
    const lockWindow = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (...args) => themeSent.push(['lock', ...args]),
      },
    };
    const mainWindow = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (...args) => themeSent.push(['main', ...args]),
      },
    };
    registerWith({ theme: 'system' }, {
      getLockWindow: () => lockWindow,
      getMainWindow: () => mainWindow,
    });
    handlers['settings:save'](settingsEvent, { theme: 'dark' });
    expect(themeSent).toContainEqual(['lock', 'settings:themeChanged', 'dark']);
    expect(themeSent).toContainEqual(['main', 'settings:themeChanged', 'dark']);
  });

  it('does not broadcast when the theme is unchanged', () => {
    const sent = [];
    const lockWindow = {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: (...args) => sent.push(args) },
    };
    registerWith({ theme: 'dark' }, { getLockWindow: () => lockWindow });
    handlers['settings:save'](settingsEvent, { theme: 'dark' });
    expect(sent).toHaveLength(0);
  });
});
