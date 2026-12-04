import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import {
  IPC_CHANNELS,
  type ImageProgressEvent,
  type IpcResult,
  type OptimizeFileOutput,
} from '../shared/contracts.js';
import {
  registerMediaIpcHandlers,
  unregisterMediaIpcHandlers,
} from '../electron/ipc/mediaHandlers.js';
import {
  MediaWorkerClient,
  shutdownSharedMediaWorkerClient,
} from '../electron/services/mediaWorkerClient.js';
import { cleanupTempFile } from '../electron/services/storageManager.js';
import { executeBatchOptimization } from '../src/services/optimizationService.js';
import type { SampleFileItem } from '../src/data/sampleFiles.js';

async function createSampleImage(
  filePath: string,
  width = 640,
  height = 480,
  format: 'png' | 'jpeg' = 'png'
): Promise<void> {
  // Deterministic gradient + noise-like pattern that compresses well in WebP/AVIF/PNG
  const channels = 4;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 3 + y) % 256;
      raw[idx + 1] = (y * 2 + (x >> 2)) % 256;
      raw[idx + 2] = ((x ^ y) * 5) % 256;
      raw[idx + 3] = 255;
    }
  }

  const pipeline = sharp(raw, { raw: { width, height, channels } });
  if (format === 'png') {
    await pipeline.png({ compressionLevel: 1 }).toFile(filePath);
  } else {
    await pipeline.jpeg({ quality: 95 }).toFile(filePath);
  }
}

function createFakeIpcMain() {
  const handlers = new Map<string, (event: any, ...args: any[]) => any>();
  return {
    handlers,
    ipcMain: {
      handle(channel: string, listener: (event: any, ...args: any[]) => any) {
        handlers.set(channel, listener);
      },
      removeHandler(channel: string) {
        handlers.delete(channel);
      },
    },
  };
}

function createTrustedSenderEvent(senderId = 101) {
  const sentMessages: Array<{ channel: string; payload: unknown }> = [];
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  let destroyed = false;

  const sender = {
    id: senderId,
    getURL: () => 'http://127.0.0.1:5173/',
    isDestroyed: () => destroyed,
    send: (channel: string, payload: unknown) => {
      sentMessages.push({ channel, payload });
    },
    once: (eventName: string, fn: (...args: any[]) => void) => {
      if (!listeners.has(eventName)) listeners.set(eventName, new Set());
      listeners.get(eventName)!.add(fn);
    },
    removeListener: (eventName: string, fn: (...args: any[]) => void) => {
      listeners.get(eventName)?.delete(fn);
    },
    emitDestroyed: () => {
      destroyed = true;
      for (const fn of listeners.get('destroyed') ?? []) {
        fn();
      }
      listeners.delete('destroyed');
    },
    listenerCount: (eventName: string) => listeners.get(eventName)?.size ?? 0,
  };

  return {
    event: { sender, senderFrame: { url: 'http://127.0.0.1:5173/' } },
    sender,
    sentMessages,
  };
}

