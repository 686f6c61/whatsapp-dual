import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { app, dialog, safeStorage } = require('electron');

let tempDir = null;

afterEach(() => {
  vi.restoreAllMocks();
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
  fs.rmSync(PARTITIONS, { recursive: true, force: true });
});

// Partitions live under the mocked userData path (see tests/setup.js)
const USER_DATA = '/tmp/whatsapp-dual-test';
const PARTITIONS = path.join(USER_DATA, 'Partitions');
const PERSONAL = 'persist:whatsapp-personal';
const BUSINESS = 'persist:whatsapp-business';
const personalDir = path.join(PARTITIONS, PERSONAL);
const businessDir = path.join(PARTITIONS, BUSINESS);

function makeInjectedStore() {
  const data = new Map();
  return {
    data,
    get: (key, def) => (data.has(key) ? data.get(key) : def),
    set: (key, val) => data.set(key, val),
    has: (key) => data.has(key),
    delete: (key) => data.delete(key),
  };
}

function injectStore(sessionProtection, extra = {}) {
  const store = makeInjectedStore();
  sessionProtection.inject({ store, resetFailedAttempts: () => {}, ...extra });
  return store;
}

function createSessions() {
  fs.mkdirSync(personalDir, { recursive: true });
  fs.mkdirSync(businessDir, { recursive: true });
  fs.writeFileSync(path.join(personalDir, 'Cookies'), 'personal-session');
  fs.writeFileSync(path.join(businessDir, 'Cookies'), 'business-session');
}

function mockSafeStorage() {
  vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true);
  vi.spyOn(safeStorage, 'encryptString').mockImplementation(value =>
    Buffer.from(`encrypted:${value}`)
  );
  vi.spyOn(safeStorage, 'decryptString').mockImplementation(value => {
    const text = value.toString();
    if (!text.startsWith('encrypted:')) throw new Error('Invalid encrypted key');
    return text.slice('encrypted:'.length);
  });
}

describe('session file collection', () => {
  it('skips symbolic links when collecting files recursively', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-session-'));
    const nestedDir = path.join(tempDir, 'nested');
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-outside-'));
    const realFile = path.join(nestedDir, 'session.txt');
    const outsideFile = path.join(outsideDir, 'outside.txt');
    const symlinkPath = path.join(tempDir, 'outside-link');

    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(realFile, 'session');
    fs.writeFileSync(outsideFile, 'outside');
    fs.symlinkSync(outsideFile, symlinkPath);

    const files = sessionProtection.getFilesRecursive(tempDir);

    expect(files).toContain(realFile);
    expect(files).not.toContain(symlinkPath);

    fs.rmSync(outsideDir, { recursive: true, force: true });
  });
});

describe('secureDeleteFile', () => {
  it('overwrites the full file 3 times before unlinking it', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-del-'));
    const target = path.join(tempDir, 'session.bin');
    const content = 'super-secret-session';
    fs.writeFileSync(target, content);

    const writeSpy = vi.spyOn(fs, 'writeSync');
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync');

    sessionProtection.secureDeleteFile(target);

    expect(writeSpy).toHaveBeenCalledTimes(3);
    for (const call of writeSpy.mock.calls) {
      const [, buffer, offset, length, position] = call;
      expect(buffer.length).toBe(content.length);
      expect(offset).toBe(0);
      expect(length).toBe(content.length);
      expect(position).toBe(0);
    }
    const lastWriteOrder = Math.max(...writeSpy.mock.invocationCallOrder);
    expect(lastWriteOrder).toBeLessThan(unlinkSpy.mock.invocationCallOrder[0]);
    expect(fs.existsSync(target)).toBe(false);
  });

  it('is a silent no-op for files that do not exist (ENOENT)', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const errorSpy = vi.spyOn(console, 'error');

    expect(() =>
      sessionProtection.secureDeleteFile('/tmp/whatsapp-dual-test/no-such-file.bin')
    ).not.toThrow();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('still unlinks the file when the overwrite fails', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-del-'));
    const target = path.join(tempDir, 'session.bin');
    fs.writeFileSync(target, 'data');

    vi.spyOn(fs, 'writeSync').mockImplementation(() => {
      const err = new Error('EIO: i/o error');
      err.code = 'EIO';
      throw err;
    });

    expect(() => sessionProtection.secureDeleteFile(target)).not.toThrow();
    expect(fs.existsSync(target)).toBe(false);
  });

  it('throws a useful error when both overwrite and unlink fail', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-dual-del-'));
    const target = path.join(tempDir, 'session.bin');
    fs.writeFileSync(target, 'data');
    vi.spyOn(fs, 'writeSync').mockImplementation(() => {
      throw new Error('overwrite denied');
    });
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
      throw new Error('unlink denied');
    });

    expect(() => sessionProtection.secureDeleteFile(target)).toThrow(
      /session\.bin.*overwrite denied.*unlink denied/
    );
    expect(fs.existsSync(target)).toBe(true);
  });
});

