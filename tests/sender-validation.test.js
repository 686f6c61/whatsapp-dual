/**
 * Tests for the shared IPC sender validation helpers, including the
 * document-origin check that used to be duplicated in ipc-handlers.js
 * and security.js.
 */
import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const {
  collectAuthorizedWebContents,
  isAuthorizedSender,
  isExpectedDocument,
  validateSender,
} = require_('../src/main/sender-validation.js');

const liveWC = { id: 'wc-1', isDestroyed: () => false };
const deadWC = { id: 'wc-2', isDestroyed: () => true };
const arrayWC = { id: 'wc-3', isDestroyed: () => false };

const windowsMap = {
  main: { isDestroyed: () => false, webContents: liveWC },
  dead: { isDestroyed: () => false, webContents: deadWC },
  closedWindow: { isDestroyed: () => true, webContents: { id: 'wc-4', isDestroyed: () => false } },
  missing: null,
  views: [{ webContents: arrayWC }, null],
};

describe('collectAuthorizedWebContents', () => {
  it('collects live webContents from single entries and arrays', () => {
    const contents = collectAuthorizedWebContents(windowsMap);
    expect(contents).toContain(liveWC);
    expect(contents).toContain(arrayWC);
  });

  it('excludes destroyed webContents, destroyed windows and null entries', () => {
    const contents = collectAuthorizedWebContents(windowsMap);
    expect(contents).not.toContain(deadWC);
    expect(contents.map(c => c.id)).not.toContain('wc-4');
    expect(contents).toHaveLength(2);
  });
});

describe('isAuthorizedSender', () => {
  it('accepts events whose sender is an authorized webContents', () => {
    expect(isAuthorizedSender({ sender: liveWC }, windowsMap)).toBe(true);
    expect(isAuthorizedSender({ sender: arrayWC }, windowsMap)).toBe(true);
  });

  it('rejects unknown or destroyed senders', () => {
    expect(isAuthorizedSender({ sender: deadWC }, windowsMap)).toBe(false);
    expect(isAuthorizedSender({ sender: { id: 'rogue' } }, windowsMap)).toBe(false);
  });
});

describe('isExpectedDocument', () => {
  const isWhatsAppUrl = (url) => url.startsWith('https://web.whatsapp.com');

  it('accepts the local page that belongs to the role', () => {
    expect(isExpectedDocument('file:///app/src/renderer/settings.html', 'settings')).toBe(true);
    expect(isExpectedDocument('file:///app/src/renderer/lock.html', 'lock')).toBe(true);
    expect(isExpectedDocument('file:///app/src/renderer/lock-setup.html', 'pinSetup')).toBe(true);
  });

  it('rejects the wrong page, foreign origins and unparseable URLs', () => {
    expect(isExpectedDocument('file:///app/src/renderer/lock.html', 'settings')).toBe(false);
    expect(isExpectedDocument('https://attacker.example/settings.html', 'settings')).toBe(false);
    expect(isExpectedDocument('not a url', 'settings')).toBe(false);
    expect(isExpectedDocument('', 'settings')).toBe(false);
  });

  it('uses the WhatsApp predicate for the views role', () => {
    expect(isExpectedDocument('https://web.whatsapp.com/', 'views', isWhatsAppUrl)).toBe(true);
    expect(isExpectedDocument('https://web.whatsapp.com/', 'views')).toBe(false);
    expect(isExpectedDocument('https://attacker.example/', 'views', isWhatsAppUrl)).toBe(false);
  });

  it('rejects roles without a page mapping', () => {
    expect(isExpectedDocument('file:///app/src/renderer/settings.html', 'unknown')).toBe(false);
  });
});

describe('validateSender', () => {
  function contents(url) {
    return { isDestroyed: () => false, getURL: () => url };
  }

  const live = {
    settings: { webContents: contents('file:///app/src/renderer/settings.html') },
    pinSetup: { webContents: contents('file:///app/src/renderer/lock-setup.html') },
    views: [{ webContents: contents('https://web.whatsapp.com/') }],
  };

  it('authorizes an allowed role whose document matches', () => {
    const event = { sender: live.settings.webContents };
    expect(validateSender(event, ['settings'], live)).toBe(true);
  });

  it('rejects a role whose document does not match, even from a live window', () => {
    const event = { sender: live.settings.webContents };
    expect(validateSender(event, ['pinSetup'], live)).toBe(false);
  });

  it('rejects unknown senders', () => {
    expect(validateSender({ sender: { isDestroyed: () => false, getURL: () => 'file:///app/src/renderer/settings.html' } }, ['settings'], live)).toBe(false);
  });

  it('rejects while locked when requireUnlocked is set', () => {
    const event = { sender: live.settings.webContents };
    expect(validateSender(event, ['settings'], live, { requireUnlocked: true, isLocked: () => true })).toBe(false);
    expect(validateSender(event, ['settings'], live, { requireUnlocked: true, isLocked: () => false })).toBe(true);
  });

  it('ignores the lock check when requireUnlocked is not set', () => {
    const event = { sender: live.settings.webContents };
    expect(validateSender(event, ['settings'], live, { isLocked: () => true })).toBe(true);
  });

  it('authorizes remote views only through the WhatsApp predicate', () => {
    const event = { sender: live.views[0].webContents };
    expect(validateSender(event, ['views'], live, { isWhatsAppUrl: () => true })).toBe(true);
    expect(validateSender(event, ['views'], live, { isWhatsAppUrl: () => false })).toBe(false);
  });

  it('rejects senders whose getURL throws', () => {
    const event = { sender: { isDestroyed: () => false, getURL: () => { throw new Error('gone'); } } };
    const liveMap = { settings: { webContents: event.sender } };
    expect(validateSender(event, ['settings'], liveMap)).toBe(false);
  });
});
