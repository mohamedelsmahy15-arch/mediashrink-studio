import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import { runMigrations } from '../electron/database/migrationRunner.js';
import { SettingsRepository } from '../electron/database/repositories/SettingsRepository.js';
import { sanitizeMediaProtocolUrl } from '../electron/ipc/security.js';
import { inspectImageFile } from '../electron/services/fileInspector.js';
import { getOrCreateProxyPreview } from '../electron/services/proxyService.js';
import {
  appendUniqueMediaFiles,
  generateProxiesForImportedItems,
  inspectAndBuildImportedItems,
  toMediaProtocolUrl,
} from '../src/utils/mediaImport.js';
import type { FileInspectionResult, IpcResult } from '../shared/contracts.js';

async function createRealImage(
  filePath: string,
  format: 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff',
  width = 120,
  height = 90
): Promise<void> {
  const buf = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 30, g: 144, b: 255, alpha: 1 },
    },
  })
    [format]()
    .toBuffer();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

async function inspectViaBridgeAdapter(filePath: string): Promise<IpcResult<FileInspectionResult>> {
  const res = await inspectImageFile(filePath);
  if (res.ok) {
    return {
      ok: true,
      data: {
        isValid: true,
        claimedExtension: res.claimedExtension,
        detectedFormat: res.format,
        isExtensionMatched: !res.extensionMismatch,
        width: res.width,
        height: res.height,
        fileSizeBytes: res.sizeBytes,
        hasGpsMetadata: res.hasGps,
      },
    };
  }
  return {
    ok: true,
    data: {
      isValid: false,
      claimedExtension: res.claimedExtension ?? '',
      detectedFormat: res.detectedFormat ?? 'unknown',
      isExtensionMatched: false,
      width: 0,
      height: 0,
      fileSizeBytes: res.sizeBytes ?? 0,
      hasGpsMetadata: false,
      rejectionReason: res.message,
    },
  };
}

