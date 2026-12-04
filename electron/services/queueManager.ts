import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { BatchTransactionCoordinator } from '../database/repositories/BatchTransactionCoordinator.js';
import { SettingsRepository } from '../database/repositories/SettingsRepository.js';
import type {
  BatchRecord,
  BatchWithItems,
  JobItemRecord,
  OptimizationMode,
  TargetFormat,
} from '../database/types.js';
import { MediaWorkerClient } from './mediaWorkerClient.js';
import {
  cleanupTempFile,
  getTempDirectory,
  resolveSafeDestinationPath,
  saveOptimizedFileAtomic,
} from './storageManager.js';
import { optimizeVideo } from './videoOptimizer.js';

export const IMAGE_BACKPRESSURE_MIN_FREE_BYTES = 512 * 1024 * 1024; // 512 MB
export const VIDEO_BACKPRESSURE_MIN_FREE_BYTES = 768 * 1024 * 1024; // 768 MB
export const MAX_IMAGE_WORKERS_HARD_CAP = 4;

export interface QueueItemInput {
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

export interface StartQueueBatchInput {
  batchId?: string;
  name?: string;
  sourceType?: 'files' | 'folder' | 'zip';
  outputDirectory: string;
  mode: OptimizationMode;
  targetFormat: TargetFormat | 'mp4' | 'webm';
  quality?: number;
  metadataPolicy?: 'strip_gps_keep_icc' | 'keep_all' | 'strip_all';
  namingSuffix?: string;
  items: QueueItemInput[];
}

export interface QueueItemProgressUpdate {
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

export interface QueueStateSnapshot {
  batchId: string | null;
  runState: 'idle' | 'running' | 'paused' | 'cancelling';
  activeImageCount: number;
  activeVideoCount: number;
  pendingCount: number;
  backpressureActive: boolean;
  batch?: BatchRecord;
  lastItemUpdate?: QueueItemProgressUpdate;
}

export interface QueueManagerDeps {
  getFreeMemBytes?: () => number;
  getCpuCount?: () => number;
  getSettingsWorkersCount?: () => number;
  createImageWorkerClient?: () => MediaWorkerClient;
  runVideoOptimize?: typeof optimizeVideo;
  onStateChange?: (snapshot: QueueStateSnapshot) => void;
}

interface InternalQueuedTask {
  item: JobItemRecord;
  mediaType: 'image' | 'video';
  subfolderPath?: string;
  customSettings?: QueueItemInput['customSettings'];
}

interface ActiveTaskSlot {
  controller: AbortController;
  mediaType: 'image' | 'video';
  workerClient?: MediaWorkerClient;
}

function isVideoFilePath(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext);
}

/**
 * Safely deletes a tracked temporary file ONLY if it is an explicit path
 * strictly contained within MediaShrink's dedicated temp directory (`getTempDirectory()`).
 * Never deletes by filename prefix.
 */
export function safeCleanupTrackedTempPath(tempPath: string | null | undefined): boolean {
  if (typeof tempPath !== 'string' || tempPath.trim().length === 0) {
    return false;
  }

  try {
    const tmpRoot = path.resolve(getTempDirectory());
    const resolvedTarget = path.resolve(tempPath.trim());
    const normalizedRoot = process.platform === 'win32' ? tmpRoot.toLowerCase() : tmpRoot;
    const normalizedTarget = process.platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;

    if (
      normalizedTarget === normalizedRoot ||
      !normalizedTarget.startsWith(normalizedRoot + path.sep)
    ) {
      return false;
    }

    if (!fs.existsSync(resolvedTarget)) {
      return false;
    }

    const stat = fs.statSync(resolvedTarget);
    if (!stat.isFile()) {
      return false;
    }

    cleanupTempFile(resolvedTarget);
    return true;
  } catch {
    return false;
  }
}

export class QueueManager {
  private readonly db: Database.Database;
  private readonly coordinator: BatchTransactionCoordinator;
  private readonly settingsRepo: SettingsRepository;
  private readonly deps: Required<Omit<QueueManagerDeps, 'onStateChange'>>;
  private onStateChange?: (snapshot: QueueStateSnapshot) => void;

