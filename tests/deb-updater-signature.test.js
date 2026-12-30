/**
 * Tests for the independent checksum channel: SHA256SUMS.txt parsing and
 * matching, the signature provenance check (gpg with an isolated keyring)
 * and the URL builders.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const debUpdater = require_('../src/main/deb-updater.js');

function createTempGpgHome() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-test-'));
  // Minimal keyring file: the production check only requires the bundled
  // public key to exist.
  fs.writeFileSync(path.join(temp, 'release-signing.asc'), '-----BEGIN PGP PUBLIC KEY BLOCK-----\n', { mode: 0o600 });
  return temp;
}

describe('checksum URL builders', () => {
  it('builds the SHA256SUMS.txt and its detached signature URLs', () => {
    expect(debUpdater.buildChecksumsUrl('686f6c61/whatsapp-dual'))
      .toBe('https://github.com/686f6c61/whatsapp-dual/releases/latest/download/SHA256SUMS.txt');
    expect(debUpdater.buildChecksumsSignatureUrl('686f6c61/whatsapp-dual'))
      .toBe('https://github.com/686f6c61/whatsapp-dual/releases/latest/download/SHA256SUMS.txt.asc');
  });
});

describe('parseSha256Sums', () => {
  it('parses sha256sum output with and without binary marker', () => {
    const sums = debUpdater.parseSha256Sums([
      'a'.repeat(64) + '  whatsapp-dual_1.8.0_amd64.deb',
      'b'.repeat(64) + ' *WhatsAppDual-1.8.0-x86_64.AppImage',
      '',
      '# comment',
    ].join('\n'));
    expect(sums.get('whatsapp-dual_1.8.0_amd64.deb')).toBe('a'.repeat(64));
    expect(sums.get('WhatsAppDual-1.8.0-x86_64.AppImage')).toBe('b'.repeat(64));
    expect(sums.size).toBe(2);
  });

  it('ignores malformed lines and path-like entries', () => {
    const sums = debUpdater.parseSha256Sums([
      'not-a-hash  file.deb',
      'c'.repeat(64) + '  ../escape.deb',
      'd'.repeat(64) + '  dir/file.deb',
    ].join('\n'));
    expect(sums.size).toBe(0);
  });
});

describe('verifyWithSha256Sums', () => {
  const buffer = Buffer.from('deb payload');
  const digest = crypto.createHash('sha256').update(buffer).digest('hex');

  it('matches the digest listed for the asset', () => {
    const text = `${digest}  whatsapp-dual_1.8.0_amd64.deb\n`;
    expect(debUpdater.verifyWithSha256Sums(buffer, 'whatsapp-dual_1.8.0_amd64.deb', text)).toEqual({
      ok: true,
      expected: digest,
      actual: digest,
    });
  });

  it('rejects a different digest', () => {
    const text = `${'0'.repeat(64)}  whatsapp-dual_1.8.0_amd64.deb\n`;
    expect(debUpdater.verifyWithSha256Sums(buffer, 'whatsapp-dual_1.8.0_amd64.deb', text).ok).toBe(false);
  });

  it('rejects when the asset is not listed', () => {
    const text = `${digest}  other.deb\n`;
    expect(debUpdater.verifyWithSha256Sums(buffer, 'whatsapp-dual_1.8.0_amd64.deb', text)).toEqual({
      ok: false,
      expected: null,
      actual: digest,
    });
  });

  it('uses the basename of the asset', () => {
    const text = `${digest}  whatsapp-dual_1.8.0_amd64.deb\n`;
    expect(debUpdater.verifyWithSha256Sums(buffer, '/tmp/x/whatsapp-dual_1.8.0_amd64.deb', text).ok).toBe(true);
  });
});

describe('verifyChecksumSignature', () => {
  const keyPath = path.join(__dirname, '..', 'assets', 'keys', 'release-signing.asc');
  const args = { checksumsText: 'abc', signatureText: 'sig', publicKeyPath: keyPath };

  it('fails when the signature or checksum text is missing', () => {
    expect(debUpdater.verifyChecksumSignature({ ...args, checksumsText: '' }))
      .toEqual({ ok: false, reason: 'Missing checksum file' });
    expect(debUpdater.verifyChecksumSignature({ ...args, signatureText: '' }))
      .toEqual({ ok: false, reason: 'Missing signature file' });
  });

  it('fails when the bundled public key is missing', () => {
    expect(debUpdater.verifyChecksumSignature({ ...args, publicKeyPath: '/does/not/exist.asc' }))
      .toEqual({ ok: false, reason: 'Release public key not found' });
  });

  it('runs gpg in an isolated keyring and requires a VALIDSIG status', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-test-'));
    fs.writeFileSync(path.join(temp, 'release-signing.asc'), 'key', { mode: 0o600 });
    const calls = [];
    const gpgArgs = { ...args, publicKeyPath: path.join(temp, 'release-signing.asc') };
    const spawnSync = (cmd, cmdArgs) => {
      calls.push([cmd, ...cmdArgs]);
      return { status: 0, stdout: cmdArgs.includes('--import') ? '' : '[GNUPG:] VALIDSIG ABC' };
    };
    const result = debUpdater.verifyChecksumSignature({ ...gpgArgs, gpgHome: temp, spawnSync });
    expect(result).toEqual({ ok: true });
    expect(calls[0][0]).toBe('gpg');
    expect(calls[0]).toContain('--homedir');
    expect(calls[0]).toContain(temp);
    expect(calls[1]).toContain('--verify');
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('rejects when gpg verification exits non-zero or lacks VALIDSIG', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-test-'));
    fs.writeFileSync(path.join(temp, 'release-signing.asc'), 'key', { mode: 0o600 });
    const outcomes = [
      { status: 0, stdout: '[GNUPG:] GOODSIG' },
      { status: 1, stdout: '[GNUPG:] BADSIG' },
    ];
    for (const outcome of outcomes) {
      const spawnSync = (_cmd, spawnArgs) => (
        spawnArgs.includes('--import') ? { status: 0, stdout: '' } : outcome
      );
      expect(debUpdater.verifyChecksumSignature({ ...args, publicKeyPath: path.join(temp, 'release-signing.asc'), gpgHome: temp, spawnSync }).ok).toBe(false);
    }
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('reports import failures', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-test-'));
    fs.writeFileSync(path.join(temp, 'release-signing.asc'), 'key', { mode: 0o600 });
    const spawnSync = () => ({ status: 2, stdout: '' });
    expect(debUpdater.verifyChecksumSignature({ ...args, publicKeyPath: path.join(temp, 'release-signing.asc'), gpgHome: temp, spawnSync }))
      .toEqual({ ok: false, reason: 'Could not import release key' });
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('reports spawn errors as a failed verification', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'gpg-test-'));
    fs.writeFileSync(path.join(temp, 'release-signing.asc'), 'key', { mode: 0o600 });
    const spawnSync = () => ({ error: new Error('ENOENT') });
    expect(debUpdater.verifyChecksumSignature({ ...args, publicKeyPath: path.join(temp, 'release-signing.asc'), gpgHome: temp, spawnSync }))
      .toEqual({ ok: false, reason: 'ENOENT' });
    fs.rmSync(temp, { recursive: true, force: true });
  });
});