test('G-01 (P1-01): Picker -> Drag & Drop -> Folder Import appends cumulatively and deduplicates by realPath', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_g01_append_'));
  try {
    const p1 = path.join(workDir, 'picked_1.png');
    const p2 = path.join(workDir, 'dropped_2.jpg');
    const p3 = path.join(workDir, 'folder_3.webp');
    await Promise.all([
      createRealImage(p1, 'png'),
      createRealImage(p2, 'jpeg'),
      createRealImage(p3, 'webp'),
    ]);

    const batch1 = await inspectAndBuildImportedItems(
      [{ filePath: p1, fileName: 'picked_1.png', sizeBytes: 0, sourceBatch: 'User-Dialog' }],
      { inspectFile: inspectViaBridgeAdapter, idPrefix: 'picked' }
    );
    let state = appendUniqueMediaFiles([], batch1);
    assert.equal(state.length, 1);

    // Drag & drop must append p2 without losing p1, and deduplicate duplicate p1
    const batch2 = await inspectAndBuildImportedItems(
      [
        { filePath: p1.toUpperCase(), fileName: 'picked_1.png', sizeBytes: 0, sourceBatch: 'User-Drop' },
        { filePath: p2, fileName: 'dropped_2.jpg', sizeBytes: 0, sourceBatch: 'User-Drop' },
      ],
      { inspectFile: inspectViaBridgeAdapter, idPrefix: 'dropped' }
    );
    state = appendUniqueMediaFiles(state, batch2);
    assert.equal(state.length, 2);

    // Folder import must append p3 while keeping p1 & p2
    const batch3 = await inspectAndBuildImportedItems(
      [{ filePath: p3, fileName: 'folder_3.webp', sizeBytes: 0, relativePath: 'sub/folder_3.webp', sourceBatch: 'Folder-Import' }],
      { inspectFile: inspectViaBridgeAdapter, idPrefix: 'folder' }
    );
    state = appendUniqueMediaFiles(state, batch3);
    assert.equal(state.length, 3);
    assert.deepEqual(
      state.map((f) => f.fileName),
      ['picked_1.png', 'dropped_2.jpg', 'folder_3.webp']
    );
  } finally {
    sharp.cache(false);
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('G-01 (P1-02): toMediaProtocolUrl encodes Arabic, spaces, #, %, ? safely and validates PNG/JPEG/WebP/AVIF/TIFF', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_g01_urls_'));
  try {
    const specialFiles = [
      { path: path.join(workDir, 'صور عربية', 'صورة #1 بنسبة 50%.png'), fmt: 'png' as const, mime: 'image/png' },
      { path: path.join(workDir, 'space dir', 'photo #2 %20.jpg'), fmt: 'jpeg' as const, mime: 'image/jpeg' },
      { path: path.join(workDir, 'web_pic.webp'), fmt: 'webp' as const, mime: 'image/webp' },
      { path: path.join(workDir, 'modern_pic.avif'), fmt: 'avif' as const, mime: 'image/avif' },
      { path: path.join(workDir, 'print_scan.tiff'), fmt: 'tiff' as const, mime: 'image/tiff' },
    ];

    for (const item of specialFiles) {
      await createRealImage(item.path, item.fmt);
      const url = toMediaProtocolUrl(item.path);
      assert.ok(url.startsWith('mediashrink-file://localhost/'), `Expected localhost protocol URL: ${url}`);

      const sanitized = sanitizeMediaProtocolUrl(url);
      assert.equal(sanitized.valid, true, `Must authorize ${item.path}: ${sanitized.error}`);
      assert.equal(sanitized.statusCode, 200);
      assert.equal(sanitized.mimeType, item.mime);
      assert.equal(path.resolve(sanitized.resolvedPath ?? '').toLowerCase(), path.resolve(item.path).toLowerCase());
    }

    // POSIX '?' test without NTFS filename restriction
    const queryLikeUrl = toMediaProtocolUrl('/tmp/images/pic?v=1#hash%percent.png');
    const posixSanitized = sanitizeMediaProtocolUrl(queryLikeUrl, {
      platform: 'posix',
      checkExists: false,
    });
    assert.equal(posixSanitized.valid, true);
    assert.equal(posixSanitized.resolvedPath, '/tmp/images/pic?v=1#hash%percent.png');

    // TIFF image automatically generates JPEG proxy preview for Chromium <img> display
    const tiffPath = specialFiles[4].path;
    const tiffItems = await inspectAndBuildImportedItems(
      [{ filePath: tiffPath, fileName: 'print_scan.tiff', sizeBytes: 0, sourceBatch: 'User-Dialog' }],
      { inspectFile: inspectViaBridgeAdapter, idPrefix: 'tiff' }
    );
    assert.equal(tiffItems[0].status, 'ready');
    let generatedProxyUrl = '';
    await generateProxiesForImportedItems(
      tiffItems,
      async (input) => {
        const res = await getOrCreateProxyPreview(input.sourcePath, input.maxDimension);
        return { ok: true, data: res };
      },
      (_id, proxyUrl) => {
        generatedProxyUrl = proxyUrl;
      }
    );
    assert.ok(generatedProxyUrl.startsWith('mediashrink-file://localhost/'));
    assert.ok(generatedProxyUrl.toLowerCase().endsWith('.jpg'));
  } finally {
    sharp.cache(false);
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('G-01 (P1-05): Unified importer rejects corrupt files and disguised executables renamed as .png', async () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_g01_inspect_'));
  try {
    const validPng = path.join(workDir, 'valid.png');
    await createRealImage(validPng, 'png', 200, 150);

    const corruptPng = path.join(workDir, 'corrupt.png');
    fs.writeFileSync(corruptPng, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]));

    const fakeExe = path.join(workDir, 'malware.png');
    fs.writeFileSync(fakeExe, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]));

    const items = await inspectAndBuildImportedItems(
      [
        { filePath: validPng, fileName: 'valid.png', sizeBytes: 0, sourceBatch: 'User-Drop' },
        { filePath: corruptPng, fileName: 'corrupt.png', sizeBytes: 0, sourceBatch: 'User-Drop' },
        { filePath: fakeExe, fileName: 'malware.png', sizeBytes: 0, sourceBatch: 'User-Drop' },
      ],
      { inspectFile: inspectViaBridgeAdapter, idPrefix: 'sec' }
    );

    assert.equal(items[0].status, 'ready');
    assert.equal(items[0].dimensions, '200 × 150');
    assert.ok(items[0].thumbnail);

    assert.equal(items[1].status, 'failed', 'Corrupt PNG must be rejected');
    assert.equal(items[1].thumbnail, undefined);

    assert.equal(items[2].status, 'failed', 'Disguised PE executable (.exe renamed .png) must be rejected');
    assert.equal(items[2].thumbnail, undefined);
  } finally {
    sharp.cache(false);
    fs.rmSync(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('G-01 (P1-04): First-run empty SQLite outputDirectory is seeded to safe Pictures/MediaShrink-Output without overwriting custom dirs', () => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ms_g01_out_'));
  const dbPath = path.join(workDir, 'first_run.db');
  const fakePictures = path.join(workDir, 'Pictures');
  fs.mkdirSync(fakePictures, { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  runMigrations(db, path.resolve(process.cwd(), 'electron', 'database', 'migrations'));

  try {
    const repo = new SettingsRepository(db);
    assert.equal(repo.getSettings().outputDirectory, '');

    const seeded = repo.ensureDefaultOutputDirectory(fakePictures);
    const expectedDir = path.join(fakePictures, 'MediaShrink-Output');
    assert.equal(seeded.outputDirectory, expectedDir);
    assert.equal(fs.existsSync(expectedDir), true);

    // Calling again when user already customized outputDirectory must preserve user choice
    const customDir = path.join(workDir, 'CustomOut');
    repo.updateSettings({ outputDirectory: customDir });
    const afterCustom = repo.ensureDefaultOutputDirectory(fakePictures);
    assert.equal(afterCustom.outputDirectory, customDir);
  } finally {
    db.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test('G-01 (P1-03): ImageOptimizerScreen enables Drag & Drop and Desktop never injects SAMPLE_FILES on drop/empty', () => {
  const optimizerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'prototype/screens/ImageOptimizerScreen.tsx'),
    'utf8'
  );
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'prototype/screens/DashboardScreen.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'prototype/PrototypeApp.tsx'),
    'utf8'
  );

  assert.match(optimizerSrc, /onDrop=/);
  assert.match(optimizerSrc, /onDragOver=/);
  assert.match(optimizerSrc, /isDesktop\s*&&\s*onPickImages\s*\?\s*onPickImages\s*:\s*onLoadSamples/);
  assert.match(dashboardSrc, /else if \(isWebPreview\)\s*\{\s*onDropSampleImages\(\);/);
  assert.doesNotMatch(appSrc, /`mediashrink-file:\/\/\/\$\{/);
});