  private runState: 'idle' | 'running' | 'paused' | 'cancelling' = 'idle';
  private currentBatchId: string | null = null;
  private currentBatchConfig: Omit<StartQueueBatchInput, 'items'> | null = null;
  private pendingQueue: InternalQueuedTask[] = [];
  private activeSlots = new Map<string, ActiveTaskSlot>();
  private cancelledItemIds = new Set<string>();
  private idleImageWorkers: MediaWorkerClient[] = [];
  private backpressureActive = false;
  private completionWaiters: Array<(batch: BatchRecord) => void> = [];

  constructor(db: Database.Database, deps?: QueueManagerDeps) {
    this.db = db;
    this.coordinator = new BatchTransactionCoordinator(db);
    this.settingsRepo = new SettingsRepository(db);
    this.onStateChange = deps?.onStateChange;

    this.deps = {
      getFreeMemBytes: deps?.getFreeMemBytes ?? (() => os.freemem()),
      getCpuCount: deps?.getCpuCount ?? (() => os.cpus().length),
      getSettingsWorkersCount:
        deps?.getSettingsWorkersCount ??
        (() => {
          try {
            return this.settingsRepo.getSettings().workersCount;
          } catch {
            return 4;
          }
        }),
      createImageWorkerClient: deps?.createImageWorkerClient ?? (() => new MediaWorkerClient()),
      runVideoOptimize: deps?.runVideoOptimize ?? optimizeVideo,
    };
  }

  public setStateChangeListener(listener?: (snapshot: QueueStateSnapshot) => void): void {
    this.onStateChange = listener;
  }

  public getConcurrencyLimits(): {
    maxImageWorkers: number;
    maxVideoWorkers: 1;
    maxTotalActive: number;
  } {
    const requested = Math.max(1, this.deps.getSettingsWorkersCount());
    const cpuCap = Math.max(1, this.deps.getCpuCount() - 1);
    const maxImageWorkers = Math.min(requested, cpuCap, MAX_IMAGE_WORKERS_HARD_CAP);
    return {
      maxImageWorkers,
      maxVideoWorkers: 1,
      maxTotalActive: maxImageWorkers,
    };
  }

  public getSnapshot(lastItemUpdate?: QueueItemProgressUpdate): QueueStateSnapshot {
    let activeImageCount = 0;
    let activeVideoCount = 0;
    for (const slot of this.activeSlots.values()) {
      if (slot.mediaType === 'video') activeVideoCount++;
      else activeImageCount++;
    }

    const batch = this.currentBatchId
      ? this.coordinator.batchesRepo.getBatchById(this.currentBatchId) ?? undefined
      : undefined;

    return {
      batchId: this.currentBatchId,
      runState: this.runState,
      activeImageCount,
      activeVideoCount,
      pendingCount: this.pendingQueue.length,
      backpressureActive: this.backpressureActive,
      batch,
      lastItemUpdate,
    };
  }

  private emitState(lastItemUpdate?: QueueItemProgressUpdate): void {
    this.onStateChange?.(this.getSnapshot(lastItemUpdate));
  }

  public isRunning(): boolean {
    return this.runState === 'running' || this.runState === 'paused' || this.runState === 'cancelling';
  }

