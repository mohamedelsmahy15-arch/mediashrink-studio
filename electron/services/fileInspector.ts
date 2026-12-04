/**
 * MediaShrink Studio — File Inspector Service
 * Stage: S-02-B / Gate G3 (P0: Single Image Vertical Slice)
 *
 * Dedicated security-first image inspection engine.
 * Responsibilities:
 * 1. Validates physical file existence, path safety, and file size guardrails.
 * 2. Magic Bytes Inspection: Detects file signature independently of filename/extension.
 * 3. Disguised/Polyglot File Defense: Instantly rejects executables (PE/ELF/Mach-O),
 *    archives (ZIP/RAR/7z), documents (PDF/HTML), and scripts disguised as images.
 * 4. Extension Mismatch Detection: Flags discrepancies between file extension and actual bytes.
 * 5. Deep Sharp Metadata Inspection: Safely decodes image dimensions, channels, and format.
 * 6. Pixel Bomb / Decompression Bomb Protection: Enforces strict input pixel ceiling.
 * 7. Privacy & EXIF Inspection: Identifies GPS tags and ICC profiles without leaking coordinates.
 * 8. Zero-Crash Guarantee: Catches and sanitizes corrupted image streams safely.
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

// ============================================================================
// 1. Constants & Configuration Defaults
// ============================================================================

export const DEFAULT_MAX_FILE_SIZE_BYTES = 104_857_600; // 100 MB
export const DEFAULT_MAX_DIMENSION_PIXELS = 16_384;      // 16,384 px per edge
export const DEFAULT_LIMIT_INPUT_PIXELS = 268_402_689;   // ~16384 x 16384 max pixels

export type SupportedImageFormat =
  | 'jpeg'
  | 'png'
  | 'webp'
  | 'avif'
  | 'gif'
  | 'tiff'
  | 'svg';

export const SUPPORTED_FORMAT_EXTENSIONS: Readonly<Record<SupportedImageFormat, readonly string[]>> = {
  jpeg: ['.jpg', '.jpeg', '.jpe', '.jfif'],
  png: ['.png'],
  webp: ['.webp'],
  avif: ['.avif'],
  gif: ['.gif'],
  tiff: ['.tif', '.tiff'],
  svg: ['.svg'],
};

export const FORMAT_MIME_TYPES: Readonly<Record<SupportedImageFormat, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
};

// ============================================================================
// 2. Types & Interfaces
// ============================================================================

export type InspectionErrorCode =
  | 'INVALID_PATH'
  | 'FILE_NOT_FOUND'
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'DANGEROUS_FILE'
  | 'NOT_AN_IMAGE'
  | 'UNSUPPORTED_FORMAT'
  | 'CORRUPT_IMAGE'
  | 'DIMENSIONS_EXCEEDED'
  | 'INTERNAL_ERROR';

export interface ImageInspectionSuccess {
  ok: true;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  format: SupportedImageFormat;
  mimeType: string;
  claimedExtension: string;
  realExtension: string;
  extensionMismatch: boolean;
  width: number;
  height: number;
  channels: number;
  hasAlpha: boolean;
  hasProfile: boolean;
  hasGps: boolean;
  space?: string;
  density?: number;
}

export interface ImageInspectionFailure {
  ok: false;
  filePath: string;
  fileName: string;
  code: InspectionErrorCode;
  message: string;
  sizeBytes?: number;
  claimedExtension?: string;
  detectedFormat?: string;
}

export type ImageInspectionResult = ImageInspectionSuccess | ImageInspectionFailure;

export interface FileInspectorOptions {
  maxFileSizeBytes?: number;
  maxDimensionPixels?: number;
  limitInputPixels?: number;
}

export interface MagicBytesResult {
  isImage: boolean;
  format: SupportedImageFormat | 'unknown';
  mimeType: string;
  isDangerous: boolean;
  dangerDescription?: string;
}

// ============================================================================
// 3. Magic Bytes Detection (File Signature Analysis)
// ============================================================================

/**
 * Inspects raw initial bytes of a file buffer to identify its actual format.
 * Strictly independent of file extension or operating system metadata.
 */
