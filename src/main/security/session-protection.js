/**
 * WhatsApp Dual - Session Protection
 *
 * Handles file permissions, integrity hashes,
 * secure deletion and full app reset.
 *
 * @author 686f6c61
 * @license MIT
 */

const { app, dialog, safeStorage } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const logger = require('../../shared/logger');

// ---------------------------------------------------------------------------
// Dependencies injected from outside
// ---------------------------------------------------------------------------
const deps = {
  store: null,
  resetFailedAttempts: null,
  beforeDelete: null,
};

/**
 * Inject dependencies from the facade.
 *
 * @param {object} injected
 * @param {object}   injected.store
 * @param {Function} injected.resetFailedAttempts
 * @param {Function} [injected.beforeDelete] - Synchronous view cleanup hook
 */
function inject(injected) {
  deps.store = injected.store;
  deps.resetFailedAttempts = injected.resetFailedAttempts;
  deps.beforeDelete = injected.beforeDelete || null;
}

// ---------------------------------------------------------------------------
// File permissions
// ---------------------------------------------------------------------------

/**
 * Secure session files with restrictive permissions.
 */
function secureSessionFiles() {
  try {
    // The electron-store config holds the PIN hash, failed-attempt counters
    // and session hashes; keep it readable by the owner only so a local
    // user cannot reset security state by editing it
    const userDataPath = app.getPath('userData');
    fs.mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
    fs.chmodSync(userDataPath, 0o700);

    const configPath = path.join(userDataPath, 'config.json');
    if (fs.existsSync(configPath)) {
      fs.chmodSync(configPath, 0o600); // rw-------
    }

    const partitionsPath = path.join(app.getPath('userData'), 'Partitions');

    if (!fs.existsSync(partitionsPath)) {
      return;
    }

    setPermissionsRecursive(partitionsPath);
    logger.debug('Session files secured with restrictive permissions');
  } catch (error) {
    console.error('Error securing session files:', error);
  }
}

/**
 * Set restrictive permissions recursively.
 *
 * @param {string} dirPath - Directory path
 */
function setPermissionsRecursive(dirPath) {
  try {
    const items = fs.readdirSync(dirPath);

    for (const item of items) {
      const fullPath = path.join(dirPath, item);
      const stat = fs.lstatSync(fullPath);

      if (stat.isSymbolicLink()) {
        continue;
      }

      if (stat.isDirectory()) {
        fs.chmodSync(fullPath, 0o700); // rwx------
        setPermissionsRecursive(fullPath);
      } else {
        fs.chmodSync(fullPath, 0o600); // rw-------
      }
    }
  } catch (error) {
    // Ignore permission errors (EPERM/EACCES) — log others
    if (error.code !== 'EPERM' && error.code !== 'EACCES') {
      console.error(`Error setting permissions on ${dirPath}:`, error);
    }
  }
}

// ---------------------------------------------------------------------------
// Integrity hashes
// ---------------------------------------------------------------------------

const INTEGRITY_RECORD_VERSION = 2;
const HMAC_ALGORITHM = 'hmac-sha256';
const HASH_ALGORITHM = 'sha256';

/**
 * Calculate a deterministic SHA-256 hash of session files. Each entry contains
 * its normalized relative path and explicit path/content lengths.
 *
 * @param {string} partition - Partition name
 * @returns {string|null} Hash, or null when the partition does not exist
 * @throws {Error} When a directory or file cannot be read
 */
function calculateSessionHash(partition) {
  return calculateSessionDigest(partition);
}

function calculateSessionDigest(partition, key = null, legacy = false) {
  const sessionPath = path.join(app.getPath('userData'), 'Partitions', partition);

  if (!fs.existsSync(sessionPath)) {
    return null;
  }

  const hash = key
    ? crypto.createHmac('sha256', key)
    : crypto.createHash('sha256');
  const files = getFilesRecursive(sessionPath, !legacy);

  for (const file of files) {
    const content = fs.readFileSync(file);

    if (legacy) {
      hash.update(content);
      continue;
    }

    const relativePath = path.relative(sessionPath, file).split(path.sep).join('/');
    const pathBytes = Buffer.from(relativePath, 'utf8');
    const pathLength = Buffer.alloc(8);
    const contentLength = Buffer.alloc(8);
    pathLength.writeBigUInt64BE(BigInt(pathBytes.length));
    contentLength.writeBigUInt64BE(BigInt(content.length));
    hash.update(pathLength);
    hash.update(pathBytes);
    hash.update(contentLength);
    hash.update(content);
  }

  return hash.digest('hex');
}

/**
 * Get all files recursively from a directory.
 *
 * @param {string} dirPath - Directory path
 * @param {boolean} sort - Whether to sort entries for deterministic hashing
 * @returns {string[]} Array of file paths
 * @throws {Error} When a directory cannot be read
 */