  /**
   * Starts a brand new batch, persisting both the batch and all job_items atomically in SQLite.
   */
  public startBatch(input: StartQueueBatchInput): {
    batch: BatchRecord;
    items: JobItemRecord[];
    completionPromise: Promise<BatchRecord>;
  } {
    if (this.isRunning()) {
      throw new Error('QueueManager already has an active batch.');
    }
    if (!input.items || input.items.length === 0) {
      throw new Error('Cannot start an empty batch.');
    }

    const batchId = input.batchId ?? randomUUID();
    const dbTargetFormat =
      input.targetFormat === 'mp4' || input.targetFormat === 'webm'
        ? 'auto'
        : input.targetFormat;

    const totalOriginalBytes = input.items.reduce((sum, item) => {
      if (typeof item.originalSize === 'number' && item.originalSize >= 0) {
        return sum + item.originalSize;
      }
      try {
        return sum + (fs.existsSync(item.inputPath) ? fs.statSync(item.inputPath).size : 0);
      } catch {
        return sum;
      }
    }, 0);

    const created = this.coordinator.runInTransaction(() => {
      const batch = this.coordinator.batchesRepo.createBatch({
        id: batchId,
        name: input.name ?? `Batch-${new Date().toISOString().slice(0, 10)}`,
        sourceType: input.sourceType ?? 'files',
        outputDirectory: input.outputDirectory,
        mode: input.mode,
        targetFormat: dbTargetFormat,
        totalItems: input.items.length,
        totalOriginalBytes,
      });

      const items: JobItemRecord[] = [];
      const tasks: InternalQueuedTask[] = [];

      for (const rawItem of input.items) {
        let origBytes = rawItem.originalSize ?? 0;
        if (origBytes === 0) {
          try {
            if (fs.existsSync(rawItem.inputPath)) {
              origBytes = fs.statSync(rawItem.inputPath).size;
            }
          } catch {
            origBytes = 0;
          }
        }

        const ext = path.extname(rawItem.inputPath).replace('.', '').toLowerCase() || 'unknown';
        const jobItem = this.coordinator.jobItemsRepo.createJobItem({
          id: rawItem.id ?? randomUUID(),
          batchId: batch.id,
          sourcePath: rawItem.inputPath,
          fileName: rawItem.fileName ?? path.basename(rawItem.inputPath),
          originalSize: origBytes,
          originalFormat: rawItem.originalFormat ?? ext,
          status: 'pending',
        });

        const resolvedMediaType =
          rawItem.mediaType === 'video' || rawItem.mediaType === 'image'
            ? rawItem.mediaType
            : ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v'].includes(ext)
              ? 'video'
              : 'image';

        items.push(jobItem);
        tasks.push({
          item: jobItem,
          mediaType: resolvedMediaType,
          subfolderPath: rawItem.subfolderPath,
          customSettings: rawItem.customSettings,
        });
      }

      const processingBatch = this.coordinator.batchesRepo.updateBatchStatus(batch.id, {
        status: 'processing',
        completedAt: null,
      });

      return { batch: processingBatch, items, tasks };
    });

    this.currentBatchId = created.batch.id;
    this.currentBatchConfig = {
      batchId: created.batch.id,
      name: created.batch.name,
      sourceType: created.batch.sourceType,
      outputDirectory: input.outputDirectory,
      mode: input.mode,
      targetFormat: input.targetFormat,
      quality: input.quality,
      metadataPolicy: input.metadataPolicy,
      namingSuffix: input.namingSuffix,
    };
    this.pendingQueue = created.tasks;
    this.cancelledItemIds.clear();
    this.runState = 'running';
    this.backpressureActive = false;

    const completionPromise = new Promise<BatchRecord>((resolve) => {
      this.completionWaiters.push(resolve);
    });

    this.emitState();
    this.scheduleNext();

    return {
      batch: created.batch,
      items: created.items,
      completionPromise,
    };
  }

  /**
   * Startup Recovery Check: scans SQLite for interrupted batches (`pending` / `processing`),
   * cleans up any tracked stale `temp_path` files safely inside `os.tmpdir()`,
   * resets `processing -> pending`, and returns only batches with remaining actionable items.
   */
  public recoverInterruptedSessions(): BatchWithItems[] {
    const candidates = this.coordinator.batchesRepo.listInterruptedBatches();
    const recoverable: BatchWithItems[] = [];

    for (const candidate of candidates) {
      if (this.currentBatchId === candidate.id && this.isRunning()) {
        continue;
      }

      const prepared = this.coordinator.prepareInterruptedBatchForRecovery(candidate.id);
      for (const stalePath of prepared.staleTempPaths) {
        safeCleanupTrackedTempPath(stalePath);
      }

      const hasPending = prepared.items.some(
        (i) => i.status === 'pending' || i.status === 'analyzing' || i.status === 'ready'
      );
      if (hasPending) {
        recoverable.push({
          ...prepared.batch,
          items: prepared.items,
        });
      }
    }

    return recoverable;
  }

  /**
   * Dismisses an interrupted batch permanently so the recovery banner never reappears.
   */
  public dismissInterruptedBatch(batchId: string): BatchRecord {
    if (this.currentBatchId === batchId && this.isRunning()) {
      throw new Error(`Cannot dismiss active batch '${batchId}'. Cancel it instead.`);
    }

    const dismissed = this.coordinator.dismissInterruptedBatch(batchId);
    for (const stalePath of dismissed.staleTempPaths) {
      safeCleanupTrackedTempPath(stalePath);
    }
    return dismissed.batch;
  }

