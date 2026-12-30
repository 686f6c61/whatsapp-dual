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

async function completePinSetup(setup, pin, { label = 'PIN setup' } = {}) {
  // Wait until the setup page has actually loaded before typing: the window
  // exists as soon as it is created, and typing into an unloaded page is a
  // classic source of flakiness under lock contention on shared runners.
  await setup.waitForLoadState('domcontentloaded');
  await expect.poll(
    () => setup.evaluate(() => document.readyState === 'complete'),
    { timeout: 15000 }
  ).toBe(true);
  await setup.locator('.step-indicator').waitFor({ state: 'visible', timeout: 15000 });

  const typeDigits = async () => {
    for (const digit of pin) {
      await setup.keyboard.type(digit);
    }
  };

  // Step 1 -> 2, retrying the keypress if the page was still swallowing input.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await typeDigits();
    await setup.keyboard.press('Enter');
    try {
      await expect(setup.locator('.step[data-step="2"]')).toHaveClass(/active/, { timeout: 4000 });
      break;
    } catch (error) {
      if (attempt === 2) throw error;
      await setup.keyboard.press('Escape');
      await expect.poll(() => setup.evaluate(() => document.querySelectorAll('.pin-dot.filled').length)).toBe(0);
    }
  }

  // Step 2: confirm.
  await typeDigits();
  await setup.keyboard.press('Enter');
  void label;
}

test('PIN survives restart and lock cannot be bypassed during startup or setup', async () => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-e2e-'));
  let app;

  try {
    app = await launch(userData);
    const settings = await openSettings(app);
    await settings.locator('#check-pin-enabled').click();
    const setup = await waitForURL(app, 'lock-setup.html');

    await completePinSetup(setup, '1234', { label: 'PIN survives restart' });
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
    await completePinSetup(setup, '2468', { label: 'pasting a PIN unlocks the app' });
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
    await completePinSetup(setup, '1357', { label: 'manual lock from settings' });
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
