import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let viewManager;

beforeEach(async () => {
  vi.resetModules();
  viewManager = await import('../src/main/view-manager.js');
});

afterEach(() => {
  vi.restoreAllMocks();
});

function createExternalWebContents() {
  const handlers = {};
  const webContents = {
    handlers,
    on: vi.fn((event, handler) => { handlers[event] = handler; }),
    setWindowOpenHandler: vi.fn(),
    isDestroyed: vi.fn(() => false),
    loadURL: vi.fn(),
  };
  viewManager.setupExternalLinkHandler(webContents);
  return webContents;
}

function createManagedView() {
  const downloadHandler = vi.fn();
  const webContents = {
    session: { removeListener: vi.fn() },
    destroy: vi.fn(),
    isDestroyed: vi.fn(() => false),
  };
  return { webContents, downloadHandler };
}

describe('view-manager URL validation', () => {
  it.each([
    'http://web.whatsapp.com',
    'file:///etc/passwd',
    'https://web.whatsapp.com.attacker.example',
    'https://whatsapp.com.attacker.example',
    'https://web.whatsapp.com@attacker.example',
    'https://attacker.example/?next=https://web.whatsapp.com',
  ])('rejects non-HTTPS or deceptive WhatsApp URL %s', (url) => {
    expect(viewManager.isWhatsAppURL(url)).toBe(false);
  });

  it('accepts HTTPS WhatsApp domains and subdomains', () => {
    expect(viewManager.isWhatsAppURL('https://web.whatsapp.com/')).toBe(true);
    expect(viewManager.isWhatsAppURL('https://static.whatsapp.net/asset.js')).toBe(true);
  });
});

describe('view-manager navigation recovery', () => {
  it('blocks external redirects without blocking official ones', () => {
    const webContents = createExternalWebContents();
    const externalEvent = { preventDefault: vi.fn() };
    const officialEvent = { preventDefault: vi.fn() };

    webContents.handlers['will-redirect'](externalEvent, 'https://example.com');
    webContents.handlers['will-redirect'](officialEvent, 'https://web.whatsapp.com/chat');

    expect(externalEvent.preventDefault).toHaveBeenCalledOnce();
    expect(officialEvent.preventDefault).not.toHaveBeenCalled();
  });

  it('returns to the official WhatsApp URL after external navigation', () => {
    const webContents = createExternalWebContents();

    webContents.handlers['did-navigate']({}, 'https://example.com/phishing');
    expect(webContents.loadURL).toHaveBeenCalledWith('https://web.whatsapp.com');

    webContents.loadURL.mockClear();
    webContents.handlers['did-navigate']({}, 'https://web.whatsapp.com/chat');
    expect(webContents.loadURL).not.toHaveBeenCalled();
  });
});

describe('view-manager permission allowlist', () => {
  it('allows desktop notifications only for trusted WhatsApp origins', () => {
    expect(viewManager.isAllowedPermissionRequest('notifications', 'https://web.whatsapp.com')).toBe(true);
    expect(viewManager.isAllowedPermissionRequest('notifications', 'https://business.whatsapp.com')).toBe(true);
    expect(viewManager.isAllowedPermissionRequest('notifications', 'https://example.com')).toBe(false);
    expect(viewManager.isAllowedPermissionRequest('media', 'https://web.whatsapp.com')).toBe(false);
  });

  it('denies notification permissions while the app is locked', () => {
    viewManager.setLockCheckFn(() => true);

    expect(viewManager.isAllowedPermissionRequest('notifications', 'https://web.whatsapp.com')).toBe(false);
  });
});

describe('view-manager unread notification decoupling', () => {
  it('reports unread state through the injected callback instead of requiring tray directly', () => {
    const calls = [];
    viewManager.setOnUnreadChanged((hasUnread) => calls.push(hasUnread));

    // No views exist in the test environment, so unread must be false
    viewManager.checkForUnreadMessages();

    expect(calls).toEqual([false]);
  });
});

