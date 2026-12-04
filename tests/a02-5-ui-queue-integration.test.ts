/**
 * MediaShrink Studio — A-02.5 UI Queue Integration & Real Cancellation Tests
 *
 * Covers:
 * - Desktop batch success with live progress & zero simulation fallback.
 * - Real AbortController cancellation propagating to `media.cancelVideo(jobId)`.
 * - Mixed batch (video + image): cancelling video prevents remaining image items from starting.
 * - Desktop execution failure never falls back to `runSimulation`.
 * - Concurrent batch prevention & clean AbortController reset for subsequent batches.
 * - Web Preview separation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BatchQueueCoordinator } from '../src/services/batchQueueCoordinator.js';
import { executeBatchOptimization } from '../src/services/optimizationService.js';
import { StatusIndicator } from '../prototype/components/StatusIndicator.js';
import { ProcessingQueueScreen } from '../prototype/screens/ProcessingQueueScreen.js';
import type { SampleFileItem } from '../prototype/types.js';
import type { VideoProgressEvent } from '../shared/contracts.js';

function makeSampleVideo(id = 'vid-1'): SampleFileItem {
  return {
    id,
    fileName: 'clip.mp4',
    realPath: 'C:\\Videos\\clip.mp4',
    mediaType: 'video',
    claimedExtension: '.mp4',
    status: 'ready',
    progress: 0,
    originalSize: '1 MB',
    optimizedSize: '—',
    originalSizeLabel: { ar: '1 م.ب', en: '1 MB' },
    optimizedSizeLabel: { ar: '—', en: '—' },
    savedDeltaLabel: { ar: '0%', en: '0%' },
    originalBytes: 1_000_000,
    dimensions: '1280 × 720',
    formatLabel: { ar: 'MP4', en: 'MP4' },
    targetFormatLabel: { ar: 'MP4', en: 'MP4' },
    decisionTitle: { ar: 'جاهز', en: 'Ready' },
    whyExplanation: { ar: 'جاهز', en: 'Ready' },
  } as SampleFileItem;
}

function makeSampleImage(id = 'img-1'): SampleFileItem {
  return {
    id,
    fileName: 'photo.jpg',
    realPath: 'C:\\Photos\\photo.jpg',
    mediaType: 'image',
    claimedExtension: '.jpg',
    status: 'ready',
    progress: 0,
    originalSize: '500 KB',
    optimizedSize: '—',
    originalSizeLabel: { ar: '500 ك.ب', en: '500 KB' },
    optimizedSizeLabel: { ar: '—', en: '—' },
    savedDeltaLabel: { ar: '0%', en: '0%' },
    originalBytes: 500_000,
    dimensions: '1920 × 1080',
    formatLabel: { ar: 'JPEG', en: 'JPEG' },
    targetFormatLabel: { ar: 'WebP', en: 'WebP' },
    decisionTitle: { ar: 'جاهز', en: 'Ready' },
    whyExplanation: { ar: 'جاهز', en: 'Ready' },
  } as SampleFileItem;
}

test('A-02.5: Desktop batch succeeds with live progress, prevents concurrent runs, and never calls simulation', async () => {
  const originalWindow = (globalThis as any).window;
  let simCalled = false;
  let progressListener: ((ev: VideoProgressEvent) => void) | null = null;
  const observedProgress: number[] = [];

  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: { get: async () => ({ ok: true }), update: async () => ({ ok: true }), reset: async () => ({ ok: true }) },
      batches: { create: async () => ({ ok: true, data: { id: 'b-1' } }) },
      media: {
        onVideoProgress: (cb: (ev: VideoProgressEvent) => void) => {
          progressListener = cb;
          return () => { progressListener = null; };
        },
        cancelVideo: async () => ({ ok: true, data: true }),
        optimizeVideo: async (input: any) => {
          progressListener?.({ jobId: input.jobId, progressPercent: 55 });
          await new Promise((r) => setTimeout(r, 30));
          progressListener?.({ jobId: input.jobId, progressPercent: 100 });
          return {
            ok: true,
            data: {
              status: 'done',
              inputPath: input.inputPath,
              outputPath: 'C:\\Out\\clip.mp4',
              originalBytes: 1_000_000,
              outputBytes: 400_000,
              savedBytes: 600_000,
              savingPercent: 60,
            },
          };
        },
      },
    },
  };

  try {
    const coordinator = new BatchQueueCoordinator({
      isDesktop: () => true,
      executeRealBatch: executeBatchOptimization,
      runSimulation: () => { simCalled = true; },
    });

    const p1 = coordinator.start([makeSampleVideo()], {
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      outputDirectory: 'C:\\Out',
      onProgress: (_idx, pct) => observedProgress.push(pct),
    });

    // Concurrent start must be rejected
    const p2 = await coordinator.start([makeSampleVideo('vid-2')], {
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      outputDirectory: 'C:\\Out',
    });
    assert.equal(p2.started, false);
    if (!p2.started) assert.equal(p2.reason, 'ALREADY_RUNNING');

    const res1 = await p1;
    assert.equal(res1.started, true);
    assert.equal(simCalled, false);
    assert.equal(observedProgress.includes(55), true);
    assert.equal(observedProgress.includes(100), true);
    assert.equal(coordinator.isRunning(), false);
  } finally {
    (globalThis as any).window = originalWindow;
  }
});

test('A-02.5: Mixed batch cancellation calls media.cancelVideo(jobId), blocks remaining image, and allows fresh next batch', async () => {
  const originalWindow = (globalThis as any).window;
  const cancelledJobIds: string[] = [];
  let imageOptimizeCalled = false;
  let simCalled = false;

  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: { get: async () => ({ ok: true }), update: async () => ({ ok: true }), reset: async () => ({ ok: true }) },
      batches: { create: async () => ({ ok: true, data: { id: 'b-2' } }) },
      media: {
        onVideoProgress: () => () => {},
        cancelVideo: async (jobId: string) => {
          cancelledJobIds.push(jobId);
          return { ok: true, data: true };
        },
        optimizeVideo: async (input: any) => {
          if (input.inputPath.includes('second_run')) {
            return {
              ok: true,
              data: {
                status: 'done',
                inputPath: input.inputPath,
                outputPath: 'C:\\Out\\second_run.mp4',
                originalBytes: 1_000_000,
                outputBytes: 300_000,
                savedBytes: 700_000,
                savingPercent: 70,
              },
            };
          }
          await new Promise((r) => setTimeout(r, 40));
          return {
            ok: true,
            data: {
              status: 'cancelled',
              cancelled: true,
              inputPath: input.inputPath,
              originalBytes: 1_000_000,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
            },
          };
        },
        optimizeFile: async () => {
          imageOptimizeCalled = true;
          return { ok: true, data: { status: 'done' } };
        },
      },
    },
  };

  try {
    const coordinator = new BatchQueueCoordinator({
      isDesktop: () => true,
      executeRealBatch: executeBatchOptimization,
      runSimulation: () => { simCalled = true; },
    });

    const batchPromise = coordinator.start(
      [makeSampleVideo('v1'), makeSampleImage('i1')],
      {
        mode: 'smart_auto',
        targetFormat: 'auto',
        metadataPolicy: 'strip_gps_keep_icc',
        outputDirectory: 'C:\\Out',
      }
    );

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(coordinator.cancel(), true);

    const outcome1 = await batchPromise;
    assert.equal(outcome1.started, true);
    if (outcome1.started && outcome1.mode === 'desktop') {
      assert.equal(outcome1.result.cancelledItems, 2);
      assert.equal(outcome1.result.completedItems, 0);
      assert.equal(outcome1.result.items[0].status, 'cancelled');
      assert.equal(outcome1.result.items[1].status, 'cancelled');
    }
    assert.equal(cancelledJobIds.length, 1);
    assert.equal(imageOptimizeCalled, false, 'Remaining image item must NOT start after cancellation');
    assert.equal(simCalled, false);

    // Starting a new batch after cancellation must reset AbortController cleanly and succeed
    const secondVid = { ...makeSampleVideo('v2'), realPath: 'C:\\Videos\\second_run.mp4' };
    const outcome2 = await coordinator.start([secondVid], {
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      outputDirectory: 'C:\\Out',
    });
    assert.equal(outcome2.started, true);
    if (outcome2.started && outcome2.mode === 'desktop') {
      assert.equal(outcome2.result.completedItems, 1);
      assert.equal(outcome2.result.cancelledItems, 0);
    }
  } finally {
    (globalThis as any).window = originalWindow;
  }
});

test('A-02.5: Desktop execution error surfaces real error and NEVER falls back to simulation; Web Preview uses simulation', async () => {
  let simCalledDesktop = false;
  let capturedError: string | null = null;

  const desktopCoordinator = new BatchQueueCoordinator({
    isDesktop: () => true,
    executeRealBatch: async () => {
      throw new Error('IPC_CHANNEL_FAILED');
    },
    runSimulation: () => { simCalledDesktop = true; },
  });

  await desktopCoordinator.start(
    [makeSampleVideo()],
    {
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      outputDirectory: 'C:\\Out',
    },
    {
      onError: (err) => { capturedError = err.message; },
    }
  );

  assert.equal(simCalledDesktop, false, 'Desktop error must NEVER fall back to runSimulation');
  assert.equal(capturedError, 'IPC_CHANNEL_FAILED');

  let simCalledPreview = false;
  const previewCoordinator = new BatchQueueCoordinator({
    isDesktop: () => false,
    executeRealBatch: async () => { throw new Error('must not run in preview'); },
    runSimulation: () => { simCalledPreview = true; },
  });

  const previewOutcome = await previewCoordinator.start([makeSampleVideo()], {
    mode: 'smart_auto',
    targetFormat: 'auto',
    metadataPolicy: 'strip_gps_keep_icc',
    outputDirectory: 'C:\\Out',
  });
  assert.equal(previewOutcome.started, true);
  if (previewOutcome.started) assert.equal(previewOutcome.mode, 'simulation');
  assert.equal(simCalledPreview, true);
});

test('A-02.5 UI Render: StatusIndicator and ProcessingQueueScreen render cancelled state truthfully', () => {
  const badgeHtml = renderToStaticMarkup(
    React.createElement(StatusIndicator, { status: 'cancelled', locale: 'ar' })
  );
  assert.ok(badgeHtml.includes('ملغى'));

  const screenHtml = renderToStaticMarkup(
    React.createElement(ProcessingQueueScreen, {
      locale: 'en',
      viewState: 'populated',
      items: [{ ...makeSampleVideo(), status: 'cancelled', progress: 0 }],
      isPaused: false,
      isRunning: true,
      hasRecoveryBanner: false,
      onSimulateRun: () => {},
      onTogglePauseAll: () => {},
      onCancelAll: () => {},
      onCancelItem: () => {},
      onRetryItem: () => {},
      onDismissRecovery: () => {},
      onGoToResults: () => {},
      onGoToOptimizer: () => {},
    })
  );
  assert.ok(screenHtml.includes('Cancelled'));
});
