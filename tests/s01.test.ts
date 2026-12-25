import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ALLOWED_INVOKE_CHANNELS,
  IPC_CHANNELS,
  isIpcError,
  isIpcSuccess,
  isValidWindowAction,
  isValidWindowState,
  type BatchRecord,
  type IpcResult,
  type SettingsRecord,
} from '../shared/contracts.js';
import {
  buildCspHeader,
  buildProdMetaCspHeader,
  isAllowedDevServerUrl,
  isAllowedExternalUrl,
  isSafeWindowNavigation,
  isTrustedRendererUrl,
} from '../electron/ipc/security.js';

const ROOT_DIR = process.cwd();

test('S-01 Contracts: IPC channel whitelist & runtime validators', () => {
  assert.equal(ALLOWED_INVOKE_CHANNELS.size, 35);
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SHELL_OPEN_EXTERNAL));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.APP_GET_INFO));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.WINDOW_ACTION));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.WINDOW_GET_STATE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SETTINGS_GET));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SETTINGS_UPDATE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SETTINGS_RESET));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_CREATE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_GET_BY_ID));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_GET_WITH_ITEMS));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_LIST));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_DELETE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_GET_STATS));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.DIALOG_OPEN_FILES));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.DIALOG_OPEN_FOLDER));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_INSPECT_FILE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_CANCEL_FILE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_GENERATE_PROXY));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_CANCEL_VIDEO));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SHELL_OPEN_PATH));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SHELL_SHOW_ITEM));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_START));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_PAUSE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_RESUME));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_CANCEL));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_CANCEL_ITEM));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_RESUME_INTERRUPTED));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_GET_INTERRUPTED));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.BATCHES_DISMISS_INTERRUPTED));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.UPDATES_CHECK));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.UPDATES_DOWNLOAD));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.UPDATES_INSTALL));

  // Event channels must not be in invoke whitelist
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_IMAGE_PROGRESS), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.QUEUE_STATE_CHANGED), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.UPDATES_STATUS_CHANGED), false);

  assert.equal(ALLOWED_INVOKE_CHANNELS.has('fs:write'), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has('shell:exec'), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has('db:rawSql'), false);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has('batches:drop'), false);

  assert.equal(isValidWindowAction('minimize'), true);
  assert.equal(isValidWindowAction('maximize'), true);
  assert.equal(isValidWindowAction('close'), true);

  for (const invalid of ['', 'exec', 'reload', null, undefined, 123, {}, ['minimize']]) {
    assert.equal(isValidWindowAction(invalid), false);
  }

  assert.equal(
    isValidWindowState({ isMaximized: true, isMinimized: false, isFullScreen: false }),
    true
  );
  for (const invalid of [
    null,
    [],
    {},
    { isMaximized: 'true', isMinimized: false, isFullScreen: false },
    { isMaximized: true, isMinimized: false },
  ]) {
    assert.equal(isValidWindowState(invalid), false);
  }
});