function getFilesRecursive(dirPath, sort = true) {
  const files = [];
  const items = fs.readdirSync(dirPath);
  if (sort) items.sort();

  for (const item of items) {
    const fullPath = path.join(dirPath, item);
    const stat = fs.lstatSync(fullPath);

    if (stat.isSymbolicLink()) {
      continue;
    }

    if (stat.isDirectory()) {
      files.push(...getFilesRecursive(fullPath, sort));
    } else {
      files.push(fullPath);
    }
  }

  return sort ? files.sort() : files;
}

function isSafeStorageAvailable() {
  return Boolean(safeStorage && safeStorage.isEncryptionAvailable());
}

/**
 * Save a versioned integrity record. HMAC keys are randomly generated for each
 * record and only their safeStorage-encrypted form is persisted.
 *
 * @returns {object} The saved record
 */
function saveSessionHashes() {
  const authenticated = isSafeStorageAvailable();
  const key = authenticated ? crypto.randomBytes(32) : null;
  const hashes = {
    version: INTEGRITY_RECORD_VERSION,
    algorithm: authenticated ? HMAC_ALGORITHM : HASH_ALGORITHM,
    authenticated,
    personal: calculateSessionDigest('persist:whatsapp-personal', key),
    business: calculateSessionDigest('persist:whatsapp-business', key),
    timestamp: Date.now()
  };

  if (authenticated) {
    hashes.encryptedKey = safeStorage.encryptString(key.toString('base64')).toString('base64');
  }

  deps.store.set('security.sessionHashes', hashes);
  return hashes;
}

function digestsMatch(current, saved) {
  if (typeof saved !== 'string' || !/^[0-9a-f]{64}$/.test(saved)) return false;
  if (typeof current !== 'string' || !/^[0-9a-f]{64}$/.test(current)) return false;
  return crypto.timingSafeEqual(Buffer.from(current, 'hex'), Buffer.from(saved, 'hex'));
}

function getRecordKey(saved) {
  if (typeof saved.encryptedKey !== 'string') {
    throw new Error('Integrity record has no encrypted HMAC key');
  }
  const encrypted = Buffer.from(saved.encryptedKey, 'base64');
  const key = Buffer.from(safeStorage.decryptString(encrypted), 'base64');
  if (key.length !== 32) throw new Error('Integrity record contains an invalid HMAC key');
  return key;
}