export function detectMagicBytes(buffer: Buffer): MagicBytesResult {
  if (!buffer || buffer.length === 0) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/octet-stream',
      isDangerous: false,
    };
  }

  // --------------------------------------------------------------------------
  // A. Disguised Executable & High-Risk File Signatures (Immediate Rejection)
  // --------------------------------------------------------------------------

  // Windows PE Executable (EXE / DLL / SYS / SCR): "MZ" (0x4D, 0x5A)
  if (buffer.length >= 2 && buffer[0] === 0x4D && buffer[1] === 0x5A) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/x-dosexec',
      isDangerous: true,
      dangerDescription: 'Windows PE executable binary (MZ header)',
    };
  }

  // Linux ELF Executable: 0x7F 'E' 'L' 'F' (0x7F, 0x45, 0x4C, 0x46)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x7F &&
    buffer[1] === 0x45 &&
    buffer[2] === 0x4C &&
    buffer[3] === 0x46
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/x-executable',
      isDangerous: true,
      dangerDescription: 'Linux ELF executable binary',
    };
  }

  // macOS Mach-O Binary: 0xFEEDFACE, 0xFEEDFACF, 0xCEFAEDFE, 0xCFFAEDFE
  if (buffer.length >= 4) {
    const magic32 = buffer.readUInt32BE(0);
    if (
      magic32 === 0xfeedface ||
      magic32 === 0xfeedfacf ||
      magic32 === 0xcefaedfe ||
      magic32 === 0xcffaedfe
    ) {
      return {
        isImage: false,
        format: 'unknown',
        mimeType: 'application/x-mach-binary',
        isDangerous: true,
        dangerDescription: 'macOS Mach-O executable binary',
      };
    }
  }

  // PDF Document: "%PDF-" (0x25, 0x50, 0x44, 0x46, 0x2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/pdf',
      isDangerous: true,
      dangerDescription: 'PDF document disguised as image',
    };
  }

  // ZIP Archive: "PK\x03\x04" (0x50, 0x4B, 0x03, 0x04)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4B &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/zip',
      isDangerous: true,
      dangerDescription: 'ZIP archive disguised as image',
    };
  }

  // RAR Archive: "Rar!\x1A\x07" (0x52, 0x61, 0x72, 0x21, 0x1A, 0x07)
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x61 &&
    buffer[2] === 0x72 &&
    buffer[3] === 0x21 &&
    buffer[4] === 0x1a &&
    buffer[5] === 0x07
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/x-rar-compressed',
      isDangerous: true,
      dangerDescription: 'RAR archive disguised as image',
    };
  }

  // 7z Archive: "7z\xBC\xAF\x27\x1C" (0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C)
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x37 &&
    buffer[1] === 0x7A &&
    buffer[2] === 0xbc &&
    buffer[3] === 0xaf &&
    buffer[4] === 0x27 &&
    buffer[5] === 0x1c
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'application/x-7z-compressed',
      isDangerous: true,
      dangerDescription: '7-Zip archive disguised as image',
    };
  }

  // Shell Script Shebang: "#!" (0x23, 0x21)
  if (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'text/x-shellscript',
      isDangerous: true,
      dangerDescription: 'Shell script disguised as image',
    };
  }

  // --------------------------------------------------------------------------
  // B. Supported Image File Signatures
  // --------------------------------------------------------------------------

  // 1. JPEG: FF D8 FF
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return {
      isImage: true,
      format: 'jpeg',
      mimeType: FORMAT_MIME_TYPES.jpeg,
      isDangerous: false,
    };
  }

  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return {
      isImage: true,
      format: 'png',
      mimeType: FORMAT_MIME_TYPES.png,
      isDangerous: false,
    };
  }

  // 3. WebP: 'RIFF' .... 'WEBP'
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // 'R'
    buffer[1] === 0x49 && // 'I'
    buffer[2] === 0x46 && // 'F'
    buffer[3] === 0x46 && // 'F'
    buffer[8] === 0x57 && // 'W'
    buffer[9] === 0x45 && // 'E'
    buffer[10] === 0x42 && // 'B'
    buffer[11] === 0x50 // 'P'
  ) {
    return {
      isImage: true,
      format: 'webp',
      mimeType: FORMAT_MIME_TYPES.webp,
      isDangerous: false,
    };
  }

  // 4. AVIF: 'ftyp' at bytes 4..7 and 'avif' / 'avis' / 'mif1' brand at bytes 8..11
  if (
    buffer.length >= 12 &&
    buffer[4] === 0x66 && // 'f'
    buffer[5] === 0x74 && // 't'
    buffer[6] === 0x79 && // 'y'
    buffer[7] === 0x70 // 'p'
  ) {
    const brand = buffer.toString('ascii', 8, 12);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1' || brand === 'miaf') {
      return {
        isImage: true,
        format: 'avif',
        mimeType: FORMAT_MIME_TYPES.avif,
        isDangerous: false,
      };
    }
  }

  // 5. GIF: 'GIF87a' or 'GIF89a'
  if (
    buffer.length >= 6 &&
    buffer[0] === 0x47 && // 'G'
    buffer[1] === 0x49 && // 'I'
    buffer[2] === 0x46 && // 'F'
    buffer[3] === 0x38 && // '8'
    (buffer[4] === 0x37 || buffer[4] === 0x39) && // '7' or '9'
    buffer[5] === 0x61 // 'a'
  ) {
    return {
      isImage: true,
      format: 'gif',
      mimeType: FORMAT_MIME_TYPES.gif,
      isDangerous: false,
    };
  }

  // 6. TIFF: 'II*\0' (Little-endian 0x49 0x49 0x2A 0x00) or 'MM\0*' (Big-endian 0x4D 0x4D 0x00 0x2A)
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    return {
      isImage: true,
      format: 'tiff',
      mimeType: FORMAT_MIME_TYPES.tiff,
      isDangerous: false,
    };
  }

  // 7. SVG: XML or SVG tag inside first 512 bytes (supports BOM & leading comments)
  const textPrefix = buffer
    .slice(0, Math.min(buffer.length, 512))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trim();
  const lowerPrefix = textPrefix.toLowerCase();
  if (
    lowerPrefix.startsWith('<svg') ||
    (lowerPrefix.startsWith('<?xml') && lowerPrefix.includes('<svg')) ||
    (lowerPrefix.startsWith('<!--') && lowerPrefix.includes('<svg')) ||
    lowerPrefix.includes('xmlns="http://www.w3.org/2000/svg"')
  ) {
    return {
      isImage: true,
      format: 'svg',
      mimeType: FORMAT_MIME_TYPES.svg,
      isDangerous: false,
    };
  }

  // HTML or other non-image text:
  if (
    textPrefix.toLowerCase().startsWith('<!doctype html') ||
    textPrefix.toLowerCase().startsWith('<html')
  ) {
    return {
      isImage: false,
      format: 'unknown',
      mimeType: 'text/html',
      isDangerous: true,
      dangerDescription: 'HTML document disguised as image',
    };
  }

  return {
    isImage: false,
    format: 'unknown',
    mimeType: 'application/octet-stream',
    isDangerous: false,
  };
}