test('S-01 Security: Renderer origin & navigation trust guards (dev & prod)', () => {
  const prodHtmlPath = path.resolve(ROOT_DIR, 'dist/index.html');
  const prodFileUrl = pathToFileURL(prodHtmlPath).href;

  const devTrust = {
    loadMode: 'dev' as const,
    devServerUrl: 'http://localhost:3000',
    prodHtmlPath,
  };

  assert.equal(isTrustedRendererUrl('http://localhost:3000/', devTrust), true);
  assert.equal(isTrustedRendererUrl('http://localhost:3000/index.html', devTrust), true);
  assert.equal(isTrustedRendererUrl('http://evil.example.com/', devTrust), false);
  assert.equal(isTrustedRendererUrl('https://localhost:3000/', devTrust), false);
  assert.equal(isTrustedRendererUrl('javascript:alert(1)', devTrust), false);
  assert.equal(isTrustedRendererUrl('data:text/html,<h1>x</h1>', devTrust), false);
  assert.equal(isTrustedRendererUrl(prodFileUrl, devTrust), false);

  const prodTrust = {
    loadMode: 'prod' as const,
    devServerUrl: 'http://localhost:3000',
    prodHtmlPath,
  };

  assert.equal(isTrustedRendererUrl(prodFileUrl, prodTrust), true);
  assert.equal(isSafeWindowNavigation(prodFileUrl, prodTrust), true);
  assert.equal(isTrustedRendererUrl('http://localhost:3000/', prodTrust), false);
  assert.equal(isTrustedRendererUrl('file:///etc/passwd', prodTrust), false);
  assert.equal(isTrustedRendererUrl('https://google.com', prodTrust), false);
  assert.equal(isTrustedRendererUrl(undefined, prodTrust), false);

  // Windows case-insensitivity check
  assert.equal(
    isTrustedRendererUrl('file:///C:/Users/Dev/MediaShrink/dist/index.html', {
      loadMode: 'prod',
      devServerUrl: 'http://localhost:3000',
      prodHtmlPath: 'c:\\users\\dev\\mediashrink\\dist\\index.html',
      platform: 'win32',
    }),
    true
  );

  // Reject remote SMB / UNC file:// hosts
  assert.equal(
    isTrustedRendererUrl('file://attacker/C:/Users/Dev/MediaShrink/dist/index.html', {
      loadMode: 'prod',
      devServerUrl: 'http://localhost:3000',
      prodHtmlPath: 'c:\\users\\dev\\mediashrink\\dist\\index.html',
      platform: 'win32',
    }),
    false
  );

  // Dev server URL validation (prevent remote URL hijacking via VITE_DEV_SERVER_URL)
  assert.equal(isAllowedDevServerUrl('http://localhost:3000'), true);
  assert.equal(isAllowedDevServerUrl('http://127.0.0.1:3000'), true);
  assert.equal(isAllowedDevServerUrl('https://evil.example.com'), false);
  assert.equal(isAllowedDevServerUrl('http://evil.example.com:3000'), false);
  assert.equal(isAllowedDevServerUrl('file:///etc/passwd'), false);

  // External link blocking
  assert.equal(isAllowedExternalUrl('https://example.com'), false);
  assert.equal(isAllowedExternalUrl('http://example.com'), false);
  assert.equal(isAllowedExternalUrl('file:///c:/windows/win.ini'), false);
});

test('S-01 Security: Strict production CSP policy guarantees', () => {
  const prodCsp = buildCspHeader({ isDev: false });
  assert.match(prodCsp, /default-src 'self'/);
  assert.match(prodCsp, /script-src 'self'(?:;|$)/);
  assert.doesNotMatch(prodCsp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(prodCsp, /'unsafe-eval'/);
  assert.doesNotMatch(prodCsp, /localhost/);
  assert.doesNotMatch(prodCsp, /fonts\.googleapis\.com/);
  assert.doesNotMatch(prodCsp, /fonts\.gstatic\.com/);
  assert.match(prodCsp, /object-src 'none'/);
  assert.match(prodCsp, /frame-ancestors 'none'/);

  const devCsp = buildCspHeader({ isDev: true, devOrigin: 'http://localhost:3000' });
  assert.match(devCsp, /http:\/\/localhost:3000/);
  assert.match(devCsp, /ws:\/\/localhost:3000/);
  assert.doesNotMatch(devCsp, /fonts\.googleapis\.com/);
  assert.doesNotMatch(devCsp, /fonts\.gstatic\.com/);
});

test('S-01 Electron Main & Preload security configuration invariants', () => {
  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'electron/main.ts'), 'utf8');
  const preloadSource = fs.readFileSync(path.join(ROOT_DIR, 'electron/preload.ts'), 'utf8');

  // Window size & security flags
  assert.match(mainSource, /minWidth:\s*1080/);
  assert.match(mainSource, /minHeight:\s*680/);
  assert.match(mainSource, /contextIsolation:\s*true/);
  assert.match(mainSource, /nodeIntegration:\s*false/);
  assert.match(mainSource, /sandbox:\s*true/);
  assert.match(mainSource, /webSecurity:\s*true/);
  assert.match(mainSource, /webviewTag:\s*false/);
  assert.match(mainSource, /allowRunningInsecureContent:\s*false/);
  assert.match(mainSource, /setWindowOpenHandler/);
  assert.match(mainSource, /will-navigate/);
  assert.match(mainSource, /setPermissionRequestHandler/);

  // Preload must use contextBridge and must never leak raw ipcRenderer
  assert.match(preloadSource, /contextBridge\.exposeInMainWorld\('mediashrinkAPI'/);
  assert.doesNotMatch(preloadSource, /ipcRenderer\s*,?\s*\}/);
});

