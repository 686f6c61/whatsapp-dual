/**
 * WhatsApp Dual - PIN Manager
 *
 * Handles PIN creation, verification, change, removal,
 * failed-attempt tracking, and lockout logic.
 *
 * @author 686f6c61
 * @license MIT
 */

const crypto = require('node:crypto');
const { app, dialog, safeStorage } = require('electron');

// ---------------------------------------------------------------------------
// Dependencies injected from the facade
// ---------------------------------------------------------------------------
const deps = {
  store: null,
  secureDeleteAllSessions: null,
};

/**
 * Inject dependencies from the facade.
 *
 * secureDeleteAllSessions is injected (rather than required) to avoid a
 * circular dependency with session-protection.js.
 *
 * @param {object} injected
 * @param {object}   injected.store - The electron-store instance
 * @param {Function} [injected.secureDeleteAllSessions] - Paranoia-mode session wipe
 */
function inject(injected) {
  deps.store = injected.store;
  if (injected.secureDeleteAllSessions) {
    deps.secureDeleteAllSessions = injected.secureDeleteAllSessions;
  }
}

// ---------------------------------------------------------------------------
// Constants (shared with other sub-modules via re-export)
// ---------------------------------------------------------------------------
const SECURITY_DEFAULTS = {
  pinEnabled: false,
  autoLockEnabled: true,
  autoLockTimeout: 5, // minutes
  lockOnSuspend: true,
  lockOnScreenLock: true,
  maxAttempts: 10,
  lockoutDuration: 30, // minutes
  deleteOnMaxAttempts: false // paranoia mode
};

// PBKDF2-SHA512 work factor (OWASP baseline). Records created before the
// iterations field existed used LEGACY_PBKDF2_ITERATIONS and are upgraded
// transparently on the next successful verification.
const PBKDF2_ITERATIONS = 210000;
const LEGACY_PBKDF2_ITERATIONS = 100000;

const DELAY_SCHEDULE = [
  { attempts: 3, delay: 0 },
  { attempts: 5, delay: 5000 },      // 5 seconds
  { attempts: 7, delay: 30000 },     // 30 seconds
  { attempts: 9, delay: 300000 },    // 5 minutes
  { attempts: Infinity, delay: 1800000 } // 30 minutes lockout
];

// ---------------------------------------------------------------------------
// PIN management
// ---------------------------------------------------------------------------

/**
 * Hash a PIN using PBKDF2 with a salt.
 *
 * @param {string} pin - The PIN to hash
 * @param {string} salt - The salt for hashing
 * @param {number} [iterations] - PBKDF2 iteration count (defaults to current work factor)
 * @returns {string} The hashed PIN as hex string
 */
function hashPIN(pin, salt, iterations = PBKDF2_ITERATIONS) {
  return crypto.pbkdf2Sync(pin, salt, iterations, 64, 'sha512').toString('hex');
}

/**
 * Compare two hex-encoded hashes in constant time.
 *
 * @param {string} a - Hex hash
 * @param {string} b - Hex hash
 * @returns {boolean} True if equal
 */
function hashesMatch(a, b) {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Check if PIN is set up.
 *
 * @returns {boolean} True if PIN is configured
 */
function isPINSet() {
  return deps.store.has('security.pinData');
}

/**
 * Check if PIN protection is enabled.
 *
 * @returns {boolean} True if PIN is enabled
 */
function isPINEnabled() {
  return deps.store.get('security.pinEnabled', false) && isPINSet();
}

const PIN_PATTERN = /^\d{4,8}$/;
const PIN_RECORD_VERSION = 1;

function getSecurity() {
  const security = deps.store.get('security', {});
  return security && typeof security === 'object' && !Array.isArray(security) ? security : {};
}

function writeSecurity(values, removedKeys = []) {
  const security = { ...getSecurity(), ...values };
  for (const key of removedKeys) {
    delete security[key];
  }
  deps.store.set('security', security);
}

function createPinRecord(pin) {
  const salt = crypto.randomBytes(32).toString('hex');
  const record = {
    salt,
    hash: hashPIN(pin, salt),
    iterations: PBKDF2_ITERATIONS,
  };
  const serialized = JSON.stringify(record);
  const protection = safeStorage.isEncryptionAvailable() ? 'safeStorage' : 'base64';
  const payload = protection === 'safeStorage'
    ? safeStorage.encryptString(serialized).toString('base64')
    : Buffer.from(serialized).toString('base64');

  return { version: PIN_RECORD_VERSION, protection, payload };
}

function parseStoredPinRecord(storedData) {
  if (typeof storedData === 'string') {
    if (safeStorage.isEncryptionAvailable()) {
      try {
        return {
          record: JSON.parse(safeStorage.decryptString(Buffer.from(storedData, 'base64'))),
          legacy: true,
        };
      } catch {
        // Legacy base64 records were also written while encryption was available.
      }
    }
    return {
      record: JSON.parse(Buffer.from(storedData, 'base64').toString('utf8')),
      legacy: true,
    };
  }

  if (!storedData || storedData.version !== PIN_RECORD_VERSION ||
      !['safeStorage', 'base64'].includes(storedData.protection) ||
      typeof storedData.payload !== 'string') {
    throw new Error('Unsupported PIN record');
  }

  if (storedData.protection === 'safeStorage' && !safeStorage.isEncryptionAvailable()) {
    throw new Error('Safe storage is required to decrypt the PIN record');
  }

  const serialized = storedData.protection === 'safeStorage'
    ? safeStorage.decryptString(Buffer.from(storedData.payload, 'base64'))
    : Buffer.from(storedData.payload, 'base64').toString('utf8');
  return {
    record: JSON.parse(serialized),
    protection: storedData.protection,
    legacy: false,
  };
}

function replacePIN(pin) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
    return false;
  }

  writeSecurity({
    pinData: createPinRecord(pin),
    pinEnabled: true,
    failedAttempts: 0,
  }, ['lastFailedAttempt']);
  return true;
}

