/**
 * PIN hardening tests: PBKDF2 iteration count (OWASP baseline),
 * transparent migration of legacy 100k-iteration records, and
 * constant-time hash comparison.
 */
import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const pinManager = require_('../src/main/security/pin-manager.js');
const { safeStorage } = require_('electron');

const LEGACY_ITERATIONS = 100000;
let mockStore;

function getStoredRecord() {
  return global.__testStoreData.get('security')?.pinData;
}

function readStoredPinData() {
  const stored = getStoredRecord();
  if (typeof stored === 'string') {
    return JSON.parse(Buffer.from(stored, 'base64').toString());
  }
  const serialized = stored.protection === 'safeStorage'
    ? safeStorage.decryptString(Buffer.from(stored.payload, 'base64'))
    : Buffer.from(stored.payload, 'base64').toString();
  return JSON.parse(serialized);
}

function writeLegacyPinRecord(pin) {
  const salt = crypto.randomBytes(32).toString('hex');
  const hash = crypto.pbkdf2Sync(pin, salt, LEGACY_ITERATIONS, 64, 'sha512').toString('hex');
  const record = JSON.stringify({ salt, hash }); // legacy: no iterations field
  global.__testStoreData.set('security', {
    pinData: Buffer.from(record).toString('base64'),
    pinEnabled: true,
  });
  return { salt, hash };
}

beforeEach(() => {
  vi.restoreAllMocks();
  global.__testStoreData = new Map();
  const get = (key, def) => {
    if (!key.startsWith('security.')) return global.__testStoreData.get(key) ?? def;
    return global.__testStoreData.get('security')?.[key.slice(9)] ?? def;
  };
  mockStore = {
    get,
    set: vi.fn((key, val) => {
      if (key === 'security') {
        global.__testStoreData.set(key, val);
      } else if (key.startsWith('security.')) {
        const security = { ...(global.__testStoreData.get('security') || {}) };
        security[key.slice(9)] = val;
        global.__testStoreData.set('security', security);
      } else {
        global.__testStoreData.set(key, val);
      }
    }),
    has: (key) => get(key) !== undefined,
    delete: vi.fn((key) => global.__testStoreData.delete(key)),
  };
  pinManager.inject({ store: mockStore });
});

describe('PBKDF2 work factor', () => {
  it('stores new PINs with at least 210000 iterations (OWASP SHA512 baseline)', () => {
    expect(pinManager.setPIN('1234')).toBe(true);

    const record = readStoredPinData();
    expect(record.iterations).toBeGreaterThanOrEqual(210000);
    const expectedHash = crypto
      .pbkdf2Sync('1234', record.salt, record.iterations, 64, 'sha512')
      .toString('hex');
    expect(record.hash).toBe(expectedHash);
  });

  it('verifies PINs created with the stored iteration count', () => {
    pinManager.setPIN('4321');
    expect(pinManager.verifyPIN('4321')).toEqual({ success: true });
    expect(pinManager.verifyPIN('0000').success).toBe(false);
  });
});

describe('legacy record migration', () => {
  it('still verifies legacy 100k-iteration records without an iterations field', () => {
    writeLegacyPinRecord('5678');
    expect(pinManager.verifyPIN('5678')).toEqual({ success: true });
  });

  it('transparently upgrades a legacy record to the current work factor on successful verify', () => {
    const legacy = writeLegacyPinRecord('5678');

    expect(pinManager.verifyPIN('5678')).toEqual({ success: true });

    const upgraded = readStoredPinData();
    expect(upgraded.iterations).toBeGreaterThanOrEqual(210000);
    expect(upgraded.hash).not.toBe(legacy.hash);
    // And the upgraded record must keep verifying
    expect(pinManager.verifyPIN('5678')).toEqual({ success: true });
    expect(pinManager.verifyPIN('9999').success).toBe(false);
  });

  it('does not upgrade the record on a failed verify', () => {
    const legacy = writeLegacyPinRecord('5678');
    expect(pinManager.verifyPIN('1111').success).toBe(false);
    const stored = readStoredPinData();
    expect(stored.hash).toBe(legacy.hash);
    expect(stored.iterations).toBeUndefined();
  });
});

