import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { runMigrations } from '../electron/database/migrationRunner.js';
import { DatabaseLifecycleManager } from '../electron/database/lifecycle.js';
import { BatchTransactionCoordinator } from '../electron/database/repositories/BatchTransactionCoordinator.js';
import {
  registerQueueIpcHandlers,
  shutdownSharedQueueManager,
  unregisterQueueIpcHandlers,
} from '../electron/ipc/queueHandlers.js';
import { MediaWorkerClient } from '../electron/services/mediaWorkerClient.js';
import {
  IMAGE_BACKPRESSURE_MIN_FREE_BYTES,
  QueueManager,
  safeCleanupTrackedTempPath,
} from '../electron/services/queueManager.js';
import { getTempDirectory } from '../electron/services/storageManager.js';
import { IPC_CHANNELS, type IpcResult } from '../shared/contracts.js';
import { BatchQueueCoordinator } from '../src/services/batchQueueCoordinator.js';

function createMigratedTestDb(): { db: Database.Database; dbPath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_db_'));
  const dbPath = path.join(dir, 'test.db');
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db, path.resolve(process.cwd(), 'electron', 'database', 'migrations'));
  return {
    db,
    dbPath,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

async function createSamplePng(filePath: string, width = 700, height = 500): Promise<void> {
  const channels = 4;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 5 + y) % 256;
      raw[idx + 1] = (y * 3 + (x >> 1)) % 256;
      raw[idx + 2] = ((x ^ y) * 7) % 256;
      raw[idx + 3] = 255;
    }
  }
  await sharp(raw, { raw: { width, height, channels } })
    .png({ compressionLevel: 1 })
    .toFile(filePath);
}

test('A-04-01: Concurrency budget & memory backpressure cap concurrent image workers while keeping video <= 1', async () => {
  const { db, cleanup } = createMigratedTestDb();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_bp_'));
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const img1 = path.join(workDir, 'img1.png');
    const img2 = path.join(workDir, 'img2.png');
    const img3 = path.join(workDir, 'img3.png');
    await Promise.all([createSamplePng(img1), createSamplePng(img2), createSamplePng(img3)]);

    let observedBackpressure = false;
    let peakActiveImages = 0;

    // Low memory triggers backpressure after 1st job starts so only 1 image runs at a time
    let currentFreeMem = IMAGE_BACKPRESSURE_MIN_FREE_BYTES - 1024 * 1024;
    const manager = new QueueManager(db, {
      getCpuCount: () => 8,
      getSettingsWorkersCount: () => 4,
      getFreeMemBytes: () => currentFreeMem,
      createImageWorkerClient: () => new MediaWorkerClient(),
      onStateChange: (snapshot) => {
        if (snapshot.backpressureActive) observedBackpressure = true;
        if (snapshot.activeImageCount > peakActiveImages) {
          peakActiveImages = snapshot.activeImageCount;
        }
      },
    });

    const limits = manager.getConcurrencyLimits();
    assert.equal(limits.maxImageWorkers, 4);
    assert.equal(limits.maxVideoWorkers, 1);

    const { batch, completionPromise } = manager.startBatch({
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'webp',
      quality: 80,
      items: [
        { inputPath: img1, mediaType: 'image' },
        { inputPath: img2, mediaType: 'image' },
        { inputPath: img3, mediaType: 'image' },
      ],
    });

    const finished = await completionPromise;
    assert.equal(finished.id, batch.id);
    assert.equal(finished.status, 'completed');
    assert.equal(finished.completedItems, 3);
    assert.equal(observedBackpressure, true, 'Backpressure flag must activate on low freeMem');
    assert.equal(peakActiveImages, 1, 'Low memory backpressure must cap concurrent images to 1');

    await manager.shutdown();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    cleanup();
  }
});

