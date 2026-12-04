import path from 'node:path';
import { Transform, type TransformCallback } from 'node:stream';

/**
 * Hard architectural limits for ZIP archive extraction and decompression.
 * Designed to thwart Zip Bombs, Zip Slip, and resource exhaustion attacks.
 */
export const ZIP_SECURITY_LIMITS = {
  /** Maximum number of entries allowed in a single archive */
  MAX_ENTRIES: 5_000,
  /** Maximum uncompressed size allowed for any single extracted file (250 MB) */
  MAX_SINGLE_FILE_BYTES: 250 * 1024 * 1024,
  /** Maximum total uncompressed size across all extracted files (2 GB) */
  MAX_TOTAL_UNCOMPRESSED_BYTES: 2 * 1024 * 1024 * 1024,
  /** Maximum allowable uncompressed-to-compressed expansion ratio */
  MAX_COMPRESSION_RATIO: 100,
  /** Minimum bytes read before triggering ratio checks to prevent false positives on tiny files */
  MIN_BYTES_FOR_RATIO_CHECK: 1024 * 1024, // 1 MB
  /** Maximum nested path depth to thwart deeply nested directory attacks */
  MAX_PATH_DEPTH: 32,
} as const;

/**
 * Windows reserved device names that cannot be created as files or directories
 * anywhere on a Windows filesystem regardless of extension or directory nesting.
 */
const WINDOWS_RESERVED_DEVICE_REGEX = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/**
 * Unix file mode bitmask constants stored in externalFileAttributes (upper 16 bits).
 */
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;
const S_IFREG = 0o100000;
const S_IFDIR = 0o040000;

export interface ZipEntryLike {
  fileName: string;
  uncompressedSize: number;
  compressedSize: number;
  externalFileAttributes?: number;
  isEncrypted?: () => boolean;
  canDecodeFileData?: () => boolean;
}

/**
 * Resolves and strictly validates a destination extraction path for a ZIP entry.
 *
 * Enforces:
 * 1. Rejection of Null Bytes (\0, %00).
 * 2. Rejection of absolute paths (POSIX '/' or Windows drive letters 'C:\').
 * 3. Rejection of SMB/UNC paths ('\\server\share').
 * 4. Rejection of NTFS Alternate Data Streams (colons in relative path).
 * 5. Rejection of Zip Slip traversal ('..' anywhere resolving outside destination).
 * 6. Rejection of Windows reserved device names (CON, NUL, AUX, COM1-9, LPT1-9) in any segment or stem.
 * 7. Rejection of trailing spaces or trailing dots on any path segment (NTFS auto-truncation exploit).
 * 8. Rejection of excessively deep nested paths (> 32 levels).
 *
 * @param destinationDir Absolute path of target destination directory.
 * @param rawEntryName The raw entry name from the ZIP header.
 * @returns Safe absolute destination path.
 */