function verifyAccount(partition, savedDigest, key, legacy) {
  if (!savedDigest) return { ok: true };
  try {
    const current = calculateSessionDigest(partition, key, legacy);
    return { ok: digestsMatch(current, savedDigest) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

/**
 * Verify session integrity. Legacy unversioned SHA-256 records are migrated to
 * the current format only after both stored digests verify successfully.
 *
 * @returns {object} Integrity status for each account
 */
function verifySessionIntegrity() {
  const saved = deps.store.get('security.sessionHashes');

  if (!saved) {
    return { verified: true, firstRun: true, authenticated: false };
  }

  const legacy = !saved.version || saved.version === 1;
  const authenticated = !legacy && saved.authenticated === true;
  const result = {
    verified: false,
    personal: false,
    business: false,
    authenticated,
    lastCheck: saved.timestamp
  };

  if (!legacy && saved.version !== INTEGRITY_RECORD_VERSION) {
    result.error = `Unsupported integrity record version: ${saved.version}`;
    return result;
  }

  let key = null;
  try {
    if (legacy || (!authenticated && saved.algorithm === HASH_ALGORITHM)) {
      key = null;
    } else if (authenticated && saved.algorithm === HMAC_ALGORITHM) {
      key = getRecordKey(saved);
    } else {
      throw new Error('Invalid integrity record algorithm or authentication metadata');
    }
  } catch (error) {
    result.error = error.message;
    return result;
  }

  const personal = verifyAccount('persist:whatsapp-personal', saved.personal, key, legacy);
  const business = verifyAccount('persist:whatsapp-business', saved.business, key, legacy);
  result.personal = personal.ok;
  result.business = business.ok;
  result.verified = personal.ok && business.ok;

  if (personal.error || business.error) {
    result.errors = {};
    if (personal.error) result.errors.personal = personal.error;
    if (business.error) result.errors.business = business.error;
  }

  const shouldMigrate = legacy || (!authenticated && isSafeStorageAvailable());
  if (shouldMigrate && result.verified) {
    try {
      saveSessionHashes();
      result.migrated = true;
    } catch (error) {
      result.migrated = false;
      result.migrationError = error.message;
    }
  }

  return result;
}

/**
 * Show integrity warning dialog.
 */
function showIntegrityWarning() {
  dialog.showMessageBox({
    type: 'warning',
    title: 'Security Alert',
    message: 'Session files may have been modified externally.',
    detail: 'Your WhatsApp sessions may have been accessed or tampered with while the app was closed. Consider logging out and scanning the QR code again for security.',
    buttons: ['OK', 'Logout All Sessions'],
    defaultId: 0
  }).then(result => {
    if (result.response === 1) {
      secureDeleteAllSessions();
      app.relaunch();
      app.exit(0);
    }
  });
}

// ---------------------------------------------------------------------------
// Secure delete
// ---------------------------------------------------------------------------

/**
 * Securely delete a file by overwriting with random data.
 *
 * Known limitation: on SSDs (wear leveling) and journaling/copy-on-write
 * filesystems the overwritten blocks may persist physically, so this is
 * best-effort hygiene, not forensic-grade erasure (see SECURITY.md).
 *
 * @param {string} filePath - Path to file
 */
function secureDeleteFile(filePath) {
  let fd = null;
  let overwriteError = null;

  try {
    // Open file directly to avoid TOCTOU race (CWE-367)
    fd = fs.openSync(filePath, 'r+');
    const stat = fs.fstatSync(fd);
    const size = stat.size;

    // 3 passes of random data
    for (let pass = 0; pass < 3; pass++) {
      const randomData = crypto.randomBytes(size);
      fs.writeSync(fd, randomData, 0, size, 0);
    }

    fs.closeSync(fd);
    fd = null;
  } catch (error) {
    if (error.code === 'ENOENT') return;
    overwriteError = error;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (error) {
        if (!overwriteError) overwriteError = error;
      }
    }
  }

  try {
    fs.unlinkSync(filePath);
  } catch (unlinkError) {
    if (unlinkError.code === 'ENOENT') return;
    const errors = overwriteError ? [overwriteError, unlinkError] : [unlinkError];
    throw deletionError(`Failed to delete file ${filePath}`, errors);
  }
}

function deletionError(message, errors) {
  const detail = errors.map(error => error.message).join('; ');
  const error = new Error(`${message}: ${detail}`);
  error.cause = errors.length === 1 ? errors[0] : new AggregateError(errors, message);
  return error;
}

/**
 * Securely delete a session partition.
 *
 * @param {string} partition - Partition name
 * @throws {Error} When cleanup, traversal or deletion fails
 */
function secureDeleteSession(partition) {
  const sessionPath = path.join(app.getPath('userData'), 'Partitions', partition);

  if (!fs.existsSync(sessionPath)) {
    return;
  }

  if (deps.beforeDelete) deps.beforeDelete(partition);

  const errors = [];
  let files = [];
  try {
    files = getFilesRecursive(sessionPath);
  } catch (error) {
    errors.push(error);
  }

  for (const file of files) {
    try {
      secureDeleteFile(file);
    } catch (error) {
      errors.push(error);
    }
  }

  try {
    fs.rmSync(sessionPath, { recursive: true, force: true });
  } catch (error) {
    errors.push(error);
  }

  if (errors.length) {
    throw deletionError(`Failed to securely delete session ${partition}`, errors);
  }

  logger.debug(`Session ${partition} securely deleted`);
}

/**
 * Securely delete all sessions. Both partitions are attempted, but integrity
 * state is removed only after both deletions succeed.
 *
 * @throws {Error} When either partition or the stored state cannot be deleted
 */
function secureDeleteAllSessions() {
  const errors = [];
  for (const partition of ['persist:whatsapp-personal', 'persist:whatsapp-business']) {
    try {
      secureDeleteSession(partition);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length) {
    throw deletionError('Failed to securely delete all sessions', errors);
  }

  deps.store.delete('security.sessionHashes');
}

/**
 * Reset the entire app (delete PIN and sessions).
 *
 * @returns {Promise<boolean>} Whether the confirmed reset completed
 */
async function resetApp() {
  const result = await dialog.showMessageBox({
    type: 'warning',
    title: 'Reset App',
    message: 'This will delete all WhatsApp sessions and remove PIN protection.',
    detail: 'You will need to scan QR codes again to log in.',
    buttons: ['Cancel', 'Reset Everything'],
    defaultId: 0,
    cancelId: 0
  });

  if (result.response !== 1) return false;

  secureDeleteAllSessions();
  deps.store.delete('security.pinData');
  deps.store.set('security.pinEnabled', false);
  deps.resetFailedAttempts();

  app.relaunch();
  app.exit(0);
  return true;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
module.exports = {
  inject,

  // File protection
  secureSessionFiles,
  setPermissionsRecursive,
  calculateSessionHash,
  getFilesRecursive,
  saveSessionHashes,
  verifySessionIntegrity,
  showIntegrityWarning,

  // Secure delete
  secureDeleteFile,
  secureDeleteSession,
  secureDeleteAllSessions,
  resetApp,
};