  /**
   * Resumes an interrupted batch using the EXACT same `batchId`,
   * skipping all `done` / `skipped` / `failed` / `cancelled` items.
   */
  public resumeInterruptedBatch(
    batchId: string,
    runtimeOptions?: Partial<Omit<StartQueueBatchInput, 'batchId' | 'items'>>
  ): {
    batch: BatchRecord;
    items: JobItemRecord[];
    resumedItemCount: number;
    completionPromise: Promise<BatchRecord>;
  } {
    if (this.isRunning()) {
      throw new Error('QueueManager already has an active batch.');
    }

    const prepared = this.coordinator.prepareInterruptedBatchForRecovery(batchId);
    for (const stalePath of prepared.staleTempPaths) {
      safeCleanupTrackedTempPath(stalePath);
    }

    const actionableItems = prepared.items.filter(
      (i) => i.status === 'pending' || i.status === 'analyzing' || i.status === 'ready'
    );

    if (actionableItems.length === 0) {
      return {
        batch: prepared.batch,
        items: prepared.items,
        resumedItemCount: 0,
        completionPromise: Promise.resolve(prepared.batch),
      };
    }

    const processingBatch = this.coordinator.batchesRepo.updateBatchStatus(batchId, {
      status: 'processing',
      completedAt: null,
    });

    this.currentBatchId = processingBatch.id;
    this.currentBatchConfig = {
      batchId: processingBatch.id,
      name: processingBatch.name,
      sourceType: processingBatch.sourceType,
      outputDirectory: runtimeOptions?.outputDirectory ?? processingBatch.outputDirectory,
      mode: runtimeOptions?.mode ?? processingBatch.mode,
      targetFormat: runtimeOptions?.targetFormat ?? processingBatch.targetFormat,
      quality: runtimeOptions?.quality,
      metadataPolicy: runtimeOptions?.metadataPolicy ?? 'strip_gps_keep_icc',
      namingSuffix: runtimeOptions?.namingSuffix ?? '_optimized',
    };

    this.pendingQueue = actionableItems.map((item) => ({
      item,
      mediaType: isVideoFilePath(item.sourcePath) ? 'video' : 'image',
    }));
    this.cancelledItemIds.clear();
    this.runState = 'running';
    this.backpressureActive = false;

    const completionPromise = new Promise<BatchRecord>((resolve) => {
      this.completionWaiters.push(resolve);
    });

    this.emitState();
    this.scheduleNext();

    return {
      batch: processingBatch,
      items: prepared.items,
      resumedItemCount: actionableItems.length,
      completionPromise,
    };
  }

  public pauseBatch(): boolean {
    if (this.runState !== 'running') {
      return false;
    }
    this.runState = 'paused';
    this.emitState();
    return true;
  }

  public resumeBatch(): boolean {
    if (this.runState !== 'paused') {
      return false;
    }
    this.runState = 'running';
    this.emitState();
    this.scheduleNext();
    return true;
  }

  public cancelItem(batchId: string, itemId: string): boolean {
    if (!this.currentBatchId || this.currentBatchId !== batchId) {
      return false;
    }

    this.cancelledItemIds.add(itemId);

    const pendingIdx = this.pendingQueue.findIndex((t) => t.item.id === itemId);
    if (pendingIdx !== -1) {
      const [removed] = this.pendingQueue.splice(pendingIdx, 1);
      this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء العنصر من الطابور.');
      this.emitState({
        batchId,
        itemId,
        inputPath: removed.item.sourcePath,
        mediaType: removed.mediaType,
        status: 'cancelled',
        progress: 0,
        errorMessage: 'تم إلغاء العنصر من الطابور.',
      });
      this.checkBatchCompletion();
      return true;
    }

    const activeSlot = this.activeSlots.get(itemId);
    if (activeSlot) {
      this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء معالجة العنصر.');
      activeSlot.controller.abort();
      this.emitState({
        batchId,
        itemId,
        inputPath: itemId,
        mediaType: activeSlot.mediaType,
        status: 'cancelled',
        progress: 0,
        errorMessage: 'تم إلغاء معالجة العنصر.',
      });
      return true;
    }

    return false;
  }

