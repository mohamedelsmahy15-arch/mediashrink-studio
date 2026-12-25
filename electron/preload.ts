import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  AppRuntimeInfo,
  BatchFilter,
  BatchRecord,
  BatchWithItems,
  CreateBatchInput,
  DiscoveredMediaFileContract,
  FileInspectionResult,
  GenerateProxyInput,
  GenerateProxyOutput,
  GlobalBatchStats,
  ImageProgressEvent,
  IpcChannel,
  IpcResult,
  JobItemRecord,
  MediaBridge,
  MediaShrinkBridge,
  OptimizeFileInput,
  OptimizeFileOutput,
  OptimizeVideoInput,
  OptimizeVideoOutput,
  QueueBridge,
  QueueStateSnapshotContract,
  SettingsRecord,
  StartQueueBatchContractInput,
  TraverseDirectoryInput,
  TraverseDirectoryOutput,
  UpdateSettingsInput,
  UpdateStatusContract,
  VideoProgressEvent,
  WindowAction,
  WindowState,
} from '../shared/contracts.js';

// Preload IPC channels strictly locked against shared/contracts.ts at compile time
// Kept self-contained to eliminate CommonJS relative require() in Chromium Sandbox
const IPC_CHANNELS = {
  APP_GET_INFO: 'app:getInfo',
  WINDOW_ACTION: 'window:action',
  WINDOW_GET_STATE: 'window:getState',
  WINDOW_MAXIMIZED_CHANGED: 'window:maximizedChanged',

  // S-06-05: Database Settings
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',

  // S-06-05: Database Batches
  BATCHES_CREATE: 'batches:create',
  BATCHES_GET_BY_ID: 'batches:getById',
  BATCHES_GET_WITH_ITEMS: 'batches:getWithItems',
  BATCHES_LIST: 'batches:list',
  BATCHES_DELETE: 'batches:delete',
  BATCHES_GET_STATS: 'batches:getStats',

  // S-07-C: Native Dialogs & Media Optimization
  DIALOG_OPEN_FILES: 'dialog:openFiles',
  DIALOG_OPEN_FOLDER: 'dialog:openFolder',
  MEDIA_INSPECT_FILE: 'media:inspectFile',
  MEDIA_OPTIMIZE_FILE: 'media:optimizeFile',
  MEDIA_CANCEL_FILE: 'media:cancelFile',
  MEDIA_IMAGE_PROGRESS: 'media:imageProgress',
  MEDIA_TRAVERSE_DIRECTORY: 'media:traverseDirectory',
  MEDIA_GENERATE_PROXY: 'media:generateProxy',
  MEDIA_OPTIMIZE_VIDEO: 'media:optimizeVideo',
  MEDIA_CANCEL_VIDEO: 'media:cancelVideo',
  MEDIA_VIDEO_PROGRESS: 'media:videoProgress',

  // S-07-D: Windows Shell & Explorer
  SHELL_OPEN_PATH: 'shell:openPath',
  SHELL_SHOW_ITEM: 'shell:showItemInFolder',
  SHELL_OPEN_EXTERNAL: 'shell:openExternal',

  // A-04: QueueManager & Session Recovery
  QUEUE_START: 'queue:start',
  QUEUE_PAUSE: 'queue:pause',
  QUEUE_RESUME: 'queue:resume',
  QUEUE_CANCEL: 'queue:cancel',
  QUEUE_CANCEL_ITEM: 'queue:cancelItem',
  QUEUE_RESUME_INTERRUPTED: 'queue:resumeInterrupted',
  QUEUE_STATE_CHANGED: 'queue:stateChanged',
  BATCHES_GET_INTERRUPTED: 'batches:getInterrupted',
  BATCHES_DISMISS_INTERRUPTED: 'batches:dismissInterrupted',

  // Auto-Updater
  UPDATES_CHECK: 'updates:check',
  UPDATES_DOWNLOAD: 'updates:download',
  UPDATES_INSTALL: 'updates:install',
  UPDATES_STATUS_CHANGED: 'updates:statusChanged',
} as const satisfies Record<string, IpcChannel>;

function isValidWindowAction(action: unknown): action is WindowAction {
  return action === 'minimize' || action === 'maximize' || action === 'close';
}