describe('session integrity', () => {
  it('hashes files deterministically by relative path, lengths and content', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    fs.mkdirSync(path.join(personalDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(personalDir, 'z-last'), 'z');
    fs.writeFileSync(path.join(personalDir, 'nested', 'a-first'), 'a');
    const hash1 = sessionProtection.calculateSessionHash(PERSONAL);

    fs.rmSync(personalDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(personalDir, 'nested'), { recursive: true });
    fs.writeFileSync(path.join(personalDir, 'nested', 'a-first'), 'a');
    fs.writeFileSync(path.join(personalDir, 'z-last'), 'z');
    expect(sessionProtection.calculateSessionHash(PERSONAL)).toBe(hash1);

    const expected = crypto.createHash('sha256');
    for (const [relativePath, content] of [['nested/a-first', 'a'], ['z-last', 'z']]) {
      const pathBytes = Buffer.from(relativePath);
      const contentBytes = Buffer.from(content);
      const pathLength = Buffer.alloc(8);
      const contentLength = Buffer.alloc(8);
      pathLength.writeBigUInt64BE(BigInt(pathBytes.length));
      contentLength.writeBigUInt64BE(BigInt(contentBytes.length));
      expected.update(pathLength);
      expected.update(pathBytes);
      expected.update(contentLength);
      expected.update(contentBytes);
    }
    expect(hash1).toBe(expected.digest('hex'));
  });

  it('detects renames and content tampering, and returns null only when missing', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');

    fs.mkdirSync(personalDir, { recursive: true });
    const original = path.join(personalDir, 'Cookies');
    fs.writeFileSync(original, 'cookie-data');
    const hash = sessionProtection.calculateSessionHash(PERSONAL);

    fs.renameSync(original, path.join(personalDir, 'Cookies-renamed'));
    expect(sessionProtection.calculateSessionHash(PERSONAL)).not.toBe(hash);

    fs.renameSync(path.join(personalDir, 'Cookies-renamed'), original);
    expect(sessionProtection.calculateSessionHash(PERSONAL)).toBe(hash);
    fs.writeFileSync(original, 'tampered-data');
    expect(sessionProtection.calculateSessionHash(PERSONAL)).not.toBe(hash);
    expect(sessionProtection.calculateSessionHash('persist:missing')).toBeNull();
  });

  it('does not turn read errors into valid hashes or verification success', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const store = injectStore(sessionProtection);
    createSessions();
    sessionProtection.saveSessionHashes();
    const saved = store.get('security.sessionHashes');

    vi.spyOn(fs, 'readFileSync').mockImplementation(file => {
      if (file === path.join(personalDir, 'Cookies')) throw new Error('locked for test');
      return Buffer.from('business-session');
    });

    expect(() => sessionProtection.calculateSessionHash(PERSONAL)).toThrow('locked for test');
    expect(() => sessionProtection.saveSessionHashes()).toThrow('locked for test');
    expect(store.get('security.sessionHashes')).toBe(saved);
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: false,
      personal: false,
      business: true,
      errors: { personal: 'locked for test' },
    });
  });

  it('reports firstRun, then verifies and detects tampering without safeStorage', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const store = injectStore(sessionProtection);
    createSessions();

    expect(sessionProtection.verifySessionIntegrity()).toEqual({
      verified: true,
      firstRun: true,
      authenticated: false,
    });

    sessionProtection.saveSessionHashes();
    const record = store.get('security.sessionHashes');
    expect(record).toMatchObject({
      version: 2,
      algorithm: 'sha256',
      authenticated: false,
    });
    expect(record.encryptedKey).toBeUndefined();
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: true,
      personal: true,
      business: true,
      authenticated: false,
    });

    fs.writeFileSync(path.join(personalDir, 'Cookies'), 'tampered');
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: false,
      personal: false,
      business: true,
      authenticated: false,
    });
  });

  it('migrates to a versioned HMAC record with a safeStorage-encrypted random key', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const store = injectStore(sessionProtection);
    createSessions();
    sessionProtection.saveSessionHashes();
    mockSafeStorage();

    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: true,
      authenticated: false,
      migrated: true,
    });
    const record = store.get('security.sessionHashes');

    expect(safeStorage.encryptString).toHaveBeenCalledOnce();
    expect(record).toMatchObject({
      version: 2,
      algorithm: 'hmac-sha256',
      authenticated: true,
      personal: expect.stringMatching(/^[0-9a-f]{64}$/),
      business: expect.stringMatching(/^[0-9a-f]{64}$/),
      encryptedKey: expect.any(String),
    });
    expect(Buffer.from(record.encryptedKey, 'base64').toString()).toMatch(/^encrypted:/);
    expect(record.personal).not.toBe(sessionProtection.calculateSessionHash(PERSONAL));
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: true,
      personal: true,
      business: true,
      authenticated: true,
    });

    store.set('security.sessionHashes', { ...record, personal: '0'.repeat(64) });
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: false,
      personal: false,
      business: true,
      authenticated: true,
    });
  });

  it('supports legacy hashes and migrates them only after successful verification', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const store = injectStore(sessionProtection);
    createSessions();
    mockSafeStorage();
    const legacy = {
      personal: crypto.createHash('sha256').update('personal-session').digest('hex'),
      business: crypto.createHash('sha256').update('business-session').digest('hex'),
      timestamp: 1234,
    };
    store.set('security.sessionHashes', legacy);

    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: true,
      authenticated: false,
      migrated: true,
      lastCheck: 1234,
    });
    expect(store.get('security.sessionHashes')).toMatchObject({
      version: 2,
      algorithm: 'hmac-sha256',
      authenticated: true,
    });

    store.set('security.sessionHashes', legacy);
    fs.writeFileSync(path.join(personalDir, 'Cookies'), 'tampered');
    expect(sessionProtection.verifySessionIntegrity()).toMatchObject({
      verified: false,
      personal: false,
      authenticated: false,
    });
    expect(store.get('security.sessionHashes')).toBe(legacy);
  });
});

