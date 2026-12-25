import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron';
import {
  IPC_CHANNELS,
  isAllowedExternalUrl,
  isValidWindowAction,
  type AppRuntimeInfo,
  type IpcResult,
  type WindowState,
} from '../../shared/contracts.js';
import {
  assertTrustedIpcSender,
  isTrustedRendererUrl,
  type RendererTrustOptions,
} from './security.js';

export { assertTrustedIpcSender };

export function readWindowState(win: BrowserWindow): WindowState {
  return {
    isMaximized: win.isMaximized(),
    isMinimized: win.isMinimized(),
    isFullScreen: win.isFullScreen(),
  };
}

export function registerS01IpcHandlers(trustOptions: RendererTrustOptions): void {
  ipcMain.removeHandler(IPC_CHANNELS.APP_GET_INFO);
  ipcMain.removeHandler(IPC_CHANNELS.WINDOW_GET_STATE);
  ipcMain.removeHandler(IPC_CHANNELS.WINDOW_ACTION);
  ipcMain.removeHandler(IPC_CHANNELS.SHELL_OPEN_EXTERNAL);

  ipcMain.handle(
    IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
    async (event, targetUrl: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (!isAllowedExternalUrl(targetUrl)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'External URL is not in the SMH allowlist.' },
        };
      }
      try {
        await shell.openExternal(targetUrl);
        return { ok: true, data: true };
      } catch (err) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Failed to open URL.' },
        };
      }
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.APP_GET_INFO,
    async (event, payload?: unknown): Promise<IpcResult<AppRuntimeInfo>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (payload !== undefined) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'app:getInfo does not accept arguments.' },
        };
      }

      return {
        ok: true,
        data: {
          appName: 'MediaShrink Studio',
          appVersion: app.getVersion(),
          platform: process.platform,
          arch: process.arch,
          electronVersion: process.versions.electron ?? 'unknown',
          chromeVersion: process.versions.chrome ?? 'unknown',
          nodeVersion: process.versions.node ?? 'unknown',
          isPackaged: app.isPackaged,
          scope: 'MVP-1',
          security: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        },
      };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.WINDOW_GET_STATE,
    async (event, payload?: unknown): Promise<IpcResult<WindowState>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (payload !== undefined) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'window:getState does not accept arguments.' },
        };
      }

      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) {
        return {
          ok: false,
          error: { code: 'WINDOW_UNAVAILABLE', message: 'Target window is unavailable.' },
        };
      }

      return { ok: true, data: readWindowState(win) };
    }
  );

  ipcMain.handle(
    IPC_CHANNELS.WINDOW_ACTION,
    async (event, action: unknown): Promise<IpcResult<WindowState>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (!isValidWindowAction(action)) {
        return {
          ok: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'Invalid window action. Expected minimize | maximize | close.',
          },
        };
      }

      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) {
        return {
          ok: false,
          error: { code: 'WINDOW_UNAVAILABLE', message: 'Target window is unavailable.' },
        };
      }

      if (action === 'minimize') {
        win.minimize();
        return { ok: true, data: readWindowState(win) };
      }

      if (action === 'maximize') {
        if (win.isMaximized()) {
          win.unmaximize();
        } else {
          win.maximize();
        }
        return { ok: true, data: readWindowState(win) };
      }

      const fallbackState: WindowState = readWindowState(win);
      win.close();
      return { ok: true, data: fallbackState };
    }
  );
}

export {
  registerDatabaseIpcHandlers,
  unregisterDatabaseIpcHandlers,
} from './databaseHandlers.js';

