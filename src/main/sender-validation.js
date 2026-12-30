/**
 * WhatsApp Dual - IPC Sender Validation Module
 *
 * @author 686f6c61
 * @license MIT
 * @repository https://github.com/686f6c61/whatsapp-dual
 *
 * Shared validation of IPC event senders against the application's known
 * windows and views. Used by both ipc-handlers.js and security.js so the
 * authorization logic lives in exactly one place.
 */

/**
 * Local renderer pages that are allowed to talk to the main process.
 * Each role maps to the URL path of its page, relative to the app root.
 *
 * @constant {Object.<string, string>}
 */
const LOCAL_PAGE_PATHS = {
  settings: '/renderer/settings.html',
  lock: '/renderer/lock.html',
  pinSetup: '/renderer/lock-setup.html',
};

/**
 * Collect the live webContents from a map of windows/views.
 *
 * Map values may be a window-like object ({ webContents, isDestroyed? })
 * or an array of them. Destroyed windows, destroyed webContents, and
 * null entries are skipped.
 *
 * @param {Object.<string, object|object[]>} windowsMap - Named windows/views
 * @returns {Electron.WebContents[]} Live, authorized webContents
 */
function collectAuthorizedWebContents(windowsMap) {
  const contents = [];

  const push = (win) => {
    if (!win) return;
    if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return;
    const wc = win.webContents;
    if (!wc) return;
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return;
    contents.push(wc);
  };

  for (const value of Object.values(windowsMap)) {
    if (Array.isArray(value)) {
      value.forEach(push);
    } else {
      push(value);
    }
  }

  return contents;
}

/**
 * Check whether an IPC event comes from one of the authorized windows.
 *
 * @param {Electron.IpcMainEvent|Electron.IpcMainInvokeEvent} event - IPC event
 * @param {Object.<string, object|object[]>} windowsMap - Named windows/views
 * @returns {boolean} True if the sender is authorized
 */
function isAuthorizedSender(event, windowsMap) {
  return collectAuthorizedWebContents(windowsMap).includes(event.sender);
}

/**
 * Check that a sender URL belongs to the expected document for a role.
 *
 * Local roles must be served as a `file:` URL ending with their page path;
 * remote `views` must be a trusted WhatsApp URL.
 *
 * @param {string} url - Sender URL
 * @param {string} role - Expected role ('settings', 'lock', 'pinSetup', 'views')
 * @param {Function} [isWhatsAppUrl] - Predicate for trusted WhatsApp URLs
 * @returns {boolean} True if the URL matches the role
 */
function isExpectedDocument(url, role, isWhatsAppUrl) {
  if (role === 'views') {
    return typeof isWhatsAppUrl === 'function' && isWhatsAppUrl(url);
  }
  const expectedPath = LOCAL_PAGE_PATHS[role];
  if (!expectedPath) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'file:' && parsed.pathname.endsWith(expectedPath);
  } catch {
    return false;
  }
}

/**
 * Full sender check: the webContents must belong to an allowed role and
 * its current document must match the document expected for that role.
 *
 * Callers pass the live window/views map returned by the window manager.
 * `windowsMap.views` may be an array of views or an object of views.
 *
 * @param {Electron.IpcMainEvent|Electron.IpcMainInvokeEvent} event - IPC event
 * @param {string[]} roles - Allowed roles for this operation
 * @param {Object} windowsMap - Live windows/views
 * @param {Object} [options]
 * @param {Function} [options.isWhatsAppUrl] - Trusted WhatsApp URL predicate
 * @param {Function} [options.isLocked] - Returns true when the app is locked
 * @param {boolean} [options.requireUnlocked=false] - Reject while locked
 * @returns {boolean} True if the event is authorized
 */
function validateSender(event, roles, windowsMap, { isWhatsAppUrl, isLocked, requireUnlocked = false } = {}) {
  const allowed = {};
  for (const role of roles) {
    allowed[role] = windowsMap[role];
  }
  if (!isAuthorizedSender(event, allowed)) return false;
  if (requireUnlocked && typeof isLocked === 'function' && isLocked()) return false;

  let url;
  try {
    url = event.sender.getURL();
  } catch {
    return false;
  }
  return roles.some((role) => isExpectedDocument(url, role, isWhatsAppUrl));
}

module.exports = {
  LOCAL_PAGE_PATHS,
  collectAuthorizedWebContents,
  isAuthorizedSender,
  isExpectedDocument,
  validateSender,
};