  public cancelBatch(): boolean {
    if (!this.isRunning() || !this.currentBatchId) {
      return false;
    }

    const batchId = this.currentBatchId;
    this.runState = 'cancelling';

    // 1. Cancel all pending tasks immediately
    const pendingToCancel = this.pendingQueue.splice(0, this.pendingQueue.length);
    for (const task of pendingToCancel) {
      this.cancelledItemIds.add(task.item.id);
      this.coordinator.recordItemCancelled(batchId, task.item.id, 'تم إلغاء الدفعة.');
      this.emitState({
        batchId,
        itemId: task.item.id,
        inputPath: task.item.sourcePath,
        mediaType: task.mediaType,
        status: 'cancelled',
        progress: 0,
        errorMessage: 'تم إلغاء الدفعة.',
      });
    }

    // 2. Abort all active tasks
    for (const [itemId, slot] of this.activeSlots.entries()) {
      this.cancelledItemIds.add(itemId);
      this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء الدفعة.');
      slot.controller.abort();
    }

    this.emitState();
    this.checkBatchCompletion();
    return true;
  }

  private canScheduleTask(mediaType: 'image' | 'video'): { allowed: boolean; backpressure: boolean } {
    const limits = this.getConcurrencyLimits();
    let activeImages = 0;
    let activeVideos = 0;
    for (const slot of this.activeSlots.values()) {
      if (slot.mediaType === 'video') activeVideos++;
      else activeImages++;
    }

    const totalActive = activeImages + activeVideos;

    // Never allow starvation when completely idle
    if (totalActive === 0) {
      return { allowed: true, backpressure: false };
    }

    if (totalActive >= limits.maxTotalActive) {
      return { allowed: false, backpressure: false };
    }

    const freeMem = this.deps.getFreeMemBytes();

    if (mediaType === 'video') {
      if (activeVideos >= limits.maxVideoWorkers) {
        return { allowed: false, backpressure: false };
      }
      if (activeImages > 0 && freeMem < VIDEO_BACKPRESSURE_MIN_FREE_BYTES) {
        return { allowed: false, backpressure: true };
      }
      return { allowed: true, backpressure: false };
    }

    // mediaType === 'image'
    const effectiveImageCap =
      activeVideos > 0 ? Math.max(1, limits.maxImageWorkers - 1) : limits.maxImageWorkers;
    if (activeImages >= effectiveImageCap) {
      return { allowed: false, backpressure: false };
    }
    if (freeMem < IMAGE_BACKPRESSURE_MIN_FREE_BYTES) {
      return { allowed: false, backpressure: true };
    }

    return { allowed: true, backpressure: false };
  }

  private scheduleNext(): void {
    if (this.runState !== 'running' || !this.currentBatchId || !this.currentBatchConfig) {
      this.checkBatchCompletion();
      return;
    }

    let hitBackpressure = false;

    while (this.runState === 'running' && this.pendingQueue.length > 0) {
      // Find first task in pendingQueue that fits current resource budget
      let chosenIndex = -1;
      for (let i = 0; i < this.pendingQueue.length; i++) {
        const candidate = this.pendingQueue[i];
        const check = this.canScheduleTask(candidate.mediaType);
        if (check.allowed) {
          chosenIndex = i;
          break;
        }
        if (check.backpressure) {
          hitBackpressure = true;
        }
      }

      if (chosenIndex === -1) {
        break;
      }

      const [task] = this.pendingQueue.splice(chosenIndex, 1);
      if (this.cancelledItemIds.has(task.item.id)) {
        continue;
      }

      this.launchTask(task);
    }

    this.backpressureActive = hitBackpressure;
    this.emitState();
    this.checkBatchCompletion();
  }

  private acquireImageWorkerClient(): MediaWorkerClient {
    return this.idleImageWorkers.pop() ?? this.deps.createImageWorkerClient();
  }

  private releaseImageWorkerClient(client: MediaWorkerClient): void {
    const { maxImageWorkers } = this.getConcurrencyLimits();
    if (this.idleImageWorkers.length < maxImageWorkers) {
      this.idleImageWorkers.push(client);
    } else {
      void client.shutdown();
    }
  }

  private launchTask(task: InternalQueuedTask): void {
    const batchId = this.currentBatchId!;
    const config = this.currentBatchConfig!;
    const itemId = task.item.id;

    try {
      this.coordinator.startItem(batchId, itemId);
    } catch {
      // Item may already be terminal or cancelled
      this.checkBatchCompletion();
      return;
    }

    const controller = new AbortController();
    const workerClient =
      task.mediaType !== 'video' ? this.acquireImageWorkerClient() : undefined;

    this.activeSlots.set(itemId, {
      controller,
      mediaType: task.mediaType,
      workerClient,
    });

    this.emitState({
      batchId,
      itemId,
      inputPath: task.item.sourcePath,
      mediaType: task.mediaType,
      status: 'processing',
      progress: 5,
    });

    const execute =
      task.mediaType === 'video'
        ? this.executeVideoTask(batchId, config, task, controller)
        : this.executeImageTask(batchId, config, task, controller, workerClient!);

    void execute.finally(() => {
      this.activeSlots.delete(itemId);
      if (workerClient) {
        this.releaseImageWorkerClient(workerClient);
      }
      if (this.runState === 'running') {
        this.scheduleNext();
      } else {
        this.checkBatchCompletion();
      }
    });
  }

