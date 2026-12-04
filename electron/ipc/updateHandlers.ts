import { BrowserWindow, app } from 'electron';
import {
  IPC_CHANNELS,
  type IpcResult,
  type UpdateStatusContract,
} from '../../shared/contracts.js';
import type { IpcMainLike } from './queueHandlers.js';
import { assertTrustedIpcSender, type RendererTrustOptions } from './security.js';

let activeUpdateIpc: IpcMainLike | null = null;
let listenersAttached = false;
let currentStatus: UpdateStatusContract = {
  state: 'idle',
  currentVersion: '1.0.0',
};

function resolveElectronIpcMain(): IpcMainLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('electron')?.ipcMain ?? null;
  } catch {
    return null;
  }
}

function getCurrentVersion(): string {
  try {
    return app?.getVersion?.() || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function broadcastUpdateStatus(next: UpdateStatusContract): void {
  currentStatus = next;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(IPC_CHANNELS.UPDATES_STATUS_CHANGED, next);
    }
  }
}

function getAutoUpdater(): any | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('electron-updater');
    return mod?.autoUpdater ?? null;
  } catch {
    return null;
  }
}

function ensureUpdaterListeners(autoUpdater: any): void {
  if (listenersAttached || !autoUpdater) return;
  listenersAttached = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    broadcastUpdateStatus({
      state: 'checking',
      currentVersion: getCurrentVersion(),
    });
  });

  autoUpdater.on('update-available', (info: { version?: string }) => {
    broadcastUpdateStatus({
      state: 'available',
      currentVersion: getCurrentVersion(),
      availableVersion: info?.version,
    });
  });

  autoUpdater.on('update-not-available', () => {
    broadcastUpdateStatus({
      state: 'not-available',
      currentVersion: getCurrentVersion(),
    });
  });

  autoUpdater.on('download-progress', (progress: { percent?: number }) => {
    broadcastUpdateStatus({
      state: 'downloading',
      currentVersion: getCurrentVersion(),
      availableVersion: currentStatus.availableVersion,
      progressPercent: Math.round(progress?.percent ?? 0),
    });
  });

  autoUpdater.on('update-downloaded', (info: { version?: string }) => {
    broadcastUpdateStatus({
      state: 'downloaded',
      currentVersion: getCurrentVersion(),
      availableVersion: info?.version ?? currentStatus.availableVersion,
      progressPercent: 100,
    });
  });

  autoUpdater.on('error', (err: unknown) => {
    broadcastUpdateStatus({
      state: 'error',
      currentVersion: getCurrentVersion(),
      message: err instanceof Error ? err.message : String(err),
    });
  });
}

export async function triggerBackgroundUpdateCheck(): Promise<void> {
  if (!app?.isPackaged) return;
  const autoUpdater = getAutoUpdater();
  if (!autoUpdater) return;
  ensureUpdaterListeners(autoUpdater);
  try {
    await autoUpdater.checkForUpdates();
  } catch {
    // Silent background check: ignore network/offline errors on startup
  }
}

export function unregisterUpdateIpcHandlers(): void {
  if (!activeUpdateIpc) return;
  for (const ch of [
    IPC_CHANNELS.UPDATES_CHECK,
    IPC_CHANNELS.UPDATES_DOWNLOAD,
    IPC_CHANNELS.UPDATES_INSTALL,
  ]) {
    try {
      activeUpdateIpc.removeHandler(ch);
    } catch {
      // ignore cleanup failures
    }
  }
  activeUpdateIpc = null;
}

export function registerUpdateIpcHandlers(
  trustOptions: RendererTrustOptions,
  customIpc?: IpcMainLike
): void {
  const ipc = customIpc ?? resolveElectronIpcMain();
  if (!ipc) return;

  unregisterUpdateIpcHandlers();
  activeUpdateIpc = ipc;
  currentStatus = {
    state: 'idle',
    currentVersion: getCurrentVersion(),
  };

  ipc.handle(
    IPC_CHANNELS.UPDATES_CHECK,
    async (event: any): Promise<IpcResult<UpdateStatusContract>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      const ver = getCurrentVersion();
      if (!app?.isPackaged) {
        const status: UpdateStatusContract = {
          state: 'unavailable',
          currentVersion: ver,
          message: 'Auto-update checks run only in installed desktop releases.',
        };
        broadcastUpdateStatus(status);
        return { ok: true, data: status };
      }

      const autoUpdater = getAutoUpdater();
      if (!autoUpdater) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'Auto-updater module unavailable.' },
        };
      }

      ensureUpdaterListeners(autoUpdater);
      try {
        await autoUpdater.checkForUpdates();
        return { ok: true, data: currentStatus };
      } catch (err) {
        const errStatus: UpdateStatusContract = {
          state: 'error',
          currentVersion: ver,
          message: err instanceof Error ? err.message : String(err),
        };
        broadcastUpdateStatus(errStatus);
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: errStatus.message ?? 'Update check failed.' },
        };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.UPDATES_DOWNLOAD,
    async (event: any): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      const autoUpdater = getAutoUpdater();
      if (!app?.isPackaged || !autoUpdater) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'Update download requires packaged app.' },
        };
      }
      ensureUpdaterListeners(autoUpdater);
      try {
        await autoUpdater.downloadUpdate();
        return { ok: true, data: true };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.UPDATES_INSTALL,
    async (event: any): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      const autoUpdater = getAutoUpdater();
      if (!app?.isPackaged || !autoUpdater) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'Update install requires packaged app.' },
        };
      }
      setImmediate(() => {
        autoUpdater.quitAndInstall(false, true);
      });
      return { ok: true, data: true };
    }
  );
}