describe('view-manager bounds', () => {
  it('uses the root contentView bounds when available', () => {
    const mainWindow = {
      contentView: {
        getBounds: () => ({ x: 0, y: 0, width: 1200.9, height: 800.8 }),
      },
      getContentSize: () => [1100, 700],
    };

    expect(viewManager.getWebContentsViewBounds(mainWindow)).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: 800,
    });
  });

  it('falls back to BrowserWindow content size for older mocks or zero-sized views', () => {
    const mainWindow = {
      contentView: {
        getBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
      },
      getContentSize: () => [1100, 700],
    };

    expect(viewManager.getWebContentsViewBounds(mainWindow)).toEqual({
      x: 0,
      y: 0,
      width: 1100,
      height: 700,
    });
  });
});

describe('view-manager lock guard', () => {
  it('refuses to attach WhatsApp views while the app is locked', () => {
    const added = [];
    const mainWindow = {
      contentView: {
        children: [],
        addChildView: (v) => added.push(v),
        removeChildView: () => {},
      },
      setTitle: () => {},
      getContentSize: () => [1100, 700],
      contentView_getBounds: null,
    };

    const fakeView = { setBounds: () => {} };
    // Simulate an existing view by patching getViews through a locked switch
    const views = viewManager.getViews();
    views.personal = fakeView;

    viewManager.setLockCheckFn(() => true);
    viewManager.switchAccount('personal', mainWindow);
    expect(added).toEqual([]);

    viewManager.setLockCheckFn(() => false);
    viewManager.switchAccount('personal', mainWindow);
    expect(added).toEqual([fakeView]);
  });
});

describe('view-manager secure destruction', () => {
  it('removes download listeners, destroys every view and resets unread state', () => {
    const personal = createManagedView();
    const business = createManagedView();
    const onUnreadChanged = vi.fn();
    Object.assign(viewManager.getViews(), { personal, business });
    viewManager.setOnUnreadChanged(onUnreadChanged);

    viewManager.destroyAllViews();

    for (const view of [personal, business]) {
      expect(view.webContents.session.removeListener).toHaveBeenCalledWith(
        'will-download',
        view.downloadHandler,
      );
      expect(view.webContents.destroy).toHaveBeenCalledOnce();
    }
    expect(viewManager.getViews()).toEqual({});
    expect(onUnreadChanged).toHaveBeenCalledWith(false);
  });

  it('detaches all child views before destroying them for lock', () => {
    const personal = createManagedView();
    const business = createManagedView();
    Object.assign(viewManager.getViews(), { personal, business });
    const mainWindow = {
      contentView: {
        children: [personal, business],
        removeChildView: vi.fn(),
      },
    };

    viewManager.secureViewsForLock(mainWindow);

    expect(mainWindow.contentView.removeChildView).toHaveBeenCalledTimes(2);
    expect(mainWindow.contentView.removeChildView).toHaveBeenNthCalledWith(1, personal);
    expect(mainWindow.contentView.removeChildView).toHaveBeenNthCalledWith(2, business);
    expect(mainWindow.contentView.removeChildView.mock.invocationCallOrder.at(-1))
      .toBeLessThan(personal.webContents.destroy.mock.invocationCallOrder[0]);
    expect(personal.webContents.destroy).toHaveBeenCalledOnce();
    expect(business.webContents.destroy).toHaveBeenCalledOnce();
    expect(viewManager.getViews()).toEqual({});
  });
});