/**
 * Set up a new PIN.
 *
 * @param {string} pin - The PIN to set (4-8 digits)
 * @returns {boolean} True if PIN was set successfully
 */
function setPIN(pin) {
  try {
    if (isPINSet()) {
      return false;
    }
    return replacePIN(pin);
  } catch (error) {
    console.error('Error setting PIN:', error);
    return false;
  }
}

/**
 * Verify a PIN against the stored hash.
 *
 * @param {string} pin - The PIN to verify
 * @returns {object} Result object with success status and attempt info
 */
function verifyPIN(pin) {
  try {
    // Check if locked out
    const lockoutStatus = checkLockout();
    if (lockoutStatus.locked) {
      return {
        success: false,
        locked: true,
        remainingTime: lockoutStatus.remainingTime,
        message: `Locked out. Try again in ${Math.ceil(lockoutStatus.remainingTime / 60000)} minutes.`
      };
    }

    if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) {
      return { success: false, message: 'Invalid PIN format' };
    }

    // Enforce the progressive delay server-side so a compromised renderer
    // (or a raw IPC client) cannot brute-force faster than the UI allows
    const failedAttempts = deps.store.get('security.failedAttempts', 0);
    if (failedAttempts > 0) {
      const lastFailed = deps.store.get('security.lastFailedAttempt', 0);
      const delay = getDelayForAttempts(failedAttempts);
      const elapsed = Date.now() - lastFailed;
      if (delay > 0 && elapsed < delay) {
        return {
          success: false,
          rateLimited: true,
          delay: delay - elapsed,
          message: `Too many attempts. Try again in ${Math.ceil((delay - elapsed) / 1000)} seconds.`
        };
      }
    }

    const storedData = deps.store.get('security.pinData');
    if (!storedData) {
      return { success: false, message: 'PIN not set' };
    }

    const storedRecord = parseStoredPinRecord(storedData);
    const { salt, hash } = storedRecord.record;
    const iterations = storedRecord.record.iterations || LEGACY_PBKDF2_ITERATIONS;
    if (typeof salt !== 'string' || typeof hash !== 'string' ||
        !Number.isSafeInteger(iterations) || iterations <= 0) {
      throw new Error('Invalid PIN record');
    }
    const inputHash = hashPIN(pin, salt, iterations);

    if (hashesMatch(inputHash, hash)) {
      const targetProtection = safeStorage.isEncryptionAvailable() ? 'safeStorage' : 'base64';
      const needsMigration = storedRecord.legacy || iterations !== PBKDF2_ITERATIONS ||
        storedRecord.protection !== targetProtection;
      writeSecurity({
        ...(needsMigration ? { pinData: createPinRecord(pin) } : {}),
        failedAttempts: 0,
      }, ['lastFailedAttempt']);
      return { success: true };
    }

    return handleFailedAttempt();
  } catch (error) {
    console.error('Error verifying PIN:', error);
    return { success: false, message: 'Verification error' };
  }
}

/**
 * Change the PIN.
 *
 * @param {string} currentPIN - The current PIN
 * @param {string} newPIN - The new PIN
 * @returns {object} Result object
 */
function changePIN(currentPIN, newPIN) {
  const verification = verifyPIN(currentPIN);
  if (!verification.success) {
    return { success: false, message: 'Current PIN is incorrect' };
  }

  try {
    return replacePIN(newPIN)
      ? { success: true }
      : { success: false, message: 'Failed to set new PIN' };
  } catch (error) {
    console.error('Error changing PIN:', error);
    return { success: false, message: 'Failed to set new PIN' };
  }
}

/**
 * Remove PIN protection.
 *
 * @param {string} currentPIN - The current PIN to verify
 * @returns {object} Result object
 */
