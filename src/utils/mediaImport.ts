import type { FileInspectionResult, IpcResult, MediaBridge } from '../../shared/contracts';
import type { SampleFileItem } from '../../prototype/types';

export const SUPPORTED_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.jpg',
  '.jpeg',
  '.jpe',
  '.jfif',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.svg',
  '.bmp',
  '.tiff',
  '.tif',
]);

export const SUPPORTED_VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.avi',
  '.m4v',
]);

export const PROXY_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * Builds an RFC 3986-safe `mediashrink-file://localhost/...` URL from a local filesystem path.
 * Properly percent-encodes spaces, Arabic/Unicode characters, `#`, `%`, `?`, and special characters
 * so URL parsing in Chromium/Electron Main never truncates fragments/queries or fails decoding.
 */
export function toMediaProtocolUrl(filePath: string): string {
  const trimmed = filePath.trim();
  if (!trimmed) return '';

  const forward = trimmed.replace(/\\/g, '/');
  const rawSegments = forward.split('/').filter((seg, idx) => seg.length > 0 || idx === 0);

  const encodedSegments = rawSegments.map((seg, idx) => {
    // Preserve Windows drive root segment (e.g. "E:") cleanly without encoding ':'
    if (idx === 0 && /^[a-zA-Z]:$/.test(seg)) {
      return seg;
    }
    return encodeURIComponent(seg);
  });

  const joined = encodedSegments.join('/').replace(/^\/+/, '');
  return `mediashrink-file://localhost/${joined}`;
}

export function formatImportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isTiffPath(filePathOrExt: string): boolean {
  const lower = filePathOrExt.trim().toLowerCase();
  return lower === '.tif' || lower === '.tiff' || lower.endsWith('.tif') || lower.endsWith('.tiff');
}

export function needsProxyPreview(filePath: string, sizeBytes: number): boolean {
  return isTiffPath(filePath) || sizeBytes > PROXY_THRESHOLD_BYTES;
}

function normalizeDedupPath(realPath: string): string {
  return realPath.trim().replace(/\\/g, '/').toLowerCase();
}

/**
 * Appends imported files cumulatively while preventing duplicates by normalized `realPath`
 * (or `id` when no `realPath` is present, e.g. Web Preview).
 */
export function appendUniqueMediaFiles(
  existing: SampleFileItem[],
  incoming: SampleFileItem[]
): SampleFileItem[] {
  const seenPaths = new Set<string>();
  const seenIds = new Set<string>();

  for (const item of existing) {
    seenIds.add(item.id);
    if (item.realPath) {
      seenPaths.add(normalizeDedupPath(item.realPath));
    }
  }

  const next = [...existing];
  for (const item of incoming) {
    if (item.realPath) {
      const key = normalizeDedupPath(item.realPath);
      if (seenPaths.has(key)) continue;
      seenPaths.add(key);
    } else if (seenIds.has(item.id)) {
      continue;
    }
    seenIds.add(item.id);
    next.push(item);
  }

  return next;
}

export interface ImportCandidate {
  filePath?: string;
  fileName: string;
  sizeBytes: number;
  relativePath?: string;
  mediaTypeHint?: 'image' | 'video';
  sourceBatch: string;
  blobUrl?: string;
}

function mapDetectedType(
  ext: string,
  detectedFormat: string | undefined,
  isVideo: boolean
): SampleFileItem['detectedType'] {
  if (isVideo) return 'Video';
  const fmt = (detectedFormat ?? '').toLowerCase();
  if (fmt === 'jpeg' || fmt === 'jpg' || ext === '.jpg' || ext === '.jpeg') return 'JPEG';
  if (fmt === 'png' || ext === '.png') return 'PNG';
  if (fmt === 'webp' || ext === '.webp') return 'WebP';
  if (fmt === 'avif' || ext === '.avif') return 'AVIF';
  return 'Unknown';
}

/**
 * Unified inspection and item builder for Picker, Drag & Drop, and Folder Import.
 * Rejects corrupt, empty, oversized, or disguised files as `status: 'failed'`
 * whenever `inspectFile` returns `isValid === false`.
 */