test('A-04-02: Mixed parallel batch runs multiple Sharp image workers concurrently alongside max 1 video worker', async () => {
  const { db, cleanup } = createMigratedTestDb();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_parallel_'));
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const img1 = path.join(workDir, 'p1.png');
    const img2 = path.join(workDir, 'p2.png');
    const img3 = path.join(workDir, 'p3.png');
    const vid1 = path.join(workDir, 'clip1.mp4');
    const vid2 = path.join(workDir, 'clip2.mp4');
    await Promise.all([
      createSamplePng(img1, 900, 700),
      createSamplePng(img2, 900, 700),
      createSamplePng(img3, 900, 700),
    ]);
    fs.writeFileSync(vid1, Buffer.alloc(16_384, 0x11));
    fs.writeFileSync(vid2, Buffer.alloc(16_384, 0x22));

    let peakActiveImages = 0;
    let peakActiveVideos = 0;

    const manager = new QueueManager(db, {
      getCpuCount: () => 8,
      getSettingsWorkersCount: () => 4,
      getFreeMemBytes: () => 8 * 1024 * 1024 * 1024, // 8 GB free
      runVideoOptimize: async (opts) => {
        const tmpOut = path.join(getTempDirectory(), `ms_a04_mock_vid_${Date.now()}_${Math.random()}.mp4`);
        fs.writeFileSync(tmpOut, Buffer.alloc(4_096, 0x05));
        opts.onTempFileCreated?.(tmpOut);
        opts.onProgress?.(50);
        await new Promise((r) => setTimeout(r, 90));
        return {
          ok: true,
          status: 'done',
          inputPath: opts.inputPath,
          originalBytes: 16_384,
          outputBytes: 4_096,
          savedBytes: 12_288,
          savingPercent: 75,
          tempPath: tmpOut,
          codecUsed: 'libx264',
        };
      },
      onStateChange: (snapshot) => {
        if (snapshot.activeImageCount > peakActiveImages) {
          peakActiveImages = snapshot.activeImageCount;
        }
        if (snapshot.activeVideoCount > peakActiveVideos) {
          peakActiveVideos = snapshot.activeVideoCount;
        }
      },
    });

    const { completionPromise } = manager.startBatch({
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'auto',
      quality: 80,
      items: [
        { inputPath: vid1, mediaType: 'video' },
        { inputPath: img1, mediaType: 'image' },
        { inputPath: img2, mediaType: 'image' },
        { inputPath: img3, mediaType: 'image' },
        { inputPath: vid2, mediaType: 'video' },
      ],
    });

    const finished = await completionPromise;
    assert.equal(finished.status, 'completed');
    assert.equal(finished.totalItems, 5);
    assert.equal(finished.completedItems, 5);
    assert.equal(peakActiveVideos, 1, 'videoConcurrency must stay strictly <= 1');
    assert.ok(peakActiveImages >= 2, `Expected >=2 concurrent image workers, got ${peakActiveImages}`);

    await manager.shutdown();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    cleanup();
  }
});

