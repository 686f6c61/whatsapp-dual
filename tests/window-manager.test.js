import { createRequire } from 'node:module';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require_ = createRequire(import.meta.url);
const electron = require_('electron');
const originalBrowserWindow = electron.BrowserWindow;

let windowManager;
let createdWindows;

function createFakeWindow(options) {
  const listeners = {};
  const webContentsListeners = {};
  let destroyed = false;
  const window = {
    options,
    webContentsListeners,
    contentView: { setBackgroundColor: vi.fn() },
    on: vi.fn((event, handler) => { listeners[event] = handler; }),
    loadFile: vi.fn(),
    setMenuBarVisibility: vi.fn(),
    focus: vi.fn(),
    show: vi.fn(),
    isDestroyed: vi.fn(() => destroyed),
    close: vi.fn(() => {
      destroyed = true;
      listeners.closed?.();
    }),
  };
  window.webContents = {
    on: vi.fn((event, handler) => { webContentsListeners[event] = handler; }),
    setWindowOpenHandler: vi.fn((handler) => { window.windowOpenHandler = handler; }),
  };
  createdWindows.push(window);
  return window;
}

beforeEach(async () => {
  vi.resetModules();
  createdWindows = [];
  electron.BrowserWindow = vi.fn(function (options) {
    return createFakeWindow(options);
  });
  windowManager = await import('../src/main/window-manager.js');
});

afterEach(() => {
  if (originalBrowserWindow === undefined) {
    delete electron.BrowserWindow;
  } else {
    electron.BrowserWindow = originalBrowserWindow;
  }
  vi.restoreAllMocks();
});

function openLocalWindow(kind) {
  if (kind === 'settings') {
    windowManager.createSettingsWindow();
    return windowManager.getSettingsWindow();
  }
  if (kind === 'PIN setup') {
    windowManager.showPINSetupScreen();
    return windowManager.getPINSetupWindow();
  }
  windowManager.showLockScreen({ removeAllViews: vi.fn() });
  return windowManager.getLockWindow();
}

describe('window-manager auto-lock', () => {
  it('removes views, closes PIN setup and opens the lock screen without returning early', () => {
    const store = { get: vi.fn((_key, fallback) => fallback) };
    windowManager.createWindow({ store });
    windowManager.showPINSetupScreen();
    const setupWindow = windowManager.getPINSetupWindow();
    const removeAllViews = vi.fn();

    windowManager.showLockScreen({ removeAllViews });

    const lockWindow = windowManager.getLockWindow();
    expect(removeAllViews).toHaveBeenCalledOnce();
    expect(setupWindow.close).toHaveBeenCalledOnce();
    expect(windowManager.getPINSetupWindow()).toBeNull();
    expect(windowManager.getPINSetupMode()).toBeNull();
    expect(lockWindow).not.toBeNull();
    expect(lockWindow).not.toBe(setupWindow);
    expect(windowManager.getIsShowingLockScreen()).toBe(true);
    expect(createdWindows).toHaveLength(3);
  });

  it('uses separate preloads for PIN setup and lock', () => {
    windowManager.showPINSetupScreen();
    const setupWindow = windowManager.getPINSetupWindow();
    windowManager.showLockScreen({ removeAllViews: vi.fn() });
    const lockWindow = windowManager.getLockWindow();

    expect(setupWindow.options.webPreferences.preload).toMatch(/preload-pin-setup\.js$/);
    expect(lockWindow.options.webPreferences.preload).toMatch(/preload-lock\.js$/);
    expect(lockWindow.options.webPreferences.preload)
      .not.toBe(setupWindow.options.webPreferences.preload);
  });
});