describe('secure session deletion', () => {
  it('calls beforeDelete before unlinking and removes both partitions and hashes', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const beforeDelete = vi.fn(() => {
      expect(fs.existsSync(personalDir) || fs.existsSync(businessDir)).toBe(true);
    });
    const store = injectStore(sessionProtection, { beforeDelete });
    createSessions();
    sessionProtection.saveSessionHashes();

    sessionProtection.secureDeleteAllSessions();

    expect(beforeDelete.mock.calls).toEqual([[PERSONAL], [BUSINESS]]);
    expect(fs.existsSync(personalDir)).toBe(false);
    expect(fs.existsSync(businessDir)).toBe(false);
    expect(store.has('security.sessionHashes')).toBe(false);
  });

  it('propagates deletion failures and retains integrity state', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const store = injectStore(sessionProtection);
    createSessions();
    store.set('security.sessionHashes', { version: 2 });
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
      throw new Error('unlink failed for test');
    });

    expect(() => sessionProtection.secureDeleteAllSessions()).toThrow(/unlink failed for test/);
    expect(store.has('security.sessionHashes')).toBe(true);
  });

  it('resetApp rejects and does not clear the PIN or relaunch after deletion failure', async () => {
    const sessionProtection = await import('../src/main/security/session-protection.js');
    const resetFailedAttempts = vi.fn();
    const store = makeInjectedStore();
    sessionProtection.inject({ store, resetFailedAttempts });
    createSessions();
    store.set('security.pinData', 'protected-pin');
    store.set('security.pinEnabled', true);
    vi.spyOn(dialog, 'showMessageBox').mockResolvedValue({ response: 1 });
    vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
      throw new Error('cannot unlink during reset');
    });
    const relaunch = vi.spyOn(app, 'relaunch');
    const exit = vi.spyOn(app, 'exit');

    await expect(sessionProtection.resetApp()).rejects.toThrow('cannot unlink during reset');
    expect(store.get('security.pinData')).toBe('protected-pin');
    expect(store.get('security.pinEnabled')).toBe(true);
    expect(resetFailedAttempts).not.toHaveBeenCalled();
    expect(relaunch).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });
});
