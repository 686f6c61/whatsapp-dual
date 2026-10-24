import { createRequire } from 'node:module';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require_ = createRequire(import.meta.url);
const electron = require_('electron');
const originalIpcRenderer = electron.ipcRenderer;

let ipcRenderer;
let activityListeners;

beforeEach(async () => {
  vi.resetModules();
  activityListeners = {};
  ipcRenderer = { send: vi.fn() };
  electron.ipcRenderer = ipcRenderer;

  vi.stubGlobal('window', {
    addEventListener: vi.fn((event, listener) => {
      activityListeners[event] = listener;
    }),
  });
  vi.stubGlobal('document', {
    readyState: 'loading',
    addEventListener: vi.fn(),
  });

  await import('../src/main/preload-whatsapp.js');
});

afterEach(() => {
  if (originalIpcRenderer === undefined) {
    delete electron.ipcRenderer;
  } else {
    electron.ipcRenderer = originalIpcRenderer;
  }
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('preload-whatsapp user activity', () => {
  it('ignores synthetic events and reports trusted user activity', () => {
    const notifyActivity = activityListeners.pointerdown;

    expect(notifyActivity).toEqual(expect.any(Function));
    notifyActivity({ isTrusted: false });
    expect(ipcRenderer.send).not.toHaveBeenCalled();

    notifyActivity({ isTrusted: true });
    expect(ipcRenderer.send).toHaveBeenCalledOnce();
    expect(ipcRenderer.send).toHaveBeenCalledWith('security:activity');
  });
});
