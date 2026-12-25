/**
 * MediaShrink Studio — Shared IPC Contracts & Domain Types
 * Stages: S-01 (App & Window) & S-06-05 (Database & Repositories)
 *
 * Single source of truth for IPC channel names, typed invoke signatures,
 * unified IpcResult structures, standard error codes, and renderer-safe domain models.
 * Strictly free of Node.js and SQLite runtime dependencies.
 */

// ============================================================================
// 1. IPC Channels Whitelist
// ============================================================================

export const IPC_CHANNELS = {
  // S-01: Application Runtime & Window Management
  APP_GET_INFO: 'app:getInfo',
  WINDOW_ACTION: 'window:action',
  WINDOW_GET_STATE: 'window:getState',
  WINDOW_MAXIMIZED_CHANGED: 'window:maximizedChanged',

  // S-06-05: Settings Management
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_RESET: 'settings:reset',

  // S-06-05: Batches Management
  BATCHES_CREATE: 'batches:create',
  BATCHES_GET_BY_ID: 'batches:getById',
  BATCHES_GET_WITH_ITEMS: 'batches:getWithItems',
  BATCHES_LIST: 'batches:list',
  BATCHES_DELETE: 'batches:delete',
  BATCHES_GET_STATS: 'batches:getStats',

  // S-07-C: Native Dialogs & Real Media Optimization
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

  // S-07-D: Windows Shell & Explorer Integration
  SHELL_OPEN_PATH: 'shell:openPath',
  SHELL_SHOW_ITEM: 'shell:showItemInFolder',
  SHELL_OPEN_EXTERNAL: 'shell:openExternal',

  // A-04: QueueManager & SQLite Session Recovery
  QUEUE_START: 'queue:start',
  QUEUE_PAUSE: 'queue:pause',
  QUEUE_RESUME: 'queue:resume',
  QUEUE_CANCEL: 'queue:cancel',
  QUEUE_CANCEL_ITEM: 'queue:cancelItem',
  QUEUE_RESUME_INTERRUPTED: 'queue:resumeInterrupted',
  QUEUE_STATE_CHANGED: 'queue:stateChanged',
  BATCHES_GET_INTERRUPTED: 'batches:getInterrupted',
  BATCHES_DISMISS_INTERRUPTED: 'batches:dismissInterrupted',

  // Auto-Updater (GitHub Releases via electron-updater)
  UPDATES_CHECK: 'updates:check',
  UPDATES_DOWNLOAD: 'updates:download',
  UPDATES_INSTALL: 'updates:install',
  UPDATES_STATUS_CHANGED: 'updates:statusChanged',
} as const;

export type IpcChannel = (typeof IPC_CHANNELS)[keyof typeof IPC_CHANNELS];

/**
 * Whitelist of IPC channels that can be invoked via `ipcRenderer.invoke`.
 * Events sent via `webContents.send` (like WINDOW_MAXIMIZED_CHANGED) are excluded.
 */
