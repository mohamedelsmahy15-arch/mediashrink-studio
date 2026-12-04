/**
 * MediaShrink Studio — Image Optimizer & Storage Manager Tests
 * Stage: S-03 / Gate G4 (P0: Single Image Vertical Slice)
 *
 * Verifies:
 * 1. Storage Manager: Non-destructive destination path resolution and collision handling.
 * 2. Storage Manager: Atomic file saving via staging temporary rename.
 * 3. Storage Manager: Temporary file lifecycle and safe cleanup.
 * 4. Compression Profile Resolver: Accurate selection for smart_auto, balanced, smallest_size, best_quality.
 * 5. Real Image Optimization: Encodes workspace sample JPEG to WebP with significant byte savings.
 * 6. Format Transcoding: Encodes sample image to AVIF with format verification.
 * 7. Dimension Constraints: Resizes image within maxWidth/maxHeight without enlargement.
 * 8. Mathematical Honesty Gate: Skips optimization when output does not yield byte savings.
 * 9. Resilience: Safely handles non-existent, corrupt, or dangerous files without crashing.
 * 10. Worker Protocol: Message dispatcher correctly routes ping, inspect, and optimize messages.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  getTempDirectory,
  createTempFilePath,
  resolveSafeDestinationPath,
  saveOptimizedFileAtomic,
  cleanupTempFile,
} from '../electron/services/storageManager.js';
import {
  resolveCompressionProfile,
  optimizeImage,
} from '../electron/services/imageOptimizer.js';
import { handleIncomingMessage } from '../electron/workers/mediaWorker.js';

const TEST_WORK_DIR = path.join(os.tmpdir(), `mediashrink-test-optimizer-${Date.now()}`);
const SAMPLE_IMAGE_ARMCHAIR = path.resolve(
  process.cwd(),
  'src',
  'assets',
  'images',
  'sample_armchair_product_1794722516863.jpg'
);
const SAMPLE_IMAGE_VASE = path.resolve(
  process.cwd(),
  'src',
  'assets',
  'images',
  'sample_ceramic_vase_1794722517624.jpg'
);
const SAMPLE_IMAGE_LAKE = path.resolve(
  process.cwd(),
  'src',
  'assets',
  'images',
  'sample_mountain_lake_1794722518074.jpg'
);

test.before(() => {
  if (!fs.existsSync(TEST_WORK_DIR)) {
    fs.mkdirSync(TEST_WORK_DIR, { recursive: true });
  }
});

test.after(() => {
  if (fs.existsSync(TEST_WORK_DIR)) {
    try {
      fs.rmSync(TEST_WORK_DIR, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // Tolerate temporary file handle locks on Windows
    }
  }
});

// ============================================================================
// 1. Storage Manager Tests
// ============================================================================

test('storageManager — getTempDirectory and createTempFilePath work reliably', () => {
  const tempDir = getTempDirectory();
  assert.ok(fs.existsSync(tempDir), 'Temp directory must physically exist on disk');

  const tempPath = createTempFilePath('test_prefix_', '.webp');
  assert.ok(tempPath.startsWith(tempDir), 'Temp path must reside inside temp directory');
  assert.ok(tempPath.endsWith('.webp'), 'Temp path must have requested extension');
  assert.equal(fs.existsSync(tempPath), false, 'Generated temp path should not yet exist');
});

test('storageManager — resolveSafeDestinationPath guarantees non-destructive output', () => {
  const src = 'D:\\Photos\\vacation.jpg';
  const sameDir = 'D:\\Photos';
  const otherDir = 'D:\\Output';

  // Rule 1: Same directory + matching extension forces _optimized suffix
  const pathSameDirJpg = resolveSafeDestinationPath(src, sameDir, '.jpg');
  assert.equal(
    pathSameDirJpg.toLowerCase(),
    'd:\\photos\\vacation_optimized.jpg'
  );
  assert.notEqual(path.resolve(pathSameDirJpg), path.resolve(src));

  // Rule 2: Same directory + different extension (e.g. .webp)
  const pathSameDirWebp = resolveSafeDestinationPath(src, sameDir, '.webp');
  assert.equal(
    pathSameDirWebp.toLowerCase(),
    'd:\\photos\\vacation.webp'
  );

  // Rule 3: Different directory
  const pathOtherDir = resolveSafeDestinationPath(src, otherDir, '.webp');
  assert.equal(
    pathOtherDir.toLowerCase(),
    'd:\\output\\vacation.webp'
  );
});

test('storageManager — resolveSafeDestinationPath handles existing file collisions', () => {
  const dummySrc = path.join(TEST_WORK_DIR, 'banner.jpg');
  fs.writeFileSync(dummySrc, 'source');

  const existingDest = path.join(TEST_WORK_DIR, 'banner.webp');
  fs.writeFileSync(existingDest, 'existing_file');

  // Should resolve to banner (1).webp because banner.webp exists
  const resolved = resolveSafeDestinationPath(dummySrc, TEST_WORK_DIR, '.webp');
  assert.ok(resolved.endsWith('banner (1).webp'));
});

test('storageManager — saveOptimizedFileAtomic writes safely and atomically', async () => {
  const tempFile = path.join(TEST_WORK_DIR, 'staging.tmp');
  fs.writeFileSync(tempFile, 'OPTIMIZED_IMAGE_PAYLOAD_BYTES');

  const finalTarget = path.join(TEST_WORK_DIR, 'subfolder', 'result.webp');

  const saveRes = await saveOptimizedFileAtomic(tempFile, finalTarget);
  assert.equal(saveRes.ok, true);
  assert.equal(saveRes.savedBytes, Buffer.from('OPTIMIZED_IMAGE_PAYLOAD_BYTES').length);
  assert.ok(fs.existsSync(finalTarget), 'Target file must exist after atomic save');

  const content = fs.readFileSync(finalTarget, 'utf8');
  assert.equal(content, 'OPTIMIZED_IMAGE_PAYLOAD_BYTES');
});

test('storageManager — cleanupTempFile cleanly removes file without throwing', () => {
  const fileToClean = path.join(TEST_WORK_DIR, 'to_clean.tmp');
  fs.writeFileSync(fileToClean, 'temporary');
  assert.ok(fs.existsSync(fileToClean));

  cleanupTempFile(fileToClean);
  assert.equal(fs.existsSync(fileToClean), false);

  // Calling on non-existent file or null must not throw
  assert.doesNotThrow(() => cleanupTempFile(fileToClean));
  assert.doesNotThrow(() => cleanupTempFile(null));
  assert.doesNotThrow(() => cleanupTempFile(undefined));
});

// ============================================================================
// 2. Compression Profile Resolver Tests
// ============================================================================

test('resolveCompressionProfile — resolves accurate profiles for each mode', () => {
  // smart_auto default
  const autoProfile = resolveCompressionProfile('smart_auto', 'auto', 82, 'jpeg', false);
  assert.equal(autoProfile.effectiveFormat, 'webp');
  assert.equal(autoProfile.quality, 82);

  // smallest_size default -> AVIF
  const smallProfile = resolveCompressionProfile('smallest_size', 'auto', 80, 'jpeg', false);
  assert.equal(smallProfile.effectiveFormat, 'avif');
  assert.ok(smallProfile.quality <= 72);
  assert.ok(smallProfile.effort >= 5);

  // best_quality default
  const bestProfile = resolveCompressionProfile('best_quality', 'auto', 80, 'jpeg', false);
  assert.ok(bestProfile.quality >= 90);

  // website_ready targetFormat
  const webReady = resolveCompressionProfile('balanced', 'website_ready', 82, 'png', true);
  assert.equal(webReady.effectiveFormat, 'webp');
});

// ============================================================================
// 3. Real Image Optimization Pipeline Tests
// ============================================================================

test('optimizeImage — successfully compresses workspace armchair JPEG to WebP', async () => {
  assert.ok(fs.existsSync(SAMPLE_IMAGE_ARMCHAIR), 'Sample armchair image must exist');

  const result = await optimizeImage({
    inputPath: SAMPLE_IMAGE_ARMCHAIR,
    mode: 'smart_auto',
    targetFormat: 'webp',
    quality: 82,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'done');

  if (result.ok && result.status === 'done') {
    assert.equal(result.outputFormat, 'webp');
    assert.ok(result.outputBytes < result.originalBytes, 'Output must be smaller than original');
    assert.ok(result.savedBytes > 0, 'Saved bytes must be greater than 0');
    assert.ok(result.savingPercent > 10, 'Should yield significant percentage savings (> 10%)');
    assert.ok(fs.existsSync(result.tempPath), 'Temp result file must exist');

    // Verify output file readability via sharp
    const meta = await sharp(result.tempPath).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, result.width);
    assert.equal(meta.height, result.height);

    // Clean up temporary file
    cleanupTempFile(result.tempPath);
  }
});

test('optimizeImage — successfully transcodes vase image to AVIF', async () => {
  assert.ok(fs.existsSync(SAMPLE_IMAGE_VASE), 'Sample vase image must exist');

  const result = await optimizeImage({
    inputPath: SAMPLE_IMAGE_VASE,
    mode: 'smallest_size',
    targetFormat: 'avif',
    quality: 68,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'done');

  if (result.ok && result.status === 'done') {
    assert.equal(result.outputFormat, 'avif');
    assert.ok(result.outputBytes < result.originalBytes);
    assert.ok(result.savedBytes > 0);
    assert.ok(fs.existsSync(result.tempPath));

    const meta = await sharp(result.tempPath).metadata();
    assert.ok(meta.format === 'avif' || meta.format === 'heif');

    cleanupTempFile(result.tempPath);
  }
});

test('optimizeImage — applies dimension constraint resizing without distortion', async () => {
  assert.ok(fs.existsSync(SAMPLE_IMAGE_LAKE), 'Sample lake image must exist');

  const result = await optimizeImage({
    inputPath: SAMPLE_IMAGE_LAKE,
    mode: 'balanced',
    targetFormat: 'webp',
    maxWidth: 600,
    maxHeight: 600,
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'done');

  if (result.ok && result.status === 'done') {
    assert.ok(result.width <= 600, `Width (${result.width}) must be <= 600`);
    assert.ok(result.height <= 600, `Height (${result.height}) must be <= 600`);

    cleanupTempFile(result.tempPath);
  }
});

// ============================================================================
// 4. Mathematical Honesty Gate Tests
// ============================================================================

test('optimizeImage — skips optimization when output does not yield byte savings', async () => {
  // Create an already-minimal tiny 10x10 WebP image with low quality (approx ~60 bytes)
  const tinyInputPath = path.join(TEST_WORK_DIR, 'tiny_low_q.webp');
  await sharp({
    create: {
      width: 10,
      height: 10,
      channels: 3,
      background: { r: 120, g: 120, b: 120 },
    },
  })
    .webp({ quality: 10 })
    .toFile(tinyInputPath);

  const originalStat = fs.statSync(tinyInputPath);

  // Attempt to re-encode it at maximum 100 quality into uncompressed PNG (which will be larger)
  const result = await optimizeImage({
    inputPath: tinyInputPath,
    mode: 'best_quality',
    targetFormat: 'png',
    quality: 100,
  });

  assert.equal(result.ok, true);
  // Must be marked as skipped!
  assert.equal(result.status, 'skipped');

  if (result.ok && result.status === 'skipped') {
    assert.equal(result.savedBytes, 0);
    assert.equal(result.savingPercent, 0);
    assert.equal(result.tempPath, null);
    assert.match(result.skipReason, /أبقينا نسختك الأصلية دون تغيير/);
  }

  // Original file must remain 100% intact
  const afterStat = fs.statSync(tinyInputPath);
  assert.equal(afterStat.size, originalStat.size);
});

// ============================================================================
// 5. Resilience & Error Handling Tests
// ============================================================================

test('optimizeImage — returns failed status on non-existent file', async () => {
  const result = await optimizeImage({
    inputPath: 'C:\\non_existent_folder\\fake_image.jpg',
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.match(result.errorMessage, /غير موجود/);
});

test('optimizeImage — rejects dangerous executable file without crash', async () => {
  const dangerousPath = path.join(TEST_WORK_DIR, 'malware.jpg');
  // Write MZ header
  fs.writeFileSync(dangerousPath, Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]));

  const result = await optimizeImage({
    inputPath: dangerousPath,
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 'failed');
  assert.match(result.errorMessage, /محظور أمنياً/);
});

// ============================================================================
// 6. Media Worker Protocol Tests
// ============================================================================

test('mediaWorker — handleIncomingMessage responds correctly to ping and tasks', async () => {
  // Test 1: ping
  const pingRes: any = await handleIncomingMessage({
    type: 'ping',
    id: 'req_1',
  });
  assert.equal(pingRes.type, 'pong');
  assert.equal(pingRes.id, 'req_1');
  assert.ok(pingRes.versions.sharp);

  // Test 2: inspect
  const inspectRes: any = await handleIncomingMessage({
    type: 'inspect',
    id: 'req_2',
    filePath: SAMPLE_IMAGE_ARMCHAIR,
  });
  assert.equal(inspectRes.type, 'inspect_result');
  assert.equal(inspectRes.result.ok, true);
  assert.equal(inspectRes.result.format, 'jpeg');

  // Test 3: optimize
  const optimizeRes: any = await handleIncomingMessage({
    type: 'optimize',
    id: 'req_3',
    task: {
      inputPath: SAMPLE_IMAGE_ARMCHAIR,
      targetFormat: 'webp',
      quality: 82,
    },
  });
  assert.equal(optimizeRes.type, 'optimize_result');
  assert.equal(optimizeRes.result.ok, true);
  assert.equal(optimizeRes.result.status, 'done');

  cleanupTempFile(optimizeRes.result.tempPath);
});
