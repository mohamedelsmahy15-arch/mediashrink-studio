import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  getSafeExtractionPath,
  validateZipEntry,
  validateZipLimits,
  createZipByteTracker,
  ZipCumulativeTracker,
  ZIP_SECURITY_LIMITS,
} from '../electron/zip/zipSecurity.js';

const DEST_DIR = path.resolve('E:/Mediashrink Studio/temp-extract');

test('S-05-03 Security 01: Normal valid paths, subdirectories, and standard filenames', () => {
  const p1 = getSafeExtractionPath(DEST_DIR, 'photo.jpg');
  assert.equal(p1, path.resolve(DEST_DIR, 'photo.jpg'));

  const p2 = getSafeExtractionPath(DEST_DIR, 'subfolder/gallery/photo-2.png');
  assert.equal(p2, path.resolve(DEST_DIR, 'subfolder/gallery/photo-2.png'));

  // Mixed slashes normalized cleanly
  const p3 = getSafeExtractionPath(DEST_DIR, 'subfolder\\gallery/photo-3.webp');
  assert.equal(p3, path.resolve(DEST_DIR, 'subfolder/gallery/photo-3.webp'));

  // Dots in filename before extension
  const p4 = getSafeExtractionPath(DEST_DIR, 'my.archive.backup.tar.gz');
  assert.equal(p4, path.resolve(DEST_DIR, 'my.archive.backup.tar.gz'));
});

test('S-05-03 Security 02: Zip Slip traversal attempts with ../../ rejected', () => {
  const attacks = [
    '../../evil.bat',
    '../evil.exe',
    'subfolder/../../outside.txt',
    'subfolder/../../../outside.txt',
    'a/b/c/../../../../etc/passwd',
    '..',
    '../',
    'foo/../../bar',
  ];

  for (const attack of attacks) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, attack),
      /ZIP_SECURITY_ERROR/i,
      `Expected attack "${attack}" to be blocked`
    );
  }
});

test('S-05-03 Security 03: Absolute paths and drive letters rejected', () => {
  const absolutePaths = [
    '/etc/passwd',
    '/Windows/System32/cmd.exe',
    '\\Windows\\System32\\cmd.exe',
    'C:\\Windows\\System32\\cmd.exe',
    'C:/Windows/System32/cmd.exe',
    'D:\\Data\\secret.txt',
    'e:/Mediashrink/other.txt',
  ];

  for (const abs of absolutePaths) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, abs),
      /ZIP_SECURITY_ERROR: (Absolute, drive letter, or UNC paths are strictly forbidden|Zip Slip)/i,
      `Expected absolute path "${abs}" to be blocked`
    );
  }
});

test('S-05-03 Security 04: UNC and SMB network paths rejected', () => {
  const uncPaths = [
    '\\\\server\\share\\evil.exe',
    '\\\\192.168.1.1\\public\\file.txt',
    '//attacker.com/share/payload.dll',
    '\\\\?\\C:\\Windows\\System32',
  ];

  for (const unc of uncPaths) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, unc),
      /ZIP_SECURITY_ERROR/i,
      `Expected UNC path "${unc}" to be blocked`
    );
  }
});

test('S-05-03 Security 05: NTFS Alternate Data Streams (ADS) colons rejected', () => {
  const adsAttacks = [
    'image.jpg:hidden_stream',
    'document.pdf:$DATA',
    'folder:stream/file.txt',
    'sub/nested.txt:evil.exe',
    ':stream',
    'file.txt:ads:$INDEX_ALLOCATION',
  ];

  for (const ads of adsAttacks) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, ads),
      /ZIP_SECURITY_ERROR: (NTFS Alternate Data Stream|Absolute)/i,
      `Expected ADS path "${ads}" to be blocked`
    );
  }
});

test('S-05-03 Security 06: Null Byte injection rejected', () => {
  const nullByteAttacks = [
    'valid.jpg\0.exe',
    'folder\0/file.txt',
    'image.png%00.bat',
    '%00evil.exe',
  ];

  for (const nb of nullByteAttacks) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, nb),
      /ZIP_SECURITY_ERROR: Null byte detected in entry path/i,
      `Expected null byte attack "${nb}" to be blocked`
    );
  }
});

test('S-05-03 Security 07: Windows Reserved Device Names (CON, NUL, AUX, COM1-9, LPT1-9) rejected', () => {
  const reservedNames = [
    'CON',
    'con',
    'PRN',
    'prn',
    'AUX',
    'aux',
    'NUL',
    'nul',
    'COM1',
    'com1',
    'COM9',
    'LPT1',
    'lpt9',
    // With extensions
    'con.txt',
    'NUL.jpg',
    'aux.tar.gz',
    'com3.json',
    // Inside subdirectories
    'subfolder/CON/file.txt',
    'gallery/aux.png',
    'deep/nested/path/nul.dat',
  ];

  for (const name of reservedNames) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, name),
      /ZIP_SECURITY_ERROR: Windows reserved device name in segment/i,
      `Expected reserved device name "${name}" to be blocked`
    );
  }
});