test('A-04-03: Pause/Resume, single cancelItem, and late-result protection prevent cancelled items from turning done', async () => {
  const { db, cleanup } = createMigratedTestDb();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_ctrl_'));
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const img1 = path.join(workDir, 'keep.png');
    const img2 = path.join(workDir, 'cancel_me.png');
    const vid1 = path.join(workDir, 'slow_vid.mp4');
    await Promise.all([createSamplePng(img1), createSamplePng(img2)]);
    fs.writeFileSync(vid1, Buffer.alloc(10_000, 0x33));

    // Pre-existing sentinel at destination of cancelled item
    const cancelSentinel = path.join(outDir, 'slow_vid.mp4');
    fs.writeFileSync(cancelSentinel, 'DO_NOT_OVERWRITE', 'utf-8');

    const coordinator = new BatchTransactionCoordinator(db);
    let resolveSlowVideo!: () => void;

    const manager = new QueueManager(db, {
      getCpuCount: () => 4,
      getSettingsWorkersCount: () => 1,
      getFreeMemBytes: () => 8 * 1024 * 1024 * 1024,
      runVideoOptimize: async (opts) => {
        const tmpOut = path.join(getTempDirectory(), `ms_a04_slow_${Date.now()}.mp4`);
        fs.writeFileSync(tmpOut, Buffer.alloc(2_000, 0x09));
        opts.onTempFileCreated?.(tmpOut);

        await new Promise<void>((resolve) => {
          resolveSlowVideo = resolve;
          opts.signal?.addEventListener('abort', () => resolve(), { once: true });
        });

        // Simulate a naughty/late result trying to claim done even though aborted!
        return {
          ok: true,
          status: 'done',
          inputPath: opts.inputPath,
          originalBytes: 10_000,
          outputBytes: 2_000,
          savedBytes: 8_000,
          savingPercent: 80,
          tempPath: tmpOut,
          codecUsed: 'libx264',
        };
      },
    });

    const { batch, items, completionPromise } = manager.startBatch({
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'webp',
      quality: 80,
      items: [
        { inputPath: vid1, mediaType: 'video' },
        { inputPath: img2, mediaType: 'image' },
        { inputPath: img1, mediaType: 'image' },
      ],
    });

    assert.equal(manager.pauseBatch(), true);

    // Wait a tick for slow_vid to start
    await new Promise((r) => setTimeout(r, 40));

    // Cancel active video item AND pending image item
    assert.equal(manager.cancelItem(batch.id, items[0].id), true);
    assert.equal(manager.cancelItem(batch.id, items[1].id), true);
    resolveSlowVideo?.();

    // Resume to run remaining img1
    assert.equal(manager.resumeBatch(), true);

    const finalBatch = await completionPromise;
    assert.equal(finalBatch.status, 'cancelled');

    const dbItems = coordinator.jobItemsRepo.listJobItems(batch.id);
    const vidDb = dbItems.find((i) => i.id === items[0].id)!;
    const img2Db = dbItems.find((i) => i.id === items[1].id)!;
    const img1Db = dbItems.find((i) => i.id === items[2].id)!;

    assert.equal(vidDb.status, 'cancelled', 'Late done result must NEVER overwrite cancelled');
    assert.equal(vidDb.tempPath, null);
    assert.equal(img2Db.status, 'cancelled');
    assert.equal(img1Db.status, 'done');
    assert.equal(fs.readFileSync(cancelSentinel, 'utf-8'), 'DO_NOT_OVERWRITE');

    await manager.shutdown();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    cleanup();
  }
});

