import type Database from 'better-sqlite3';
import {
  IPC_CHANNELS,
  type BatchRecord,
  type BatchWithItems,
  type IpcResult,
  type JobItemRecord,
  type QueueStateSnapshotContract,
  type StartQueueBatchContractInput,
} from '../../shared/contracts.js';
import type { DatabaseLifecycleManager } from '../database/lifecycle.js';
import { QueueManager, type QueueStateSnapshot } from '../services/queueManager.js';
import {
  PathSecurityError,
  isForbiddenSystemDirectory,
  resolveContainedSubdirectory,
  validateSafeOutputDirectory,
} from '../services/pathSecurity.js';
import { assertTrustedIpcSender, type RendererTrustOptions } from './security.js';

export interface IpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => any): void;
  removeHandler(channel: string): void;
}

function resolveElectronModule(): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('electron');
  } catch {
    return null;
  }
}

let sharedQueueManager: QueueManager | null = null;
let activeQueueIpc: IpcMainLike | null = null;

export function getSharedQueueManager(db: Database.Database): QueueManager {
  if (!sharedQueueManager) {
    sharedQueueManager = new QueueManager(db);
  }
  return sharedQueueManager;
}

export async function shutdownSharedQueueManager(): Promise<void> {
  if (!sharedQueueManager) return;
  await sharedQueueManager.shutdown();
  sharedQueueManager = null;
}