// ============================================================================
// 4. EXIF & Privacy Inspection (GPS / ICC Detection)
// ============================================================================

/**
 * Checks for the presence of GPS metadata without extracting, parsing, or logging
 * the sensitive latitude/longitude coordinates themselves.
 */
export function checkGpsPresence(exifBuffer?: Buffer, xmpBuffer?: Buffer): boolean {
  // Check EXIF binary buffer
  if (exifBuffer && exifBuffer.length > 8) {
    // Search for GPS IFD Pointer Tag 0x8825 (34853)
    // In little-endian: 0x25 0x88. In big-endian: 0x88 0x25.
    const len = exifBuffer.length;
    for (let i = 0; i < len - 4; i++) {
      if (
        (exifBuffer[i] === 0x25 && exifBuffer[i + 1] === 0x88) ||
        (exifBuffer[i] === 0x88 && exifBuffer[i + 1] === 0x25)
      ) {
        return true;
      }
    }

    // Direct ASCII "GPS " tag block check
    const exifAscii = exifBuffer.toString('binary');
    if (exifAscii.includes('GPS ') || exifAscii.includes('GPS\0')) {
      return true;
    }
  }

  // Check XMP buffer if available
  if (xmpBuffer && xmpBuffer.length > 0) {
    const xmpText = xmpBuffer.toString('utf8');
    if (
      xmpText.includes('GPSLatitude') ||
      xmpText.includes('GPSLongitude') ||
      xmpText.includes('http://www.w3.org/2003/01/geo/wgs84_pos#')
    ) {
      return true;
    }
  }

  return false;
}

// ============================================================================
// 5. Main Image Inspection Engine
// ============================================================================

/**
 * Inspects an image file thoroughly before allowing it into the processing pipeline.
 *
 * @param filePath Full absolute path to the target file
 * @param options Inspection configuration parameters and limits
 */
