/**
 * Tests for tray.js: creation, context menu wiring, show/hide toggle,
 * unread notification state and cleanup. Tray/Menu/nativeImage are mocked
 * through the shared electron mock.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const electron = require_('electron');

function createFakeImage() {
  return {
    resize: vi.fn(() => createFakeImage()),
  };
}

function createFakeTray() {
  const tray = {
    listeners: {},
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    setImage: vi.fn(),
    destroy: vi.fn(),
    on: vi.fn((event, handler) => { tray.listeners[event] = handler; }),
  };
  return tray;
}

function createFakeWindow(visible = true) {
  return {
    isVisible: vi.fn(() => visible),
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
  };
}

let trayModule;
let createdTrays;

beforeEach(() => {
  vi.resetModules();
  createdTrays = [];
  electron.Tray = vi.fn(function Tray() {
    const fake = createFakeTray();
    createdTrays.push(fake);
    return fake;
  });
  electron.nativeImage = {
    createFromPath: vi.fn(() => createFakeImage()),
  };
  electron.Menu.buildFromTemplate = vi.fn((template) => ({ template }));
  electron.__lastAppliedMenu = null;
  trayModule = require_('../src/main/tray.js');
});

describe('createTray', () => {
  it('creates the tray with a resized icon, tooltip and context menu', () => {
    const win = createFakeWindow();
    const tray = trayModule.createTray(win, () => {}, () => {});

    expect(electron.Tray).toHaveBeenCalledOnce();
    expect(tray).toBe(createdTrays[0]);
    expect(tray.setToolTip).toHaveBeenCalledWith('WhatsApp Dual');
    expect(tray.setContextMenu).toHaveBeenCalledWith(
      expect.objectContaining({ template: expect.any(Array) })
    );
    expect(tray.on).toHaveBeenCalledWith('click', expect.any(Function));
  });

  it('toggles the main window on tray click', () => {
    const win = createFakeWindow(true);
    const tray = trayModule.createTray(win, () => {}, () => {});
    tray.listeners.click();
    expect(win.hide).toHaveBeenCalledOnce();

    win.isVisible.mockReturnValue(false);
    tray.listeners.click();
    expect(win.show).toHaveBeenCalledOnce();
    expect(win.focus).toHaveBeenCalledOnce();
  });
});

describe('updateContextMenu', () => {
  it('builds Show/Hide, account items and Quit callbacks', () => {
    const win = createFakeWindow(true);
    const switchAccount = vi.fn();
    const quit = vi.fn();
    trayModule.createTray(win, switchAccount, quit);

    const menu = createdTrays[0].setContextMenu.mock.calls.at(-1)[0].template;
    const personal = menu.find((item) => item.label === 'Personal');
    const business = menu.find((item) => item.label === 'Business');
    const quitItem = menu.find((item) => item.label === 'Quit');
    const toggle = menu[0];

    personal.click();
    business.click();
    quitItem.click();
    toggle.click();

    expect(switchAccount).toHaveBeenNthCalledWith(1, 'personal');
    expect(switchAccount).toHaveBeenNthCalledWith(2, 'business');
    expect(quit).toHaveBeenCalledOnce();
    expect(win.hide).toHaveBeenCalled();
  });

  it('uses the Show label when the window is hidden', () => {
    const win = createFakeWindow(false);
    trayModule.createTray(win, () => {}, () => {});
    const menu = createdTrays[0].setContextMenu.mock.calls.at(-1)[0].template;
    expect(menu[0].label).toBe('Show');
  });

  it('does nothing when the tray does not exist', () => {
    expect(() => trayModule.updateContextMenu()).not.toThrow();
  });
});

describe('setNotificationState', () => {
  it('switches to the message icon and back only on changes', () => {
    const win = createFakeWindow();
    trayModule.createTray(win, () => {}, () => {});
    const tray = createdTrays[0];
    tray.setImage.mockClear();

    trayModule.setNotificationState(true);
    expect(tray.setImage).toHaveBeenCalledTimes(1);
    expect(tray.setToolTip).toHaveBeenLastCalledWith('WhatsApp Dual - New messages');

    trayModule.setNotificationState(true);
    expect(tray.setImage).toHaveBeenCalledTimes(1);

    trayModule.setNotificationState(false);
    expect(tray.setImage).toHaveBeenCalledTimes(2);
    expect(tray.setToolTip).toHaveBeenLastCalledWith('WhatsApp Dual');
  });

  it('is a no-op without a tray', () => {
    expect(() => trayModule.setNotificationState(true)).not.toThrow();
  });
});

describe('destroyTray', () => {
  it('destroys and clears the tray reference', () => {
    const win = createFakeWindow();
    trayModule.createTray(win, () => {}, () => {});
    const tray = createdTrays[0];
    trayModule.destroyTray();
    expect(tray.destroy).toHaveBeenCalledOnce();
    // second call must be safe
    expect(() => trayModule.destroyTray()).not.toThrow();
  });
});