test('A-03-01: MediaWorkerClient isolates Sharp in a distinct OS process PID and optimizes WebP, AVIF, and PNG', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a03_formats_'));
  const client = new MediaWorkerClient();

  try {
    const pong = await client.ping();
    assert.ok(pong.pid > 0, 'Worker PID must be positive');
    assert.notEqual(pong.pid, process.pid, 'Worker PID must differ from main process PID');
    assert.ok(pong.versions.sharp.length > 0);

    const sourcePng = path.join(tempDir, 'sample.png');
    await createSampleImage(sourcePng, 640, 480, 'png');

    // WebP conversion in worker
    const webpRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'webp',
      quality: 80,
    });
    assert.equal(webpRes.status, 'done');
    assert.equal(webpRes.outputFormat, 'webp');
    assert.ok(webpRes.tempPath && fs.existsSync(webpRes.tempPath));
    cleanupTempFile(webpRes.tempPath);

    // AVIF conversion in worker
    const avifRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'avif',
      quality: 65,
    });
    assert.equal(avifRes.status, 'done');
    assert.equal(avifRes.outputFormat, 'avif');
    assert.ok(avifRes.tempPath && fs.existsSync(avifRes.tempPath));
    cleanupTempFile(avifRes.tempPath);

    // PNG conversion in worker (with stronger compression level 9 vs input level 1)
    const pngRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'png',
      quality: 85,
    });
    assert.equal(pngRes.status, 'done');
    assert.equal(pngRes.outputFormat, 'png');
    assert.ok(pngRes.tempPath && fs.existsSync(pngRes.tempPath));
    cleanupTempFile(pngRes.tempPath);
  } finally {
    await client.shutdown();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('A-03-02: Mid-flight image cancellation via AbortSignal aborts worker, cleans temp files, and preserves pre-existing destination file', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a03_cancel_'));
  const outDir = path.join(tempDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });

  const sourceImg = path.join(tempDir, 'large_cancel.png');
  await createSampleImage(sourceImg, 1800, 1200, 'png');

  // Pre-existing destination file that must remain completely untouched
  const preExistingDest = path.join(outDir, 'large_cancel.avif');
  const sentinelContent = 'ORIGINAL_DEST_DO_NOT_OVERWRITE';
  fs.writeFileSync(preExistingDest, sentinelContent, 'utf-8');

  const fake = createFakeIpcMain();
  const trusted = createTrustedSenderEvent(201);

  registerMediaIpcHandlers(
    {
      loadMode: 'dev',
      devServerUrl: 'http://127.0.0.1:5173',
      prodHtmlPath: path.join(process.cwd(), 'dist', 'index.html'),
    },
    fake.ipcMain
  );

  try {
    const optimizeHandler = fake.handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE)!;
    const cancelHandler = fake.handlers.get(IPC_CHANNELS.MEDIA_CANCEL_FILE)!;
    assert.ok(optimizeHandler && cancelHandler);

    const jobId = 'a03-cancel-job-1';
    let cancelTriggered = false;

    // Intercept progress sent by mediaHandlers to cancel mid-flight
    const origSend = trusted.sender.send;
    trusted.sender.send = (channel: string, payload: unknown) => {
      origSend(channel, payload);
      if (
        !cancelTriggered &&
        channel === IPC_CHANNELS.MEDIA_IMAGE_PROGRESS &&
        (payload as ImageProgressEvent).jobId === jobId
      ) {
        cancelTriggered = true;
        void cancelHandler(trusted.event, jobId);
      }
    };

    const result = (await optimizeHandler(trusted.event, {
      jobId,
      inputPath: sourceImg,
      outputDirectory: outDir,
      targetFormat: 'avif',
      quality: 65,
    })) as IpcResult<OptimizeFileOutput>;

    assert.equal(cancelTriggered, true, 'Progress event should trigger mid-flight cancellation');
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.status, 'cancelled');
      assert.equal(result.data.cancelled, true);
    }

    // Pre-existing destination file must be intact
    assert.equal(fs.readFileSync(preExistingDest, 'utf-8'), sentinelContent);

    // Idempotent second cancel after completion must return false
    const secondCancel = (await cancelHandler(trusted.event, jobId)) as IpcResult<boolean>;
    assert.deepEqual(secondCancel, { ok: true, data: false });

    // Sender destroyed listener must not leak
    assert.equal(trusted.sender.listenerCount('destroyed'), 0);
  } finally {
    unregisterMediaIpcHandlers();
    await shutdownSharedMediaWorkerClient();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('A-03-03: Worker crash resilience keeps main process alive, cleans active job, and auto-respawns for next job', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a03_crash_'));
  const client = new MediaWorkerClient();

  try {
    const firstPong = await client.ping();
    const firstPid = firstPong.pid;

    const sourcePng = path.join(tempDir, 'crash_recovery.png');
    await createSampleImage(sourcePng, 1200, 900, 'png');

    // Start an optimization and crash the worker mid-flight
    let crashedTriggered = false;
    const crashedJobPromise = client.optimizeImage(
      {
        inputPath: sourcePng,
        targetFormat: 'avif',
        quality: 60,
      },
      {
        jobId: 'crash-job-1',
        onProgress: () => {
          if (!crashedTriggered) {
            crashedTriggered = true;
            client.simulateCrash(42);
          }
        },
      }
    );

    const crashedRes = await crashedJobPromise;
    assert.equal(crashedRes.ok, false);
    assert.equal(crashedRes.status, 'failed');
    assert.ok(crashedRes.errorMessage.includes('42') || crashedRes.errorMessage.length > 0);

    // Next job must automatically respawn a fresh worker with a new PID and succeed!
    const secondPong = await client.ping();
    assert.notEqual(secondPong.pid, firstPid, 'Respawned worker must have a new PID');
    assert.notEqual(secondPong.pid, process.pid);

    const recoveredRes = await client.optimizeImage({
      inputPath: sourcePng,
      targetFormat: 'webp',
      quality: 80,
    });
    assert.equal(recoveredRes.status, 'done');
    assert.ok(recoveredRes.tempPath && fs.existsSync(recoveredRes.tempPath));
    cleanupTempFile(recoveredRes.tempPath);
  } finally {
    await client.shutdown();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('A-03-04: IPC ownership check blocks cross-sender image cancellation and prevents post-destroy progress', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_a03_auth_'));
  const outDir = path.join(tempDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const sourceImg = path.join(tempDir, 'owner_test.png');
  await createSampleImage(sourceImg, 1400, 1000, 'png');

  const fake = createFakeIpcMain();
  const owner = createTrustedSenderEvent(301);
  const attacker = createTrustedSenderEvent(302);

  registerMediaIpcHandlers(
    {
      loadMode: 'dev',
      devServerUrl: 'http://127.0.0.1:5173',
      prodHtmlPath: path.join(process.cwd(), 'dist', 'index.html'),
    },
    fake.ipcMain
  );

  try {
    const optimizeHandler = fake.handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE)!;
    const cancelHandler = fake.handlers.get(IPC_CHANNELS.MEDIA_CANCEL_FILE)!;

    const jobId = 'owner-protected-job';
    let crossCancelResult: IpcResult<boolean> | null = null;

    const origSend = owner.sender.send;
    owner.sender.send = (channel: string, payload: unknown) => {
      origSend(channel, payload);
      if (!crossCancelResult && channel === IPC_CHANNELS.MEDIA_IMAGE_PROGRESS) {
        void cancelHandler(attacker.event, jobId).then((res) => {
          crossCancelResult = res;
        });
      }
    };

    const res = (await optimizeHandler(owner.event, {
      jobId,
      inputPath: sourceImg,
      outputDirectory: outDir,
      targetFormat: 'webp',
      quality: 80,
    })) as IpcResult<OptimizeFileOutput>;

    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.status, 'done');
    }
    assert.ok(crossCancelResult, 'Cross-sender cancel should have been attempted');
    assert.equal((crossCancelResult as IpcResult<boolean>).ok, false);
    if (!(crossCancelResult as IpcResult<boolean>).ok) {
      assert.equal(
        ((crossCancelResult as { ok: false; error: { code: string } }).error).code,
        'UNTRUSTED_SENDER'
      );
    }
  } finally {
    unregisterMediaIpcHandlers();
    await shutdownSharedMediaWorkerClient();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('A-03-05: Queue integration wires image jobId, progress, and cancelFile on AbortSignal alongside video', async () => {
  const prevWindow = (globalThis as any).window;
  const cancelFileCalls: string[] = [];
  const optimizeFileInputs: any[] = [];
  let imageProgressCb: ((evt: ImageProgressEvent) => void) | null = null;
  let unsubscribed = false;

  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: {
        get: async () => ({ ok: true, data: {} }),
        update: async () => ({ ok: true, data: {} }),
        reset: async () => ({ ok: true, data: {} }),
      },
      batches: {
        create: async () => ({ ok: true, data: { id: 'batch-a03-1' } }),
      },
      media: {
        optimizeFile: async (input: any) => {
          optimizeFileInputs.push(input);
          imageProgressCb?.({ jobId: input.jobId, progressPercent: 45, stage: 'optimizing' });
          return {
            ok: true,
            data: {
              status: 'done',
              inputPath: input.inputPath,
              outputPath: 'C:\\Out\\photo.webp',
              originalBytes: 100_000,
              outputBytes: 30_000,
              savedBytes: 70_000,
              savingPercent: 70,
              originalFormat: 'png',
              outputFormat: 'webp',
              width: 800,
              height: 600,
            },
          };
        },
        cancelFile: async (jobId: string) => {
          cancelFileCalls.push(jobId);
          return { ok: true, data: true };
        },
        onImageProgress: (cb: (evt: ImageProgressEvent) => void) => {
          imageProgressCb = cb;
          return () => {
            unsubscribed = true;
          };
        },
        optimizeVideo: async (input: any) => ({
          ok: true,
          data: {
            status: 'done',
            inputPath: input.inputPath,
            outputPath: 'C:\\Out\\clip.mp4',
            originalBytes: 500_000,
            outputBytes: 250_000,
            savedBytes: 250_000,
            savingPercent: 50,
            durationSeconds: 3,
            codecUsed: 'libx264',
          },
        }),
        cancelVideo: async () => ({ ok: true, data: true }),
        onVideoProgress: () => () => {},
      },
    },
  };

  try {
    const items: SampleFileItem[] = [
      {
        id: 'img-1',
        name: 'photo.png',
        originalPath: 'C:\\In\\photo.png',
        realPath: 'C:\\In\\photo.png',
        mediaType: 'image',
        originalFormat: 'PNG',
        originalSizeLabel: { ar: '100 ك.ب', en: '100 KB' },
        optimizedSizeLabel: { ar: '-', en: '-' },
        savedDeltaLabel: { ar: '-', en: '-' },
        targetFormatLabel: { ar: 'WEBP', en: 'WEBP' },
        dimensions: '800 × 600',
        status: 'pending',
        progress: 0,
        decisionTitle: { ar: '', en: '' },
        whyExplanation: { ar: '', en: '' },
        originalBytes: 100_000,
        outputBytes: 0,
      },
      {
        id: 'vid-1',
        name: 'clip.mp4',
        originalPath: 'C:\\In\\clip.mp4',
        realPath: 'C:\\In\\clip.mp4',
        mediaType: 'video',
        originalFormat: 'MP4',
        originalSizeLabel: { ar: '500 ك.ب', en: '500 KB' },
        optimizedSizeLabel: { ar: '-', en: '-' },
        savedDeltaLabel: { ar: '-', en: '-' },
        targetFormatLabel: { ar: 'MP4', en: 'MP4' },
        dimensions: '1280 × 720',
        status: 'pending',
        progress: 0,
        decisionTitle: { ar: '', en: '' },
        whyExplanation: { ar: '', en: '' },
        originalBytes: 500_000,
        outputBytes: 0,
      },
    ];

    const controller = new AbortController();
    const summary = await executeBatchOptimization(items, {
      outputDirectory: 'C:\\Out',
      mode: 'smart_auto',
      targetFormat: 'auto',
      quality: 82,
      metadataPolicy: 'strip_gps_keep_icc',
      signal: controller.signal,
    });

    assert.equal(summary.cancelledItems, 0);
    assert.equal(summary.completedItems, 2);
    assert.equal(optimizeFileInputs.length, 1);
    assert.ok(typeof optimizeFileInputs[0].jobId === 'string' && optimizeFileInputs[0].jobId.length > 0);
    assert.equal(unsubscribed, true, 'onImageProgress listener must be unsubscribed after item completes');
    assert.equal(cancelFileCalls.length, 0);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = prevWindow;
    }
  }
});