export async function inspectImageFile(
  filePath: string,
  options: FileInspectorOptions = {}
): Promise<ImageInspectionResult> {
  const maxFileSizeBytes = options.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES;
  const maxDimensionPixels = options.maxDimensionPixels ?? DEFAULT_MAX_DIMENSION_PIXELS;
  const limitInputPixels = options.limitInputPixels ?? DEFAULT_LIMIT_INPUT_PIXELS;

  // 1. Path Safety & Basic Validation
  if (!filePath || typeof filePath !== 'string' || filePath.trim() === '') {
    return {
      ok: false,
      filePath: String(filePath || ''),
      fileName: '',
      code: 'INVALID_PATH',
      message: 'مسار الملف فارغ أو غير صالح (Invalid file path).',
    };
  }

  // Reject null bytes immediately
  if (filePath.includes('\0')) {
    return {
      ok: false,
      filePath,
      fileName: '',
      code: 'INVALID_PATH',
      message: 'المسار يحتوي على بايت فارغ محظور أمنياً (Null byte detected).',
    };
  }

  const normalizedPath = path.normalize(filePath);
  const fileName = path.basename(normalizedPath);
  const claimedExt = path.extname(normalizedPath).toLowerCase();

  // 2. Physical File Existence & Type Check
  let stat: fs.Stats;
  try {
    stat = fs.statSync(normalizedPath);
  } catch (err: any) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      claimedExtension: claimedExt,
      code: 'FILE_NOT_FOUND',
      message: `الملف غير موجود على القرص: ${err?.code === 'ENOENT' ? 'لم يتم العثور على المسار' : err.message}`,
    };
  }

  if (!stat.isFile()) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      claimedExtension: claimedExt,
      code: 'NOT_AN_IMAGE',
      message: 'المسار المحدد ليس ملفاً عادياً (ليس ملفاً قياسياً أو مجلد).',
    };
  }

  const sizeBytes = stat.size;

  // 3. Size Limits Guardrails
  if (sizeBytes === 0) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes: 0,
      claimedExtension: claimedExt,
      code: 'FILE_EMPTY',
      message: 'الملف فارغ بحجم 0 بايت ولا يحتوي على بيانات صورة.',
    };
  }

  if (sizeBytes > maxFileSizeBytes) {
    const maxMb = Math.round(maxFileSizeBytes / (1024 * 1024));
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      code: 'FILE_TOO_LARGE',
      message: `حجم الملف (${(sizeBytes / (1024 * 1024)).toFixed(1)} MB) يتجاوز الحد الأقصى المسموح به (${maxMb} MB).`,
    };
  }

  // 4. Magic Bytes Inspection (Read Initial 512 Bytes)
  let headerBuf: Buffer;
  let fd: number | null = null;
  try {
    fd = fs.openSync(normalizedPath, 'r');
    const bytesToRead = Math.min(sizeBytes, 512);
    headerBuf = Buffer.alloc(bytesToRead);
    fs.readSync(fd, headerBuf, 0, bytesToRead, 0);
  } catch (err: any) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      code: 'INTERNAL_ERROR',
      message: `تعذرت قراءة ترويسة الملف: ${err.message}`,
    };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Silently handle close failure
      }
    }
  }

  const magic = detectMagicBytes(headerBuf);

  if (magic.isDangerous) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      detectedFormat: magic.mimeType,
      code: 'DANGEROUS_FILE',
      message: `الملف محظور أمنياً: يحتوي على ترويسة ملف تنفيذي أو وثيقة خطرة (${magic.dangerDescription}).`,
    };
  }

  if (!magic.isImage || magic.format === 'unknown') {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      detectedFormat: 'unknown',
      code: 'NOT_AN_IMAGE',
      message: 'محتوى الملف لا يطابق أي صيغة صورة مدعومة؛ تم رفضه وبقي الأصل سليماً.',
    };
  }

  const realFormat = magic.format as SupportedImageFormat;
  const validExtensions = SUPPORTED_FORMAT_EXTENSIONS[realFormat];
  const realExtension = validExtensions[0];
  const extensionMismatch = claimedExt !== '' && !validExtensions.includes(claimedExt);

  // 5. Deep Metadata Decoding via Sharp (with Decompression Bomb Protection)
  let meta: sharp.Metadata;
  try {
    meta = await sharp(normalizedPath, {
      failOn: 'none',
      limitInputPixels,
    }).metadata();
  } catch (err: any) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      detectedFormat: realFormat,
      code: 'CORRUPT_IMAGE',
      message: `تعذرت قراءة بيانات الصورة بأمان (ملف تالف أو غير مكتمل): ${err.message}`,
    };
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;

  if (width <= 0 || height <= 0) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      detectedFormat: realFormat,
      code: 'CORRUPT_IMAGE',
      message: 'أبعاد الصورة غير صالحة أو تعذر تحديدها.',
    };
  }

  // 6. Dimension Limits Guardrail (Pixel Bomb Protection)
  if (width > maxDimensionPixels || height > maxDimensionPixels) {
    return {
      ok: false,
      filePath: normalizedPath,
      fileName,
      sizeBytes,
      claimedExtension: claimedExt,
      detectedFormat: realFormat,
      code: 'DIMENSIONS_EXCEEDED',
      message: `أبعاد الصورة (${width}x${height}px) تتجاوز الحد الآمن المسموح به (${maxDimensionPixels}px).`,
    };
  }

  const channels = meta.channels ?? 3;
  const hasAlpha = Boolean(meta.hasAlpha || channels === 4 || channels === 2);
  const hasProfile = Boolean(meta.icc || meta.hasProfile);
  const hasGps = checkGpsPresence(meta.exif, meta.xmp);

  return {
    ok: true,
    filePath: normalizedPath,
    fileName,
    sizeBytes,
    format: realFormat,
    mimeType: magic.mimeType,
    claimedExtension: claimedExt,
    realExtension,
    extensionMismatch,
    width,
    height,
    channels,
    hasAlpha,
    hasProfile,
    hasGps,
    space: meta.space,
    density: meta.density,
  };
}
