/**
 * Tests for the update flows in updater.js beyond strategy selection:
 * manual checks, assisted .deb prompts, AppImage download routing and
 * completion dialogs. electron-updater, dialogs and notifications are
 * mocked; no network or Electron runtime is required.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const electron = require_('electron');
const autoUpdater = globalThis.__autoUpdater;

let updater;
let debUpdater;
let dialogs = [];
let notifications = [];

function resetAutoUpdater() {
  autoUpdater.removeAllListeners();
  autoUpdater.checkForUpdates = vi.fn().mockResolvedValue({});
  autoUpdater.downloadUpdate = vi.fn().mockResolvedValue(undefined);
  autoUpdater.quitAndInstall = vi.fn();
}

beforeEach(() => {
  dialogs = [];
  notifications = [];
  resetAutoUpdater();
  electron.app.isPackaged = true;
  process.env.APPIMAGE = '/tmp/WhatsAppDual.AppImage';
  electron.Notification = vi.fn(function Notification(options) {
    notifications.push(options);
    return { show: vi.fn() };
  });
  electron.Notification.isSupported = () => true;
  electron.dialog.showMessageBox = vi.fn((...args) => {
    const options = args.length > 1 ? args[1] : args[0];
    dialogs.push(options);
    return Promise.resolve({ response: 2 });
  });
  electron.shell.openExternal = vi.fn(() => Promise.resolve());

  updater = require_('../src/main/updater.js');
  debUpdater = require_('../src/main/deb-updater.js');
  require_('../src/shared/i18n.js').init('en');
  // updater.js registers its autoUpdater listeners once when it is first
  // required; if the module was cached before our listeners were cleared or
  // a test reset the cache, make sure they are present.
  if (autoUpdater.listenerCount('update-available') === 0) {
    delete require_.cache[require_.resolve('../src/main/updater.js')];
    updater = require_('../src/main/updater.js');
  }
});

afterEach(() => {
  delete process.env.APPIMAGE;
  delete electron.app.isPackaged;
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('checkForUpdates (startup)', () => {
  it('routes AppImage builds to electron-updater', () => {
    updater.checkForUpdates(true);
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledOnce();
  });

  it('routes .deb builds to the assisted checker', async () => {
    delete process.env.APPIMAGE;
    const spy = vi.spyOn(debUpdater, 'checkForNewerDeb').mockResolvedValue({
      available: false,
      version: '1.7.0',
      deb: null,
    });
    updater.checkForUpdates(true);
    await tick();
    expect(spy).toHaveBeenCalledOnce();
  });

  it('does nothing for source builds', () => {
    electron.app.isPackaged = false;
    updater.checkForUpdates(true);
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe('checkForUpdatesManual', () => {
  it('shows the unsupported-build dialog for source builds', async () => {
    electron.app.isPackaged = false;
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].message).toBe('Automatic updates are not available for this build');
  });

  it('shows the update dialog when a newer AppImage version exists', async () => {
    autoUpdater.checkForUpdates.mockResolvedValue({ updateInfo: { version: '9.9.9' } });
    updater.checkForUpdatesManual(null);
    await tick();
    expect(updater.isUpdateAvailable()).toBe(true);
    expect(updater.getUpdateInfo().version).toBe('9.9.9');
    expect(dialogs[0].message).toBe('New version available');
  });

  it('shows the up-to-date dialog when the version matches', async () => {
    autoUpdater.checkForUpdates.mockResolvedValue({ updateInfo: { version: electron.app.getVersion() } });
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs[0].message).toBe('No updates available');
  });

  it('shows an error dialog when the check fails', async () => {
    autoUpdater.checkForUpdates.mockRejectedValue(new Error('offline'));
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs[0].message).toBe('Could not check for updates');
    expect(dialogs[0].detail).toBe('offline');
  });
});

describe('downloadUpdate', () => {
  it('does nothing when no update is available', () => {
    updater.downloadUpdate();
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('uses electron-updater on AppImage builds', () => {
    autoUpdater.emit('update-available', { version: '9.9.9' });
    updater.downloadUpdate();
    expect(autoUpdater.downloadUpdate).toHaveBeenCalledOnce();
  });

  it('routes .deb builds to the assisted install flow, never electron-updater', () => {
    delete process.env.APPIMAGE;
    // .deb builds store their update info through checkForDebUpdate; here we
    // only assert that the download button never reaches electron-updater.
    autoUpdater.emit('update-available', { version: '9.9.9' });
    expect(() => updater.downloadUpdate()).not.toThrow();
    expect(autoUpdater.downloadUpdate).not.toHaveBeenCalled();
  });
});

describe('updater events', () => {
  it('marks an update as available and notifies', () => {
    const statusCalls = [];
    updater.setUpdateStatusCallback((available, info) => statusCalls.push([available, info?.version]));
    autoUpdater.emit('update-available', { version: '9.9.9' });
    expect(updater.isUpdateAvailable()).toBe(true);
    expect(statusCalls).toEqual([[true, '9.9.9']]);
    expect(notifications.some((n) => n.body.includes('9.9.9'))).toBe(true);
  });

  it('clears availability on update-not-available', () => {
    autoUpdater.emit('update-available', { version: '9.9.9' });
    const statusCalls = [];
    updater.setUpdateStatusCallback((available) => statusCalls.push(available));
    autoUpdater.emit('update-not-available', {});
    expect(updater.isUpdateAvailable()).toBe(false);
    expect(updater.getUpdateInfo()).toBeNull();
    expect(statusCalls).toEqual([false]);
  });

  it('prompts to restart when the download finishes', async () => {
    autoUpdater.emit('update-downloaded', { version: '9.9.9' });
    await tick();
    expect(dialogs.at(-1).message).toBe('Update downloaded');
  });

  it('logs updater errors without throwing', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => autoUpdater.emit('error', new Error('boom'))).not.toThrow();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('assisted .deb update flow', () => {
  const manifest = {
    available: true,
    version: '9.9.9',
    deb: { url: 'whatsapp-dual_9.9.9_amd64.deb', sha512: 'x', size: 10 },
  };

  it('offers the download and install dialog on manual .deb checks', async () => {
    delete process.env.APPIMAGE;
    vi.spyOn(debUpdater, 'checkForNewerDeb').mockResolvedValue(manifest);
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs.at(-1).buttons).toEqual(['Download and install', 'Changelog', 'Later']);
  });

  it('shows a no-updates dialog when the manifest has no newer version', async () => {
    delete process.env.APPIMAGE;
    vi.spyOn(debUpdater, 'checkForNewerDeb').mockResolvedValue({
      available: false,
      version: '1.7.0',
      deb: null,
    });
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs.at(-1).message).toBe('No updates available');
  });

  it('shows an error dialog when the manifest check fails', async () => {
    delete process.env.APPIMAGE;
    vi.spyOn(debUpdater, 'checkForNewerDeb').mockRejectedValue(new Error('network down'));
    updater.checkForUpdatesManual(null);
    await tick();
    expect(dialogs.at(-1).message).toBe('Could not check for updates');
    expect(dialogs.at(-1).detail).toBe('network down');
  });

  it('shows a notification on silent .deb update availability', async () => {
    delete process.env.APPIMAGE;
    vi.spyOn(debUpdater, 'checkForNewerDeb').mockResolvedValue(manifest);
    updater.checkForUpdates(true);
    await tick();
    await tick();
    expect(notifications.some((n) => n.body.includes('v9.9.9'))).toBe(true);
  });
});

describe('downloadAndInstallDeb independent checksum channel', () => {
  const manifest = {
    available: true,
    version: '9.9.9',
    deb: { url: 'whatsapp-dual_9.9.9_amd64.deb', sha512: '', size: 0 },
  };

  function stubDebFlow(buffer) {
    delete process.env.APPIMAGE;
    const sha512 = debUpdater.sha512Base64(buffer);
    vi.spyOn(debUpdater, 'checkForNewerDeb').mockResolvedValue({
      ...manifest,
      deb: { ...manifest.deb, sha512 },
    });
    vi.spyOn(debUpdater, 'downloadToBuffer').mockResolvedValue(buffer);
  }

  it('refuses the update when SHA256SUMS.txt does not match', async () => {
    const buffer = Buffer.from('deb bytes');
    stubDebFlow(buffer);
    const fetchSpy = vi.spyOn(debUpdater, 'fetchManifestText')
      .mockResolvedValueOnce(`${'0'.repeat(64)}  whatsapp-dual_9.9.9_amd64.deb\n`);
    electron.dialog.showMessageBox = vi.fn((...args) => {
      dialogs.push(args.length > 1 ? args[1] : args[0]);
      return Promise.resolve({ response: 0 });
    });
    updater.checkForUpdatesManual(null);
    await tick(); await tick(); await tick();
    expect(fetchSpy).toHaveBeenCalled();
    expect(dialogs.at(-1).message).toContain('integrity check');
    expect(dialogs.at(-1).detail).toContain('SHA256SUMS.txt');
  });

  it('refuses the update when the GPG signature is missing or invalid', async () => {
    const buffer = Buffer.from('deb bytes');
    stubDebFlow(buffer);
    const sha256 = require_('crypto').createHash('sha256').update(buffer).digest('hex');
    vi.spyOn(debUpdater, 'fetchManifestText')
      .mockResolvedValueOnce(`${sha256}  whatsapp-dual_9.9.9_amd64.deb\n`)
      .mockResolvedValueOnce('not a signature');
    vi.spyOn(debUpdater, 'verifyChecksumSignature').mockReturnValue({ ok: false, reason: 'Signature verification failed' });
    electron.dialog.showMessageBox = vi.fn((...args) => {
      dialogs.push(args.length > 1 ? args[1] : args[0]);
      return Promise.resolve({ response: 0 });
    });
    updater.checkForUpdatesManual(null);
    await tick(); await tick(); await tick();
    expect(dialogs.at(-1).message).toContain('integrity check');
    expect(dialogs.at(-1).detail).toContain('Release signature check failed');
  });
});

describe('showUpdateDialog', () => {
  it('shows the new-version dialog with download/changelog/later buttons', async () => {
    autoUpdater.emit('update-available', { version: '9.9.9' });
    updater.showUpdateDialog(null);
    await tick();
    expect(dialogs.at(-1).message).toBe('New version available');
    expect(dialogs.at(-1).buttons[0]).toBe('Download');
  });

  it('shows the up-to-date dialog when nothing is available', async () => {
    autoUpdater.emit('update-not-available', {});
    updater.showUpdateDialog(null);
    await tick();
    expect(dialogs.at(-1).message).toBe('No updates available');
  });
});