export const ALLOWED_INVOKE_CHANNELS: ReadonlySet<string> = new Set([
  IPC_CHANNELS.APP_GET_INFO,
  IPC_CHANNELS.WINDOW_ACTION,
  IPC_CHANNELS.WINDOW_GET_STATE,
  IPC_CHANNELS.SETTINGS_GET,
  IPC_CHANNELS.SETTINGS_UPDATE,
  IPC_CHANNELS.SETTINGS_RESET,
  IPC_CHANNELS.BATCHES_CREATE,
  IPC_CHANNELS.BATCHES_GET_BY_ID,
  IPC_CHANNELS.BATCHES_GET_WITH_ITEMS,
  IPC_CHANNELS.BATCHES_LIST,
  IPC_CHANNELS.BATCHES_DELETE,
  IPC_CHANNELS.BATCHES_GET_STATS,
  IPC_CHANNELS.DIALOG_OPEN_FILES,
  IPC_CHANNELS.DIALOG_OPEN_FOLDER,
  IPC_CHANNELS.MEDIA_INSPECT_FILE,
  IPC_CHANNELS.MEDIA_OPTIMIZE_FILE,
  IPC_CHANNELS.MEDIA_CANCEL_FILE,
  IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY,
  IPC_CHANNELS.MEDIA_GENERATE_PROXY,
  IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO,
  IPC_CHANNELS.MEDIA_CANCEL_VIDEO,
  IPC_CHANNELS.SHELL_OPEN_PATH,
  IPC_CHANNELS.SHELL_SHOW_ITEM,
  IPC_CHANNELS.SHELL_OPEN_EXTERNAL,
  IPC_CHANNELS.QUEUE_START,
  IPC_CHANNELS.QUEUE_PAUSE,
  IPC_CHANNELS.QUEUE_RESUME,
  IPC_CHANNELS.QUEUE_CANCEL,
  IPC_CHANNELS.QUEUE_CANCEL_ITEM,
  IPC_CHANNELS.QUEUE_RESUME_INTERRUPTED,
  IPC_CHANNELS.BATCHES_GET_INTERRUPTED,
  IPC_CHANNELS.BATCHES_DISMISS_INTERRUPTED,
  IPC_CHANNELS.UPDATES_CHECK,
  IPC_CHANNELS.UPDATES_DOWNLOAD,
  IPC_CHANNELS.UPDATES_INSTALL,
]);

// ============================================================================
// 2. Standardized IPC Error & Result Types
// ============================================================================

export type IpcErrorCode =
  | 'INVALID_PAYLOAD'
  | 'UNTRUSTED_SENDER'
  | 'WINDOW_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT';

export interface IpcError {
  code: IpcErrorCode;
  message: string;
  field?: string;
  details?: unknown;
}

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: IpcError };

// ============================================================================
// 3. Application & Window Domain Models (S-01)
// ============================================================================

export type WindowAction = 'minimize' | 'maximize' | 'close';

export interface WindowState {
  isMaximized: boolean;
  isMinimized: boolean;
  isFullScreen: boolean;
}

export interface AppSecurityFlags {
  contextIsolation: true;
  nodeIntegration: false;
  sandbox: true;
  webSecurity: true;
}

export interface AppRuntimeInfo {
  appName: 'MediaShrink Studio';
  appVersion: string;
  platform: string;
  arch: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  isPackaged: boolean;
  scope: 'MVP-1';
  security: AppSecurityFlags;
}

// ============================================================================
// 4. Settings Domain Models (S-06-05)
// ============================================================================

export type AppLanguage = 'ar' | 'en';