function isValidWindowState(state: unknown): state is WindowState {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) {
    return false;
  }
  const candidate = state as Record<string, unknown>;
  return (
    typeof candidate.isMaximized === 'boolean' &&
    typeof candidate.isMinimized === 'boolean' &&
    typeof candidate.isFullScreen === 'boolean'
  );
}

function isValidVideoProgressEvent(payload: unknown): payload is VideoProgressEvent {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return false;
  }
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.jobId === 'string' &&
    candidate.jobId.trim().length > 0 &&
    typeof candidate.progressPercent === 'number' &&
    Number.isFinite(candidate.progressPercent) &&
    candidate.progressPercent >= 0 &&
    candidate.progressPercent <= 100
  );
}

function isValidImageProgressEvent(payload: unknown): payload is ImageProgressEvent {
  if (!isValidVideoProgressEvent(payload)) {
    return false;
  }
  const stage = (payload as unknown as Record<string, unknown>).stage;
  return (
    stage === undefined ||
    stage === 'inspecting' ||
    stage === 'optimizing' ||
    stage === 'verifying'
  );
}

const mediashrinkAPI: MediaShrinkBridge = {
  getAppInfo(): Promise<IpcResult<AppRuntimeInfo>> {
    return ipcRenderer.invoke(IPC_CHANNELS.APP_GET_INFO);
  },

  performWindowAction(action: WindowAction): Promise<IpcResult<WindowState>> {
    if (!isValidWindowAction(action)) {
      return Promise.resolve({
        ok: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: 'Invalid window action supplied to preload bridge.',
        },
      });
    }
    return ipcRenderer.invoke(IPC_CHANNELS.WINDOW_ACTION, action);
  },

  getWindowState(): Promise<IpcResult<WindowState>> {
    return ipcRenderer.invoke(IPC_CHANNELS.WINDOW_GET_STATE);
  },

  onWindowMaximizedChange(callback: (state: WindowState) => void): () => void {
    if (typeof callback !== 'function') {
      return () => {};
    }
    const listener = (_event: IpcRendererEvent, state: unknown) => {
      if (isValidWindowState(state)) {
        callback(state);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.WINDOW_MAXIMIZED_CHANGED, listener);
    };
  },

  getPathForFile(file: File): string {
    if (!file || typeof file !== 'object') {
      return '';
    }
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  settings: {
    get(): Promise<IpcResult<SettingsRecord>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET);
    },
    update(payload: UpdateSettingsInput): Promise<IpcResult<SettingsRecord>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, payload);
    },
    reset(): Promise<IpcResult<SettingsRecord>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_RESET);
    },
  },

  batches: {
    create(payload: CreateBatchInput): Promise<IpcResult<BatchRecord>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_CREATE, payload);
    },
    getById(id: string): Promise<IpcResult<BatchRecord | null>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_GET_BY_ID, id);
    },
    getWithItems(id: string): Promise<IpcResult<BatchWithItems | null>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_GET_WITH_ITEMS, id);
    },
    list(filter?: BatchFilter): Promise<IpcResult<BatchRecord[]>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_LIST, filter);
    },
    delete(id: string): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_DELETE, id);
    },
    getStats(): Promise<IpcResult<GlobalBatchStats>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_GET_STATS);
    },
    getInterrupted(): Promise<IpcResult<BatchWithItems[]>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_GET_INTERRUPTED);
    },
    dismissInterrupted(batchId: string): Promise<IpcResult<BatchRecord>> {
      return ipcRenderer.invoke(IPC_CHANNELS.BATCHES_DISMISS_INTERRUPTED, batchId);
    },
  },

  media: {
    inspectFile(filePath: string): Promise<IpcResult<FileInspectionResult>> {
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_INSPECT_FILE, filePath);
    },
    optimizeFile(input: OptimizeFileInput): Promise<IpcResult<OptimizeFileOutput>> {
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE, input);
    },
    cancelFile(jobId: string): Promise<IpcResult<boolean>> {
      if (typeof jobId !== 'string' || !jobId.trim()) {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'jobId must be a non-empty string.',
          },
        });
      }
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CANCEL_FILE, jobId);
    },
    onImageProgress(callback: (event: ImageProgressEvent) => void): () => void {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event: IpcRendererEvent, payload: unknown) => {
        if (isValidImageProgressEvent(payload)) {
          callback(payload);
        }
      };
      ipcRenderer.on(IPC_CHANNELS.MEDIA_IMAGE_PROGRESS, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.MEDIA_IMAGE_PROGRESS, listener);
      };
    },
    openFiles(options?: { title?: string }): Promise<IpcResult<string[]>> {
      return ipcRenderer.invoke(IPC_CHANNELS.DIALOG_OPEN_FILES, options);
    },
    openFolder(options?: { title?: string }): Promise<IpcResult<string | null>> {
      return ipcRenderer.invoke(IPC_CHANNELS.DIALOG_OPEN_FOLDER, options);
    },
    traverseDirectory(input: TraverseDirectoryInput): Promise<IpcResult<TraverseDirectoryOutput>> {
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY, input);
    },
    generateProxy(input: GenerateProxyInput): Promise<IpcResult<GenerateProxyOutput>> {
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GENERATE_PROXY, input);
    },
    optimizeVideo(input: OptimizeVideoInput): Promise<IpcResult<OptimizeVideoOutput>> {
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO, input);
    },
    cancelVideo(jobId: string): Promise<IpcResult<boolean>> {
      if (typeof jobId !== 'string' || !jobId.trim()) {
        return Promise.resolve({
          ok: false,
          error: {
            code: 'INVALID_PAYLOAD',
            message: 'jobId must be a non-empty string.',
          },
        });
      }
      return ipcRenderer.invoke(IPC_CHANNELS.MEDIA_CANCEL_VIDEO, jobId);
    },
    onVideoProgress(callback: (event: VideoProgressEvent) => void): () => void {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event: IpcRendererEvent, payload: unknown) => {
        if (isValidVideoProgressEvent(payload)) {
          callback(payload);
        }
      };
      ipcRenderer.on(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS, listener);
      };
    },
  },

  queue: {
    start(input: StartQueueBatchContractInput): Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[] }>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_START, input);
    },
    pause(): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_PAUSE);
    },
    resume(): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_RESUME);
    },
    cancel(): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_CANCEL);
    },
    cancelItem(batchId: string, itemId: string): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_CANCEL_ITEM, { batchId, itemId });
    },
    resumeInterrupted(batchId: string): Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[]; resumedItemCount: number }>> {
      return ipcRenderer.invoke(IPC_CHANNELS.QUEUE_RESUME_INTERRUPTED, batchId);
    },
    onStateChanged(callback: (snapshot: QueueStateSnapshotContract) => void): () => void {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event: IpcRendererEvent, payload: unknown) => {
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          callback(payload as QueueStateSnapshotContract);
        }
      };
      ipcRenderer.on(IPC_CHANNELS.QUEUE_STATE_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.QUEUE_STATE_CHANGED, listener);
      };
    },
  } satisfies QueueBridge,

  shell: {
    openPath(targetPath: string): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_PATH, targetPath);
    },
    showItemInFolder(itemPath: string): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SHELL_SHOW_ITEM, itemPath);
    },
    openExternal(targetUrl: string): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.SHELL_OPEN_EXTERNAL, targetUrl);
    },
  },

  updates: {
    check(): Promise<IpcResult<UpdateStatusContract>> {
      return ipcRenderer.invoke(IPC_CHANNELS.UPDATES_CHECK);
    },
    download(): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.UPDATES_DOWNLOAD);
    },
    install(): Promise<IpcResult<boolean>> {
      return ipcRenderer.invoke(IPC_CHANNELS.UPDATES_INSTALL);
    },
    onStatusChanged(callback: (status: UpdateStatusContract) => void): () => void {
      if (typeof callback !== 'function') {
        return () => {};
      }
      const listener = (_event: IpcRendererEvent, payload: unknown) => {
        if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'state' in payload) {
          callback(payload as UpdateStatusContract);
        }
      };
      ipcRenderer.on(IPC_CHANNELS.UPDATES_STATUS_CHANGED, listener);
      return () => {
        ipcRenderer.removeListener(IPC_CHANNELS.UPDATES_STATUS_CHANGED, listener);
      };
    },
  },
};

contextBridge.exposeInMainWorld('mediashrinkAPI', mediashrinkAPI);