test('S-05-03 Security 08: Trailing dots and spaces on segments rejected (NTFS auto-truncation exploit)', () => {
  const trailingAttacks = [
    'file.txt.',
    'folder./file.txt',
    'evil.bat ',
    'folder /file.txt',
    'subfolder /nested/file.txt',
    'trailing-space /',
    'trailing-dot./',
  ];

  for (const trailing of trailingAttacks) {
    assert.throws(
      () => getSafeExtractionPath(DEST_DIR, trailing),
      /ZIP_SECURITY_ERROR: Path segment with trailing space or dot forbidden on Windows/i,
      `Expected trailing dot/space "${trailing}" to be blocked`
    );
  }
});

test('S-05-03 Security 09: Symlinks and special device entries rejected via validateZipEntry', () => {
  // Unix symlink mode: 0o120777 -> top 16 bits: 0o120000
  const symlinkEntry = {
    fileName: 'symlink_to_etc',
    uncompressedSize: 12,
    compressedSize: 12,
    externalFileAttributes: 0o120777 << 16,
  };

  assert.throws(
    () => validateZipEntry(symlinkEntry, DEST_DIR),
    /ZIP_SECURITY_ERROR: Symlink entry forbidden/i
  );

  // Unix FIFO/Pipe mode: 0o010644
  const fifoEntry = {
    fileName: 'named_pipe',
    uncompressedSize: 0,
    compressedSize: 0,
    externalFileAttributes: 0o010644 << 16,
  };

  assert.throws(
    () => validateZipEntry(fifoEntry, DEST_DIR),
    /ZIP_SECURITY_ERROR: Non-regular file entry type/i
  );

  // Encrypted entry rejected
  const encryptedEntry = {
    fileName: 'secret.txt',
    uncompressedSize: 100,
    compressedSize: 80,
    isEncrypted: () => true,
  };

  assert.throws(
    () => validateZipEntry(encryptedEntry, DEST_DIR),
    /ZIP_SECURITY_ERROR: Encrypted entry forbidden/i
  );

  // Regular valid entry passes
  const validEntry = {
    fileName: 'valid.png',
    uncompressedSize: 1024,
    compressedSize: 800,
    externalFileAttributes: 0o100644 << 16,
  };

  const res = validateZipEntry(validEntry, DEST_DIR);
  assert.equal(res.isDir, false);
  assert.equal(res.safePath, path.resolve(DEST_DIR, 'valid.png'));
});

test('S-05-03 Security 10: Maximum entry count limits enforced', () => {
  // 5000 passes
  assert.doesNotThrow(() => validateZipLimits({ entryCount: 5000 }));

  // 5001 fails
  assert.throws(
    () => validateZipLimits({ entryCount: 5001 }),
    /ZIP_SECURITY_ERROR: Entry count \(5001\) exceeds maximum limit/i
  );

  // ZipCumulativeTracker enforces entry count incrementally
  const tracker = new ZipCumulativeTracker();
  for (let i = 0; i < 5000; i++) {
    tracker.recordEntry();
  }
  assert.equal(tracker.getEntryCount(), 5000);

  // 5001st throws
  assert.throws(
    () => tracker.recordEntry(),
    /ZIP_SECURITY_ERROR: Entry count \(5001\) exceeds maximum limit/i
  );
});

test('S-05-03 Security 11: Single file uncompressed size limit enforced in metadata and stream', async () => {
  // Declared size exceeding 250 MB fails pre-check
  const oversizedEntry = {
    fileName: 'huge.bin',
    uncompressedSize: ZIP_SECURITY_LIMITS.MAX_SINGLE_FILE_BYTES + 1,
    compressedSize: 1000,
  };

  assert.throws(
    () => validateZipEntry(oversizedEntry, DEST_DIR),
    /ZIP_SECURITY_ERROR: Declared uncompressed size .* exceeds maximum single file limit/i
  );

  // Stream tracker enforces limit during actual streaming regardless of declaration
  const tracker = createZipByteTracker({
    maxSingleFileBytes: 1024, // 1 KB limit for fast unit testing
  });

  const readable = new Readable({
    read() {
      // Push 512 bytes twice (1024 B total - allowed), then another 100 bytes (exceeds)
      this.push(Buffer.alloc(512));
      this.push(Buffer.alloc(512));
      this.push(Buffer.alloc(100)); // Should trigger overflow
      this.push(null);
    },
  });

  await assert.rejects(
    async () => {
      for await (const _chunk of readable.pipe(tracker)) {
        // draining
      }
    },
    /ZIP_SECURITY_ERROR: Single file uncompressed size .* exceeded limit/i
  );
});

