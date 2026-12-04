/**
 * MediaShrink Studio — A-02.4 Video IPC, Preload & Queue Integration Suite
 *
 * Covers:
 * - IPC contracts & whitelist validation.
 * - Preload `cancelVideo` & `onVideoProgress` subscription/unsubscribe lifecycle.
 * - Active job lifecycle, duplicate jobId rejection, cross-sender protection, and window-destroyed guard.
 * - Queue (`executeBatchOptimization`) live progress & cancellation integration.
 * - Real FFmpeg `media:optimizeVideo` + `media:cancelVideo` IPC runtime tests.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Module from 'node:module';
import {
  ALLOWED_INVOKE_CHANNELS,
  IPC_CHANNELS,
  type VideoProgressEvent,
} from '../shared/contracts.js';
import {
  registerMediaIpcHandlers,
  unregisterMediaIpcHandlers,
  type IpcMainLike,
} from '../electron/ipc/mediaHandlers.js';
import type { RendererTrustOptions } from '../electron/ipc/security.js';
import { detectFfmpeg } from '../electron/services/videoOptimizer.js';
import { resolveFfprobePath } from '../electron/services/videoEncoderCapabilities.js';
import { executeBatchOptimization } from '../src/services/optimizationService.js';

const devTrustOptions: RendererTrustOptions = {
  loadMode: 'dev',
  devServerUrl: 'http://localhost:3000',
  prodHtmlPath: path.resolve(process.cwd(), 'dist/index.html'),
};

function makeTrustedEvent(senderId = 1, sendFn?: (ch: string, data: any) => void, destroyed = false) {
  const mainFrameRef = { url: 'http://localhost:3000/' };
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  return {
    senderFrame: mainFrameRef,
    sender: {
      id: senderId,
      mainFrame: mainFrameRef,
      getURL: () => 'http://localhost:3000/',
      isDestroyed: () => destroyed,
      send: sendFn ?? (() => {}),
      once: (ev: string, fn: (...args: any[]) => void) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev)!.add(fn);
      },
      removeListener: (ev: string, fn: (...args: any[]) => void) => {
        listeners.get(ev)?.delete(fn);
      },
      emitDestroy: () => {
        for (const fn of listeners.get('destroyed') ?? []) fn();
      },
    },
  };
}

function makeTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `ms-a024-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function generateTestVideo(ffmpegBin: string, outFile: string, w: number, h: number, durationSec: number): void {
  const res = spawnSync(
    ffmpegBin,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `testsrc2=size=${w}x${h}:rate=24:duration=${durationSec}`,
      '-c:v',
      'libx264',
      '-crf',
      '10',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      outFile,
    ],
    { encoding: 'utf8', windowsHide: true }
  );
  if (res.status !== 0) {
    throw new Error(`Failed to generate test video: ${res.stderr}`);
  }
}

// ============================================================================
// 1. IPC Contracts & Active Job Lifecycle Tests
// ============================================================================

test('A-02.4 Contract: MEDIA_CANCEL_VIDEO is whitelisted for invoke and MEDIA_VIDEO_PROGRESS is event-only', () => {
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_CANCEL_VIDEO), true);
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS), false);
});

test('A-02.4 IPC Lifecycle: Rejects untrusted sender, invalid jobId, and unknown/finished cancel cleanly', async () => {
  const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
  const testIpc: IpcMainLike = {
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  };

  registerMediaIpcHandlers(devTrustOptions, testIpc);
  try {
    const cancelHandler = handlers.get(IPC_CHANNELS.MEDIA_CANCEL_VIDEO)!;
    const optVideoHandler = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO)!;
    assert.ok(cancelHandler);

    // 1. Untrusted sender rejected
    const untrusted = await cancelHandler(
      { senderFrame: { url: 'https://evil.example/' }, sender: { mainFrame: { url: 'http://localhost:3000/' }, getURL: () => 'https://evil.example/' } },
      'valid_job_1'
    );
    assert.equal(untrusted.ok, false);
    assert.equal(untrusted.error.code, 'UNTRUSTED_SENDER');

    // 2. Invalid jobId rejected
    const ev = makeTrustedEvent(1);
    for (const badId of ['', '   ', '../bad', 'job with spaces', 123, null]) {
      const badRes = await cancelHandler(ev, badId);
      assert.equal(badRes.ok, false);
      assert.equal(badRes.error.code, 'INVALID_PAYLOAD');
    }

    const badOpt = await optVideoHandler(ev, {
      jobId: '../traversal-id',
      inputPath: 'C:\\vid.mp4',
      outputDirectory: os.tmpdir(),
    });
    assert.equal(badOpt.ok, false);
    assert.equal(badOpt.error.code, 'INVALID_PAYLOAD');

    // 3. Unknown or finished jobId returns ok: true, data: false (idempotent)
    const unknownRes = await cancelHandler(ev, 'non_existent_job_99');
    assert.equal(unknownRes.ok, true);
    assert.equal(unknownRes.data, false);
  } finally {
    unregisterMediaIpcHandlers();
  }
});

test('A-02.4 Preload: onVideoProgress validates events, unsubscribes cleanly, and cancelVideo rejects empty jobId', async () => {
  const preloadPath = path.resolve(process.cwd(), 'dist-electron/electron/preload.js');
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  const invokeCalls: Array<{ channel: string; arg: unknown }> = [];
  let exposedApi: any = null;

  const mockElectron = {
    contextBridge: {
      exposeInMainWorld: (_key: string, api: unknown) => {
        exposedApi = api;
      },
    },
    ipcRenderer: {
      invoke: async (channel: string, arg: unknown) => {
        invokeCalls.push({ channel, arg });
        return { ok: true, data: true };
      },
      on: (channel: string, fn: (...args: any[]) => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(fn);
      },
      removeListener: (channel: string, fn: (...args: any[]) => void) => {
        listeners.get(channel)?.delete(fn);
      },
    },
    webUtils: { getPathForFile: () => '' },
  };

  const originalLoad = (Module as any)._load;
  (Module as any)._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request === 'electron') return mockElectron;
    return originalLoad.call(this, request, parent, isMain);
  };

  try {
    const cjsRequire = Module.createRequire(import.meta.url);
    delete cjsRequire.cache[preloadPath];
    cjsRequire(preloadPath);
  } finally {
    (Module as any)._load = originalLoad;
  }

  assert.ok(exposedApi?.media?.onVideoProgress);
  assert.ok(exposedApi?.media?.cancelVideo);

  // Empty jobId rejected in preload without IPC invoke
  const emptyCancel = await exposedApi.media.cancelVideo('   ');
  assert.equal(emptyCancel.ok, false);
  assert.equal(emptyCancel.error.code, 'INVALID_PAYLOAD');
  assert.equal(invokeCalls.length, 0);

  // Valid subscription + payload validation + unsubscribe
  const received: VideoProgressEvent[] = [];
  const unsub = exposedApi.media.onVideoProgress((ev: VideoProgressEvent) => received.push(ev));
  const registered = Array.from(listeners.get(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS) ?? []);
  assert.equal(registered.length, 1);

  // Malformed payloads ignored
  registered[0]({}, { jobId: '', progressPercent: 50 });
  registered[0]({}, { jobId: 'j1', progressPercent: 150 });
  registered[0]({}, null);
  assert.equal(received.length, 0);

  // Valid payload delivered
  registered[0]({}, { jobId: 'j1', progressPercent: 45 });
  assert.deepEqual(received, [{ jobId: 'j1', progressPercent: 45 }]);

  // Unsubscribe removes listener cleanly
  unsub();
  assert.equal(listeners.get(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS)?.size ?? 0, 0);
});

test('A-02.4 Security & Cleanup: Rejects cross-sender cancel, duplicate active jobId, and aborts on window destroy', async (t) => {
  const ffInfo = await detectFfmpeg();
  if (!ffInfo.available || !ffInfo.executablePath) {
    t.skip('FFmpeg binary not available');
    return;
  }

  const workDir = makeTempDir('sec-destroy');
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const src6s = path.join(workDir, 'src6s.mp4');
  generateTestVideo(ffInfo.executablePath, src6s, 1280, 720, 6);

  const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
  registerMediaIpcHandlers(devTrustOptions, {
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  });

  try {
    const optVideo = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO)!;
    const cancelVideo = handlers.get(IPC_CHANNELS.MEDIA_CANCEL_VIDEO)!;

    let destroyedFlag = false;
    const sentAfterDestroy: any[] = [];
    const mainFrameRef = { url: 'http://localhost:3000/' };
    const destroyListeners = new Set<() => void>();
    const ownerEvent = {
      senderFrame: mainFrameRef,
      sender: {
        id: 101,
        mainFrame: mainFrameRef,
        getURL: () => 'http://localhost:3000/',
        isDestroyed: () => destroyedFlag,
        send: (_ch: string, data: any) => {
          if (destroyedFlag) sentAfterDestroy.push(data);
        },
        once: (ev: string, fn: () => void) => {
          if (ev === 'destroyed') destroyListeners.add(fn);
        },
        removeListener: (ev: string, fn: () => void) => {
          if (ev === 'destroyed') destroyListeners.delete(fn);
        },
      },
    };
    const otherSenderEvent = makeTrustedEvent(202);
    const jobId = `job_owned_${Date.now()}`;

    const jobPromise = optVideo(ownerEvent, {
      jobId,
      inputPath: src6s,
      outputDirectory: outDir,
      targetFormat: 'mp4',
      mode: 'best_quality',
    });

    await new Promise((r) => setTimeout(r, 100));

    // 1. Duplicate active jobId must be rejected
    const dupRes = await optVideo(ownerEvent, {
      jobId,
      inputPath: src6s,
      outputDirectory: outDir,
      targetFormat: 'mp4',
    });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.error.code, 'VALIDATION_ERROR');

    // 2. Different senderId MUST NOT be allowed to cancel owner's active job
    const crossCancel = await cancelVideo(otherSenderEvent, jobId);
    assert.equal(crossCancel.ok, false);
    assert.equal(crossCancel.error.code, 'UNTRUSTED_SENDER');

    // 3. Renderer window destroy/disconnect must abort job cleanly & suppress progress
    destroyedFlag = true;
    for (const fn of destroyListeners) fn();

    const jobRes = await jobPromise;
    assert.equal(jobRes.ok, true);
    assert.equal(jobRes.data.status, 'cancelled');
    assert.equal(sentAfterDestroy.length, 0);
    assert.equal(fs.readdirSync(outDir).length, 0);
  } finally {
    unregisterMediaIpcHandlers();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Queue Integration Tests (Mocked mediashrinkAPI)
// ============================================================================

test('A-02.4 Queue [Mock]: executeBatchOptimization subscribes to live video progress, ignores foreign jobIds, and cancels cleanly', async () => {
  const originalWindow = (globalThis as any).window;
  let progressListener: ((ev: VideoProgressEvent) => void) | null = null;
  let unsubscribed = false;
  let cancelledJobId: string | null = null;
  const controller = new AbortController();
  const observedProgress: number[] = [];

  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: { get: async () => ({ ok: true }), update: async () => ({ ok: true }), reset: async () => ({ ok: true }) },
      batches: {
        create: async () => ({ ok: true, data: { id: 'batch-1' } }),
      },
      media: {
        onVideoProgress: (cb: (ev: VideoProgressEvent) => void) => {
          progressListener = cb;
          return () => {
            unsubscribed = true;
            progressListener = null;
          };
        },
        cancelVideo: async (jobId: string) => {
          cancelledJobId = jobId;
          return { ok: true, data: true };
        },
        optimizeVideo: async (input: any) => {
          // Foreign jobId should be ignored
          progressListener?.({ jobId: 'other_job', progressPercent: 88 });
          // Matching jobId should update progress
          progressListener?.({ jobId: input.jobId, progressPercent: 42 });
          // Trigger batch cancellation mid-flight
          controller.abort();
          return {
            ok: true,
            data: {
              status: 'cancelled',
              cancelled: true,
              inputPath: input.inputPath,
              originalBytes: 100_000,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
            },
          };
        },
      },
    },
  };

  try {
    const res = await executeBatchOptimization(
      [
        {
          id: 'item-1',
          name: 'clip.mp4',
          realPath: 'C:\\Videos\\clip.mp4',
          mediaType: 'video',
          claimedExtension: '.mp4',
          status: 'ready',
          progress: 0,
          originalSizeLabel: { ar: '100 ك.ب', en: '100 KB' },
          originalBytes: 100_000,
          formatLabel: { ar: 'MP4', en: 'MP4' },
          targetFormatLabel: { ar: 'MP4', en: 'MP4' },
          dimensionsLabel: '1280x720',
          decisionTitle: { ar: 'جاهز', en: 'Ready' },
          whyExplanation: { ar: 'جاهز', en: 'Ready' },
        } as any,
      ],
      {
        mode: 'smart_auto',
        targetFormat: 'auto',
        metadataPolicy: 'strip_gps_keep_icc',
        outputDirectory: 'C:\\Out',
        signal: controller.signal,
        onProgress: (_idx, pct) => observedProgress.push(pct),
      }
    );

    assert.equal(unsubscribed, true, 'Progress listener must unsubscribe in finally');
    assert.ok(cancelledJobId && cancelledJobId.startsWith('vid_'));
    assert.equal(observedProgress.includes(88), false, 'Must ignore progress for foreign jobIds');
    assert.equal(observedProgress.includes(42), true, 'Must forward matching jobId live progress');
    assert.equal(res.cancelledItems, 1);
    assert.equal(res.completedItems, 0);
    assert.equal(res.failedItems, 0);
  } finally {
    (globalThis as any).window = originalWindow;
  }
});

// ============================================================================
// 3. Real FFmpeg IPC Handler Runtime Tests (Progress + Live Cancel)
// ============================================================================

test('A-02.4 Runtime [Real FFmpeg IPC]: Streams real videoProgress, saves atomically, and cancels live video job cleanly', async (t) => {
  const ffInfo = await detectFfmpeg();
  if (!ffInfo.available || !ffInfo.executablePath) {
    t.skip('FFmpeg binary not available');
    return;
  }

  const workDir = makeTempDir('real-ipc');
  const outDir = path.join(workDir, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const src3s = path.join(workDir, 'src_3s.mp4');
  const src6s = path.join(workDir, 'src_6s.mp4');
  const ffprobeBin = resolveFfprobePath(ffInfo.executablePath);

  const handlers = new Map<string, (event: any, payload?: any) => Promise<any>>();
  registerMediaIpcHandlers(devTrustOptions, {
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  });

  try {
    generateTestVideo(ffInfo.executablePath, src3s, 1280, 720, 3);
    generateTestVideo(ffInfo.executablePath, src6s, 1280, 720, 6);

    const optVideo = handlers.get(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO)!;
    const cancelVideo = handlers.get(IPC_CHANNELS.MEDIA_CANCEL_VIDEO)!;

    // Part A: Real progress streaming + atomic save
    const progressEvents: VideoProgressEvent[] = [];
    const evA = makeTrustedEvent(1, (ch, data) => {
      if (ch === IPC_CHANNELS.MEDIA_VIDEO_PROGRESS) {
        progressEvents.push(data as VideoProgressEvent);
      }
    });

    const jobA = `job_done_${Date.now()}`;
    const resA = await optVideo(evA, {
      jobId: jobA,
      inputPath: src3s,
      outputDirectory: outDir,
      targetFormat: 'mp4',
      mode: 'smallest_size',
    });

    assert.equal(resA.ok, true);
    assert.equal(resA.data.status, 'done');
    assert.ok(resA.data.outputPath && fs.existsSync(resA.data.outputPath));
    assert.ok(progressEvents.length >= 2, `Expected multiple IPC progress events, got ${progressEvents.length}`);
    assert.equal(progressEvents.every((e) => e.jobId === jobA), true);
    assert.equal(progressEvents[progressEvents.length - 1].progressPercent, 100);

    // Verify saved output via ffprobe
    const probeRes = spawnSync(
      ffprobeBin,
      ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', resA.data.outputPath],
      { encoding: 'utf8', windowsHide: true }
    );
    assert.equal(probeRes.status, 0);
    const stream = JSON.parse(probeRes.stdout).streams[0];
    assert.equal(stream.codec_name, 'h264');

    // Cancelling finished jobA must return ok: true, data: false
    const lateCancel = await cancelVideo(evA, jobA);
    assert.equal(lateCancel.ok, true);
    assert.equal(lateCancel.data, false);

    // Part B: Live cancellation via media:cancelVideo
    const cancelOutDir = path.join(workDir, 'cancel-out');
    fs.mkdirSync(cancelOutDir, { recursive: true });
    const cancelEvents: VideoProgressEvent[] = [];
    const jobB = `job_cancel_${Date.now()}`;

    const evB = makeTrustedEvent(2, (ch, data) => {
      if (ch === IPC_CHANNELS.MEDIA_VIDEO_PROGRESS) {
        cancelEvents.push(data as VideoProgressEvent);
      }
    });

    const encodePromise = optVideo(evB, {
      jobId: jobB,
      inputPath: src6s,
      outputDirectory: cancelOutDir,
      targetFormat: 'mp4',
      mode: 'best_quality',
    });

    // Wait briefly for FFmpeg to start, then issue cancel (and duplicate cancel)
    await new Promise((r) => setTimeout(r, 150));
    const cancelRes1 = await cancelVideo(evB, jobB);
    const cancelRes2 = await cancelVideo(evB, jobB);
    assert.equal(cancelRes1.ok, true);
    assert.equal(cancelRes1.data, true);
    assert.equal(cancelRes2.ok, true);

    const resB = await encodePromise;
    assert.equal(resB.ok, true);
    assert.equal(resB.data.status, 'cancelled');
    assert.equal(resB.data.cancelled, true);
    assert.equal(fs.readdirSync(cancelOutDir).length, 0, 'Cancelled job MUST NOT write any output file');
    assert.equal(cancelEvents.some((e) => e.progressPercent === 100), false, 'Cancelled job MUST NOT emit 100%');
  } finally {
    unregisterMediaIpcHandlers();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});
