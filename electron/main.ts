import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, dialog, net, protocol, session } from 'electron';
import { IPC_CHANNELS } from '../shared/contracts.js';
import { readWindowState, registerS01IpcHandlers } from './ipc/handlers.js';
import {
  registerDatabaseIpcHandlers,
  unregisterDatabaseIpcHandlers,
} from './ipc/databaseHandlers.js';
import {
  registerMediaIpcHandlers,
  unregisterMediaIpcHandlers,
} from './ipc/mediaHandlers.js';
import {
  getSharedQueueManager,
  registerQueueIpcHandlers,
  unregisterQueueIpcHandlers,
} from './ipc/queueHandlers.js';
import {
  registerUpdateIpcHandlers,
  triggerBackgroundUpdateCheck,
  unregisterUpdateIpcHandlers,
} from './ipc/updateHandlers.js';
import { databaseLifecycle } from './database/lifecycle.js';
import {
  buildCspHeader,
  isAllowedDevServerUrl,
  isSafeWindowNavigation,
  MEDIA_PROTOCOL_SCHEME,
  sanitizeMediaProtocolUrl,
  type RendererTrustOptions,
} from './ipc/security.js';
import { runS02SqliteSpike } from './spikes/s02SqliteSpike.js';
import { runS03SharpSpike } from './spikes/s03SharpSpike.js';
import { runS04ProtocolSpike } from './spikes/s04ProtocolSpike.js';
import { runS05ZipSpike } from './zip/s05ZipSpike.js';

// Register secure custom protocol privileged scheme BEFORE app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_PROTOCOL_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
      corsEnabled: false,
    },
  },
]);

const DEFAULT_DEV_SERVER_URL = 'http://localhost:3000';

export const WINDOW_DEFAULTS = {
  width: 1280,
  height: 800,
  minWidth: 1080,
  minHeight: 680,
  backgroundColor: '#060913',
} as const;

let mainWindow: BrowserWindow | null = null;

function resolvePathsAndTrust(): {
  devServerUrl: string;
  useDevServer: boolean;
  prodHtmlPath: string;
  preloadPath: string;
  trustOptions: RendererTrustOptions;
} {
  const rawDevUrl = process.env.VITE_DEV_SERVER_URL?.trim();
  const hasValidDevUrl = !app.isPackaged && isAllowedDevServerUrl(rawDevUrl);
  const devServerUrl = hasValidDevUrl && rawDevUrl ? rawDevUrl : DEFAULT_DEV_SERVER_URL;
  const useDevServer = hasValidDevUrl;
  const prodHtmlPath = path.resolve(__dirname, '../../dist/index.html');
  const preloadPath = path.resolve(__dirname, 'preload.js');

  return {
    devServerUrl,
    useDevServer,
    prodHtmlPath,
    preloadPath,
    trustOptions: {
      loadMode: useDevServer ? 'dev' : 'prod',
      devServerUrl,
      prodHtmlPath,
    },
  };
}

function configureSessionSecurity(useDevServer: boolean, devServerUrl: string): void {
  const defaultSession = session.defaultSession;

  // Deny all browser capability requests by default (camera, mic, geolocation, notifications)
  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  defaultSession.setPermissionCheckHandler(() => false);

  let devOrigin: string | undefined;
  try {
    devOrigin = new URL(devServerUrl).origin;
  } catch {
    devOrigin = DEFAULT_DEV_SERVER_URL;
  }

  const cspHeader = buildCspHeader({
    isDev: useDevServer,
    devOrigin,
  });

  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...(details.responseHeaders ?? {}) };
    if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
      for (const existingKey of Object.keys(responseHeaders)) {
        if (existingKey.toLowerCase() === 'content-security-policy') {
          delete responseHeaders[existingKey];
        }
      }
      responseHeaders['Content-Security-Policy'] = [cspHeader];
    }
    callback({ responseHeaders });
  });
}