describe('window-manager local navigation guards', () => {
  it.each(['settings', 'PIN setup', 'lock'])('protects the %s window', (kind) => {
    const localWindow = openLocalWindow(kind);
    const externalEvent = { preventDefault: vi.fn() };
    const fileEvent = { preventDefault: vi.fn() };
    const malformedEvent = { preventDefault: vi.fn() };

    expect(localWindow.windowOpenHandler()).toEqual({ action: 'deny' });
    localWindow.webContentsListeners['will-navigate'](externalEvent, 'https://example.com');
    localWindow.webContentsListeners['will-navigate'](fileEvent, 'file:///app/settings.html');
    localWindow.webContentsListeners['will-navigate'](malformedEvent, 'not a URL');

    expect(externalEvent.preventDefault).toHaveBeenCalledOnce();
    expect(fileEvent.preventDefault).not.toHaveBeenCalled();
    expect(malformedEvent.preventDefault).toHaveBeenCalledOnce();
  });
});

describe('main window lifecycle', () => {
  it('creates the main window with startMinimized applied', () => {
    const store = { get: vi.fn((key, fallback) => (key === 'startMinimized' ? true : fallback)) };
    const win = windowManager.createWindow({ store });
    expect(electron.BrowserWindow).toHaveBeenCalledWith(expect.objectContaining({
      show: false,
      webPreferences: expect.objectContaining({
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      }),
    }));
    expect(win).toBe(windowManager.getMainWindow());
  });

  it('clears the main window reference when it is closed', () => {
    const store = { get: vi.fn((_key, fallback) => fallback) };
    const win = windowManager.createWindow({ store });
    win.close();
    expect(windowManager.getMainWindow()).toBeNull();
  });

  it('keeps a single settings window and focuses it on repeat opens', () => {
    const store = { get: vi.fn((_key, fallback) => fallback) };
    windowManager.createWindow({ store });
    windowManager.createSettingsWindow();
    const settings = windowManager.getSettingsWindow();
    windowManager.createSettingsWindow();
    expect(windowManager.getSettingsWindow()).toBe(settings);
    expect(settings.focus).toHaveBeenCalled();
    expect(createdWindows).toHaveLength(2);
  });

  it('refuses to open settings or PIN setup while the lock screen is shown', () => {
    const store = { get: vi.fn((_key, fallback) => fallback) };
    windowManager.createWindow({ store });
    windowManager.showLockScreen({ removeAllViews: vi.fn() });
    windowManager.createSettingsWindow();
    windowManager.showPINSetupScreen('setup');
    expect(windowManager.getSettingsWindow()).toBeNull();
    expect(windowManager.getPINSetupWindow()).toBeNull();
  });

  it('reopens an existing PIN setup window and normalizes the mode', () => {
    windowManager.showPINSetupScreen('change');
    const first = windowManager.getPINSetupWindow();
    expect(windowManager.getPINSetupMode()).toBe('change');
    windowManager.showPINSetupScreen('setup');
    expect(windowManager.getPINSetupWindow()).toBe(first);
    expect(first.focus).toHaveBeenCalled();
  });

  it('closes the lock screen and restores the main window on hide', () => {
    const store = { get: vi.fn((_key, fallback) => fallback) };
    const win = windowManager.createWindow({ store });
    win.show = vi.fn();
    windowManager.showLockScreen({ removeAllViews: vi.fn() });
    const lock = windowManager.getLockWindow();
    const restoreCurrentView = vi.fn();

    windowManager.hideLockScreen({ restoreCurrentView });

    expect(lock.close).toHaveBeenCalled();
    expect(windowManager.getLockWindow()).toBeNull();
    expect(windowManager.getIsShowingLockScreen()).toBe(false);
    expect(win.show).toHaveBeenCalled();
    expect(win.focus).toHaveBeenCalled();
    expect(restoreCurrentView).toHaveBeenCalledOnce();
  });

  it('marks the app as quitting through quitApp', () => {
    const app = { quit: vi.fn() };
    expect(windowManager.getIsQuitting()).toBe(false);
    windowManager.quitApp(app);
    expect(windowManager.getIsQuitting()).toBe(true);
    expect(app.quit).toHaveBeenCalledOnce();
  });
});