describe('view-manager account switching', () => {
  function fakeContentWindow() {
    return {
      contentView: {
        children: [],
        addChildView: vi.fn(function addChildView(view) { this.children.push(view); }),
        removeChildView: vi.fn(function removeChildView(view) {
          this.children = this.children.filter((child) => child !== view);
        }),
        getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
      },
      setTitle: vi.fn(),
      getContentSize: () => [1200, 800],
    };
  }

  it('switches the attached view, updates the title and current account', () => {
    const mainWindow = fakeContentWindow();
    const personal = { setBounds: vi.fn() };
    const business = { setBounds: vi.fn() };
    Object.assign(viewManager.getViews(), { personal, business });
    viewManager.setLockCheckFn(() => false);

    viewManager.switchAccount('business', mainWindow);

    expect(mainWindow.contentView.children).toEqual([business]);
    expect(mainWindow.setTitle).toHaveBeenCalledWith('WhatsApp Dual - Business');
    expect(viewManager.getCurrentAccount()).toBe('business');
    expect(business.setBounds).toHaveBeenCalledWith({ x: 0, y: 0, width: 1200, height: 800 });
  });

  it('ignores unknown account ids and missing windows', () => {
    const mainWindow = fakeContentWindow();
    Object.assign(viewManager.getViews(), { personal: { setBounds: vi.fn() } });
    viewManager.setLockCheckFn(() => false);

    expect(() => viewManager.switchAccount('nope', mainWindow)).not.toThrow();
    expect(() => viewManager.switchAccount('personal', null)).not.toThrow();
    expect(mainWindow.contentView.addChildView).not.toHaveBeenCalled();
  });

  it('reloads the active view through the manager', () => {
    const reload = vi.fn();
    Object.assign(viewManager.getViews(), { personal: { webContents: { reload } } });
    viewManager.setLockCheckFn(() => false);
    viewManager.switchAccount('personal', null);
    viewManager.reloadActiveView();
    expect(reload).toHaveBeenCalled();
  });

  it('does not reload while locked', () => {
    const reload = vi.fn();
    Object.assign(viewManager.getViews(), { personal: { webContents: { reload } } });
    viewManager.setLockCheckFn(() => true);
    viewManager.reloadActiveView();
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('view-manager unread detection', () => {
  it('flags unread messages from a WhatsApp title', () => {
    const calls = [];
    viewManager.setOnUnreadChanged((hasUnread) => calls.push(hasUnread));
    Object.assign(viewManager.getViews(), {
      personal: { webContents: { getTitle: () => '(3) WhatsApp' } },
      business: { webContents: { getTitle: () => 'WhatsApp' } },
    });
    viewManager.checkForUnreadMessages();
    expect(calls).toEqual([true]);

    viewManager.getViews().personal.webContents.getTitle = () => 'WhatsApp';
    viewManager.checkForUnreadMessages();
    expect(calls).toEqual([true, false]);
  });
});

describe('view-manager download handling', () => {
  it('registers a will-download listener that logs completion states', () => {
    const listeners = {};
    const session = {
      on: vi.fn((event, handler) => { listeners[event] = handler; }),
    };
    const webContents = { session };
    const handler = viewManager.setupDownloadHandler(webContents);
    expect(session.on).toHaveBeenCalledWith('will-download', handler);

    const item = {
      getFilename: () => 'photo.jpg',
      on: vi.fn((event, cb) => { item[`_${event}`] = cb; }),
      once: vi.fn((event, cb) => { item[`_${event}`] = cb; }),
    };
    listeners['will-download']({}, item);
    item._updated({}, 'interrupted');
    item._done({}, 'completed');
    item._done({}, 'cancelled');
    expect(item.on).toHaveBeenCalledWith('updated', expect.any(Function));
    expect(item.once).toHaveBeenCalledWith('done', expect.any(Function));
  });
});

describe('view-manager permission handlers', () => {
  it('wires the session permission handlers to the allowlist', () => {
    let checkHandler;
    let requestHandler;
    const session = {
      setPermissionCheckHandler: vi.fn((fn) => { checkHandler = fn; }),
      setPermissionRequestHandler: vi.fn((fn) => { requestHandler = fn; }),
    };
    viewManager.setupPermissionHandlers({ session });

    expect(checkHandler({}, 'notifications', 'https://web.whatsapp.com')).toBe(true);
    expect(checkHandler({}, 'media', 'https://web.whatsapp.com')).toBe(false);

    let answer;
    requestHandler({}, 'notifications', (v) => { answer = v; }, { requestingOrigin: 'https://web.whatsapp.com' });
    expect(answer).toBe(true);
  });
});