export async function inspectAndBuildImportedItems(
  candidates: ImportCandidate[],
  options: {
    inspectFile?: (filePath: string) => Promise<IpcResult<FileInspectionResult>>;
    idPrefix: string;
  }
): Promise<SampleFileItem[]> {
  const results: SampleFileItem[] = [];
  const baseTs = Date.now();

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const extMatch = c.fileName.match(/\.[^.]+$/);
    const ext = (extMatch ? extMatch[0] : '').toLowerCase();

    const isVideo =
      c.mediaTypeHint === 'video' || SUPPORTED_VIDEO_EXTENSIONS.has(ext);
    const isImageExt =
      c.mediaTypeHint === 'image' || (!isVideo && SUPPORTED_IMAGE_EXTENSIONS.has(ext));

    let sizeBytes = c.sizeBytes;
    let width = 0;
    let height = 0;
    let isValid = isVideo || isImageExt;
    let isExtensionMatched = true;
    let detectedFormat: string | undefined;
    let rejectionReason: string | undefined;

    if (!isValid) {
      rejectionReason = `الامتداد (${ext || 'غير محدد'}) غير مدعوم`;
    }

    if (c.filePath && (isImageExt || isVideo) && options.inspectFile) {
      try {
        const inspectRes = await options.inspectFile(c.filePath);
        if (inspectRes.ok) {
          const d = inspectRes.data;
          width = d.width;
          height = d.height;
          if (d.fileSizeBytes > 0) {
            sizeBytes = d.fileSizeBytes;
          }
          detectedFormat = d.detectedFormat;
          isExtensionMatched = d.isExtensionMatched;
          isValid = d.isValid;
          if (!d.isValid) {
            rejectionReason = d.rejectionReason || 'فشل التحقق الأمني من محتوى الملف.';
          }
        } else {
          isValid = false;
          rejectionReason = inspectRes.error.message;
        }
      } catch (err) {
        isValid = false;
        rejectionReason = err instanceof Error ? err.message : String(err);
      }
    }

    const detectedType = mapDetectedType(ext, detectedFormat, isVideo);
    const sizeStr = formatImportBytes(sizeBytes);
    const originalSizeLabel = { ar: sizeStr, en: sizeStr };

    const thumbnail =
      isValid && !isVideo && isImageExt
        ? c.filePath
          ? toMediaProtocolUrl(c.filePath)
          : c.blobUrl
        : undefined;

    const dimensions = !isValid
      ? 'غير صالح'
      : width > 0 && height > 0
        ? `${width} × ${height}`
        : isVideo
          ? 'فيديو'
          : 'معاينة محلية';

    const relNoteAr = c.relativePath
      ? `المسار النسبي: ${c.relativePath}`
      : c.filePath
        ? `مسار الملف: ${c.filePath}`
        : 'تم استلام الملف في الواجهة';
    const relNoteEn = c.relativePath
      ? `Relative: ${c.relativePath}`
      : c.filePath
        ? `File path: ${c.filePath}`
        : 'File received in UI';

    results.push({
      id: `${options.idPrefix}-${baseTs}-${i}`,
      fileName: c.fileName,
      claimedExtension: ext || '.bin',
      detectedType,
      extensionMismatch: isValid && !isExtensionMatched ? true : undefined,
      dimensions,
      originalSizeLabel,
      optimizedSizeLabel: { ar: 'قيد الانتظار', en: 'Pending' },
      savedDeltaLabel: { ar: '—', en: '—' },
      qualityMetricLabel: { ar: '—', en: '—' },
      targetFormatLabel: {
        ar: isVideo ? 'MP4 (تلقائي)' : 'WebP (تلقائي)',
        en: isVideo ? 'MP4 (Auto)' : 'WebP (Auto)',
      },
      status: isValid ? 'ready' : 'failed',
      progress: 0,
      thumbnail,
      category: {
        ar: !isValid
          ? 'ملف مرفوض'
          : isVideo
            ? 'فيديو مستورد'
            : 'صورة مستوردة',
        en: !isValid
          ? 'Rejected File'
          : isVideo
            ? 'Imported Video'
            : 'Imported Image',
      },
      decisionTitle: {
        ar: !isValid
          ? 'تم رفض الملف'
          : isVideo
            ? 'جاهز لضغط الفيديو'
            : 'جاهز للتحسين',
        en: !isValid
          ? 'File rejected'
          : isVideo
            ? 'Ready for video compression'
            : 'Ready for optimization',
      },
      whyExplanation: {
        ar: !isValid ? rejectionReason || 'ملف غير صالح' : relNoteAr,
        en: !isValid ? rejectionReason || 'Invalid file' : relNoteEn,
      },
      suggestedAction: !isValid
        ? {
            ar: rejectionReason || 'يُرجى اختيار ملف صورة أو فيديو سليم ومطابق للصيغة',
            en: rejectionReason || 'Please provide a valid, uncorrupted image or video file',
          }
        : undefined,
      sourceBatch: c.sourceBatch,
      realPath: c.filePath || undefined,
      relativePath: c.relativePath,
      originalBytes: sizeBytes,
      mediaType: isVideo ? 'video' : 'image',
    });
  }

  return results;
}

/**
 * Generates proxy JPEG thumbnails cleanly for oversized (>2MB) and TIFF/TIF images.
 */
export async function generateProxiesForImportedItems(
  items: SampleFileItem[],
  generateProxy: MediaBridge['generateProxy'] | undefined,
  onProxyReady: (itemId: string, proxyUrl: string, width?: number, height?: number) => void
): Promise<void> {
  if (!generateProxy) return;

  for (const item of items) {
    if (
      item.status === 'failed' ||
      item.mediaType !== 'image' ||
      !item.realPath ||
      !needsProxyPreview(item.realPath, item.originalBytes ?? 0)
    ) {
      continue;
    }

    try {
      const res = await generateProxy({ sourcePath: item.realPath, maxDimension: 1280 });
      if (res.ok && res.data.isProxy && res.data.proxyPath) {
        onProxyReady(
          item.id,
          toMediaProtocolUrl(res.data.proxyPath),
          res.data.width,
          res.data.height
        );
      }
    } catch {
      // Non-fatal: fallback to regular thumbnail
    }
  }
}