export function registerQueueIpcHandlers(
  trustOptions: RendererTrustOptions,
  lifecycle: DatabaseLifecycleManager,
  customIpc?: IpcMainLike
): void {
  const electron = resolveElectronModule();
  const ipc = customIpc ?? electron?.ipcMain;
  if (!ipc) return;

  activeQueueIpc = ipc;
  unregisterQueueIpcHandlers(false);

  const ensureReadyManager = (): QueueManager => {
    if (!lifecycle.isReady()) {
      throw new Error('Database lifecycle is not ready.');
    }
    return getSharedQueueManager(lifecycle.getDatabase());
  };

  ipc.handle(
    IPC_CHANNELS.QUEUE_START,
    async (
      event: any,
      payload: unknown
    ): Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[] }>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Payload must be an object.' },
        };
      }

      const input = payload as StartQueueBatchContractInput;
      if (!input.outputDirectory || typeof input.outputDirectory !== 'string') {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'outputDirectory is required.' },
        };
      }

      if (!Array.isArray(input.items) || input.items.length === 0) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'items must be a non-empty array.' },
        };
      }

      try {
        const safeBaseDir = validateSafeOutputDirectory(input.outputDirectory);
        if (isForbiddenSystemDirectory(safeBaseDir)) {
          return {
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Cannot write to a forbidden system directory.',
            },
          };
        }
        for (const item of input.items) {
          if (!item || typeof item.inputPath !== 'string' || !item.inputPath.trim()) {
            return {
              ok: false,
              error: { code: 'INVALID_PAYLOAD', message: 'Each queue item requires inputPath.' },
            };
          }
          resolveContainedSubdirectory(safeBaseDir, item.subfolderPath);
        }
      } catch (pathErr) {
        return {
          ok: false,
          error: {
            code:
              pathErr instanceof PathSecurityError && pathErr.code !== 'INVALID_PATH'
                ? 'VALIDATION_ERROR'
                : 'INVALID_PAYLOAD',
            message: pathErr instanceof Error ? pathErr.message : String(pathErr),
          },
        };
      }

      try {
        const manager = ensureReadyManager();
        manager.setStateChangeListener((snapshot: QueueStateSnapshot) => {
          if (
            event.sender &&
            typeof event.sender.send === 'function' &&
            (typeof event.sender.isDestroyed !== 'function' || !event.sender.isDestroyed())
          ) {
            event.sender.send(
              IPC_CHANNELS.QUEUE_STATE_CHANGED,
              snapshot as QueueStateSnapshotContract
            );
          }
        });

        const started = manager.startBatch({
          batchId: input.batchId,
          name: input.name,
          sourceType: input.sourceType,
          outputDirectory: input.outputDirectory,
          mode: input.mode,
          targetFormat: input.targetFormat,
          quality: input.quality,
          metadataPolicy: input.metadataPolicy,
          namingSuffix: input.namingSuffix,
          items: input.items,
        });

        return {
          ok: true,
          data: {
            batch: started.batch,
            items: started.items,
          },
        };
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

  ipc.handle(IPC_CHANNELS.QUEUE_PAUSE, async (event: any): Promise<IpcResult<boolean>> => {
    if (!assertTrustedIpcSender(event, trustOptions)) {
      return {
        ok: false,
        error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
      };
    }
    try {
      const manager = ensureReadyManager();
      return { ok: true, data: manager.pauseBatch() };
    } catch (err) {
      return {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
      };
    }
  });

  ipc.handle(IPC_CHANNELS.QUEUE_RESUME, async (event: any): Promise<IpcResult<boolean>> => {
    if (!assertTrustedIpcSender(event, trustOptions)) {
      return {
        ok: false,
        error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
      };
    }
    try {
      const manager = ensureReadyManager();
      return { ok: true, data: manager.resumeBatch() };
    } catch (err) {
      return {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
      };
    }
  });

  ipc.handle(IPC_CHANNELS.QUEUE_CANCEL, async (event: any): Promise<IpcResult<boolean>> => {
    if (!assertTrustedIpcSender(event, trustOptions)) {
      return {
        ok: false,
        error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
      };
    }
    try {
      const manager = ensureReadyManager();
      return { ok: true, data: manager.cancelBatch() };
    } catch (err) {
      return {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
      };
    }
  });

  ipc.handle(
    IPC_CHANNELS.QUEUE_CANCEL_ITEM,
    async (event: any, payload: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Payload must be { batchId, itemId }.' },
        };
      }
      const { batchId, itemId } = payload as { batchId?: unknown; itemId?: unknown };
      if (
        typeof batchId !== 'string' ||
        !batchId.trim() ||
        typeof itemId !== 'string' ||
        !itemId.trim()
      ) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'batchId and itemId must be non-empty strings.' },
        };
      }

      try {
        const manager = ensureReadyManager();
        return { ok: true, data: manager.cancelItem(batchId, itemId) };
      } catch (err) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.QUEUE_RESUME_INTERRUPTED,
    async (
      event: any,
      batchId: unknown
    ): Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[]; resumedItemCount: number }>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (typeof batchId !== 'string' || !batchId.trim()) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'batchId must be a non-empty string.' },
        };
      }
      try {
        const manager = ensureReadyManager();
        manager.setStateChangeListener((snapshot: QueueStateSnapshot) => {
          if (
            event.sender &&
            typeof event.sender.send === 'function' &&
            (typeof event.sender.isDestroyed !== 'function' || !event.sender.isDestroyed())
          ) {
            event.sender.send(
              IPC_CHANNELS.QUEUE_STATE_CHANGED,
              snapshot as QueueStateSnapshotContract
            );
          }
        });
        const resumed = manager.resumeInterruptedBatch(batchId);
        return {
          ok: true,
          data: {
            batch: resumed.batch,
            items: resumed.items,
            resumedItemCount: resumed.resumedItemCount,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_GET_INTERRUPTED,
    async (event: any): Promise<IpcResult<BatchWithItems[]>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      try {
        const manager = ensureReadyManager();
        return { ok: true, data: manager.recoverInterruptedSessions() };
      } catch (err) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_DISMISS_INTERRUPTED,
    async (event: any, batchId: unknown): Promise<IpcResult<BatchRecord>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }
      if (typeof batchId !== 'string' || !batchId.trim()) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'batchId must be a non-empty string.' },
        };
      }
      try {
        const manager = ensureReadyManager();
        return { ok: true, data: manager.dismissInterruptedBatch(batchId) };
      } catch (err) {
        return {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) },
        };
      }
    }
  );
}

export function unregisterQueueIpcHandlers(shutdownManager = true): void {
  if (shutdownManager) {
    void shutdownSharedQueueManager();
  }
  if (!activeQueueIpc) return;
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_START);
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_PAUSE);
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_RESUME);
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_CANCEL);
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_CANCEL_ITEM);
  activeQueueIpc.removeHandler(IPC_CHANNELS.QUEUE_RESUME_INTERRUPTED);
  activeQueueIpc.removeHandler(IPC_CHANNELS.BATCHES_GET_INTERRUPTED);
  activeQueueIpc.removeHandler(IPC_CHANNELS.BATCHES_DISMISS_INTERRUPTED);
}
