# Contributing to WhatsApp Dual

Thank you for your interest in contributing to WhatsApp Dual! This document provides comprehensive guidelines for contributing to this project. We welcome contributions of all kinds, from bug reports and documentation improvements to new features and translations.

## Table of Contents

- [Getting Started](#getting-started)
- [Development Setup](#development-setup)
- [Project Structure](#project-structure)
- [Code Style Guidelines](#code-style-guidelines)
- [Making Changes](#making-changes)
- [Submitting Contributions](#submitting-contributions)
- [Adding Translations](#adding-translations)
- [Reporting Issues](#reporting-issues)

## Getting Started

Before contributing, please take a moment to review this guide. Following these guidelines helps maintain code quality and ensures a smooth review process for everyone involved.

### Prerequisites

To contribute to WhatsApp Dual, you'll need:

- **Node.js** 22.x or higher
- **npm** 10.x or higher
- **Git** for version control
- A **Linux** system for testing (Ubuntu 20.04+ recommended)

## Development Setup

Setting up your development environment is straightforward. Follow these steps to get started:

```bash
# 1. Fork the repository on GitHub

# 2. Clone your fork
git clone https://github.com/YOUR_USERNAME/whatsapp-dual.git
cd whatsapp-dual

# 3. Add the upstream remote
git remote add upstream https://github.com/686f6c61/whatsapp-dual.git

# 4. Install dependencies
npm install

# 5. Start the development server
npm start

# If Chromium sandboxing cannot initialise on your machine
npm run start:unsafe
```

### Development Commands

The following npm scripts are available for development:

| Command | Description |
|---------|-------------|
| `npm start` | Start the app |
| `npm run dev` | Start the app with logging enabled |
| `npm run start:unsafe` | Start the app with Chromium sandbox disabled (compatibility fallback) |
| `npm run dev:unsafe` | Start the app with logging and Chromium sandbox disabled |
| `npm test` | Run unit and integration tests |
| `npm run test:watch` | Run unit tests in watch mode |
| `npm run test:e2e` | Run real Electron E2E tests (use `xvfb-run -a` on headless Linux) |
| `npm run test:e2e:packaged` | Build an instrumented copy and run E2E against the packaged app |
| `npm run build:linux` | Build all Linux targets configured in `build/electron-builder.yml` |
| `npm run build:deb` | Build only the .deb package |
| `npm run build:appimage` | Build only the AppImage package |
| `npm run build:snap` | Build only the .snap package |

## Project Structure

Understanding the project structure will help you navigate the codebase efficiently:

```
whatsapp-dual/
├── src/
│   ├── main/                   # Electron main process
│   │   ├── main.js             # Orchestrator (lifecycle, wiring)
│   │   ├── window-manager.js   # Window creation and state
│   │   ├── view-manager.js     # WebContentsView management
│   │   ├── ipc-handlers.js     # IPC communication with renderers
│   │   ├── security.js         # Security facade (re-exports sub-modules)
│   │   ├── security/           # Security sub-modules
│   │   │   ├── pin-manager.js        # PIN hashing, verification, lockout
│   │   │   ├── lock-controller.js    # Auto-lock timer, power events
│   │   │   └── session-protection.js # File permissions, integrity, secure delete
│   │   ├── menu.js             # Application menu creation
│   │   ├── tray.js             # System tray integration
│   │   ├── updater.js          # Auto-update functionality
│   │   ├── help.js             # Help and troubleshooting dialogs
│   │   ├── store-loader.js     # electron-store constructor resolution
│   │   ├── preload-settings.js # Settings window preload
│   │   ├── preload-lock.js     # Lock screen preload
│   │   ├── preload-pin-setup.js # PIN setup window preload
│   │   └── preload-whatsapp.js # Activity bridge for WhatsApp views
│   │
│   ├── renderer/               # User interface (renderer process)
│   │   ├── settings.html       # Settings modal
│   │   ├── lock.html           # Lock screen
│   │   ├── lock-setup.html     # PIN setup screen
│   │   ├── js/
│   │   │   ├── i18n-helper.js  # Shared translation lookup (t() helper)
│   │   │   ├── theme-helper.js # Shared lock/PIN-setup theme applier
│   │   │   ├── settings.js     # Settings window logic
│   │   │   ├── lock.js         # Lock screen logic
│   │   │   └── lock-setup.js   # PIN setup logic
│   │   └── styles/
│   │       ├── settings.css    # Settings styles
│   │       └── lock.css        # Lock and PIN setup styles
│   │
│   └── shared/                 # Shared between main and renderer
│       ├── constants.js    # Application constants
│       ├── i18n.js         # Internationalization (main process)
│       └── logger.js       # Conditional debug logger
├── docs/
│   └── adr/                # Architecture decision records (0001-0004)
├── tests/                  # Unit tests (Vitest)
│   ├── setup.js                # Test setup (Electron mocks)
│   ├── security.test.js        # Security module tests
│   ├── security-ipc.test.js    # IPC sender validation tests
│   ├── pin-hardening.test.js   # PBKDF2 work factor and migration tests
│   ├── lock-controller.test.js # Auto-lock timer tests
│   ├── session-protection.test.js # Secure delete and integrity tests
│   ├── store-loader.test.js    # electron-store export shape tests
│   ├── ipc-handlers.test.js    # i18n path traversal regression tests
│   ├── deb-updater.test.js     # .deb manifest, checksum and install tests
│   ├── updater-strategy.test.js # Update strategy selection tests
│   ├── preload-whatsapp.test.js # Remote-view preload activity bridge tests
│   ├── renderer-*.test.js      # Renderer flows (lock, setup, settings)
│   ├── i18n-helper.test.js     # Renderer translation helper tests
│   ├── menu.test.js            # Menu dependency injection tests
│   ├── logger.test.js          # Debug logger gating tests
│   ├── sender-validation.test.js # Sender allowlist tests
│   ├── window-manager.test.js  # Window lifecycle tests
│   ├── view-manager.test.js    # Permission allowlist tests
│   └── e2e/                    # Real Electron Playwright tests
│
├── locales/                    # Translation files
│   ├── en.json                 # English translations
│   └── es.json                 # Spanish translations
│
├── assets/
│   ├── icons/                  # Application icons
│   └── keys/                   # Release signing public key (GPG)
│
├── build/
│   └── electron-builder.yml    # Build configuration
│
└── .github/
    └── workflows/
        └── release.yml         # CI/CD automation
```

### Key Files Explained

| File | Purpose |
|------|---------|
| `src/main/main.js` | Orchestrator: lifecycle, store init, wires modules together |
| `src/main/window-manager.js` | Creates and manages all windows (main, settings, lock) |
| `src/main/view-manager.js` | WebContentsView creation, account switching, URL validation |
| `src/main/ipc-handlers.js` | IPC handlers for settings, i18n, and security operations |
| `src/main/security.js` | Security facade: re-exports PIN, lock, and session sub-modules |
| `src/shared/constants.js` | Session partitions, window config |
| `build/electron-builder.yml` | Package building and publishing config |

#### Module responsibilities

The PIN hash record is encrypted with the OS keychain (libsecret on Linux) when one is available. On systems without a keychain the record falls back to base64-encoded JSON, which is not encryption; `SECURITY.md` documents this limitation and its impact on short numeric PINs.

- `src/main/ipc-handlers.js`: registers the general IPC handlers: settings persistence (`settings:*`), i18n lookup (`i18n:*`, with the path-traversal allowlist), lock-screen preferences (`ui:getPreferences`) and PIN setup flow events (`security:pinSetupComplete`, `security:skipPINSetup`, `security:setupPIN`). Manual locking lives in `security.js` as a single `security:lockNow` handler; the settings preload invokes it.
- `src/main/sender-validation.js`: single place that decides whether an IPC event comes from a still-alive authorized window or view **and** whether its current document matches the allowed role (`validateSender(event, roles, windowsMap, options)`). Both `ipc-handlers.js` and `security.js` use it.
- `src/main/window-manager.js`: creates and tracks every `BrowserWindow` (main, settings modal, lock screen, PIN setup) and applies the shared `protectLocalWindow` navigation guards.
- `src/main/view-manager.js`: owns the two `WebContentsView`s backed by isolated persistent partitions, external-link handling, permission allowlist (`notifications` only), downloads and unread detection.
- `src/main/updater.js` and `src/main/deb-updater.js`: choose the update strategy (`none` for source builds, `appimage` via electron-updater, `deb` via the assisted download-and-install flow) and implement manifest parsing, SHA512 verification, the independent `SHA256SUMS.txt` check with GPG signature validation, download bounds and the `pkexec apt-get` invocation.
- `src/main/security/pin-manager.js`: PBKDF2-SHA512 PIN hashing (210,000 iterations), versioned storage records with safeStorage or base64 fallback, failed-attempt counters and lockout/paranoia-mode handlers.
- `src/main/security/lock-controller.js`: inactivity timer, power-monitor events (suspend / lock-screen) and the lock/unlock state machine. All view-switching entry points consult `security.isAppLocked()` via the callback injected in `main.js`.
- `src/main/security/session-protection.js`: owner-only file permissions, session integrity records (HMAC-SHA-256 with a safeStorage-protected key, SHA-256 fallback), best-effort secure delete and full app reset.
- `src/main/preload-*.js`: capability-separated preload bridges: settings, lock, PIN setup and the WhatsApp activity bridge each expose only their own IPC surface.

## Code Style Guidelines

Maintaining consistent code style makes the codebase easier to read and maintain. Please follow these guidelines:

### JavaScript

```javascript
// Use 2 spaces for indentation
function example() {
  const value = 'string';
  return value;
}

// Use single quotes for strings
const name = 'WhatsApp Dual';

// Use const/let, never var
const immutable = 'value';
let mutable = 'value';

// Add JSDoc comments for functions
/**
 * Brief description of what the function does.
 *
 * @param {string} param - Description of parameter
 * @returns {boolean} Description of return value
 */
function documentedFunction(param) {
  return true;
}

// Use descriptive variable names
const isUpdateAvailable = true;  // Good
const flag = true;               // Avoid
```

### File Headers

All source files should include a header comment:

```javascript
/**
 * WhatsApp Dual - [File Description]
 *
 * @author 686f6c61
 * @license MIT
 * @repository https://github.com/686f6c61/whatsapp-dual
 *
 * [Detailed description of the file's purpose]
 */
```

### CSS

```css
/* Use section comments for organization */
/* =============================================================================
   Section Name
   Description of what this section contains
   ============================================================================= */

/* Use CSS variables for colors */
.element {
  background-color: var(--bg-primary);
  color: var(--text-primary);
}

/* Use 2 spaces for indentation */
.class {
  property: value;
}
```

## Making Changes

When making changes, follow this workflow to ensure quality:

### 1. Create a Branch

Create a branch from the latest `main`:

```bash
# Update your local main
git checkout main
git pull upstream main

# Create a feature branch
git checkout -b feature/your-feature-name

# Or for bug fixes
git checkout -b fix/bug-description
```

### 2. Make Your Changes

- Write clear, commented code
- Follow the code style guidelines
- Test your changes thoroughly
- Update documentation if needed

### 3. Test Your Changes

```bash
# Start the app and test manually
npm start

# Use only if Chromium sandboxing cannot initialise locally
npm run start:unsafe

# Build and test the packaged version
npm run build:deb
sudo dpkg -i dist/*.deb
```

### 4. Commit Your Changes

Use clear, descriptive commit messages:

```bash
# Format: type: brief description
git commit -m "feat: add notification sound toggle"
git commit -m "fix: correct tray icon on dark theme"
git commit -m "docs: update installation instructions"
git commit -m "refactor: simplify account switching logic"
```

**Commit Types:**
- `feat`: New feature
- `fix`: Bug fix
- `docs`: Documentation changes
- `style`: Code style changes (formatting, etc.)
- `refactor`: Code refactoring
- `test`: Adding or updating tests
- `chore`: Maintenance tasks

## Submitting Contributions

When your changes are ready, submit them for review:

### 1. Push Your Branch

```bash
git push origin feature/your-feature-name
```

### 2. Create a Pull Request

1. Go to the [repository](https://github.com/686f6c61/whatsapp-dual)
2. Click "Pull Requests" → "New Pull Request"
3. Select your branch
4. Fill out the PR template with:
   - Clear description of changes
   - Related issue numbers (if any)
   - Screenshots (for UI changes)
   - Testing performed

### 3. Code Review

- Respond to review feedback promptly
- Make requested changes in new commits
- Be open to suggestions and discussions

## Adding Translations

Adding a new language is one of the easiest ways to contribute:

### 1. Create the Translation File

```bash
# Copy the English translations
cp locales/en.json locales/xx.json
# Replace 'xx' with your language code (e.g., 'fr', 'de', 'pt')
```

### 2. Translate the Strings

Edit `locales/xx.json` and translate all values:

```json
{
  "menu": {
    "personal": "Your translation here",
    "business": "Your translation here",
    "settings": "Your translation here"
  }
}
```

**Guidelines:**
- Keep the JSON structure intact
- Only translate the string values
- Maintain any placeholders or special characters
- Test your translations in the app

### 3. Submit Your Translation

Create a Pull Request with:
- The new locale file
- A brief description of the language added

## Reporting Issues

Found a bug or have a suggestion? Please report it:

### Before Submitting

1. **Search existing issues** to avoid duplicates
2. **Update to the latest version** to see if it's already fixed
3. **Collect relevant information** about your system

### Creating an Issue

Include as much detail as possible:

```markdown
**Description**
A clear description of the issue or suggestion.

**Steps to Reproduce** (for bugs)
1. Go to '...'
2. Click on '...'
3. See error

**Expected Behavior**
What you expected to happen.

**Actual Behavior**
What actually happened.

**System Information**
- OS: Ubuntu 22.04
- WhatsApp Dual version: 1.0.3
- Installation method: .deb

**Screenshots**
If applicable, add screenshots.
```

## Questions?

If you have questions about contributing:

1. Check existing [issues](https://github.com/686f6c61/whatsapp-dual/issues) for similar questions
2. Open a new issue with the `question` label
3. Be patient and respectful in discussions

---

Thank you for contributing to WhatsApp Dual! Your efforts help make this project better for everyone.
