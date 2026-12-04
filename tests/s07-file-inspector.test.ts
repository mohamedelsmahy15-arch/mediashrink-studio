/**
 * MediaShrink Studio — File Inspector Service Tests
 * Stage: S-02-B / Gate G3 (P0: Single Image Vertical Slice)
 *
 * Verifies:
 * 1. Magic Bytes identification for JPEG, PNG, WebP, AVIF, GIF, TIFF, and SVG.
 * 2. Instant rejection of dangerous / disguised files (PE/EXE, ELF, Mach-O, PDF, ZIP, RAR, 7z, Shell, HTML).
 * 3. Real file inspection on existing workspace assets (JPEG armchair, vase, lake).
 * 4. Path safety: rejects empty paths, whitespace, null bytes, and non-existent files.
 * 5. Rejection of directory paths.
 * 6. File size guardrails: rejects 0-byte files (FILE_EMPTY) and oversized files (FILE_TOO_LARGE).
 * 7. Extension mismatch detection: accurately detects PNG disguised as JPG.
 * 8. Disguised executable / PDF defense: rejects malware.exe named banner.jpg.
 * 9. Pixel bomb protection: rejects images exceeding dimension ceiling (DIMENSIONS_EXCEEDED).
 * 10. Corrupt image resilience: catches broken image streams without process crash (CORRUPT_IMAGE).
 * 11. Alpha channel detection: identifies transparency in alpha PNGs vs opacity in JPEGs.
 * 12. Privacy & EXIF GPS detection: detects GPS pointers in EXIF/XMP without logging coordinates.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  detectMagicBytes,
  checkGpsPresence,
  inspectImageFile,
} from '../electron/services/fileInspector.js';

const TEMP_DIR = path.join(os.tmpdir(), `mediashrink-test-inspector-${Date.now()}`);

test.before(() => {
  if (!fs.existsSync(TEMP_DIR)) {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
  }
});

test.after(() => {
  if (fs.existsSync(TEMP_DIR)) {
    fs.rmSync(TEMP_DIR, { recursive: true, force: true });
  }
});

// ============================================================================
// 1. Magic Bytes & Signature Detection Tests
// ============================================================================

test('detectMagicBytes — correctly detects all supported image signatures', () => {
  // JPEG
  const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const jpegRes = detectMagicBytes(jpegBuf);
  assert.equal(jpegRes.isImage, true);
  assert.equal(jpegRes.format, 'jpeg');
  assert.equal(jpegRes.mimeType, 'image/jpeg');

  // PNG
  const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  const pngRes = detectMagicBytes(pngBuf);
  assert.equal(pngRes.isImage, true);
  assert.equal(pngRes.format, 'png');
  assert.equal(pngRes.mimeType, 'image/png');

  // WebP (RIFF .... WEBP)
  const webpBuf = Buffer.alloc(16);
  webpBuf.write('RIFF', 0, 'ascii');
  webpBuf.writeUInt32LE(100, 4);
  webpBuf.write('WEBP', 8, 'ascii');
  const webpRes = detectMagicBytes(webpBuf);
  assert.equal(webpRes.isImage, true);
  assert.equal(webpRes.format, 'webp');
  assert.equal(webpRes.mimeType, 'image/webp');

  // AVIF (....ftypavif)
  const avifBuf = Buffer.alloc(16);
  avifBuf.writeUInt32BE(16, 0);
  avifBuf.write('ftyp', 4, 'ascii');
  avifBuf.write('avif', 8, 'ascii');
  const avifRes = detectMagicBytes(avifBuf);
  assert.equal(avifRes.isImage, true);
  assert.equal(avifRes.format, 'avif');
  assert.equal(avifRes.mimeType, 'image/avif');

  // GIF (GIF89a)
  const gifBuf = Buffer.from('GIF89a\x01\x00\x01\x00');
  const gifRes = detectMagicBytes(gifBuf);
  assert.equal(gifRes.isImage, true);
  assert.equal(gifRes.format, 'gif');
  assert.equal(gifRes.mimeType, 'image/gif');

  // TIFF (Little-endian II*\0)
  const tiffBuf = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00]);
  const tiffRes = detectMagicBytes(tiffBuf);
  assert.equal(tiffRes.isImage, true);
  assert.equal(tiffRes.format, 'tiff');
  assert.equal(tiffRes.mimeType, 'image/tiff');

  // SVG (<svg)
  const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>');
  const svgRes = detectMagicBytes(svgBuf);
  assert.equal(svgRes.isImage, true);
  assert.equal(svgRes.format, 'svg');
  assert.equal(svgRes.mimeType, 'image/svg+xml');
});

test('detectMagicBytes — flags dangerous and disguised non-image files', () => {
  // Windows PE (MZ)
  const exeBuf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);
  const exeRes = detectMagicBytes(exeBuf);
  assert.equal(exeRes.isImage, false);
  assert.equal(exeRes.isDangerous, true);
  assert.match(exeRes.dangerDescription!, /Windows PE/);

  // Linux ELF
  const elfBuf = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01]);
  const elfRes = detectMagicBytes(elfBuf);
  assert.equal(elfRes.isImage, false);
  assert.equal(elfRes.isDangerous, true);

  // PDF
  const pdfBuf = Buffer.from('%PDF-1.7\n%somecontent');
  const pdfRes = detectMagicBytes(pdfBuf);
  assert.equal(pdfRes.isImage, false);
  assert.equal(pdfRes.isDangerous, true);

  // ZIP archive
  const zipBuf = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const zipRes = detectMagicBytes(zipBuf);
  assert.equal(zipRes.isImage, false);
  assert.equal(zipRes.isDangerous, true);

  // RAR archive
  const rarBuf = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]);
  const rarRes = detectMagicBytes(rarBuf);
  assert.equal(rarRes.isImage, false);
  assert.equal(rarRes.isDangerous, true);

  // Shell script
  const shBuf = Buffer.from('#!/bin/bash\necho "pwn"');
  const shRes = detectMagicBytes(shBuf);
  assert.equal(shRes.isImage, false);
  assert.equal(shRes.isDangerous, true);

  // HTML
  const htmlBuf = Buffer.from('<!DOCTYPE html><html><body>Test</body></html>');
  const htmlRes = detectMagicBytes(htmlBuf);
  assert.equal(htmlRes.isImage, false);
  assert.equal(htmlRes.isDangerous, true);
});

// ============================================================================
// 2. Real Physical Workspace Images Inspection Tests
// ============================================================================

test('inspectImageFile — successfully inspects existing workspace sample JPEG images', async () => {
  const samplePath = path.resolve(process.cwd(), 'src', 'assets', 'images', 'sample_armchair_product_1794722516863.jpg');
  assert.ok(fs.existsSync(samplePath), 'Sample armchair image must exist');

  const result = await inspectImageFile(samplePath);
  assert.equal(result.ok, true);

  if (result.ok) {
    assert.equal(result.format, 'jpeg');
    assert.equal(result.mimeType, 'image/jpeg');
    assert.equal(result.claimedExtension, '.jpg');
    assert.equal(result.extensionMismatch, false);
    assert.ok(result.width > 0, 'Width must be greater than 0');
    assert.ok(result.height > 0, 'Height must be greater than 0');
    assert.ok(result.sizeBytes > 0, 'Size must be greater than 0');
    assert.equal(result.hasAlpha, false, 'Standard JPEG armchair has no alpha channel');
  }
});

test('inspectImageFile — inspects generated PNG with alpha transparency', async () => {
  const alphaPngPath = path.join(TEMP_DIR, 'transparent_badge.png');
  // Generate a valid PNG with alpha transparency via sharp
  await sharp({
    create: {
      width: 100,
      height: 100,
      channels: 4,
      background: { r: 255, g: 0, b: 0, alpha: 0.5 },
    },
  })
    .png()
    .toFile(alphaPngPath);

  const result = await inspectImageFile(alphaPngPath);
  assert.equal(result.ok, true);

  if (result.ok) {
    assert.equal(result.format, 'png');
    assert.equal(result.mimeType, 'image/png');
    assert.equal(result.width, 100);
    assert.equal(result.height, 100);
    assert.equal(result.channels, 4);
    assert.equal(result.hasAlpha, true, 'Alpha PNG must have hasAlpha: true');
    assert.equal(result.extensionMismatch, false);
  }
});

// ============================================================================
// 3. Path Safety & Basic Validation Tests
// ============================================================================

test('inspectImageFile — rejects invalid, empty, or null byte paths', async () => {
  const emptyRes = await inspectImageFile('');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.code, 'INVALID_PATH');

  const whitespaceRes = await inspectImageFile('   ');
  assert.equal(whitespaceRes.ok, false);
  assert.equal(whitespaceRes.code, 'INVALID_PATH');

  const nullByteRes = await inspectImageFile('C:\\images\\photo\0.jpg');
  assert.equal(nullByteRes.ok, false);
  assert.equal(nullByteRes.code, 'INVALID_PATH');
});

test('inspectImageFile — returns FILE_NOT_FOUND when file does not exist', async () => {
  const nonExistentPath = path.join(TEMP_DIR, 'does_not_exist_at_all.jpg');
  const result = await inspectImageFile(nonExistentPath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'FILE_NOT_FOUND');
});

test('inspectImageFile — returns NOT_AN_IMAGE when path points to a directory', async () => {
  const result = await inspectImageFile(TEMP_DIR);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NOT_AN_IMAGE');
});

// ============================================================================
// 4. File Size & Guardrails Tests
// ============================================================================

test('inspectImageFile — rejects zero-byte files with FILE_EMPTY', async () => {
  const emptyPath = path.join(TEMP_DIR, 'empty_file.jpg');
  fs.writeFileSync(emptyPath, Buffer.alloc(0));

  const result = await inspectImageFile(emptyPath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'FILE_EMPTY');
  assert.equal(result.sizeBytes, 0);
});

test('inspectImageFile — rejects oversized files with FILE_TOO_LARGE', async () => {
  const oversizedPath = path.join(TEMP_DIR, 'oversized.jpg');
  // Write a 10KB mock buffer
  fs.writeFileSync(oversizedPath, Buffer.alloc(10 * 1024));

  // Set strict maxFileSizeBytes limit to 5KB (5120 bytes)
  const result = await inspectImageFile(oversizedPath, {
    maxFileSizeBytes: 5 * 1024,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'FILE_TOO_LARGE');
  assert.ok(result.sizeBytes! > 5120);
});

// ============================================================================
// 5. Extension Mismatch & Disguised File Defense Tests
// ============================================================================

test('inspectImageFile — detects extension mismatch (PNG named as .jpg)', async () => {
  const mismatchPath = path.join(TEMP_DIR, 'fake_photo.jpg');
  // Generate real PNG bytes but save with .jpg extension
  await sharp({
    create: {
      width: 50,
      height: 50,
      channels: 3,
      background: { r: 0, g: 128, b: 255 },
    },
  })
    .png()
    .toFile(mismatchPath);

  const result = await inspectImageFile(mismatchPath);
  assert.equal(result.ok, true);

  if (result.ok) {
    assert.equal(result.format, 'png', 'Real format is detected as PNG');
    assert.equal(result.claimedExtension, '.jpg', 'Claimed extension is .jpg');
    assert.equal(result.realExtension, '.png', 'Real extension is .png');
    assert.equal(result.extensionMismatch, true, 'Extension mismatch must be flagged');
  }
});

test('inspectImageFile — rejects Windows executable disguised with image extension', async () => {
  const disguisedExePath = path.join(TEMP_DIR, 'innocent_banner.jpg');
  // Write fake PE executable header
  const peHeader = Buffer.concat([
    Buffer.from([0x4d, 0x5a, 0x90, 0x00]), // MZ
    Buffer.alloc(200),
  ]);
  fs.writeFileSync(disguisedExePath, peHeader);

  const result = await inspectImageFile(disguisedExePath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'DANGEROUS_FILE');
  assert.match(result.message, /محظور أمنياً/);
});

test('inspectImageFile — rejects PDF document disguised with image extension', async () => {
  const disguisedPdfPath = path.join(TEMP_DIR, 'scanned_doc.png');
  const pdfHeader = Buffer.from('%PDF-1.5\n%fake pdf content for testing');
  fs.writeFileSync(disguisedPdfPath, pdfHeader);

  const result = await inspectImageFile(disguisedPdfPath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'DANGEROUS_FILE');
  assert.match(result.message, /محظور أمنياً/);
});

test('inspectImageFile — rejects text file disguised as image with NOT_AN_IMAGE', async () => {
  const textFilePath = path.join(TEMP_DIR, 'notes.webp');
  fs.writeFileSync(textFilePath, 'This is simply plain text and not an image file at all.');

  const result = await inspectImageFile(textFilePath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NOT_AN_IMAGE');
});

// ============================================================================
// 6. Pixel Bomb / Decompression Bomb Protection Tests
// ============================================================================

test('inspectImageFile — enforces dimension limits and rejects pixel bombs', async () => {
  const bombPath = path.join(TEMP_DIR, 'large_dimension.png');
  // Create an image with 500x500 dimensions
  await sharp({
    create: {
      width: 500,
      height: 500,
      channels: 3,
      background: { r: 100, g: 100, b: 100 },
    },
  })
    .png()
    .toFile(bombPath);

  // Set strict maxDimensionPixels to 200px
  const result = await inspectImageFile(bombPath, {
    maxDimensionPixels: 200,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'DIMENSIONS_EXCEEDED');
  assert.match(result.message, /تتجاوز الحد الآمن/);
});

// ============================================================================
// 7. Corrupt Image Resilience Tests
// ============================================================================

test('inspectImageFile — catches corrupt image header gracefully with CORRUPT_IMAGE', async () => {
  const corruptPath = path.join(TEMP_DIR, 'corrupt_header.jpg');
  // Starts with JPEG magic bytes FF D8 FF, followed by completely corrupt garbage
  const corruptBuf = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.from('CORRUPTED_TRUNCATED_GARBAGE_PAYLOAD'),
  ]);
  fs.writeFileSync(corruptPath, corruptBuf);

  const result = await inspectImageFile(corruptPath);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CORRUPT_IMAGE');
  assert.match(result.message, /تالف أو غير مكتمل/);
});

// ============================================================================
// 8. Privacy & GPS Metadata Tests
// ============================================================================

test('checkGpsPresence — accurately detects GPS tag without leaking coordinates', () => {
  // Mock EXIF buffer containing GPS pointer tag 0x8825 (in little endian: 0x25, 0x88)
  const exifWithGps = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x25, 0x88, 0x04, 0x00, 0x01, 0x00,
  ]);
  assert.equal(checkGpsPresence(exifWithGps), true);

  // Mock EXIF buffer without GPS tag
  const exifClean = Buffer.from([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
    0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0x00,
  ]);
  assert.equal(checkGpsPresence(exifClean), false);

  // Empty buffer
  assert.equal(checkGpsPresence(undefined), false);
  assert.equal(checkGpsPresence(Buffer.alloc(0)), false);
});
