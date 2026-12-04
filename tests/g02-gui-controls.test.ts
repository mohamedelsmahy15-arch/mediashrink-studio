/**
 * MediaShrink Studio — G-02 GUI Controls, Video Picker, Results Totals & Download Honesty Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WindowsTitlebar } from '../prototype/components/WindowsTitlebar.js';
import { getCopy } from '../prototype/i18n/translations.js';
import { DownloadCenterScreen } from '../prototype/screens/DownloadCenterScreen.js';
import { ImageOptimizerScreen } from '../prototype/screens/ImageOptimizerScreen.js';
import { ResultsComparisonScreen } from '../prototype/screens/ResultsComparisonScreen.js';
import type { SampleFileItem } from '../prototype/types.js';
import type { QueueStateSnapshotContract, StartQueueBatchContractInput } from '../shared/contracts.js';
import { executeBatchOptimization } from '../src/services/optimizationService.js';
import { SUPPORTED_VIDEO_EXTENSIONS } from '../src/utils/mediaImport.js';

const ROOT_DIR = process.cwd();

function makeSampleItem(overrides: Partial<SampleFileItem> = {}): SampleFileItem {
  return {
    id: overrides.id ?? 'item-1',
    fileName: overrides.fileName ?? 'photo.jpg',
    claimedExtension: overrides.claimedExtension ?? '.jpg',
    detectedType: overrides.detectedType ?? 'JPEG',
    dimensions: overrides.dimensions ?? '1920 × 1080',
    originalSizeLabel: overrides.originalSizeLabel ?? { ar: '2.0 ميجابايت', en: '2.0 MB' },
    optimizedSizeLabel: overrides.optimizedSizeLabel ?? { ar: '500 كيلوبايت', en: '500 KB' },
    savedDeltaLabel: overrides.savedDeltaLabel ?? { ar: '−75%', en: '−75%' },
    qualityMetricLabel: overrides.qualityMetricLabel ?? { ar: 'وفر 75%', en: 'Saved 75%' },
    targetFormatLabel: overrides.targetFormatLabel ?? { ar: 'WEBP', en: 'WEBP' },
    status: overrides.status ?? 'done',
    progress: overrides.progress ?? 100,
    category: overrides.category ?? { ar: 'ملف محلي', en: 'Local file' },
    decisionTitle: overrides.decisionTitle ?? { ar: 'تم التحسين', en: 'Optimized' },
    whyExplanation: overrides.whyExplanation ?? { ar: 'وفر حقيقي', en: 'Real byte savings' },
    sourceBatch: overrides.sourceBatch ?? 'User-Dialog',
    realPath: overrides.realPath ?? 'E:\\Samples\\photo.jpg',
    outputPath: overrides.outputPath ?? 'E:\\Out\\photo.webp',
    originalBytes: overrides.originalBytes ?? 2_000_000,
    outputBytes: overrides.outputBytes ?? 500_000,
    mediaType: overrides.mediaType ?? 'image',
    ...overrides,
  };
}

test('G-02 (P1-06): Open Files IPC filter and PrototypeApp input accept both Images and Videos', () => {
  const mediaHandlersSource = fs.readFileSync(
    path.join(ROOT_DIR, 'electron', 'ipc', 'mediaHandlers.ts'),
    'utf-8'
  );

  assert.match(mediaHandlersSource, /Media Files \(صور وفيديو\)/);
  assert.match(mediaHandlersSource, /Videos \(فيديو\)/);
  for (const ext of ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v', 'tiff', 'tif']) {
    assert.ok(
      mediaHandlersSource.includes(`'${ext}'`),
      `DIALOG_OPEN_FILES filter must include extension ${ext}`
    );
  }

  const prototypeAppSource = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype', 'PrototypeApp.tsx'),
    'utf-8'
  );
  assert.match(
    prototypeAppSource,
    /accept="image\/\*,video\/\*,/,
    'Hidden file input fallback must accept video formats alongside images'
  );
  assert.match(
    prototypeAppSource,
    /SUPPORTED_VIDEO_EXTENSIONS\.has\(ext\)/,
    'handlePickImages must classify video extensions using SUPPORTED_VIDEO_EXTENSIONS'
  );
  assert.equal(SUPPORTED_VIDEO_EXTENSIONS.has('.mp4'), true);
  assert.equal(SUPPORTED_VIDEO_EXTENSIONS.has('.mkv'), true);
});

test('G-02 (P2-01): executeBatchOptimization forwards maxDimension, calls onBatchStarted, and hydrates format/dimensions/metrics on done', async () => {
  const originalWindow = (globalThis as any).window;
  let listener: ((snapshot: QueueStateSnapshotContract) => void) | null = null;
  let capturedStartInput: StartQueueBatchContractInput | null = null;
  let startedBatchId: string | null = null;

  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: {
        get: async () => ({ ok: true, data: {} }),
        update: async () => ({ ok: true, data: {} }),
        reset: async () => ({ ok: true, data: {} }),
      },
      queue: {
        start: async (input: StartQueueBatchContractInput) => {
          capturedStartInput = input;
          queueMicrotask(() => {
            listener?.({
              batchId: 'batch-g02-1',
              runState: 'running',
              activeImageCount: 1,
              activeVideoCount: 0,
              pendingCount: 0,
              backpressureActive: false,
              lastItemUpdate: {
                batchId: 'batch-g02-1',
                itemId: 'img-1',
                inputPath: 'E:\\Samples\\hero.png',
                mediaType: 'image',
                status: 'done',
                progress: 100,
                outputPath: 'E:\\Out\\hero.webp',
                originalBytes: 1_000_000,
                outputBytes: 400_000,
                savedBytes: 600_000,
                savingPercent: 60,
                outputFormat: 'webp',
                width: 1920,
                height: 1080,
              },
            });
            listener?.({
              batchId: 'batch-g02-1',
              runState: 'idle',
              activeImageCount: 0,
              activeVideoCount: 0,
              pendingCount: 0,
              backpressureActive: false,
            });
          });
          return {
            ok: true,
            data: {
              batch: {
                id: 'batch-g02-1',
                name: 'Batch-Test',
                status: 'processing',
                sourceType: 'files',
                outputDirectory: 'E:\\Out',
                mode: 'smart_auto',
                targetFormat: 'auto',
                totalItems: 1,
                completedItems: 0,
                failedItems: 0,
                skippedItems: 0,
                totalOriginalBytes: 1_000_000,
                totalOutputBytes: 0,
                createdAt: Date.now(),
                updatedAt: Date.now(),
                completedAt: null,
              },
              items: [],
            },
          };
        },
        onStateChanged: (cb: (snapshot: QueueStateSnapshotContract) => void) => {
          listener = cb;
          return () => {
            listener = null;
          };
        },
      },
    },
  };

  try {
    const inputItem = makeSampleItem({
      id: 'img-1',
      fileName: 'hero.png',
      realPath: 'E:\\Samples\\hero.png',
      status: 'pending',
      progress: 0,
      originalBytes: 1_000_000,
      outputBytes: 0,
      dimensions: '3840 × 2160',
    });

    const result = await executeBatchOptimization([inputItem], {
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      quality: 82,
      maxDimension: 1920,
      outputDirectory: 'E:\\Out',
      onBatchStarted: (id) => {
        startedBatchId = id;
      },
    });

    assert.equal(startedBatchId, 'batch-g02-1');
    assert.ok(capturedStartInput);
    assert.deepEqual(capturedStartInput.items[0].customSettings, {
      maxWidth: 1920,
      maxHeight: 1920,
    });
    assert.equal(result.completedItems, 1);
    assert.equal(result.items[0].targetFormatLabel.en, 'WEBP');
    assert.equal(result.items[0].dimensions, '1920 × 1080');
    assert.equal(result.items[0].qualityMetricLabel.en, 'Saved 60%');
    assert.equal(result.items[0].savedDeltaLabel.en, '−60%');
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  }
});

test('G-02 (P1-07): ResultsComparisonScreen computes real byte totals instead of sampleBadge when real files exist', () => {
  const realFiles: SampleFileItem[] = [
    makeSampleItem({
      id: 'r1',
      fileName: 'first.jpg',
      status: 'done',
      originalBytes: 2_097_152, // 2.0 MB
      outputBytes: 524_288, // 0.5 MB
      originalSizeLabel: { ar: '2.0 ميجابايت', en: '2.0 MB' },
      optimizedSizeLabel: { ar: '512 كيلوبايت', en: '512 KB' },
    }),
    makeSampleItem({
      id: 'r2',
      fileName: 'second.png',
      status: 'skipped',
      originalBytes: 1_048_576, // 1.0 MB
      outputBytes: 1_048_576, // 1.0 MB
      originalSizeLabel: { ar: '1.0 ميجابايت', en: '1.0 MB' },
      optimizedSizeLabel: { ar: '1.0 ميجابايت', en: '1.0 MB' },
    }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(ResultsComparisonScreen, {
      locale: 'en',
      viewState: 'populated',
      files: realFiles,
      onExportReport: () => {},
      onDownloadSingle: () => {},
      onCopySnippet: () => {},
      onGoToDownloads: () => {},
      onLoadSampleResults: () => {},
    })
  );

  const enCopy = getCopy('en');
  assert.ok(!html.includes(enCopy.results.sampleTotalOriginal), 'Must not show sampleTotalOriginal for real files');
  assert.ok(!html.includes(enCopy.sampleBadge), 'Must not append sampleBadge for real files');
  assert.ok(html.includes('3.0 MB'), 'Real original total (3.0 MB) must render');
  assert.ok(html.includes('1.5 MB'), 'Real output total (1.5 MB) must render');
  assert.ok(html.includes('−50%'), 'Real savings percentage (−50%) must render');

  // Web Preview without window.mediashrinkAPI or numeric originalBytes keeps sampleTotals
  const webPreviewSampleItem: SampleFileItem = {
    ...makeSampleItem({ id: 'sample-1', fileName: 'sample.jpg', status: 'done' }),
    originalBytes: undefined,
    outputBytes: undefined,
  };
  const sampleHtml = renderToStaticMarkup(
    React.createElement(ResultsComparisonScreen, {
      locale: 'en',
      viewState: 'populated',
      files: [webPreviewSampleItem],
      onExportReport: () => {},
      onDownloadSingle: () => {},
      onCopySnippet: () => {},
      onGoToDownloads: () => {},
      onLoadSampleResults: () => {},
    })
  );
  assert.ok(sampleHtml.includes(enCopy.results.sampleTotalOriginal));
});

test('G-02 (P2-02): DownloadCenterScreen shows only done and skipped items, excluding pending/cancelled/failed', () => {
  const mixedFiles: SampleFileItem[] = [
    makeSampleItem({ id: 'd1', fileName: 'done-file.jpg', status: 'done' }),
    makeSampleItem({ id: 's1', fileName: 'skipped-file.png', status: 'skipped' }),
    makeSampleItem({ id: 'p1', fileName: 'pending-file.webp', status: 'pending', progress: 0 }),
    makeSampleItem({ id: 'c1', fileName: 'cancelled-file.mov', status: 'cancelled', progress: 0 }),
    makeSampleItem({ id: 'f1', fileName: 'failed-file.avif', status: 'failed', progress: 0 }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(DownloadCenterScreen, {
      locale: 'en',
      viewState: 'populated',
      files: mixedFiles,
      outputFolder: 'E:\\Out',
      onChangeOutputFolder: () => {},
      onDownloadSingle: () => {},
      onDownloadAll: () => {},
      onExportZip: () => {},
      onExportReport: () => {},
      onOpenExplorer: () => {},
      onGoToResults: () => {},
    })
  );

  assert.ok(html.includes('done-file.jpg'));
  assert.ok(html.includes('skipped-file.png'));
  assert.ok(!html.includes('pending-file.webp'), 'Pending item must not appear in Download Center');
  assert.ok(!html.includes('cancelled-file.mov'), 'Cancelled item must not appear in Download Center');
  assert.ok(!html.includes('failed-file.avif'), 'Failed item must not appear in Download Center');
});

test('G-02 (P2-04): WindowsTitlebar hides View-State Simulator in Desktop Shell and preserves it in Web Preview', () => {
  const enCopy = getCopy('en');

  const desktopHtml = renderToStaticMarkup(
    React.createElement(WindowsTitlebar, {
      locale: 'en',
      activeScreen: 'dashboard',
      viewState: 'empty',
      sidebarCollapsed: false,
      isDesktopShell: true,
      onToggleLocale: () => {},
      onChangeViewState: () => {},
      onToggleSidebar: () => {},
      onWindowAction: () => {},
    })
  );
  assert.ok(
    !desktopHtml.includes(enCopy.viewStateLabel),
    'Desktop shell must not display Prototype View-State Simulator controls'
  );

  const previewHtml = renderToStaticMarkup(
    React.createElement(WindowsTitlebar, {
      locale: 'en',
      activeScreen: 'dashboard',
      viewState: 'populated',
      sidebarCollapsed: false,
      isDesktopShell: false,
      onToggleLocale: () => {},
      onChangeViewState: () => {},
      onToggleSidebar: () => {},
      onWindowAction: () => {},
    })
  );
  assert.ok(
    previewHtml.includes(enCopy.viewStateLabel),
    'Web preview must retain View-State Simulator controls'
  );
});

test('G-02 (P1-08 & P2-01/03): ImageOptimizerScreen accepts controlled maxDimension & PrototypeApp enforces Desktop honesty', () => {
  const optHtml = renderToStaticMarkup(
    React.createElement(ImageOptimizerScreen, {
      locale: 'ar',
      viewState: 'populated',
      files: [makeSampleItem({ status: 'pending', progress: 0 })],
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      maxDimension: 1920,
      onChangeMode: () => {},
      onChangeTarget: () => {},
      onChangeMetadata: () => {},
      onChangeMaxDimension: () => {},
      onLoadSamples: () => {},
      onClearFiles: () => {},
      onRemoveFile: () => {},
      onStartOptimization: () => {},
    })
  );
  assert.ok(optHtml.includes('photo.jpg'));

  const appSource = fs.readFileSync(
    path.join(ROOT_DIR, 'prototype', 'PrototypeApp.tsx'),
    'utf-8'
  );
  assert.match(appSource, /maxDimension=\{maxDimension\}/);
  assert.match(appSource, /onChangeMaxDimension=\{setMaxDimension\}/);
  assert.match(appSource, /isDesktopShell=\{isElectronShell\}/);
  assert.match(appSource, /URL\.revokeObjectURL/);
  assert.match(appSource, /window\.mediashrinkAPI\?\.queue\?\.cancel\?\.\(\)|window\.mediashrinkAPI\.queue\.cancel\(\)/);
});