export function getSafeExtractionPath(destinationDir: string, rawEntryName: string): string {
  if (!rawEntryName || typeof rawEntryName !== 'string') {
    throw new Error('ZIP_SECURITY_ERROR: Entry name must be a non-empty string');
  }

  // 1. Null byte detection
  if (rawEntryName.includes('\0') || rawEntryName.includes('%00')) {
    throw new Error('ZIP_SECURITY_ERROR: Null byte detected in entry path');
  }

  // 2. Reject absolute, drive letter, and UNC paths immediately
  if (/^([a-zA-Z]:|[\\/])/.test(rawEntryName)) {
    throw new Error(`ZIP_SECURITY_ERROR: Absolute, drive letter, or UNC paths are strictly forbidden: "${rawEntryName}"`);
  }
  if (rawEntryName.startsWith('\\\\') || rawEntryName.startsWith('//')) {
    throw new Error(`ZIP_SECURITY_ERROR: UNC path prefix forbidden: "${rawEntryName}"`);
  }

  // 3. Reject NTFS Alternate Data Streams (colons) in raw entry name
  if (rawEntryName.includes(':')) {
    throw new Error(`ZIP_SECURITY_ERROR: NTFS Alternate Data Stream (ADS) colon forbidden: "${rawEntryName}"`);
  }

  // 4. Normalize slashes to POSIX for safe uniform analysis
  const unified = rawEntryName.replace(/\\/g, '/');
  const normalized = path.posix.normalize(unified);

  // 5. Direct traversal check after POSIX normalization
  if (normalized === '..' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new Error(`ZIP_SECURITY_ERROR: Zip Slip traversal detected: "${rawEntryName}"`);
  }

  // 6. Split into individual segments and validate each segment
  const segments = normalized.split('/').filter(Boolean);

  if (segments.length === 0) {
    throw new Error('ZIP_SECURITY_ERROR: Empty or root path not extractable as a file');
  }

  if (segments.length > ZIP_SECURITY_LIMITS.MAX_PATH_DEPTH) {
    throw new Error(`ZIP_SECURITY_ERROR: Path depth (${segments.length}) exceeds maximum limit (${ZIP_SECURITY_LIMITS.MAX_PATH_DEPTH})`);
  }

  for (const segment of segments) {
    // Cannot be '..' or '.'
    if (segment === '..' || segment === '.') {
      throw new Error(`ZIP_SECURITY_ERROR: Invalid relative segment "${segment}"`);
    }

    // Windows NTFS strips trailing dots and spaces from folder/file names, causing silent collisions
    if (segment.endsWith(' ') || segment.endsWith('.')) {
      throw new Error(`ZIP_SECURITY_ERROR: Path segment with trailing space or dot forbidden on Windows: "${segment}"`);
    }

    // Check Windows reserved device names for the base stem before any dot
    const stem = segment.split('.')[0].toUpperCase().trim();
    if (WINDOWS_RESERVED_DEVICE_REGEX.test(stem)) {
      throw new Error(`ZIP_SECURITY_ERROR: Windows reserved device name in segment: "${segment}"`);
    }
  }

  // 7. Resolve against destination directory and verify boundary with path.relative
  const absoluteDest = path.resolve(destinationDir);
  const resolvedPath = path.resolve(absoluteDest, ...segments);
  const relative = path.relative(absoluteDest, resolvedPath);

  // Crucial Zip Slip boundary verification
  if (relative.startsWith('..') || path.isAbsolute(relative) || relative === '') {
    throw new Error(`ZIP_SECURITY_ERROR: Zip Slip escape detected: "${rawEntryName}"`);
  }

  // Additional sanity check for colons in the relative part (NTFS ADS)
  if (relative.includes(':')) {
    throw new Error(`ZIP_SECURITY_ERROR: NTFS Alternate Data Stream detected in relative path: "${relative}"`);
  }

  return resolvedPath;
}

/**
 * Validates a ZIP entry's attributes and metadata before any stream is opened or written.
 *
 * @param entry The ZIP entry metadata object.
 * @param destinationDir Optional destination directory to pre-validate extraction path.
 * @returns Object indicating if the entry is a directory and the validated safe path if destination was provided.
 */
export function validateZipEntry(
  entry: ZipEntryLike,
  destinationDir?: string
): { isDir: boolean; safePath?: string } {
  if (!entry || typeof entry !== 'object') {
    throw new Error('ZIP_SECURITY_ERROR: Invalid entry object supplied');
  }

  // 1. Encryption check
  if (typeof entry.isEncrypted === 'function' && entry.isEncrypted()) {
    throw new Error(`ZIP_SECURITY_ERROR: Encrypted entry forbidden: "${entry.fileName}"`);
  }

  // 2. Symlink & special device detection via externalFileAttributes (Unix upper 16 bits)
  if (typeof entry.externalFileAttributes === 'number') {
    const unixMode = (entry.externalFileAttributes >>> 16) & S_IFMT;
    if (unixMode !== 0) {
      if (unixMode === S_IFLNK) {
        throw new Error(`ZIP_SECURITY_ERROR: Symlink entry forbidden: "${entry.fileName}"`);
      }
      // Must be regular file or directory
      if (unixMode !== S_IFREG && unixMode !== S_IFDIR) {
        throw new Error(`ZIP_SECURITY_ERROR: Non-regular file entry type (mode 0o${unixMode.toString(8)}) forbidden: "${entry.fileName}"`);
      }
    }
  }

  // 3. Pre-check declared uncompressed size against single-file limit
  if (entry.uncompressedSize > ZIP_SECURITY_LIMITS.MAX_SINGLE_FILE_BYTES) {
    throw new Error(
      `ZIP_SECURITY_ERROR: Declared uncompressed size (${entry.uncompressedSize} bytes) exceeds maximum single file limit (${ZIP_SECURITY_LIMITS.MAX_SINGLE_FILE_BYTES} bytes)`
    );
  }

  const isDir = entry.fileName.endsWith('/') || entry.fileName.endsWith('\\');
  let safePath: string | undefined;

  if (destinationDir) {
    safePath = getSafeExtractionPath(destinationDir, entry.fileName);
  }

  return { isDir, safePath };
}

/**
 * Validates archive-level constraints (entry count and total declared uncompressed size).
 */
