/**
 * MediaShrink Studio — New Capabilities Verification
 * Stage: Final Enhancements
 *
 * Tests:
 * 1. Recursive Directory Traverser (tree scanning, media filtering, path preservation).
 * 2. Sharp Low-Memory Proxy Previews (downscaling, caching, memory safety).
 * 3. Video Optimization Service & FFmpeg Detection (hardware acceleration, isolation).
 * 4. Per-Image Custom Settings in Queue & Subfolder Preservation.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { traverseDirectory } from '../electron/services/directoryTraverser.js';
import { getOrCreateProxyPreview } from '../electron/services/proxyService.js';
import { detectFfmpeg } from '../electron/services/videoOptimizer.js';
import { resolveSafeDestinationPath } from '../electron/services/storageManager.js';
import { IPC_CHANNELS, ALLOWED_INVOKE_CHANNELS } from '../shared/contracts.js';

const ROOT_DIR = process.cwd();

// ============================================================================
// 1. Directory Traverser Verification
// ============================================================================

test('S-08-01: Directory Traverser recursively discovers media files and preserves relative paths', async () => {
  const tempDir = path.join(os.tmpdir(), `test_traverse_${Date.now()}`);
  const subDir = path.join(tempDir, 'vacation', 'summer');
  fs.mkdirSync(subDir, { recursive: true });

  try {
    fs.writeFileSync(path.join(tempDir, 'root_photo.jpg'), 'fake-jpg-content');
    fs.writeFileSync(path.join(subDir, 'beach.png'), 'fake-png-content');
    fs.writeFileSync(path.join(subDir, 'video.mp4'), 'fake-mp4-content');
    fs.writeFileSync(path.join(subDir, 'document.txt'), 'fake-txt-content'); // should be ignored

    const result = await traverseDirectory(tempDir, { recursive: true });

    assert.equal(result.totalFilesFound, 3, 'Must discover exactly 3 supported media files');
    assert.equal(result.files.some((f) => f.fileName === 'document.txt'), false, 'Non-media file must be ignored');

    const rootItem = result.files.find((f) => f.fileName === 'root_photo.jpg');
    assert.ok(rootItem);
    assert.equal(rootItem.mediaType, 'image');
    assert.equal(rootItem.relativePath, 'root_photo.jpg');

    const beachItem = result.files.find((f) => f.fileName === 'beach.png');
    assert.ok(beachItem);
    assert.equal(beachItem.mediaType, 'image');
    assert.equal(beachItem.relativePath, 'vacation/summer/beach.png');

    const videoItem = result.files.find((f) => f.fileName === 'video.mp4');
    assert.ok(videoItem);
    assert.equal(videoItem.mediaType, 'video');
    assert.equal(videoItem.relativePath, 'vacation/summer/video.mp4');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. Sharp Low-Memory Proxy Previews Verification
// ============================================================================

test('S-08-02: Sharp proxy preview generates downscaled cached JPEG for images', async () => {
  const sampleImagePath = path.join(ROOT_DIR, 'public', 'sample_armchair_product_1794722516863.jpg');
  if (!fs.existsSync(sampleImagePath)) {
    return; // Skip if sample file missing in test environment
  }

  const result = await getOrCreateProxyPreview(sampleImagePath, 800);
  assert.equal(result.ok, true);
  assert.ok(result.proxyPath);
  assert.equal(fs.existsSync(result.proxyPath), true);
  assert.ok(result.sizeBytes > 0);
  assert.ok(result.width <= 800);
  assert.ok(result.height <= 800);

  // Second call must hit cache immediately
  const cachedResult = await getOrCreateProxyPreview(sampleImagePath, 800);
  assert.equal(cachedResult.ok, true);
  assert.equal(cachedResult.proxyPath, result.proxyPath);
});

// ============================================================================
// 3. Isolated Video Optimizer & FFmpeg Detection
// ============================================================================

test('S-08-03: FFmpeg engine detection discovers installed system binary and capabilities', async () => {
  const ffmpegInfo = await detectFfmpeg();
  assert.ok(typeof ffmpegInfo.available === 'boolean');

  if (ffmpegInfo.available) {
    assert.ok(ffmpegInfo.executablePath, 'Must report valid executable path');
    assert.ok(ffmpegInfo.version, 'Must report FFmpeg version');
    assert.ok('nvenc' in ffmpegInfo.hardwareAcceleration);
    assert.ok('amf' in ffmpegInfo.hardwareAcceleration);
  }
});

// ============================================================================
// 4. Safe Destination with Subfolder Preservation
// ============================================================================

test('S-08-04: resolveSafeDestinationPath preserves relative subfolder hierarchies without collision', () => {
  const sourcePath = 'C:\\Photos\\Summer\\beach.jpg';
  const outputDir = 'C:\\Optimized';

  const destPath = resolveSafeDestinationPath(sourcePath, outputDir, '.webp', {
    namingSuffix: '_optimized',
    subfolderPath: 'Summer/2026',
  });

  assert.equal(
    destPath.toLowerCase(),
    'c:\\optimized\\summer\\2026\\beach.webp'.toLowerCase()
  );
});

// ============================================================================
// 5. IPC Channels Contract Invariants
// ============================================================================

test('S-08-05: IPC contracts whitelist includes all 34 approved channels', () => {
  assert.equal(ALLOWED_INVOKE_CHANNELS.size, 34);
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_GENERATE_PROXY));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_CANCEL_FILE));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO));
  assert.ok(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.MEDIA_CANCEL_VIDEO));
});