  private isTaskCancelled(itemId: string, controller: AbortController): boolean {
    if (
      this.runState === 'cancelling' ||
      controller.signal.aborted ||
      this.cancelledItemIds.has(itemId)
    ) {
      return true;
    }
    const dbItem = this.coordinator.jobItemsRepo.getJobItemById(itemId);
    return dbItem?.status === 'cancelled';
  }

  private async executeImageTask(
    batchId: string,
    config: Omit<StartQueueBatchInput, 'items'>,
    task: InternalQueuedTask,
    controller: AbortController,
    workerClient: MediaWorkerClient
  ): Promise<void> {
    const itemId = task.item.id;
    let trackedTempPath: string | null = null;

    try {
      const effectiveFormat = (task.customSettings?.targetFormat ??
        config.targetFormat ??
        'auto') as any;
      const effectiveQuality = task.customSettings?.quality ?? config.quality;

      const optResult = await workerClient.optimizeImage(
        {
          inputPath: task.item.sourcePath,
          mode: config.mode,
          targetFormat: effectiveFormat,
          quality: effectiveQuality,
          metadataPolicy: config.metadataPolicy ?? 'strip_gps_keep_icc',
          maxWidth: task.customSettings?.maxWidth,
          maxHeight: task.customSettings?.maxHeight,
        },
        {
          jobId: itemId,
          signal: controller.signal,
          onTempFileCreated: (tempPath) => {
            trackedTempPath = tempPath;
            this.coordinator.jobItemsRepo.setTempPath(itemId, tempPath);
          },
          onProgress: (evt) => {
            if (this.isTaskCancelled(itemId, controller)) return;
            this.emitState({
              batchId,
              itemId,
              inputPath: task.item.sourcePath,
              mediaType: 'image',
              status: 'processing',
              progress: evt.progress,
            });
          },
        }
      );

      // Strict late-result guard before saving or recording
      if (optResult.status === 'cancelled' || this.isTaskCancelled(itemId, controller)) {
        safeCleanupTrackedTempPath(optResult.tempPath ?? trackedTempPath);
        this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء معالجة الصورة.');
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'image',
          status: 'cancelled',
          progress: 0,
        });
        return;
      }