export function validateZipLimits(options: {
  entryCount: number;
  declaredTotalBytes?: number;
}): void {
  if (options.entryCount > ZIP_SECURITY_LIMITS.MAX_ENTRIES) {
    throw new Error(
      `ZIP_SECURITY_ERROR: Entry count (${options.entryCount}) exceeds maximum limit (${ZIP_SECURITY_LIMITS.MAX_ENTRIES})`
    );
  }
  if (
    options.declaredTotalBytes !== undefined &&
    options.declaredTotalBytes > ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES
  ) {
    throw new Error(
      `ZIP_SECURITY_ERROR: Declared total size (${options.declaredTotalBytes} bytes) exceeds maximum limit (${ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES} bytes)`
    );
  }
}

/**
 * Tracks cumulative statistics across multiple files in a ZIP extraction job.
 */
export class ZipCumulativeTracker {
  private totalBytes = 0;
  private entryCount = 0;

  recordEntry(): void {
    this.entryCount++;
    if (this.entryCount > ZIP_SECURITY_LIMITS.MAX_ENTRIES) {
      throw new Error(
        `ZIP_SECURITY_ERROR: Entry count (${this.entryCount}) exceeds maximum limit (${ZIP_SECURITY_LIMITS.MAX_ENTRIES})`
      );
    }
  }

  addBytes(bytes: number): void {
    this.totalBytes += bytes;
    if (this.totalBytes > ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(
        `ZIP_SECURITY_ERROR: Cumulative uncompressed bytes (${this.totalBytes}) exceeded limit (${ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES})`
      );
    }
  }

  getTotalBytes(): number {
    return this.totalBytes;
  }

  getEntryCount(): number {
    return this.entryCount;
  }
}

export interface ZipByteTrackerOptions {
  compressedSize?: number;
  maxSingleFileBytes?: number;
  maxTotalBytes?: number;
  maxRatio?: number;
  cumulativeTracker?: ZipCumulativeTracker;
  onBytesChunk?: (chunkLength: number) => void;
}

/**
 * PassThrough / Transform stream that monitors uncompressed byte streams in real time.
 * Enforces single-file limits, cumulative limits, and compression expansion ratio limits
 * independently of header claims.
 */
export class ZipByteTracker extends Transform {
  private entryBytesRead = 0;
  private readonly compressedSize: number;
  private readonly maxSingleFileBytes: number;
  private readonly maxTotalBytes: number;
  private readonly maxRatio: number;
  private readonly cumulativeTracker?: ZipCumulativeTracker;
  private readonly onBytesChunk?: (chunkLength: number) => void;

  constructor(options: ZipByteTrackerOptions = {}) {
    super();
    this.compressedSize = options.compressedSize ?? 0;
    this.maxSingleFileBytes = options.maxSingleFileBytes ?? ZIP_SECURITY_LIMITS.MAX_SINGLE_FILE_BYTES;
    this.maxTotalBytes = options.maxTotalBytes ?? ZIP_SECURITY_LIMITS.MAX_TOTAL_UNCOMPRESSED_BYTES;
    this.maxRatio = options.maxRatio ?? ZIP_SECURITY_LIMITS.MAX_COMPRESSION_RATIO;
    this.cumulativeTracker = options.cumulativeTracker;
    this.onBytesChunk = options.onBytesChunk;
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback): void {
    const chunkLength = chunk.length;
    this.entryBytesRead += chunkLength;

    // 1. Single file byte limit check
    if (this.entryBytesRead > this.maxSingleFileBytes) {
      const err = new Error(
        `ZIP_SECURITY_ERROR: Single file uncompressed size (${this.entryBytesRead}) exceeded limit (${this.maxSingleFileBytes})`
      );
      this.destroy(err);
      return callback(err);
    }

    // 2. Cumulative byte check via tracker if provided
    if (this.cumulativeTracker) {
      try {
        this.cumulativeTracker.addBytes(chunkLength);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        this.destroy(error);
        return callback(error);
      }
    }

    if (typeof this.onBytesChunk === 'function') {
      this.onBytesChunk(chunkLength);
    }

    // 3. Compression ratio / Zip Bomb check
    if (this.compressedSize > 0 && this.entryBytesRead > ZIP_SECURITY_LIMITS.MIN_BYTES_FOR_RATIO_CHECK) {
      const ratio = this.entryBytesRead / this.compressedSize;
      if (ratio > this.maxRatio) {
        const err = new Error(
          `ZIP_SECURITY_ERROR: Zip Bomb detected! Expansion ratio (${ratio.toFixed(1)}:1) exceeded maximum (${this.maxRatio}:1)`
        );
        this.destroy(err);
        return callback(err);
      }
    }

    this.push(chunk);
    callback();
  }

  getEntryBytesRead(): number {
    return this.entryBytesRead;
  }
}

/**
 * Factory function to create a new ZipByteTracker instance.
 */
export function createZipByteTracker(options?: ZipByteTrackerOptions): ZipByteTracker {
  return new ZipByteTracker(options);
}
