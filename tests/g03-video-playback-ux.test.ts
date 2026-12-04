/**
 * MediaShrink Studio — G-03 Video Preview, Inline Player, Protocol Streaming & Simplified Desktop UX Tests
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BeforeAfterViewer } from '../prototype/components/BeforeAfterViewer.js';
import { MediaThumbnail } from '../prototype/components/MediaThumbnail.js';
import { DownloadCenterScreen } from '../prototype/screens/DownloadCenterScreen.js';
import { ImageOptimizerScreen } from '../prototype/screens/ImageOptimizerScreen.js';
import { ProcessingQueueScreen } from '../prototype/screens/ProcessingQueueScreen.js';
import { ResultsComparisonScreen } from '../prototype/screens/ResultsComparisonScreen.js';
import type { SampleFileItem } from '../prototype/types.js';
import {
  buildCspHeader,
  buildProdMetaCspHeader,
  sanitizeMediaProtocolUrl,
} from '../electron/ipc/security.js';
import { buildFfmpegArgs } from '../electron/services/videoOptimizer.js';
import { inspectAndBuildImportedItems } from '../src/utils/mediaImport.js';

const ROOT_DIR = process.cwd();

function makeVideoItem(overrides: Partial<SampleFileItem> = {}): SampleFileItem {
  return {
    id: overrides.id ?? 'vid-1',
    fileName: overrides.fileName ?? 'clip_test.mp4',
    claimedExtension: overrides.claimedExtension ?? '.mp4',
    detectedType: 'Video',
    dimensions: '1080 × 1920',
    originalSizeLabel: { ar: '12.0 ميجابايت', en: '12.0 MB' },
    optimizedSizeLabel: { ar: '4.5 ميجابايت', en: '4.5 MB' },
    savedDeltaLabel: { ar: '−62%', en: '−62%' },
    qualityMetricLabel: { ar: 'وفر 62%', en: 'Saved 62%' },
    targetFormatLabel: { ar: 'MP4', en: 'MP4' },
    status: overrides.status ?? 'done',
    progress: overrides.progress ?? 100,
    category: { ar: 'فيديو مستورد', en: 'Imported Video' },
    decisionTitle: { ar: 'تم التحسين إلى MP4', en: 'Optimized to MP4' },
    whyExplanation: { ar: 'وفر حقيقي', en: 'Real byte savings' },
    sourceBatch: 'User-Drop',
    realPath: 'D:\\Videos\\clip_test.mp4',
    outputPath: 'C:\\Out\\clip_test_optimized.mp4',
    originalBytes: 12_000_000,
    outputBytes: 4_500_000,
    mediaType: 'video',
    ...overrides,
  };
}

test('G-03 (Video CSP & Protocol): mediashrink-file allows video MIME types and media-src + Range streaming', () => {
  const mp4Res = sanitizeMediaProtocolUrl('mediashrink-file://localhost/D:/Videos/clip.mp4', {
    platform: 'win32',
    checkExists: false,
  });
  assert.equal(mp4Res.valid, true);
  assert.equal(mp4Res.mimeType, 'video/mp4');

  const webmRes = sanitizeMediaProtocolUrl('mediashrink-file://localhost/D:/Videos/clip.webm', {
    platform: 'win32',
    checkExists: false,
  });
  assert.equal(webmRes.valid, true);
  assert.equal(webmRes.mimeType, 'video/webm');

  const movRes = sanitizeMediaProtocolUrl('mediashrink-file://localhost/D:/Videos/clip.mov', {
    platform: 'win32',
    checkExists: false,
  });
  assert.equal(movRes.valid, true);
  assert.equal(movRes.mimeType, 'video/quicktime');

  const prodCsp = buildProdMetaCspHeader();
  const devCsp = buildCspHeader({ isDev: true, devOrigin: 'http://localhost:3000' });
  assert.match(prodCsp, /media-src[^;]*mediashrink-file:/);
  assert.match(devCsp, /media-src[^;]*mediashrink-file:/);

  const mainSrc = fs.readFileSync(path.join(ROOT_DIR, 'electron', 'main.ts'), 'utf8');
  assert.match(mainSrc, /Accept-Ranges/);
  assert.match(mainSrc, /status:\s*206/);
});

test('G-03 (Video Icon): Valid videos show VID/Film badge and NEVER red warning across all screens', () => {
  const readyVideo = makeVideoItem({ status: 'ready', progress: 0, outputPath: undefined });

  const thumbHtml = renderToStaticMarkup(
    React.createElement(MediaThumbnail, { file: readyVideo })
  );
  assert.ok(thumbHtml.includes('VID'), 'Video thumbnail must show VID badge');
  assert.ok(!thumbHtml.includes('text-red-400'), 'Valid video must never show red error icon');

  const optHtml = renderToStaticMarkup(
    React.createElement(ImageOptimizerScreen, {
      locale: 'ar',
      viewState: 'populated',
      files: [readyVideo],
      mode: 'smart_auto',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      onChangeMode: () => {},
      onChangeTarget: () => {},
      onChangeMetadata: () => {},
      onLoadSamples: () => {},
      onClearFiles: () => {},
      onRemoveFile: () => {},
      onStartOptimization: () => {},
    })
  );
  assert.ok(optHtml.includes('VID'));
  assert.ok(!optHtml.includes('bg-red-500/10 border-red-500/30'));

  const queueHtml = renderToStaticMarkup(
    React.createElement(ProcessingQueueScreen, {
      locale: 'ar',
      viewState: 'populated',
      items: [makeVideoItem({ status: 'processing', progress: 45 })],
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
  assert.ok(queueHtml.includes('VID'));
  assert.ok(!queueHtml.includes('bg-red-500/10 border-red-500/30'));

  const resultsHtml = renderToStaticMarkup(
    React.createElement(ResultsComparisonScreen, {
      locale: 'ar',
      viewState: 'populated',
      files: [makeVideoItem({ status: 'done' })],
      onExportReport: () => {},
      onDownloadSingle: () => {},
      onCopySnippet: () => {},
      onGoToDownloads: () => {},
      onLoadSampleResults: () => {},
    })
  );
  assert.ok(resultsHtml.includes('VID'));
  assert.ok(!resultsHtml.includes('bg-red-500/10 border border-red-500/30'));
});

test('G-03 (Inline Video Player): BeforeAfterViewer renders playable <video controls> for completed videos', () => {
  const doneVideo = makeVideoItem({
    status: 'done',
    realPath: 'D:\\Videos\\input #1.mp4',
    outputPath: 'C:\\Out\\output #1.mp4',
  });

  const viewerHtml = renderToStaticMarkup(
    React.createElement(BeforeAfterViewer, {
      file: doneVideo,
      locale: 'ar',
      onDownloadSingle: () => {},
      onCopySnippet: () => {},
    })
  );

  assert.ok(viewerHtml.includes('<video'), 'BeforeAfterViewer must render <video> element for video files');
  assert.ok(viewerHtml.includes('controls'), '<video> must expose playback controls');
  assert.ok(
    viewerHtml.includes('mediashrink-file://localhost/D:/Videos/input%20%231.mp4'),
    'Original video URL must use safe mediashrink-file protocol'
  );
});

test('G-03 (Desktop UX Cleanup): Desktop hides sample/ZIP clutter in Dashboard & DownloadCenter', () => {
  const originalWindow = (globalThis as any).window;
  (globalThis as any).window = {
    mediashrinkAPI: {
      settings: {
        get: async () => ({ ok: true, data: {} }),
        update: async () => ({ ok: true, data: {} }),
        reset: async () => ({ ok: true, data: {} }),
      },
    },
  };

  try {
    const dlHtml = renderToStaticMarkup(
      React.createElement(DownloadCenterScreen, {
        locale: 'ar',
        viewState: 'populated',
        files: [makeVideoItem({ status: 'done' })],
        outputFolder: 'C:\\Out',
        onChangeOutputFolder: () => {},
        onDownloadSingle: () => {},
        onDownloadAll: () => {},
        onExportZip: () => {},
        onExportReport: () => {},
        onOpenExplorer: () => {},
        onGoToResults: () => {},
      })
    );
    assert.ok(
      !dlHtml.includes('تصدير أرشيف ZIP جديد'),
      'Download Center must hide unfinished ZIP button in Desktop'
    );
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  }
});

test('G-03 (Video Original Size & Same-Page Queue Results): Video import reads real size/dimensions and Queue shows before/after sizes & full folder CTA', async () => {
  const built = await inspectAndBuildImportedItems(
    [
      {
        filePath: 'D:\\Videos\\clip.mp4',
        fileName: 'clip.mp4',
        sizeBytes: 0,
        mediaTypeHint: 'video',
        sourceBatch: 'User-Dialog',
      },
    ],
    {
      idPrefix: 'picked',
      inspectFile: async () => ({
        ok: true,
        data: {
          isValid: true,
          claimedExtension: '.mp4',
          detectedFormat: 'mp4',
          isExtensionMatched: true,
          width: 1080,
          height: 1920,
          fileSizeBytes: 12_582_912, // 12.00 MB
          hasGpsMetadata: false,
        },
      }),
    }
  );

  assert.equal(built[0].originalBytes, 12_582_912);
  assert.equal(built[0].originalSizeLabel.ar, '12.00 MB');
  assert.equal(built[0].dimensions, '1080 × 1920');

  const doneItem = makeVideoItem({
    status: 'done',
    originalBytes: 12_582_912,
    outputBytes: 4_194_304,
    originalSizeLabel: { ar: '12.0 ميجابايت', en: '12.0 MB' },
    optimizedSizeLabel: { ar: '4.0 ميجابايت', en: '4.0 MB' },
    savedDeltaLabel: { ar: '−67%', en: '−67%' },
  });

  const queueDoneHtml = renderToStaticMarkup(
    React.createElement(ProcessingQueueScreen, {
      locale: 'ar',
      viewState: 'populated',
      items: [doneItem],
      isPaused: false,
      isRunning: false,
      hasRecoveryBanner: false,
      outputFolder: 'C:\\Users\\Demo\\Pictures\\MediaShrink-Output',
      onSimulateRun: () => {},
      onTogglePauseAll: () => {},
      onCancelAll: () => {},
      onCancelItem: () => {},
      onRetryItem: () => {},
      onDismissRecovery: () => {},
      onGoToResults: () => {},
      onGoToOptimizer: () => {},
      onOpenExplorer: () => {},
      onDownloadAll: () => {},
    })
  );

  assert.ok(queueDoneHtml.includes('12.0 ميجابايت'), 'Queue page must show original size');
  assert.ok(queueDoneHtml.includes('4.0 ميجابايت'), 'Queue page must show compressed size on same page');
  assert.ok(queueDoneHtml.includes('−67%'), 'Queue page must show savings percentage');
  assert.ok(queueDoneHtml.includes('فتح وتنزيل المجلد بالكامل'), 'Queue page must allow downloading/opening full output folder');
  assert.ok(queueDoneHtml.includes('معاينة'), 'Queue page must allow inline preview on completed items');
});

test('G-04 (Re-run & Video Max Compression): ImageOptimizer exposes 720p directly, PrototypeApp refreshes run IDs, and FFmpeg slow preset builds cleanly', () => {
  const args = buildFfmpegArgs({
    inputPath: 'D:\\Videos\\big.mp4',
    outputPath: 'C:\\Out\\big_opt.mp4',
    targetFormat: 'mp4',
    crf: 33,
    audioBitrateKbps: 96,
    cpuPreset: 'slow',
    maxWidth: 720,
    maxHeight: 720,
  });
  assert.ok(args.includes('-crf') && args.includes('33'));
  assert.ok(args.includes('-preset') && args.includes('slow'));
  assert.ok(args.includes('96k'));

  const optHtml = renderToStaticMarkup(
    React.createElement(ImageOptimizerScreen, {
      locale: 'ar',
      viewState: 'populated',
      files: [makeVideoItem({ status: 'done' })],
      mode: 'smallest_size',
      targetFormat: 'auto',
      metadataPolicy: 'strip_gps_keep_icc',
      maxDimension: 720,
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
  assert.ok(optHtml.includes('resize-dimension-select'), 'Resize selector must be visible directly without opening Advanced');
  assert.ok(optHtml.includes('720px'), '720px option must be visible');

  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'prototype', 'PrototypeApp.tsx'), 'utf8');
  assert.match(appSrc, /__r\$\{runNonce\}/, 'Desktop batch start must issue fresh unique item IDs to allow unlimited re-runs');
});