function removePIN(currentPIN) {
  const verification = verifyPIN(currentPIN);
  if (!verification.success) {
    return { success: false, message: 'PIN is incorrect' };
  }

  writeSecurity({ pinEnabled: false, failedAttempts: 0 }, ['pinData', 'lastFailedAttempt']);
  return { success: true };
}

// ---------------------------------------------------------------------------
// Failed attempts handling
// ---------------------------------------------------------------------------

/**
 * Get the delay for the current number of attempts.
 *
 * @param {number} attempts - Number of failed attempts
 * @returns {number} Delay in milliseconds
 */
function getDelayForAttempts(attempts) {
  for (const schedule of DELAY_SCHEDULE) {
    if (attempts <= schedule.attempts) {
      return schedule.delay;
    }
  }
  return DELAY_SCHEDULE.at(-1).delay;
}

/**
 * Handle a failed PIN attempt.
 *
 * @returns {object} Result object with attempt info
 */
function handleFailedAttempt() {
  const storedAttempts = deps.store.get('security.failedAttempts', 0);
  const attempts = (Number.isFinite(storedAttempts) && storedAttempts >= 0 ? storedAttempts : 0) + 1;
  const storedMaxAttempts = deps.store.get('security.maxAttempts', SECURITY_DEFAULTS.maxAttempts);
  const maxAttempts = Number.isFinite(storedMaxAttempts) && storedMaxAttempts > 0
    ? storedMaxAttempts
    : SECURITY_DEFAULTS.maxAttempts;
  const storedDuration = deps.store.get('security.lockoutDuration', SECURITY_DEFAULTS.lockoutDuration);
  const lockoutDuration = (Number.isFinite(storedDuration) && storedDuration >= 0
    ? storedDuration
    : SECURITY_DEFAULTS.lockoutDuration) * 60 * 1000;

  writeSecurity({ failedAttempts: attempts, lastFailedAttempt: Date.now() });

  const delay = getDelayForAttempts(attempts);
  const remaining = Math.max(0, maxAttempts - attempts);
  const locked = attempts >= maxAttempts;

  // Check if paranoia mode is enabled and max attempts reached
  if (locked && deps.store.get('security.deleteOnMaxAttempts', false)) {
    dialog.showMessageBox({
      type: 'warning',
      title: 'Security Alert',
      message: 'Maximum attempts reached.',
      detail: 'All WhatsApp sessions will be permanently deleted.',
      buttons: ['Delete Sessions'],
      defaultId: 0,
      noLink: true,
    }).then(() => {
      if (deps.secureDeleteAllSessions) deps.secureDeleteAllSessions();
      app.relaunch();
      app.exit(0);
    });
    return {
      success: false,
      deleted: true,
      message: 'Maximum attempts reached. All sessions will be deleted.'
    };
  }

  return {
    success: false,
    attempts,
    remaining,
    delay,
    locked,
    ...(locked ? { remainingTime: lockoutDuration } : {}),
    message: remaining > 0
      ? `Incorrect PIN. ${remaining} attempts remaining.`
      : 'Maximum attempts reached. Please wait.'
  };
}

/**
 * Check if user is locked out.
 *
 * @returns {object} Lockout status
 */
function checkLockout() {
  const attempts = deps.store.get('security.failedAttempts', 0);
  const maxAttempts = deps.store.get('security.maxAttempts', SECURITY_DEFAULTS.maxAttempts);
  const lastFailed = deps.store.get('security.lastFailedAttempt', 0);
  const configuredDuration = deps.store.get('security.lockoutDuration', SECURITY_DEFAULTS.lockoutDuration);
  const lockoutDuration = (Number.isFinite(configuredDuration) && configuredDuration >= 0
    ? configuredDuration
    : SECURITY_DEFAULTS.lockoutDuration) * 60 * 1000;

  if (Number.isFinite(attempts) && Number.isFinite(maxAttempts) && attempts >= maxAttempts) {
    const elapsed = Date.now() - (Number.isFinite(lastFailed) ? lastFailed : 0);
    if (elapsed < lockoutDuration) {
      return {
        locked: true,
        remainingTime: Math.max(0, lockoutDuration - elapsed)
      };
    }

    resetFailedAttempts();
  }

  return { locked: false };
}

/**
 * Reset failed attempts counter.
 */
function resetFailedAttempts() {
  writeSecurity({ failedAttempts: 0 }, ['lastFailedAttempt']);
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
module.exports = {
  inject,
  SECURITY_DEFAULTS,
  DELAY_SCHEDULE,

  // PIN
  hashPIN,
  isPINSet,
  isPINEnabled,
  setPIN,
  verifyPIN,
  changePIN,
  removePIN,

  // Failed attempts
  getDelayForAttempts,
  handleFailedAttempt,
  checkLockout,
  resetFailedAttempts,
};