test('S-05-03 Security 12: Cumulative total uncompressed size limit enforced', async () => {
  // Declared total size exceeding 2 GB fails pre-check
  assert.throws(
    () =>
      validateZipLimits({
        entryCount: 10,
        declaredTotalBytes: ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES + 1,
      }),
    /ZIP_SECURITY_ERROR: Declared total size .* exceeds maximum limit/i
  );

  // Cumulative tracker catches stream overflow across multiple files
  const cumulative = new ZipCumulativeTracker();
  cumulative.addBytes(100 * 1024 * 1024); // 100 MB
  cumulative.addBytes(500 * 1024 * 1024); // 600 MB total
  assert.equal(cumulative.getTotalBytes(), 600 * 1024 * 1024);

  // Stream tracker connected to cumulative tracker aborts when total limit reached
  const smallLimitCumulative = new ZipCumulativeTracker();
  smallLimitCumulative.addBytes(2 * 1024 * 1024 * 1024 - 500); // 500 bytes before 2GB limit

  const streamTracker = createZipByteTracker({
    cumulativeTracker: smallLimitCumulative,
  });

  const readable = new Readable({
    read() {
      this.push(Buffer.alloc(400)); // Still under 2GB
      this.push(Buffer.alloc(200)); // Exceeds 2GB!
      this.push(null);
    },
  });

  await assert.rejects(
    async () => {
      for await (const _chunk of readable.pipe(streamTracker)) {
        // draining
      }
    },
    /ZIP_SECURITY_ERROR: Cumulative uncompressed bytes .* exceeded limit/i
  );
});

test('S-05-03 Security 13: Zip Bomb compression ratio limit enforced', async () => {
  // Test tracker with 100:1 ratio limit
  const bombTracker = createZipByteTracker({
    compressedSize: 1000, // 1 KB compressed
    maxRatio: 100, // 100:1 max ratio allowed (100 KB max)
  });

  // Manually override min threshold for ratio test so it triggers on small test chunks
  // by pushing chunks exceeding ratio
  const customTracker = createZipByteTracker({
    compressedSize: 100, // 100 bytes compressed
    maxRatio: 5, // 5:1 max ratio -> max 500 bytes uncompressed
  });

  // Emit 600 bytes uncompressed against 100 bytes compressed (ratio 6:1 > 5:1)
  const readable = new Readable({
    read() {
      this.push(Buffer.alloc(300));
      this.push(Buffer.alloc(400)); // 700 bytes total > 500 bytes allowed
      this.push(null);
    },
  });

  // For testing ratio check, temporarily configure low MIN_BYTES threshold via tracker options
  const strictRatioTracker = createZipByteTracker({
    compressedSize: 1024,
    maxRatio: 2,
    maxSingleFileBytes: 10 * 1024 * 1024,
  });

  // Simulate pushing chunk that triggers the ratio guard
  // Pushing 2 MB uncompressed for 1024 bytes compressed (Ratio: ~2000:1)
  const hugeExpansion = new Readable({
    read() {
      this.push(Buffer.alloc(1024 * 1024 + 100)); // Exceeds 1 MB threshold and 2:1 ratio
      this.push(null);
    },
  });

  await assert.rejects(
    async () => {
      for await (const _chunk of hugeExpansion.pipe(strictRatioTracker)) {
        // draining
      }
    },
    /ZIP_SECURITY_ERROR: Zip Bomb detected! Expansion ratio .* exceeded maximum/i
  );
});

test('S-05-03 Security 14: Arabic and UTF-8 filenames handled correctly and cleanly', () => {
  const arabicPaths = [
    'صور_المنتجات_2026/كرسي_خشبي_فاخر.jpg',
    'أرشيف-الوثائق/ملف-التقرير-السنوي.png',
    'تصاميم/واجهة_المستخدم_عربي.webp',
    'مجلد فرعي 1/مجلد فرعي 2/صورة_طبيعية.jpeg',
    'مستندات/وثيقة (نسخة نهائية).pdf',
  ];

  for (const arPath of arabicPaths) {
    const resolved = getSafeExtractionPath(DEST_DIR, arPath);
    assert.ok(resolved.startsWith(DEST_DIR));
    // Verify Arabic characters preserved in the resolved path
    assert.ok(resolved.includes('صور_المنتجات_2026') || resolved.includes('أرشيف-الوثائق') || resolved.includes('تصاميم') || resolved.includes('مجلد فرعي 1') || resolved.includes('مستندات'));
  }
});

test('S-05-03 Security 15: Maximum path depth limits enforced (Deep nested paths)', () => {
  // Depth 30 (allowed <= 32)
  const safeDepth = Array.from({ length: 30 }, (_, i) => `dir${i}`).join('/') + '/file.txt';
  assert.doesNotThrow(() => getSafeExtractionPath(DEST_DIR, safeDepth));

  // Depth 35 (rejected > 32)
  const deepDepth = Array.from({ length: 35 }, (_, i) => `dir${i}`).join('/') + '/file.txt';
  assert.throws(
    () => getSafeExtractionPath(DEST_DIR, deepDepth),
    /ZIP_SECURITY_ERROR: Path depth \(36\) exceeds maximum limit \(32\)/i
  );
});
