import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron, expect, test } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

async function launch(userData) {
  const executablePath = process.env.WHATSAPP_DUAL_E2E_EXECUTABLE;
  return _electron.launch({
    ...(executablePath ? { executablePath } : {}),
    args: executablePath
      ? ['--ozone-platform=x11']
      : ['tests/e2e/launch.cjs', '--ozone-platform=x11'],
    cwd: root,
    env: {
      ...process.env,
      WHATSAPP_DUAL_E2E_USER_DATA: userData,
      WHATSAPP_DUAL_E2E_PACKAGED: executablePath ? '1' : '0',
      XDG_CONFIG_HOME: userData,
    },
  });
}

async function waitForURL(app, filename) {
  await expect.poll(() => app.windows().map((window) => window.url()))
    .toContainEqual(expect.stringContaining(filename));
  return app.windows().find((window) => window.url().includes(filename));
}

async function openSettings(app) {
  await app.firstWindow();
  await app.evaluate(({ app: electronApp }, projectRoot) => {
    const appRoot = electronApp.isPackaged ? electronApp.getAppPath() : projectRoot;
    const appRequire = process.mainModule.require('node:module').createRequire(`${appRoot}/`);
    appRequire('./src/main/window-manager.js').createSettingsWindow();
  }, root);
  return waitForURL(app, 'settings.html');
}

async function mainState(app) {
  return app.evaluate(({ BrowserWindow, app: electronApp }, projectRoot) => {
    const appRoot = electronApp.isPackaged ? electronApp.getAppPath() : projectRoot;
    const appRequire = process.mainModule.require('node:module').createRequire(`${appRoot}/`);
    const security = appRequire('./src/main/security.js');
    const viewManager = appRequire('./src/main/view-manager.js');
    const main = BrowserWindow.getAllWindows().find((window) => !window.webContents.getURL().includes('/renderer/'));
    return {
      locked: security.isAppLocked(),
      children: main?.contentView.children.length ?? -1,
      views: Object.keys(viewManager.getViews()).length,
    };
  }, root);
}

test('PIN survives restart and lock cannot be bypassed during startup or setup', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-e2e-'));
  let app;

  try {
    app = await launch(userData);
    const settings = await openSettings(app);
    await settings.locator('#check-pin-enabled').click();
    const setup = await waitForURL(app, 'lock-setup.html');

    await setup.keyboard.type('1234');
    await setup.keyboard.press('Enter');
    await expect(setup.locator('.step[data-step="2"]')).toHaveClass(/active/, { timeout: 5000 });
    await setup.keyboard.type('1234');
    await setup.keyboard.press('Enter');
    await expect.poll(() => app.windows().some((window) => window.url().includes('lock-setup.html'))).toBe(false);
    const configPath = [
      path.join(userData, 'config.json'),
      path.join(userData, 'whatsapp-dual', 'config.json'),
    ].find((candidate) => fs.existsSync(candidate));
    expect(configPath).toBeDefined();
    expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);

    await app.close();
    app = null;

    app = await launch(userData);
    const lock = await waitForURL(app, 'lock.html');
    expect(await mainState(app)).toMatchObject({ locked: true, children: 0, views: 0 });

    await lock.keyboard.press('Control+1');
    expect(await mainState(app)).toMatchObject({ locked: true, children: 0, views: 0 });

    await lock.keyboard.type('1234');
    await lock.keyboard.press('Enter').catch((error) => {
      if (!lock.isClosed()) throw error;
    });
    await expect.poll(async () => (await mainState(app)).children).toBe(1);
    expect(await mainState(app)).toMatchObject({ locked: false, views: 2 });

    const settingsAfterUnlock = await openSettings(app);
    await settingsAfterUnlock.locator('#btn-change-pin').click();
    await waitForURL(app, 'lock-setup.html');
    await app.evaluate(({ app: electronApp }, projectRoot) => {
      const appRoot = electronApp.isPackaged ? electronApp.getAppPath() : projectRoot;
      const appRequire = process.mainModule.require('node:module').createRequire(`${appRoot}/`);
      appRequire('./src/main/security.js').lockApp();
    }, root);

    await waitForURL(app, 'lock.html');
    expect(await mainState(app)).toMatchObject({ locked: true, children: 0, views: 0 });
    expect(app.windows().some((window) => window.url().includes('lock-setup.html'))).toBe(false);
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('pasting a PIN unlocks the app and the saved theme reaches the lock screen', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-e2e-'));
  let app;

  try {
    app = await launch(userData);
    const settings = await openSettings(app);
    await settings.locator('#check-pin-enabled').click();
    const setup = await waitForURL(app, 'lock-setup.html');
    await setup.keyboard.type('2468');
    await setup.keyboard.press('Enter');
    await expect(setup.locator('.step[data-step="2"]')).toHaveClass(/active/, { timeout: 5000 });
    await setup.keyboard.type('2468');
    await setup.keyboard.press('Enter');
    await expect.poll(() => app.windows().some((window) => window.url().includes('lock-setup.html'))).toBe(false);

    // Pick the light theme explicitly, save and quit.
    const settingsAgain = await openSettings(app);
    await settingsAgain.locator('#select-theme').selectOption('light');
    await settingsAgain.locator('#btn-save').click();
    await app.close();
    app = null;

    app = await launch(userData);
    const lock = await waitForURL(app, 'lock.html');
    await expect.poll(() => lock.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

    // Paste the PIN and confirm that the app unlocks.
    const filledAfterPaste = await lock.evaluate(() => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      event.clipboardData = { getData: () => '2468' };
      document.dispatchEvent(event);
      return document.querySelectorAll('.pin-dot.filled').length;
    });
    expect(filledAfterPaste).toBe(4);
    await lock.keyboard.press('Enter').catch((error) => {
      if (!lock.isClosed()) throw error;
    });
    await expect.poll(async () => (await mainState(app)).locked).toBe(false);
    expect(await mainState(app)).toMatchObject({ locked: false, children: 1, views: 2 });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});

test('manual lock from settings (security:lockNow) locks the app', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-e2e-'));
  let app;

  try {
    app = await launch(userData);
    const settings = await openSettings(app);
    await settings.locator('#check-pin-enabled').click();
    const setup = await waitForURL(app, 'lock-setup.html');
    await setup.keyboard.type('1357');
    await setup.keyboard.press('Enter');
    await expect(setup.locator('.step[data-step="2"]')).toHaveClass(/active/, { timeout: 5000 });
    await setup.keyboard.type('1357');
    await setup.keyboard.press('Enter');
    await expect.poll(() => app.windows().some((window) => window.url().includes('lock-setup.html'))).toBe(false);

    const settingsAgain = await openSettings(app);
    await settingsAgain.locator('#btn-lock-now').click();
    await waitForURL(app, 'lock.html');
    expect(await mainState(app)).toMatchObject({ locked: true, children: 0, views: 0 });
  } finally {
    if (app) await app.close();
    fs.rmSync(userData, { recursive: true, force: true });
  }
});
