/**
 * Unit tests for the pure helpers exported by main.js. The module has
 * top-level Electron side effects, so the helpers are exercised here
 * without launching Electron.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);

describe('main.js preference sanitization', () => {
  const helpers = require_('../src/main/main.js');

  it('normalizes the default account to a known account id', () => {
    expect(helpers.normalizeDefaultAccount('business')).toBe('business');
    expect(helpers.normalizeDefaultAccount('personal')).toBe('personal');
    expect(helpers.normalizeDefaultAccount('nope')).toBe('personal');
    expect(helpers.normalizeDefaultAccount(undefined)).toBe('personal');
    expect(helpers.normalizeDefaultAccount(null)).toBe('personal');
    expect(helpers.normalizeDefaultAccount(42)).toBe('personal');
  });

  it('accepts only integer auto-lock timeouts between 1 and 30', () => {
    expect(helpers.normalizeAutoLockTimeout(1)).toBe(1);
    expect(helpers.normalizeAutoLockTimeout(30)).toBe(30);
    expect(helpers.normalizeAutoLockTimeout(0)).toBeUndefined();
    expect(helpers.normalizeAutoLockTimeout(31)).toBeUndefined();
    expect(helpers.normalizeAutoLockTimeout('5')).toBeUndefined();
    expect(helpers.normalizeAutoLockTimeout(5.5)).toBeUndefined();
  });

  it('repairs invalid stored values and returns a usable account', () => {
    const values = {
      defaultAccount: 'nope',
      security: { autoLockTimeout: 999 },
    };
    // Minimal electron-store mock resolving dotted keys.
    const lookup = (obj, parts) => parts.reduce(
      (acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined),
      obj
    );
    const store = {
      get(key, fallback) {
        const value = lookup(values, key.split('.'));
        return value === undefined ? fallback : value;
      },
      set(key, value) {
        const parts = key.split('.');
        let target = values;
        for (const part of parts.slice(0, -1)) {
          if (!target[part] || typeof target[part] !== 'object') target[part] = {};
          target = target[part];
        }
        target[parts.at(-1)] = value;
      },
    };
    const result = helpers.sanitizeStoredPreferences(store);
    expect(result).toBe('personal');
    expect(values.defaultAccount).toBe('personal');
    expect(values.security.autoLockTimeout).toBe(5);
  });

  it('keeps valid stored values untouched', () => {
    const values = { defaultAccount: 'business', security: { autoLockTimeout: 15 } };
    let writes = 0;
    const store = {
      get: (key, fallback) => (key in values ? values[key] : fallback),
      set: () => { writes += 1; },
    };
    expect(helpers.sanitizeStoredPreferences(store)).toBe('business');
    expect(writes).toBe(0);
  });

  it('uses defaults when nothing is stored', () => {
    const store = {
      get: (_key, fallback) => fallback,
      set: () => { throw new Error('should not write'); },
    };
    expect(helpers.sanitizeStoredPreferences(store)).toBe('personal');
  });
});

describe('main.js module wiring', () => {
  const helpers = require_('../src/main/main.js');

  it('exports the pure helpers and reports its origin', () => {
    expect(helpers.source).toBe('main');
    expect(typeof helpers.sanitizeStoredPreferences).toBe('function');
  });
});