test('A-04-04: SQLite Startup Recovery cleans tracked temp safely, resumes SAME batchId, and NEVER reprocesses done/skipped items', async () => {
  const { db, cleanup } = createMigratedTestDb();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_recover_'));
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  try {
    const doneSrc = path.join(workDir, 'already_done.png');
    const skippedSrc = path.join(workDir, 'already_skipped.png');
    const interruptedSrc = path.join(workDir, 'was_processing.png');
    const pendingSrc = path.join(workDir, 'still_pending.png');
    await Promise.all([
      createSamplePng(doneSrc),
      createSamplePng(skippedSrc),
      createSamplePng(interruptedSrc),
      createSamplePng(pendingSrc),
    ]);

    // Real tracked temp inside dedicated temp directory (must be deleted on recovery)
    const trackedTemp = path.join(getTempDirectory(), `ms_a04_stale_${Date.now()}.webp`);
    fs.writeFileSync(trackedTemp, 'stale-temp-bytes');

    // Unrelated prefix file in dedicated temp directory NOT tracked in SQLite (must NEVER be deleted!)
    const unrelatedPrefixTemp = path.join(getTempDirectory(), `ms_opt_unrelated_${Date.now()}.webp`);
    fs.writeFileSync(unrelatedPrefixTemp, 'keep-me');

    // Path containment guard check: outside getTempDirectory() must NEVER be deleted!
    const outsideFile = path.join(workDir, 'important_user_file.webp');
    fs.writeFileSync(outsideFile, 'user-data');
    assert.equal(safeCleanupTrackedTempPath(outsideFile), false);
    assert.equal(fs.existsSync(outsideFile), true);

    const coordinator = new BatchTransactionCoordinator(db);
    const interruptedBatch = coordinator.batchesRepo.createBatch({
      id: 'batch-recover-1',
      name: 'Interrupted Batch',
      sourceType: 'files',
      outputDirectory: outDir,
      mode: 'smart_auto',
      targetFormat: 'webp',
      totalItems: 4,
      totalOriginalBytes: 4000,
    });
    coordinator.batchesRepo.updateBatchStatus(interruptedBatch.id, { status: 'processing', completedAt: null });

    const i1 = coordinator.jobItemsRepo.createJobItem({
      id: 'item-done',
      batchId: interruptedBatch.id,
      sourcePath: doneSrc,
      fileName: 'already_done.png',
      originalSize: 1000,
      originalFormat: 'png',
      status: 'pending',
    });
    coordinator.recordItemSuccess(interruptedBatch.id, i1.id, {
      outputPath: path.join(outDir, 'already_done.webp'),
      outputSize: 500,
      outputFormat: 'webp',
    });

    const i2 = coordinator.jobItemsRepo.createJobItem({
      id: 'item-skip',
      batchId: interruptedBatch.id,
      sourcePath: skippedSrc,
      fileName: 'already_skipped.png',
      originalSize: 1000,
      originalFormat: 'png',
      status: 'pending',
    });
    coordinator.recordItemSkipped(interruptedBatch.id, i2.id, 'Already compressed');

    const i3 = coordinator.jobItemsRepo.createJobItem({
      id: 'item-proc',
      batchId: interruptedBatch.id,
      sourcePath: interruptedSrc,
      fileName: 'was_processing.png',
      originalSize: 1000,
      originalFormat: 'png',
      tempPath: trackedTemp,
      status: 'processing',
    });

    const i4 = coordinator.jobItemsRepo.createJobItem({
      id: 'item-pend',
      batchId: interruptedBatch.id,
      sourcePath: pendingSrc,
      fileName: 'still_pending.png',
      originalSize: 1000,
      originalFormat: 'png',
      status: 'pending',
    });

    // Startup Recovery Check
    const processedPaths: string[] = [];
    const manager = new QueueManager(db, {
      getFreeMemBytes: () => 8 * 1024 * 1024 * 1024,
      onStateChange: (snap) => {
        if (snap.lastItemUpdate?.status === 'processing') {
          processedPaths.push(snap.lastItemUpdate.inputPath);
        }
      },
    });

    const recovered = manager.recoverInterruptedSessions();
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].id, interruptedBatch.id);

    // Tracked stale temp inside os.tmpdir() was deleted; unrelated prefix file untouched!
    assert.equal(fs.existsSync(trackedTemp), false);
    assert.equal(fs.existsSync(unrelatedPrefixTemp), true);
    fs.unlinkSync(unrelatedPrefixTemp);

    const resetI3 = coordinator.jobItemsRepo.getJobItemById(i3.id)!;
    assert.equal(resetI3.status, 'pending');
    assert.equal(resetI3.tempPath, null);

    // Resume SAME batchId
    const resumed = manager.resumeInterruptedBatch(interruptedBatch.id, { quality: 80 });
    assert.equal(resumed.batch.id, interruptedBatch.id);
    assert.equal(resumed.resumedItemCount, 2);

    const finalBatch = await resumed.completionPromise;
    assert.equal(finalBatch.id, interruptedBatch.id);
    assert.equal(finalBatch.status, 'completed');
    assert.equal(finalBatch.completedItems, 3);
    assert.equal(finalBatch.skippedItems, 1);

    // Verify no duplicate batch was created and done/skipped were never reprocessed
    assert.equal(coordinator.batchesRepo.listBatches().length, 1);
    assert.equal(processedPaths.includes(doneSrc), false, 'done item must NEVER be reprocessed');
    assert.equal(processedPaths.includes(skippedSrc), false, 'skipped item must NEVER be reprocessed');
    assert.equal(fs.existsSync(path.join(outDir, 'was_processing.webp')), true);
    assert.equal(fs.existsSync(path.join(outDir, 'still_pending.webp')), true);
    assert.equal(manager.recoverInterruptedSessions().length, 0);

    await manager.shutdown();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    cleanup();
  }
});