function resolveWindowIcon(): string | undefined {
  const candidates = [
    path.resolve(__dirname, '../../build-resources/icon.ico'),
    path.resolve(__dirname, '../../dist/icon.ico'),
    path.resolve(__dirname, '../../dist/icon.png'),
    path.resolve(__dirname, '../../public/icon.ico'),
    path.resolve(__dirname, '../../public/icon.png'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function createMainWindow(): BrowserWindow {
  const { devServerUrl, useDevServer, prodHtmlPath, preloadPath, trustOptions } =
    resolvePathsAndTrust();

  const isSmokeTest =
    process.argv.includes('--smoke-test') || process.env.MEDIASHRINK_SMOKE_TEST === '1';

  const windowIcon = resolveWindowIcon();

  const win = new BrowserWindow({
    width: WINDOW_DEFAULTS.width,
    height: WINDOW_DEFAULTS.height,
    minWidth: WINDOW_DEFAULTS.minWidth,
    minHeight: WINDOW_DEFAULTS.minHeight,
    backgroundColor: WINDOW_DEFAULTS.backgroundColor,
    title: 'MediaShrink Studio',
    icon: windowIcon,
    frame: false,
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  });

  // Strict navigation and popup lockdown
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isSafeWindowNavigation(targetUrl, trustOptions)) {
      event.preventDefault();
    }
  });

  win.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  const emitWindowState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, readWindowState(win));
    }
  };

  win.on('maximize', emitWindowState);
  win.on('unmaximize', emitWindowState);
  win.on('enter-full-screen', emitWindowState);
  win.on('leave-full-screen', emitWindowState);

  const revealWindow = (): void => {
    if (!win.isDestroyed() && !win.isVisible() && !isSmokeTest) {
      win.show();
      win.focus();
    }
  };

  win.once('ready-to-show', revealWindow);

  // Guarantee window visibility on Windows even if ready-to-show is delayed or bypassed
  setTimeout(revealWindow, 800);

  win.webContents.on('did-fail-load', (_event, errorCode, errorDesc, validatedURL) => {
    // eslint-disable-next-line no-console
    console.error(`[MAIN_LOAD_FAIL] ${errorCode}: ${errorDesc} for ${validatedURL}`);
    revealWindow();
  });

  if (isSmokeTest) {
    win.webContents.once('did-finish-load', async () => {
      try {
        const hasBridge = await win.webContents.executeJavaScript(
          'typeof window.mediashrinkAPI === "object" && typeof window.mediashrinkAPI.getAppInfo === "function"'
        );
        const appInfo = await win.webContents.executeJavaScript(
          'window.mediashrinkAPI.getAppInfo()'
        );
        const hasNodeLeak = await win.webContents.executeJavaScript(
          'typeof window.require !== "undefined" || typeof window.process !== "undefined"'
        );
        // eslint-disable-next-line no-console
        console.log(
          JSON.stringify({
            smokeTest: 'PASS',
            url: win.webContents.getURL(),
            hasBridge,
            hasNodeLeak,
            appInfo,
          })
        );
        app.exit(hasBridge && !hasNodeLeak && appInfo?.ok ? 0 : 1);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('[S01_SMOKE_FAIL]', error);
        app.exit(1);
      }
    });

    win.webContents.once('did-fail-load', (_event, errorCode, errorDesc) => {
      // eslint-disable-next-line no-console
      console.error(`[S01_LOAD_FAIL] ${errorCode}: ${errorDesc}`);
      app.exit(1);
    });
  }

  if (useDevServer) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(prodHtmlPath);
  }

  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const { useDevServer, devServerUrl, trustOptions } = resolvePathsAndTrust();

    app.setName('MediaShrink Studio');
    if (process.platform === 'win32') {
      app.setAppUserModelId('MediaShrink.Studio.App');
    }

    const isS02Spike =
      process.argv.includes('--s02-sqlite-spike') || process.env.MEDIASHRINK_S02_SPIKE === '1';

    if (isS02Spike) {
      const spikeResult = runS02SqliteSpike(app.getPath('userData'));
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ s02Spike: spikeResult.ok ? 'PASS' : 'FAIL', ...spikeResult }));
      app.exit(spikeResult.ok ? 0 : 1);
      return;
    }

    const isS03Spike =
      process.argv.includes('--s03-sharp-spike') || process.env.MEDIASHRINK_S03_SPIKE === '1';

    if (isS03Spike) {
      runS03SharpSpike()
        .then((spikeResult) => {
          // eslint-disable-next-line no-console
          console.log(JSON.stringify({ s03Spike: spikeResult.ok ? 'PASS' : 'FAIL', ...spikeResult }));
          app.exit(spikeResult.ok ? 0 : 1);
        })
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('[S03_SPIKE_FAIL]', error);
          app.exit(1);
        });
      return;
    }

    configureSessionSecurity(useDevServer, devServerUrl);

    protocol.handle(MEDIA_PROTOCOL_SCHEME, async (request) => {
      const sanitized = sanitizeMediaProtocolUrl(request.url);
      if (!sanitized.valid || !sanitized.resolvedPath) {
        return new Response(sanitized.error ?? 'Forbidden', {
          status: sanitized.statusCode,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }

      try {
        const rangeHeader = request.headers.get('Range') ?? request.headers.get('range');
        if (rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
          if (match) {
            const stat = await fs.promises.stat(sanitized.resolvedPath);
            const totalSize = stat.size;
            const start = match[1] ? parseInt(match[1], 10) : 0;
            const end = match[2]
              ? Math.min(parseInt(match[2], 10), totalSize - 1)
              : totalSize - 1;

            if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
              return new Response('Requested Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${totalSize}` },
              });
            }

            const chunkSize = end - start + 1;
            const nodeStream = fs.createReadStream(sanitized.resolvedPath, { start, end });
            const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
            return new Response(webStream, {
              status: 206,
              statusText: 'Partial Content',
              headers: {
                'Content-Type': sanitized.mimeType ?? 'application/octet-stream',
                'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                'Accept-Ranges': 'bytes',
                'Content-Length': String(chunkSize),
              },
            });
          }
        }

        const fileUrl = pathToFileURL(sanitized.resolvedPath).toString();
        const response = await net.fetch(fileUrl);
        const headers = new Headers(response.headers);
        if (sanitized.mimeType) {
          headers.set('Content-Type', sanitized.mimeType);
        }
        headers.set('Accept-Ranges', 'bytes');
        return new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        });
      } catch {
        return new Response('Failed to read media file', {
          status: 500,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    });

    const isS04Spike =
      process.argv.includes('--s04-protocol-spike') ||
      process.env.MEDIASHRINK_S04_SPIKE === '1';

    if (isS04Spike) {
      runS04ProtocolSpike()
        .then((spikeResult) => {
          // eslint-disable-next-line no-console
          console.log(
            JSON.stringify({ s04Spike: spikeResult.ok ? 'PASS' : 'FAIL', ...spikeResult })
          );
          app.exit(spikeResult.ok ? 0 : 1);
        })
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('[S04_SPIKE_FAIL]', error);
          app.exit(1);
        });
      return;
    }

    const isS05Spike =
      process.argv.includes('--s05-zip-spike') ||
      process.env.MEDIASHRINK_S05_SPIKE === '1';

    if (isS05Spike) {
      runS05ZipSpike()
        .then((spikeResult) => {
          // eslint-disable-next-line no-console
          console.log(
            JSON.stringify({ s05Spike: spikeResult.ok ? 'PASS' : 'FAIL', ...spikeResult })
          );
          app.exit(spikeResult.ok ? 0 : 1);
        })
        .catch((error) => {
          // eslint-disable-next-line no-console
          console.error('[S05_SPIKE_FAIL]', error);
          app.exit(1);
        });
      return;
    }

    // Step 2 & 3: Database Lifecycle Initialization & automated migrations execution
    try {
      await databaseLifecycle.initialize();
      try {
        const picturesDir = app.getPath('pictures');
        databaseLifecycle.getRepositories().settings.ensureDefaultOutputDirectory(picturesDir);
      } catch (seedDirErr) {
        // eslint-disable-next-line no-console
        console.error(
          '[DEFAULT_OUTPUT_DIR_WARN]',
          seedDirErr instanceof Error ? seedDirErr.message : seedDirErr
        );
      }
    } catch (dbError) {
      // eslint-disable-next-line no-console
      console.error(
        '[DATABASE_INIT_FATAL]',
        dbError instanceof Error ? dbError.message : dbError
      );
      dialog.showErrorBox(
        'خطأ في قاعدة البيانات (Database Error)',
        'تعذر تهيئة قاعدة البيانات المحلية للتطبيق بنجاح. تم إيقاف التشغيل لحماية البيانات من التلف.\n\nFailed to initialize the local application database. The application will close to prevent data corruption.'
      );
      app.quit();
      return;
    }

    // Step 3.5: Startup Recovery Check (clean stale temp_path & reset processing -> pending)
    try {
      getSharedQueueManager(databaseLifecycle.getDatabase()).recoverInterruptedSessions();
    } catch (recoveryErr) {
      // eslint-disable-next-line no-console
      console.error(
        '[STARTUP_RECOVERY_WARN]',
        recoveryErr instanceof Error ? recoveryErr.message : recoveryErr
      );
    }

    // Step 4: Register database IPC handlers (strictly gated on successful initialization)
    registerDatabaseIpcHandlers(trustOptions, databaseLifecycle);

    // Step 5: Register window & app management IPC handlers
    registerS01IpcHandlers(trustOptions);

    // Step 5.1: Register media & dialog IPC handlers (with DB lifecycle for persisted outputDirectory validation)
    registerMediaIpcHandlers(trustOptions, undefined, databaseLifecycle);

    // Step 5.2: Register QueueManager & Session Recovery IPC handlers
    registerQueueIpcHandlers(trustOptions, databaseLifecycle);

    // Step 5.3: Register Auto-Updater IPC handlers
    registerUpdateIpcHandlers(trustOptions);

    // Step 6: Create application window (only when DB and handlers are ready)
    mainWindow = createMainWindow();

    // Non-blocking background update check 6s after startup in installed builds
    if (app.isPackaged) {
      const updateCheckTimer = setTimeout(() => {
        void triggerBackgroundUpdateCheck();
      }, 6000);
      updateCheckTimer.unref?.();
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0 && databaseLifecycle.isReady()) {
        mainWindow = createMainWindow();
      }
    });
  });

  // Graceful shutdown handling
  let isShuttingDown = false;

  async function handleGracefulShutdown(): Promise<void> {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    try {
      unregisterDatabaseIpcHandlers();
      unregisterMediaIpcHandlers();
      unregisterQueueIpcHandlers();
      unregisterUpdateIpcHandlers();
    } catch {
      // Suppress unregister error during termination
    }

    try {
      await databaseLifecycle.shutdown();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(
        '[DATABASE_SHUTDOWN_ERROR]',
        error instanceof Error ? error.message : error
      );
    }
  }

  app.on('before-quit', (event) => {
    if (!isShuttingDown) {
      event.preventDefault();
      handleGracefulShutdown().finally(() => {
        app.quit();
      });
    }
  });

  app.on('will-quit', () => {
    void handleGracefulShutdown();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