export interface SettingsRecord {
  id: 1;
  language: AppLanguage;
  outputDirectory: string;
  namingSuffix: string;
  defaultQuality: number;
  preserveColorProfile: boolean;
  stripGpsMetadata: boolean;
  maxFileSizeBytes: number;
  maxDimensionPixels: number;
  maxZipDepth: number;
  workersCount: number;
  telemetryOptIn: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface UpdateSettingsInput {
  language?: AppLanguage;
  outputDirectory?: string;
  namingSuffix?: string;
  defaultQuality?: number;
  preserveColorProfile?: boolean;
  stripGpsMetadata?: boolean;
  maxFileSizeBytes?: number;
  maxDimensionPixels?: number;
  maxZipDepth?: number;
  workersCount?: number;
  telemetryOptIn?: boolean;
}

// ============================================================================
// 5. Batches & Job Items Domain Models (S-06-05)
// ============================================================================

export type BatchStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'partial'
  | 'cancelled'
  | 'failed';

export type BatchSourceType = 'files' | 'folder' | 'zip';

export type OptimizationMode =
  | 'smart_auto'
  | 'balanced'
  | 'best_quality'
  | 'smallest_size'
  | 'custom_target';

export type TargetFormat =
  | 'auto'
  | 'webp'
  | 'avif'
  | 'png'
  | 'jpeg'
  | 'website_ready';

export interface BatchRecord {
  id: string;
  name: string;
  status: BatchStatus;
  sourceType: BatchSourceType;
  outputDirectory: string;
  mode: OptimizationMode;
  targetFormat: TargetFormat;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
  totalOriginalBytes: number;
  totalOutputBytes: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface CreateBatchInput {
  id?: string;
  name: string;
  outputDirectory: string;
  sourceType?: BatchSourceType;
  mode?: OptimizationMode;
  targetFormat?: TargetFormat;
  totalItems?: number;
  totalOriginalBytes?: number;
}

export interface UpdateBatchStatusInput {
  status: BatchStatus;
  completedAt?: number | null;
}

export interface UpdateBatchProgressInput {
  completedItems?: number;
  failedItems?: number;
  skippedItems?: number;
  totalOutputBytes?: number;
}

export interface BatchFilter {
  status?: BatchStatus | BatchStatus[];
  sourceType?: BatchSourceType;
  limit?: number;
  offset?: number;
  orderBy?: 'created_at' | 'updated_at' | 'name' | 'total_items';
  orderDir?: 'ASC' | 'DESC';
}

export interface GlobalBatchStats {
  totalBatches: number;
  totalItems: number;
  totalCompletedItems: number;
  totalFailedItems: number;
  totalOriginalBytes: number;
  totalOutputBytes: number;
  totalSavedBytes: number;
}

export type JobItemStatus =
  | 'pending'
  | 'analyzing'
  | 'ready'
  | 'processing'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

export interface JobItemRecord {
  id: string;
  batchId: string;
  sourcePath: string;
  outputPath: string | null;
  tempPath: string | null;
  fileName: string;
  originalSize: number;
  outputSize: number | null;
  originalFormat: string;
  outputFormat: string | null;
  width: number | null;
  height: number | null;
  outputWidth: number | null;
  outputHeight: number | null;
  hasAlpha: boolean;
  hasGps: boolean;
  status: JobItemStatus;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface BatchWithItems extends BatchRecord {
  items: JobItemRecord[];
}

// ============================================================================
// 6. Preload Bridge API Signatures
// ============================================================================

export interface SettingsBridge {
  get: () => Promise<IpcResult<SettingsRecord>>;
  update: (input: UpdateSettingsInput) => Promise<IpcResult<SettingsRecord>>;
  reset: () => Promise<IpcResult<SettingsRecord>>;
}

export interface BatchesBridge {
  create: (input: CreateBatchInput) => Promise<IpcResult<BatchRecord>>;
  getById: (id: string) => Promise<IpcResult<BatchRecord | null>>;
  getWithItems: (id: string) => Promise<IpcResult<BatchWithItems | null>>;
  list: (filter?: BatchFilter) => Promise<IpcResult<BatchRecord[]>>;
  delete: (id: string) => Promise<IpcResult<boolean>>;
  getStats: () => Promise<IpcResult<GlobalBatchStats>>;
  getInterrupted: () => Promise<IpcResult<BatchWithItems[]>>;
  dismissInterrupted: (batchId: string) => Promise<IpcResult<BatchRecord>>;
}

export interface OptimizeFileInput {
  jobId?: string;
  inputPath: string;
  outputDirectory: string;
  mode?: OptimizationMode;
  targetFormat?: TargetFormat;
  quality?: number;
  metadataPolicy?: 'strip_gps_keep_icc' | 'keep_all' | 'strip_all';
  namingSuffix?: string;
  subfolderPath?: string;
  maxWidth?: number;
  maxHeight?: number;
}

export interface OptimizeFileOutput {
  status: 'done' | 'skipped' | 'failed' | 'cancelled';
  cancelled?: boolean;
  inputPath: string;
  outputPath?: string;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savingPercent: number;
  originalFormat: string;
  outputFormat: string;
  width?: number;
  height?: number;
  skipReason?: string;
  errorMessage?: string;
}

export interface ImageProgressEvent {
  jobId: string;
  progressPercent: number;
  stage?: 'inspecting' | 'optimizing' | 'verifying';
}

export interface FileInspectionResult {
  isValid: boolean;
  claimedExtension: string;
  detectedFormat: string;
  isExtensionMatched: boolean;
  width: number;
  height: number;
  fileSizeBytes: number;
  hasGpsMetadata: boolean;
  rejectionReason?: string;
}

export interface TraverseDirectoryInput {
  directoryPath: string;
  recursive?: boolean;
  maxDepth?: number;
  maxFiles?: number;
}

export interface DiscoveredMediaFileContract {
  fullPath: string;
  relativePath: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  mediaType: 'image' | 'video';
}

export interface TraverseDirectoryOutput {
  rootPath: string;
  totalFilesFound: number;
  totalSizeBytes: number;
  files: DiscoveredMediaFileContract[];
  truncated: boolean;
}

export interface GenerateProxyInput {
  sourcePath: string;
  maxDimension?: number;
}

export interface GenerateProxyOutput {
  sourcePath: string;
  proxyPath: string;
  isProxy: boolean;
  width: number;
  height: number;
  sizeBytes: number;
  error?: string;
}

export interface VideoProgressEvent {
  jobId: string;
  progressPercent: number;
}

export interface OptimizeVideoInput {
  jobId?: string;
  inputPath: string;
  outputDirectory: string;
  targetFormat?: 'auto' | 'mp4' | 'webm';
  mode?: 'smart_auto' | 'balanced' | 'best_quality' | 'smallest_size' | 'custom_target';
  crf?: number;
  maxWidth?: number;
  maxHeight?: number;
  namingSuffix?: string;
  subfolderPath?: string;
}

export interface OptimizeVideoOutput {
  status: 'done' | 'skipped' | 'failed' | 'cancelled';
  cancelled?: boolean;
  inputPath: string;
  outputPath?: string;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savingPercent: number;
  durationSeconds?: number;
  codecUsed?: string;
  errorMessage?: string;
}

export interface MediaBridge {
  inspectFile: (filePath: string) => Promise<IpcResult<FileInspectionResult>>;
  optimizeFile: (input: OptimizeFileInput) => Promise<IpcResult<OptimizeFileOutput>>;
  cancelFile: (jobId: string) => Promise<IpcResult<boolean>>;
  onImageProgress: (callback: (event: ImageProgressEvent) => void) => () => void;
  openFiles: (options?: { title?: string }) => Promise<IpcResult<string[]>>;
  openFolder: (options?: { title?: string }) => Promise<IpcResult<string | null>>;
  traverseDirectory: (input: TraverseDirectoryInput) => Promise<IpcResult<TraverseDirectoryOutput>>;
  generateProxy: (input: GenerateProxyInput) => Promise<IpcResult<GenerateProxyOutput>>;
  optimizeVideo: (input: OptimizeVideoInput) => Promise<IpcResult<OptimizeVideoOutput>>;
  cancelVideo: (jobId: string) => Promise<IpcResult<boolean>>;
  onVideoProgress: (callback: (event: VideoProgressEvent) => void) => () => void;
}

export interface QueueItemStartInput {
  id?: string;
  inputPath: string;
  fileName?: string;
  mediaType: 'image' | 'video';
  originalSize?: number;
  originalFormat?: string;
  subfolderPath?: string;
  customSettings?: {
    quality?: number;
    targetFormat?: string;
    maxWidth?: number;
    maxHeight?: number;
  };
}

export interface StartQueueBatchContractInput {
  batchId?: string;
  name?: string;
  sourceType?: 'files' | 'folder' | 'zip';
  outputDirectory: string;
  mode: OptimizationMode;
  targetFormat: TargetFormat | 'mp4' | 'webm';
  quality?: number;
  metadataPolicy?: 'strip_gps_keep_icc' | 'keep_all' | 'strip_all';
  namingSuffix?: string;
  items: QueueItemStartInput[];
}

export interface QueueItemStateEvent {
  batchId: string;
  itemId: string;
  inputPath: string;
  mediaType: 'image' | 'video';
  status: 'pending' | 'processing' | 'done' | 'skipped' | 'failed' | 'cancelled';
  progress: number;
  outputPath?: string;
  originalBytes?: number;
  outputBytes?: number;
  savedBytes?: number;
  savingPercent?: number;
  originalFormat?: string;
  outputFormat?: string;
  width?: number;
  height?: number;
  skipReason?: string;
  errorMessage?: string;
}

export interface QueueStateSnapshotContract {
  batchId: string | null;
  runState: 'idle' | 'running' | 'paused' | 'cancelling';
  activeImageCount: number;
  activeVideoCount: number;
  pendingCount: number;
  backpressureActive: boolean;
  batch?: BatchRecord;
  lastItemUpdate?: QueueItemStateEvent;
}

export interface QueueBridge {
  start: (input: StartQueueBatchContractInput) => Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[] }>>;
  pause: () => Promise<IpcResult<boolean>>;
  resume: () => Promise<IpcResult<boolean>>;
  cancel: () => Promise<IpcResult<boolean>>;
  cancelItem: (batchId: string, itemId: string) => Promise<IpcResult<boolean>>;
  resumeInterrupted: (batchId: string) => Promise<IpcResult<{ batch: BatchRecord; items: JobItemRecord[]; resumedItemCount: number }>>;
  onStateChanged: (callback: (snapshot: QueueStateSnapshotContract) => void) => () => void;
}

export interface ShellBridge {
  openPath: (targetPath: string) => Promise<IpcResult<boolean>>;
  showItemInFolder: (itemPath: string) => Promise<IpcResult<boolean>>;
  openExternal: (url: string) => Promise<IpcResult<boolean>>;
}

export type UpdateStatusState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'unavailable'
  | 'error';

export interface UpdateStatusContract {
  state: UpdateStatusState;
  currentVersion: string;
  availableVersion?: string;
  progressPercent?: number;
  message?: string;
}

export interface UpdatesBridge {
  check: () => Promise<IpcResult<UpdateStatusContract>>;
  download: () => Promise<IpcResult<boolean>>;
  install: () => Promise<IpcResult<boolean>>;
  onStatusChanged: (callback: (status: UpdateStatusContract) => void) => () => void;
}

export interface MediaShrinkBridge {
  getAppInfo: () => Promise<IpcResult<AppRuntimeInfo>>;
  performWindowAction: (action: WindowAction) => Promise<IpcResult<WindowState>>;
  getWindowState: () => Promise<IpcResult<WindowState>>;
  onWindowMaximizedChange: (callback: (state: WindowState) => void) => () => void;
  getPathForFile: (file: File) => string;
  // Sub-bridges
  settings: SettingsBridge;
  batches: BatchesBridge;
  media: MediaBridge;
  queue: QueueBridge;
  shell: ShellBridge;
  updates?: UpdatesBridge;
}

// ============================================================================
// 7. Runtime Type Guards & Validators
// ============================================================================

export const SMH_ALLOWED_EXTERNAL_URLS: ReadonlySet<string> = new Set([
  'https://wa.me/201024235205',
  'https://web.facebook.com/smh.tec?locale=ar_AR',
  'https://www.tiktok.com/@src.elsmahi',
]);

export function isAllowedExternalUrl(value: unknown): value is string {
  return typeof value === 'string' && SMH_ALLOWED_EXTERNAL_URLS.has(value);
}

export function isValidWindowAction(value: unknown): value is WindowAction {
  return value === 'minimize' || value === 'maximize' || value === 'close';
}

export function isValidWindowState(value: unknown): value is WindowState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.isMaximized === 'boolean' &&
    typeof candidate.isMinimized === 'boolean' &&
    typeof candidate.isFullScreen === 'boolean'
  );
}

export function isIpcSuccess<T>(result: IpcResult<T>): result is { ok: true; data: T } {
  return typeof result === 'object' && result !== null && 'ok' in result && result.ok === true && 'data' in result;
}

export function isIpcError<T>(result: IpcResult<T>): result is { ok: false; error: IpcError } {
  return typeof result === 'object' && result !== null && 'ok' in result && result.ok === false && 'error' in result;
}