test('S-01 Build Outputs & Scope Boundaries: dist + dist-electron + package.json', () => {
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

  // Package boundary checks
  assert.equal(pkgJson.main, 'dist-electron/electron/main.js');
  assert.ok(pkgJson.devDependencies.electron, 'electron devDependency must be declared');
  assert.equal(fs.existsSync(path.join(ROOT_DIR, 'bun.lock')), true, 'bun.lock must stay intact');

  // S-01 scope guard: unapproved MVP-2 or unauthorized archiving packages remain strictly forbidden
  for (const forbidden of ['archiver', 'ffmpeg-static', 'adm-zip', 'jszip', 'node-stream-zip']) {
    assert.equal(pkgJson.dependencies?.[forbidden], undefined, `${forbidden} must remain strictly forbidden`);
    assert.equal(pkgJson.devDependencies?.[forbidden], undefined, `${forbidden} must remain strictly forbidden`);
  }

  // S-05 authorized dependencies verification: yauzl and yazl must exist together and be pinned to v3.x
  const hasYauzl = Boolean(pkgJson.dependencies?.['yauzl']);
  const hasYazl = Boolean(pkgJson.dependencies?.['yazl']);
  assert.equal(hasYauzl, hasYazl, 'yauzl and yazl must both be present together in S-05 contracts');
  if (hasYauzl && hasYazl) {
    assert.match(pkgJson.dependencies['yauzl'], /^\^?3\./, 'yauzl must be pinned to v3.x');
    assert.match(pkgJson.dependencies['yazl'], /^\^?3\./, 'yazl must be pinned to v3.x');
    assert.ok(pkgJson.devDependencies?.['@types/yauzl'], '@types/yauzl must be in devDependencies');
    assert.ok(pkgJson.devDependencies?.['@types/yazl'], '@types/yazl must be in devDependencies');
  }

  // Compiled outputs from npm run build
  const mainJsPath = path.join(ROOT_DIR, 'dist-electron/electron/main.js');
  const preloadJsPath = path.join(ROOT_DIR, 'dist-electron/electron/preload.js');
  const cjsMarkerPath = path.join(ROOT_DIR, 'dist-electron/package.json');
  const distHtmlPath = path.join(ROOT_DIR, 'dist/index.html');

  assert.equal(fs.existsSync(mainJsPath), true, 'dist-electron/electron/main.js must exist');
  assert.equal(fs.existsSync(preloadJsPath), true, 'dist-electron/electron/preload.js must exist');
  assert.equal(fs.existsSync(cjsMarkerPath), true, 'dist-electron/package.json must exist');
  assert.equal(JSON.parse(fs.readFileSync(cjsMarkerPath, 'utf8')).type, 'commonjs');

  assert.equal(fs.existsSync(distHtmlPath), true, 'dist/index.html must exist');
  const builtHtml = fs.readFileSync(distHtmlPath, 'utf8');
  assert.match(builtHtml, /\.\/assets\//, 'Built renderer HTML must use relative ./assets/ paths');
  assert.doesNotMatch(builtHtml, /localhost:3000/, 'Built renderer HTML must not hardcode localhost');
  assert.doesNotMatch(builtHtml, /fonts\.googleapis\.com/, 'Built renderer HTML must not reference Google Fonts');
  assert.doesNotMatch(builtHtml, /fonts\.gstatic\.com/, 'Built renderer HTML must not reference Google Fonts CDN');
  assert.match(
    builtHtml,
    new RegExp(`<meta http-equiv="Content-Security-Policy" content="${buildProdMetaCspHeader().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
    'Built dist/index.html must enforce production meta CSP'
  );

  const distAssetsDir = path.join(ROOT_DIR, 'dist/assets');
  const woff2Files = fs.readdirSync(distAssetsDir).filter((f) => f.endsWith('.woff2'));
  assert.ok(woff2Files.length >= 6, `Expected bundled local .woff2 fonts in dist/assets, found ${woff2Files.length}`);
});

test('S-01 Compiled CJS IPC Handlers Runtime: sender rejection, payload validation & window actions', async () => {
  const { createRequire } = await import('node:module');
  const mod = await import('node:module');
  const ModuleClass = mod.default as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const originalLoad = ModuleClass._load;

  const registeredHandlers = new Map<string, (event: unknown, arg?: unknown) => Promise<unknown>>();
  let maximized = false;
  let minimized = false;
  let closed = false;

  const fakeWin = {
    isDestroyed: () => false,
    isMaximized: () => maximized,
    isMinimized: () => minimized,
    isFullScreen: () => false,
    maximize: () => {
      maximized = true;
    },
    unmaximize: () => {
      maximized = false;
    },
    minimize: () => {
      minimized = true;
    },
    close: () => {
      closed = true;
    },
  };

  const electronStub = {
    app: {
      isPackaged: false,
      getVersion: () => '0.0.0',
    },
    BrowserWindow: {
      fromWebContents: () => fakeWin,
    },
    ipcMain: {
      removeHandler: (channel: string) => registeredHandlers.delete(channel),
      handle: (channel: string, fn: (event: unknown, arg?: unknown) => Promise<unknown>) =>
        registeredHandlers.set(channel, fn),
    },
  };

  ModuleClass._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === 'electron') {
      return electronStub;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const req = createRequire(import.meta.url);
    const compiledHandlersPath = path.join(ROOT_DIR, 'dist-electron/electron/ipc/handlers.js');
    delete req.cache[compiledHandlersPath];
    const { registerS01IpcHandlers } = req(compiledHandlersPath) as {
      registerS01IpcHandlers: (opts: {
        loadMode: 'dev' | 'prod';
        devServerUrl: string;
        prodHtmlPath: string;
      }) => void;
    };

    registerS01IpcHandlers({
      loadMode: 'dev',
      devServerUrl: 'http://localhost:3000',
      prodHtmlPath: path.join(ROOT_DIR, 'dist/index.html'),
    });

    const getInfo = registeredHandlers.get(IPC_CHANNELS.APP_GET_INFO)!;
    const windowAction = registeredHandlers.get(IPC_CHANNELS.WINDOW_ACTION)!;
    const getWindowState = registeredHandlers.get(IPC_CHANNELS.WINDOW_GET_STATE)!;

    assert.ok(getInfo && windowAction && getWindowState);

    const mainFrameRef = { url: 'http://localhost:3000/' };
    const trustedEvent = { senderFrame: mainFrameRef, sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' } };
    const untrustedEvent = { senderFrame: { url: 'https://malicious.example/' }, sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' } };
    const emptyFrameFallbackAttack = { senderFrame: { url: '' }, sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' } };
    const subframeSameOriginAttack = { senderFrame: { url: 'http://localhost:3000/iframe' }, sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' } };

    // Reject untrusted sender, empty senderFrame fallback, and subframe IPC calls
    const rejectedSender = (await getInfo(untrustedEvent)) as { ok: false; error: { code: string } };
    assert.equal(rejectedSender.ok, false);
    assert.equal(rejectedSender.error.code, 'UNTRUSTED_SENDER');

    const rejectedEmptyFrame = (await getInfo(emptyFrameFallbackAttack)) as { ok: false; error: { code: string } };
    assert.equal(rejectedEmptyFrame.ok, false);
    assert.equal(rejectedEmptyFrame.error.code, 'UNTRUSTED_SENDER');

    const rejectedSubframe = (await getInfo(subframeSameOriginAttack)) as { ok: false; error: { code: string } };
    assert.equal(rejectedSubframe.ok, false);
    assert.equal(rejectedSubframe.error.code, 'UNTRUSTED_SENDER');

    // Reject invalid payload
    const rejectedPayload = (await windowAction(trustedEvent, 'exec-shell')) as { ok: false; error: { code: string } };
    assert.equal(rejectedPayload.ok, false);
    assert.equal(rejectedPayload.error.code, 'INVALID_PAYLOAD');

    // Accept valid app:getInfo from trusted sender
    const infoRes = (await getInfo(trustedEvent)) as {
      ok: true;
      data: { appName: string; scope: string; security: { contextIsolation: boolean; nodeIntegration: boolean; sandbox: boolean; webSecurity: boolean } };
    };
    assert.equal(infoRes.ok, true);
    assert.equal(infoRes.data.appName, 'MediaShrink Studio');
    assert.equal(infoRes.data.scope, 'MVP-1');
    assert.deepEqual(infoRes.data.security, {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    });

    // Window maximize/minimize/close state transitions
    const maxRes = (await windowAction(trustedEvent, 'maximize')) as { ok: true; data: { isMaximized: boolean } };
    assert.equal(maxRes.ok, true);
    assert.equal(maxRes.data.isMaximized, true);

    const unmaxRes = (await windowAction(trustedEvent, 'maximize')) as { ok: true; data: { isMaximized: boolean } };
    assert.equal(unmaxRes.data.isMaximized, false);

    await windowAction(trustedEvent, 'minimize');
    assert.equal(minimized, true);

    await windowAction(trustedEvent, 'close');
    assert.equal(closed, true);
  } finally {
    ModuleClass._load = originalLoad;
  }
});

test('S-01 Compiled CJS Preload Runtime: contextBridge isolation & zero ipcRenderer leak', async () => {
  const { createRequire } = await import('node:module');
  const mod = await import('node:module');
  const ModuleClass = mod.default as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => unknown;
  };
  const originalLoad = ModuleClass._load;

  let exposedName = '';
  let exposedApi: Record<string, (...args: unknown[]) => unknown> | null = null;
  const invokeCalls: Array<{ channel: string; arg: unknown }> = [];
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const electronStub = {
    contextBridge: {
      exposeInMainWorld: (name: string, api: Record<string, (...args: unknown[]) => unknown>) => {
        exposedName = name;
        exposedApi = api;
      },
    },
    ipcRenderer: {
      invoke: async (channel: string, arg?: unknown) => {
        invokeCalls.push({ channel, arg });
        return { ok: true, data: { mocked: true } };
      },
      on: (channel: string, fn: (...args: unknown[]) => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(fn);
      },
      removeListener: (channel: string, fn: (...args: unknown[]) => void) => {
        listeners.get(channel)?.delete(fn);
      },
    },
  };

  ModuleClass._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === 'electron') {
      return electronStub;
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const req = createRequire(import.meta.url);
    const compiledPreloadPath = path.join(ROOT_DIR, 'dist-electron/electron/preload.js');
    delete req.cache[compiledPreloadPath];
    req(compiledPreloadPath);

    assert.equal(exposedName, 'mediashrinkAPI');
    assert.ok(exposedApi);
    assert.deepEqual(Object.keys(exposedApi!).sort(), [
      'batches',
      'getAppInfo',
      'getPathForFile',
      'getWindowState',
      'media',
      'onWindowMaximizedChange',
      'performWindowAction',
      'queue',
      'settings',
      'shell',
      'updates',
    ]);
    assert.equal('ipcRenderer' in exposedApi!, false);

    // Invalid action stops before ipcRenderer.invoke
    const badRes = (await exposedApi!.performWindowAction('invalid' as unknown)) as {
      ok: false;
      error: { code: string };
    };
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error.code, 'INVALID_PAYLOAD');
    assert.equal(invokeCalls.length, 0);

    // Valid action delegates cleanly
    await exposedApi!.performWindowAction('maximize');
    assert.equal(invokeCalls.length, 1);
    assert.deepEqual(invokeCalls[0], { channel: IPC_CHANNELS.WINDOW_ACTION, arg: 'maximize' });

    // Event listener strips raw IPC event and validates payload shape
    const received: unknown[] = [];
    const unsubscribe = exposedApi!.onWindowMaximizedChange((state: unknown) => {
      received.push(state);
    }) as unknown as () => void;

    const channelListeners = Array.from(listeners.get(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED) ?? []);
    assert.equal(channelListeners.length, 1);

    // Malformed state is dropped
    channelListeners[0]({ sender: 'internal-event' }, { bad: true });
    assert.equal(received.length, 0);

    // Valid state is delivered without raw IPC event
    const validState = { isMaximized: true, isMinimized: false, isFullScreen: false };
    channelListeners[0]({ sender: 'internal-event' }, validState);
    assert.deepEqual(received, [validState]);

    unsubscribe();
    assert.equal(listeners.get(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED)?.size, 0);
  } finally {
    ModuleClass._load = originalLoad;
  }
});

test('S-06-05 Contracts: Database IPC channels, types & IpcResult validators', () => {
  // 1. Verify exact channel names for Settings
  assert.equal(IPC_CHANNELS.SETTINGS_GET, 'settings:get');
  assert.equal(IPC_CHANNELS.SETTINGS_UPDATE, 'settings:update');
  assert.equal(IPC_CHANNELS.SETTINGS_RESET, 'settings:reset');

  // 2. Verify exact channel names for Batches
  assert.equal(IPC_CHANNELS.BATCHES_CREATE, 'batches:create');
  assert.equal(IPC_CHANNELS.BATCHES_GET_BY_ID, 'batches:getById');
  assert.equal(IPC_CHANNELS.BATCHES_GET_WITH_ITEMS, 'batches:getWithItems');
  assert.equal(IPC_CHANNELS.BATCHES_LIST, 'batches:list');
  assert.equal(IPC_CHANNELS.BATCHES_DELETE, 'batches:delete');
  assert.equal(IPC_CHANNELS.BATCHES_GET_STATS, 'batches:getStats');

  // 3. Verify inclusion in ALLOWED_INVOKE_CHANNELS
  const dbChannels = [
    IPC_CHANNELS.SETTINGS_GET,
    IPC_CHANNELS.SETTINGS_UPDATE,
    IPC_CHANNELS.SETTINGS_RESET,
    IPC_CHANNELS.BATCHES_CREATE,
    IPC_CHANNELS.BATCHES_GET_BY_ID,
    IPC_CHANNELS.BATCHES_GET_WITH_ITEMS,
    IPC_CHANNELS.BATCHES_LIST,
    IPC_CHANNELS.BATCHES_DELETE,
    IPC_CHANNELS.BATCHES_GET_STATS,
  ];

  for (const channel of dbChannels) {
    assert.ok(ALLOWED_INVOKE_CHANNELS.has(channel), `Channel ${channel} must be in ALLOWED_INVOKE_CHANNELS`);
  }

  // 4. Verify IpcResult runtime type guards
  const successResult: IpcResult<SettingsRecord> = {
    ok: true,
    data: {
      id: 1,
      language: 'ar',
      outputDirectory: 'C:/out',
      namingSuffix: '_optimized',
      defaultQuality: 82,
      preserveColorProfile: true,
      stripGpsMetadata: true,
      maxFileSizeBytes: 104857600,
      maxDimensionPixels: 16000,
      maxZipDepth: 1,
      workersCount: 4,
      telemetryOptIn: false,
      createdAt: 1000,
      updatedAt: 1000,
    },
  };

  const errorResult: IpcResult<BatchRecord> = {
    ok: false,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Batch name cannot be empty',
      field: 'name',
    },
  };

  assert.equal(isIpcSuccess(successResult), true);
  assert.equal(isIpcError(successResult), false);
  assert.equal(isIpcSuccess(errorResult), false);
  assert.equal(isIpcError(errorResult), true);

  // 5. Verify malformed result values are rejected by type guards
  assert.equal(isIpcSuccess(null as any), false);
  assert.equal(isIpcSuccess(undefined as any), false);
  assert.equal(isIpcSuccess({} as any), false);
  assert.equal(isIpcSuccess({ ok: true } as any), false);
  assert.equal(isIpcError({ ok: false } as any), false);
  assert.equal(isIpcError({ ok: true, data: 123 } as any), false);
});