test('A-04-05: Dismiss interrupted batch permanently closes it and prevents recovery banner from reappearing', async () => {
  const { db, cleanup } = createMigratedTestDb();
  const coordinator = new BatchTransactionCoordinator(db);

  try {
    const b = coordinator.batchesRepo.createBatch({
      id: 'batch-dismiss-1',
      name: 'Dismiss Batch',
      sourceType: 'files',
      outputDirectory: os.tmpdir(),
      mode: 'smart_auto',
      targetFormat: 'webp',
      totalItems: 2,
      totalOriginalBytes: 2000,
    });
    coordinator.batchesRepo.updateBatchStatus(b.id, { status: 'processing', completedAt: null });

    const staleTemp = path.join(getTempDirectory(), `ms_a04_dismiss_${Date.now()}.webp`);
    fs.writeFileSync(staleTemp, 'stale');

    coordinator.jobItemsRepo.createJobItem({
      id: 'dismiss-item-1',
      batchId: b.id,
      sourcePath: path.join(os.tmpdir(), 'a.png'),
      fileName: 'a.png',
      originalSize: 1000,
      originalFormat: 'png',
      tempPath: staleTemp,
      status: 'processing',
    });
    coordinator.jobItemsRepo.createJobItem({
      id: 'dismiss-item-2',
      batchId: b.id,
      sourcePath: path.join(os.tmpdir(), 'b.png'),
      fileName: 'b.png',
      originalSize: 1000,
      originalFormat: 'png',
      status: 'pending',
    });

    const manager = new QueueManager(db);
    assert.equal(manager.recoverInterruptedSessions().length, 1);

    const dismissed = manager.dismissInterruptedBatch(b.id);
    assert.equal(dismissed.status, 'cancelled');
    assert.ok(dismissed.completedAt && dismissed.completedAt > 0);
    assert.equal(fs.existsSync(staleTemp), false);

    // Must never reappear!
    assert.equal(manager.recoverInterruptedSessions().length, 0);
    await manager.shutdown();
  } finally {
    cleanup();
  }
});

test('A-04-06: Queue IPC handlers enforce security and Web Preview simulation remains separated', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a04_ipc_'));
  const lifecycle = new DatabaseLifecycleManager({ userDataPath: userDataDir });
  await lifecycle.initialize();

  const handlers = new Map<string, (e: any, ...args: any[]) => any>();
  const fakeIpc = {
    handle(channel: string, listener: (e: any, ...args: any[]) => any) {
      handlers.set(channel, listener);
    },
    removeHandler(channel: string) {
      handlers.delete(channel);
    },
  };

  registerQueueIpcHandlers(
    {
      loadMode: 'dev',
      devServerUrl: 'http://127.0.0.1:5173',
      prodHtmlPath: path.join(process.cwd(), 'dist', 'index.html'),
    },
    lifecycle,
    fakeIpc
  );

  try {
    const startHandler = handlers.get(IPC_CHANNELS.QUEUE_START)!;
    assert.ok(startHandler);

    // Untrusted origin rejected
    const untrustedRes = (await startHandler(
      { sender: { getURL: () => 'https://evil.example/' } },
      {
        outputDirectory: os.tmpdir(),
        mode: 'smart_auto',
        targetFormat: 'webp',
        items: [{ inputPath: 'C:\\a.png', mediaType: 'image' }],
      }
    )) as IpcResult<unknown>;
    assert.equal(untrustedRes.ok, false);
    if (!untrustedRes.ok) {
      assert.equal(untrustedRes.error.code, 'UNTRUSTED_SENDER');
    }

    // Traversal subfolderPath rejected
    const traversalRes = (await startHandler(
      { sender: { getURL: () => 'http://127.0.0.1:5173/' }, senderFrame: { url: 'http://127.0.0.1:5173/' } },
      {
        outputDirectory: os.tmpdir(),
        mode: 'smart_auto',
        targetFormat: 'webp',
        items: [{ inputPath: 'C:\\a.png', mediaType: 'image', subfolderPath: '../../outside' }],
      }
    )) as IpcResult<unknown>;
    assert.equal(traversalRes.ok, false);

    // Web Preview separation
    let simulated = false;
    let desktopExecuted = false;
    const webCoordinator = new BatchQueueCoordinator({
      isDesktop: () => false,
      executeRealBatch: async () => {
        desktopExecuted = true;
        throw new Error('Must not execute desktop in Web Preview');
      },
      runSimulation: () => {
        simulated = true;
      },
    });
    const outcome = await webCoordinator.start(
      [{ id: '1', status: 'pending' } as any],
      { mode: 'smart_auto', targetFormat: 'webp', metadataPolicy: 'strip_gps_keep_icc', outputDirectory: 'C:\\Out' }
    );
    assert.equal(outcome.started, true);
    if (outcome.started) assert.equal(outcome.mode, 'simulation');
    assert.equal(simulated, true);
    assert.equal(desktopExecuted, false);
  } finally {
    unregisterQueueIpcHandlers(true);
    await shutdownSharedQueueManager();
    await lifecycle.shutdown();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
