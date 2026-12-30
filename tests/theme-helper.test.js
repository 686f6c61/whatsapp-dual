// @vitest-environment happy-dom
/**
 * Tests for the renderer theme helper used by the lock and PIN setup pages.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
const { resolveEffectiveTheme, applyTheme, initTheme } = require_('../src/renderer/js/theme-helper.js');

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

describe('resolveEffectiveTheme', () => {
  it('keeps explicit light and dark settings', () => {
    expect(resolveEffectiveTheme('light')).toBe('light');
    expect(resolveEffectiveTheme('dark')).toBe('dark');
  });

  it('falls back to the OS preference for "system" and unknown values', () => {
    const original = globalThis.matchMedia;
    globalThis.matchMedia = () => ({ matches: true });
    expect(resolveEffectiveTheme('system')).toBe('dark');
    expect(resolveEffectiveTheme('nonsense')).toBe('dark');

    globalThis.matchMedia = () => ({ matches: false });
    expect(resolveEffectiveTheme('system')).toBe('light');
    globalThis.matchMedia = original;
  });

  it('defaults to light when matchMedia is missing', () => {
    const original = globalThis.matchMedia;
    globalThis.matchMedia = undefined;
    expect(resolveEffectiveTheme('system')).toBe('light');
    globalThis.matchMedia = original;
  });
});

describe('applyTheme', () => {
  it('sets data-theme on the document element', () => {
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    applyTheme('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('initTheme', () => {
  it('loads the saved theme and subscribes to live changes', async () => {
    let listener;
    const api = {
      ui: {
        getPreferences: vi.fn().mockResolvedValue({ theme: 'dark' }),
        onThemeChanged: vi.fn((cb) => { listener = cb; }),
      },
    };
    await initTheme(api);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(api.ui.onThemeChanged).toHaveBeenCalledOnce();

    listener('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('does nothing when the API is missing or fails', async () => {
    await initTheme(undefined);
    expect(document.documentElement.dataset.theme).toBeUndefined();

    const api = {
      ui: {
        getPreferences: vi.fn().mockRejectedValue(new Error('nope')),
        onThemeChanged: vi.fn(),
      },
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await initTheme(api);
    expect(api.ui.onThemeChanged).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