      if (optResult.status === 'failed') {
        safeCleanupTrackedTempPath(trackedTempPath);
        this.coordinator.jobItemsRepo.setTempPath(itemId, null);
        this.coordinator.recordItemFailure(batchId, itemId, optResult.errorMessage);
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'image',
          status: 'failed',
          progress: 100,
          errorMessage: optResult.errorMessage,
        });
        return;
      }

      if (optResult.status === 'skipped') {
        safeCleanupTrackedTempPath(trackedTempPath);
        this.coordinator.jobItemsRepo.setTempPath(itemId, null);
        this.coordinator.recordItemSkipped(batchId, itemId, optResult.skipReason);
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'image',
          status: 'skipped',
          progress: 100,
          originalBytes: optResult.originalBytes,
          outputBytes: optResult.outputBytes,
          originalFormat: optResult.inputFormat,
          outputFormat: optResult.outputFormat,
          skipReason: optResult.skipReason,
        });
        return;
      }

      // Final check right before atomic destination write
      if (this.isTaskCancelled(itemId, controller)) {
        safeCleanupTrackedTempPath(optResult.tempPath);
        this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء معالجة الصورة.');
        return;
      }

      const destinationPath = resolveSafeDestinationPath(
        task.item.sourcePath,
        config.outputDirectory,
        optResult.outputFormat,
        {
          namingSuffix: config.namingSuffix ?? '_optimized',
          subfolderPath: task.subfolderPath,
        }
      );

      const saveRes = await saveOptimizedFileAtomic(optResult.tempPath, destinationPath);
      safeCleanupTrackedTempPath(optResult.tempPath);
      this.coordinator.jobItemsRepo.setTempPath(itemId, null);

      if (!saveRes.ok) {
        const err = `تعذر حفظ الملف النهائي ذرياً: ${saveRes.error ?? 'Unknown error'}`;
        this.coordinator.recordItemFailure(batchId, itemId, err);
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'image',
          status: 'failed',
          progress: 100,
          errorMessage: err,
        });
        return;
      }

      // Guard inside SQLite transaction too (rejects if already cancelled)
      if (this.isTaskCancelled(itemId, controller)) {
        return;
      }

      this.coordinator.recordItemSuccess(batchId, itemId, {
        outputPath: destinationPath,
        outputSize: optResult.outputBytes,
        outputFormat: optResult.outputFormat,
        outputWidth: optResult.width,
        outputHeight: optResult.height,
      });

      this.emitState({
        batchId,
        itemId,
        inputPath: task.item.sourcePath,
        mediaType: 'image',
        status: 'done',
        progress: 100,
        outputPath: destinationPath,
        originalBytes: optResult.originalBytes,
        outputBytes: optResult.outputBytes,
        savedBytes: optResult.savedBytes,
        savingPercent: optResult.savingPercent,
        originalFormat: optResult.inputFormat,
        outputFormat: optResult.outputFormat,
        width: optResult.width,
        height: optResult.height,
      });
    } catch (err) {
      safeCleanupTrackedTempPath(trackedTempPath);
      this.coordinator.jobItemsRepo.setTempPath(itemId, null);
      if (!this.isTaskCancelled(itemId, controller)) {
        const msg = err instanceof Error ? err.message : String(err);
        try {
          this.coordinator.recordItemFailure(batchId, itemId, msg);
        } catch {
          // Ignore if already terminal
        }
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'image',
          status: 'failed',
          progress: 100,
          errorMessage: msg,
        });
      }
    }
  }

  private async executeVideoTask(
    batchId: string,
    config: Omit<StartQueueBatchInput, 'items'>,
    task: InternalQueuedTask,
    controller: AbortController
  ): Promise<void> {
    const itemId = task.item.id;
    let trackedTempPath: string | null = null;

    try {
      const vidFormat =
        config.targetFormat === 'mp4' || config.targetFormat === 'webm'
          ? config.targetFormat
          : 'auto';

      const vidResult = await this.deps.runVideoOptimize({
        inputPath: task.item.sourcePath,
        targetFormat: vidFormat,
        mode: config.mode,
        maxWidth: task.customSettings?.maxWidth,
        maxHeight: task.customSettings?.maxHeight,
        signal: controller.signal,
        onTempFileCreated: (tempPath) => {
          trackedTempPath = tempPath;
          this.coordinator.jobItemsRepo.setTempPath(itemId, tempPath);
        },
        onProgress: (progressPercent) => {
          if (this.isTaskCancelled(itemId, controller)) return;
          this.emitState({
            batchId,
            itemId,
            inputPath: task.item.sourcePath,
            mediaType: 'video',
            status: 'processing',
            progress: progressPercent,
          });
        },
      });

      if (vidResult.status === 'cancelled' || this.isTaskCancelled(itemId, controller)) {
        safeCleanupTrackedTempPath(vidResult.tempPath ?? trackedTempPath);
        this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء معالجة الفيديو.');
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'video',
          status: 'cancelled',
          progress: 0,
        });
        return;
      }

      if (vidResult.status === 'failed') {
        safeCleanupTrackedTempPath(trackedTempPath);
        this.coordinator.jobItemsRepo.setTempPath(itemId, null);
        const msg = vidResult.errorMessage ?? 'فشلت معالجة الفيديو.';
        this.coordinator.recordItemFailure(batchId, itemId, msg);
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'video',
          status: 'failed',
          progress: 100,
          errorMessage: msg,
        });
        return;
      }

      if (vidResult.status === 'skipped') {
        safeCleanupTrackedTempPath(trackedTempPath);
        this.coordinator.jobItemsRepo.setTempPath(itemId, null);
        this.coordinator.recordItemSkipped(
          batchId,
          itemId,
          vidResult.errorMessage ?? 'الفيديو مضغوط بأقصى كفاءة بالفعل.'
        );
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'video',
          status: 'skipped',
          progress: 100,
          originalBytes: vidResult.originalBytes,
          outputBytes: vidResult.originalBytes,
        });
        return;
      }

      if (!vidResult.tempPath || this.isTaskCancelled(itemId, controller)) {
        safeCleanupTrackedTempPath(vidResult.tempPath ?? trackedTempPath);
        this.coordinator.recordItemCancelled(batchId, itemId, 'تم إلغاء معالجة الفيديو.');
        return;
      }

      const ext = path.extname(vidResult.tempPath).replace('.', '').toLowerCase() || 'mp4';
      const destinationPath = resolveSafeDestinationPath(
        task.item.sourcePath,
        config.outputDirectory,
        ext,
        {
          namingSuffix: config.namingSuffix ?? '_optimized',
          subfolderPath: task.subfolderPath,
        }
      );

      const saveRes = await saveOptimizedFileAtomic(vidResult.tempPath, destinationPath);
      safeCleanupTrackedTempPath(vidResult.tempPath);
      this.coordinator.jobItemsRepo.setTempPath(itemId, null);

      if (!saveRes.ok) {
        const err = `تعذر حفظ الفيديو ذرياً: ${saveRes.error ?? 'Unknown error'}`;
        this.coordinator.recordItemFailure(batchId, itemId, err);
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'video',
          status: 'failed',
          progress: 100,
          errorMessage: err,
        });
        return;
      }

      if (this.isTaskCancelled(itemId, controller)) {
        return;
      }

      this.coordinator.recordItemSuccess(batchId, itemId, {
        outputPath: destinationPath,
        outputSize: vidResult.outputBytes,
        outputFormat: ext,
      });

      this.emitState({
        batchId,
        itemId,
        inputPath: task.item.sourcePath,
        mediaType: 'video',
        status: 'done',
        progress: 100,
        outputPath: destinationPath,
        originalBytes: vidResult.originalBytes,
        outputBytes: vidResult.outputBytes,
        savedBytes: vidResult.savedBytes,
        savingPercent: vidResult.savingPercent,
        outputFormat: ext,
      });
    } catch (err) {
      safeCleanupTrackedTempPath(trackedTempPath);
      this.coordinator.jobItemsRepo.setTempPath(itemId, null);
      if (!this.isTaskCancelled(itemId, controller)) {
        const msg = err instanceof Error ? err.message : String(err);
        try {
          this.coordinator.recordItemFailure(batchId, itemId, msg);
        } catch {
          // Ignore
        }
        this.emitState({
          batchId,
          itemId,
          inputPath: task.item.sourcePath,
          mediaType: 'video',
          status: 'failed',
          progress: 100,
          errorMessage: msg,
        });
      }
    }
  }

  private checkBatchCompletion(): void {
    if (this.runState === 'idle' || !this.currentBatchId) {
      return;
    }

    if (this.activeSlots.size > 0) {
      return;
    }

    if (this.runState === 'paused' && this.pendingQueue.length > 0) {
      return;
    }

    if (this.runState === 'running' && this.pendingQueue.length > 0) {
      return;
    }

    const finishedBatchId = this.currentBatchId;
    const latestBatch = this.coordinator.batchesRepo.getBatchById(finishedBatchId);
    let finalBatch = latestBatch;

    if (latestBatch && (latestBatch.status === 'pending' || latestBatch.status === 'processing')) {
      const items = this.coordinator.jobItemsRepo.listJobItems(finishedBatchId);
      const hasCancelled = items.some((i) => i.status === 'cancelled');
      const hasFailed = items.some((i) => i.status === 'failed');
      const nextStatus =
        this.runState === 'cancelling' || hasCancelled
          ? 'cancelled'
          : hasFailed
            ? 'partial'
            : 'completed';
      finalBatch = this.coordinator.batchesRepo.updateBatchStatus(finishedBatchId, {
        status: nextStatus,
        completedAt: Date.now(),
      });
    }

    this.runState = 'idle';
    this.backpressureActive = false;
    this.currentBatchConfig = null;
    this.currentBatchId = null;

    this.emitState();

    if (finalBatch) {
      const waiters = this.completionWaiters.splice(0, this.completionWaiters.length);
      for (const resolve of waiters) {
        resolve(finalBatch);
      }
    }
  }

  public async shutdown(): Promise<void> {
    if (this.isRunning()) {
      this.cancelBatch();
    }
    const workers = this.idleImageWorkers.splice(0, this.idleImageWorkers.length);
    for (const worker of workers) {
      await worker.shutdown();
    }
    for (const slot of this.activeSlots.values()) {
      if (slot.workerClient) {
        await slot.workerClient.shutdown();
      }
    }
  }
}