describe('PIN record and input hardening', () => {
  it('stores a versioned record that identifies its protection and payload', () => {
    expect(pinManager.setPIN('1234')).toBe(true);
    expect(getStoredRecord()).toEqual({
      version: 1,
      protection: 'base64',
      payload: expect.any(String),
    });
  });

  it('accepts only strings of 4-8 digits and refuses to overwrite an existing PIN', () => {
    for (const invalid of [null, 1234, '12a4', '123', '123456789', '12 4']) {
      expect(pinManager.setPIN(invalid)).toBe(false);
    }

    expect(pinManager.setPIN('1234')).toBe(true);
    const original = getStoredRecord();
    expect(pinManager.setPIN('5678')).toBe(false);
    expect(getStoredRecord()).toBe(original);
    expect(pinManager.verifyPIN('1234')).toEqual({ success: true });
  });

  it('rejects malformed verification input without counting an attempt', () => {
    pinManager.setPIN('1234');
    mockStore.set.mockClear();

    expect(pinManager.verifyPIN('12x4')).toEqual({ success: false, message: 'Invalid PIN format' });
    expect(pinManager.verifyPIN(1234).success).toBe(false);
    expect(global.__testStoreData.get('security').failedAttempts).toBe(0);
    expect(mockStore.set).not.toHaveBeenCalled();
  });

  it('migrates a base64 record to safeStorage after successful verification', () => {
    pinManager.setPIN('1234');
    vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true);

    expect(pinManager.verifyPIN('1234')).toEqual({ success: true });
    expect(getStoredRecord().protection).toBe('safeStorage');
    expect(readStoredPinData().iterations).toBeGreaterThanOrEqual(210000);
  });

  it('returns a controlled error when a safeStorage record cannot be decrypted', () => {
    vi.spyOn(safeStorage, 'isEncryptionAvailable').mockReturnValue(true);
    pinManager.setPIN('1234');
    safeStorage.isEncryptionAvailable.mockReturnValue(false);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(pinManager.verifyPIN('1234')).toEqual({ success: false, message: 'Verification error' });
  });
});

describe('atomic security transitions', () => {
  it('writes the complete security object once and preserves unrelated settings', () => {
    global.__testStoreData.set('security', { autoLockTimeout: 17, custom: 'kept' });

    expect(pinManager.setPIN('1234')).toBe(true);
    expect(mockStore.set).toHaveBeenCalledTimes(1);
    expect(mockStore.set).toHaveBeenCalledWith('security', expect.objectContaining({
      autoLockTimeout: 17,
      custom: 'kept',
      pinEnabled: true,
      failedAttempts: 0,
      pinData: expect.any(Object),
    }));
    expect(mockStore.delete).not.toHaveBeenCalled();
  });

  it('records a failed attempt in one logical write', () => {
    pinManager.setPIN('1234');
    mockStore.set.mockClear();

    expect(pinManager.verifyPIN('0000').success).toBe(false);
    expect(mockStore.set).toHaveBeenCalledTimes(1);
    expect(mockStore.set).toHaveBeenCalledWith('security', expect.objectContaining({
      pinEnabled: true,
      failedAttempts: 1,
      lastFailedAttempt: expect.any(Number),
    }));
  });
});

describe('constant-time comparison', () => {
  it('compares PIN hashes with crypto.timingSafeEqual', () => {
    pinManager.setPIN('1234');
    const spy = vi.spyOn(crypto, 'timingSafeEqual');

    pinManager.verifyPIN('1234');
    expect(spy).toHaveBeenCalled();

    spy.mockClear();
    pinManager.verifyPIN('0000');
    expect(spy).toHaveBeenCalled();
  });
});
