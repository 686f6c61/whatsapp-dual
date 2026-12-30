/**
 * Extra behavior tests for lock-controller: timer arming, real lock/unlock
 * transitions, unlock failure handling and auto-lock timeout sanitization.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let lockController;
let storeData;
let pinEnabled;
let onLock;
let onUnlock;
let verifyResult;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();

  storeData = new Map();
  pinEnabled = true;
  verifyResult = { success: true };
  onLock = vi.fn();
  onUnlock = vi.fn();

  lockController = await import('../src/main/security/lock-controller.js');
  lockController.inject({
    isPINEnabled: () => pinEnabled,
    verifyPIN: () => verifyResult,
    store: {
      get: (key, fallback) => (storeData.has(key) ? storeData.get(key) : fallback),
    },
    SECURITY_DEFAULTS: {
      autoLockEnabled: true,
      autoLockTimeout: 5,
      lockOnSuspend: true,
      lockOnScreenLock: true,
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('lock-controller timer', () => {
  it('locks after the configured inactivity timeout', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    expect(onLock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(4 * 60 * 1000);
    expect(onLock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(60 * 1000);
    expect(onLock).toHaveBeenCalledOnce();
    expect(lockController.isAppLocked()).toBe(true);
  });

  it('uses the stored timeout expressed in minutes', () => {
    storeData.set('security.autoLockTimeout', 15);
    lockController.initAutoLock({}, onLock, onUnlock);
    vi.advanceTimersByTime(14 * 60 * 1000);
    expect(onLock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60 * 1000);
    expect(onLock).toHaveBeenCalledOnce();
  });

  it('falls back to the default timeout when the stored value is invalid', () => {
    storeData.set('security.autoLockTimeout', 999);
    lockController.initAutoLock({}, onLock, onUnlock);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(onLock).toHaveBeenCalledOnce();
  });

  it('does not arm a timer when auto-lock is disabled', () => {
    storeData.set('security.autoLockEnabled', false);
    lockController.initAutoLock({}, onLock, onUnlock);
    vi.advanceTimersByTime(60 * 60 * 1000);
    expect(onLock).not.toHaveBeenCalled();
  });

  it('resets the timer on resetLockTimer', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    vi.advanceTimersByTime(3 * 60 * 1000);
    lockController.resetLockTimer();
    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(onLock).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(onLock).toHaveBeenCalledOnce();
  });
});

describe('lock-controller unlock', () => {
  it('unlocks on a successful PIN and runs the callback', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    lockController.lockApp();
    expect(lockController.isAppLocked()).toBe(true);

    expect(lockController.unlockApp('1234')).toEqual({ success: true });
    expect(lockController.isAppLocked()).toBe(false);
    expect(onUnlock).toHaveBeenCalledOnce();
  });

  it('keeps the app locked when verification fails', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    lockController.lockApp();
    verifyResult = { success: false, message: 'Incorrect PIN', attempts: 1 };

    expect(lockController.unlockApp('0000')).toEqual({
      success: false,
      message: 'Incorrect PIN',
      attempts: 1,
    });
    expect(lockController.isAppLocked()).toBe(true);
    expect(onUnlock).not.toHaveBeenCalled();
  });

  it('does not lock when PIN protection is disabled', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    pinEnabled = false;
    lockController.lockApp();
    expect(lockController.isAppLocked()).toBe(false);
    expect(onLock).not.toHaveBeenCalled();
  });

  it('cancels the pending timer when the app locks early', () => {
    lockController.initAutoLock({}, onLock, onUnlock);
    vi.advanceTimersByTime(2 * 60 * 1000);
    lockController.lockApp();
    expect(onLock).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(onLock).toHaveBeenCalledOnce();
  });
});
