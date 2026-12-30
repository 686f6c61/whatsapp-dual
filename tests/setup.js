/**
 * Vitest setup file.
 *
 * Patches Node's native require so that security.js gets mocked
 * versions of 'electron' and 'electron-store'.
 */

import { createRequire } from 'module';

const _require = createRequire(import.meta.url);

// Electron mock
const electronMock = {
  app: {
    getPath: () => '/tmp/whatsapp-dual-test',
    getVersion: () => '1.5.3',
    getName: () => 'whatsapp-dual',
    relaunch: () => {},
    exit: () => {},
    requestSingleInstanceLock: () => true,
    isPackaged: false,
    setLoginItemSettings: () => {},
    on: () => {},
    whenReady: () => new Promise(() => {}),
    quit: () => {},
  },
  dialog: {
    showMessageBox: () => Promise.resolve({ response: 0 }),
  },
  powerMonitor: { on: () => {} },
  ipcMain: { handle: () => {}, on: () => {} },
  Menu: {
    buildFromTemplate: (template) => ({ template }),
    setApplicationMenu: (menu) => { electronMock.__lastAppliedMenu = menu; },
  },
  shell: { openExternal: () => Promise.resolve() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  },
};

// Electron-store mock
if (!global.__testStoreData) {
  global.__testStoreData = new Map();
}

function getNestedValue(key) {
  const [root, ...path] = key.split('.');
  let value = global.__testStoreData.get(root);
  for (const part of path) {
    if (!value || typeof value !== 'object') return undefined;
    value = value[part];
  }
  return value;
}

class MockStore {
  get(key, def) {
    const value = getNestedValue(key);
    return value === undefined ? def : value;
  }
  set(key, val) {
    const [root, ...path] = key.split('.');
    if (path.length === 0) {
      global.__testStoreData.set(root, val);
      return;
    }
    const object = { ...(global.__testStoreData.get(root) || {}) };
    let target = object;
    for (const part of path.slice(0, -1)) {
      target[part] = { ...(target[part] || {}) };
      target = target[part];
    }
    target[path.at(-1)] = val;
    global.__testStoreData.set(root, object);
  }
  has(key) { return getNestedValue(key) !== undefined; }
  delete(key) {
    const [root, ...path] = key.split('.');
    if (path.length === 0) {
      global.__testStoreData.delete(root);
      return;
    }
    const object = { ...(global.__testStoreData.get(root) || {}) };
    let target = object;
    for (const part of path.slice(0, -1)) {
      if (!target[part] || typeof target[part] !== 'object') return;
      target[part] = { ...target[part] };
      target = target[part];
    }
    delete target[path.at(-1)];
    global.__testStoreData.set(root, object);
  }
}

// Patch Module._cache to inject mocks
const Module = await import('module');
const builtinModule = Module.default || Module;

// Store original _resolveFilename
const origResolveFilename = builtinModule._resolveFilename;

builtinModule._resolveFilename = function(request, parent, isMain, options) {
  if (request === 'electron') {
    return '__electron_mock__';
  }
  if (request === 'electron-store') {
    return '__electron_store_mock__';
  }
  if (request === 'electron-updater') {
    return '__electron_updater_mock__';
  }
  return origResolveFilename.call(this, request, parent, isMain, options);
};

// Pre-populate module cache with mocks
const cache = builtinModule._cache || require.cache;
cache['__electron_mock__'] = {
  id: '__electron_mock__',
  filename: '__electron_mock__',
  loaded: true,
  exports: electronMock,
};
cache['__electron_store_mock__'] = {
  id: '__electron_store_mock__',
  filename: '__electron_store_mock__',
  loaded: true,
  exports: MockStore,
};

// Mock electron-updater with a controllable EventEmitter-based autoUpdater.
// Kept on globalThis so vi.resetModules() cannot leave a stale instance.
const { EventEmitter } = await import('events');
const autoUpdaterMock = new EventEmitter();
autoUpdaterMock.autoDownload = false;
autoUpdaterMock.autoInstallOnAppQuit = true;
autoUpdaterMock.checkForUpdates = async () => ({});
autoUpdaterMock.downloadUpdate = async () => {};
autoUpdaterMock.quitAndInstall = () => {};
electronMock.__autoUpdater = autoUpdaterMock;
globalThis.__autoUpdater = autoUpdaterMock;
cache['__electron_updater_mock__'] = {
  id: '__electron_updater_mock__',
  filename: '__electron_updater_mock__',
  loaded: true,
  exports: { autoUpdater: autoUpdaterMock },
};
