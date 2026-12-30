/**
 * WhatsApp Dual - Renderer Theme Helper
 *
 * @author 686f6c61
 * @license MIT
 * @repository https://github.com/686f6c61/whatsapp-dual
 *
 * Applies the user's saved theme ("system" | "light" | "dark") to a local
 * page by setting `data-theme` on the document element. The lock screen and
 * PIN setup page load this script so they honour the theme chosen in
 * Settings instead of only the OS preference (which remains the fallback
 * when the theme is "system").
 */

/**
 * Resolve the effective theme for a saved setting.
 *
 * @param {string} theme - "system", "light" or "dark"
 * @returns {'light'|'dark'} Effective theme
 */
function resolveEffectiveTheme(theme) {
  if (theme === 'dark' || theme === 'light') return theme;
  if (typeof globalThis.matchMedia === 'function') {
    return globalThis.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

/**
 * Apply the saved theme to the current document.
 *
 * @param {string} theme - Saved theme value
 * @returns {void}
 */
function applyTheme(theme) {
  document.documentElement.dataset.theme = resolveEffectiveTheme(theme);
}

/**
 * Load the saved theme through the preload API and apply it, keeping the
 * page in sync when the user changes Settings while the page is open.
 *
 * @param {object} api - window.electronAPI (may be undefined in tests)
 * @returns {Promise<void>}
 */
async function initTheme(api) {
  try {
    if (!api?.ui?.getPreferences) return;
    const preferences = await api.ui.getPreferences();
    applyTheme(preferences?.theme || 'system');
    if (typeof api.ui.onThemeChanged === 'function') {
      api.ui.onThemeChanged((theme) => applyTheme(theme));
    }
  } catch (error) {
    console.error('Error loading theme preferences:', error);
  }
}

// CommonJS export for unit tests; in the renderer this file only defines
// the global functions.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { resolveEffectiveTheme, applyTheme, initTheme };
}
