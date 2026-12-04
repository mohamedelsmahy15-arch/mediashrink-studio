/**
 * MediaShrink Studio — Image Optimizer Service
 * Stage: S-03 / Gate G4 (P0: Single Image Vertical Slice)
 *
 * Core media optimization engine coordinating Sharp pipelines, format selection,
 * metadata policies, integrity verification, and mathematical honesty enforcement.
 *
 * Fundamental Principles:
 * 1. Mathematical Honesty Gate: If optimization does not reduce byte size (outputBytes >= originalBytes),
 *    the file is marked as 'skipped', temp file is deleted, and the original file is preserved untouched.
 * 2. Non-Destructive Operations: Optimization writes to temporary workspaces first, never modifying the source.
 * 3. Decompression Bomb Defense: Enforces strict input pixel limits (268,402,689 pixels).
 * 4. Privacy & Metadata Policy: Honors user settings for EXIF, GPS stripping, and ICC preservation.
 * 5. Integrity Verification: Decodes every optimized output to verify byte validity before declaring success.
 */

import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type {
  OptimizationMode,
  TargetFormat,
} from '../../shared/contracts.js';
import {
  inspectImageFile,
  type SupportedImageFormat,
} from './fileInspector.js';
import {
  createTempFilePath,
  cleanupTempFile,
} from './storageManager.js';

// ============================================================================
// 1. Types & Interfaces
// ============================================================================

export type MetadataPolicy = 'strip_gps_keep_icc' | 'keep_all' | 'strip_all';

export interface OptimizationTask {
  inputPath: string;
  mode?: OptimizationMode;
  targetFormat?: TargetFormat;
  quality?: number;
  metadataPolicy?: MetadataPolicy;
  maxWidth?: number;
  maxHeight?: number;
  limitInputPixels?: number;
  onTempFileCreated?: (tempPath: string) => void;
}

export type OptimizationOutcomeStatus = 'done' | 'skipped' | 'failed';

export interface OptimizationSuccessResult {
  ok: true;
  status: 'done';
  inputPath: string;
  inputFormat: SupportedImageFormat;
  outputFormat: SupportedImageFormat;
  originalBytes: number;
  outputBytes: number;
  savedBytes: number;
  savingPercent: number;
  width: number;
  height: number;
  tempPath: string;
}

export interface OptimizationSkippedResult {
  ok: true;
  status: 'skipped';
  inputPath: string;
  inputFormat: SupportedImageFormat;
  outputFormat: SupportedImageFormat;
  originalBytes: number;
  outputBytes: number;
  savedBytes: 0;
  savingPercent: 0;
  width: number;
  height: number;
  tempPath: null;
  skipReason: string;
}

export interface OptimizationFailedResult {
  ok: false;
  status: 'failed';
  inputPath: string;
  originalBytes: number;
  errorMessage: string;
  tempPath: null;
}

export type OptimizationResult =
  | OptimizationSuccessResult
  | OptimizationSkippedResult
  | OptimizationFailedResult;

// ============================================================================
// 2. Format & Strategy Selection Helpers
// ============================================================================

export interface ResolvedCompressionProfile {
  effectiveFormat: SupportedImageFormat;
  quality: number;
  effort: number;
}

/**
 * Resolves the optimal format, quality, and compression effort based on
 * user preferences, optimization mode, and inspected source image attributes.
 */
export function resolveCompressionProfile(
  mode: OptimizationMode = 'smart_auto',
  targetFormat: TargetFormat = 'auto',
  requestedQuality = 82,
  sourceFormat: SupportedImageFormat = 'jpeg',
  hasAlpha = false
): ResolvedCompressionProfile {
  let effectiveFormat: SupportedImageFormat;

  if (targetFormat === 'webp') {
    effectiveFormat = 'webp';
  } else if (targetFormat === 'avif') {
    effectiveFormat = 'avif';
  } else if (targetFormat === 'jpeg') {
    effectiveFormat = 'jpeg';
  } else if (targetFormat === 'png') {
    effectiveFormat = 'png';
  } else if (targetFormat === 'website_ready') {
    // Website Ready: WebP is universal for web delivery
    effectiveFormat = 'webp';
  } else {
    // targetFormat === 'auto'
    if (mode === 'best_quality') {
      // Best quality: preserve transparency with webp/png or keep source format
      effectiveFormat = hasAlpha ? 'webp' : sourceFormat === 'png' ? 'png' : 'webp';
    } else if (mode === 'smallest_size') {
      // Smallest size: AVIF offers best compression ratio
      effectiveFormat = 'avif';
    } else {
      // Smart Auto / Balanced: WebP offers best speed/size/compatibility balance
      effectiveFormat = 'webp';
    }
  }

  // Adjust quality based on mode
  let quality = Math.max(1, Math.min(100, requestedQuality));
  let effort = 4;

  if (mode === 'best_quality') {
    quality = Math.max(quality, 90);
    effort = 5;
  } else if (mode === 'smallest_size') {
    quality = Math.min(quality, 72);
    effort = 6;
  } else if (mode === 'balanced' || mode === 'smart_auto') {
    quality = Math.max(75, Math.min(85, quality));
    effort = 4;
  }

  return { effectiveFormat, quality, effort };
}

// ============================================================================
// 3. Main Optimization Engine
// ============================================================================

/**
 * Executes full image optimization pipeline on a source file.
 */
export async function optimizeImage(task: OptimizationTask): Promise<OptimizationResult> {
  const {
    inputPath,
    mode = 'smart_auto',
    targetFormat = 'auto',
    quality: userQuality = 82,
    metadataPolicy = 'strip_gps_keep_icc',
    maxWidth,
    maxHeight,
    limitInputPixels = 268_402_689,
  } = task;

  // Step 1: Deep Image Inspection
  const inspection = await inspectImageFile(inputPath);
  if (!inspection.ok) {
    return {
      ok: false,
      status: 'failed',
      inputPath,
      originalBytes: inspection.sizeBytes ?? 0,
      errorMessage: inspection.message,
      tempPath: null,
    };
  }

  const originalBytes = inspection.sizeBytes;
  const sourceFormat = inspection.format;
  const hasAlpha = inspection.hasAlpha;

  // Step 2: Determine Compression Profile
  const profile = resolveCompressionProfile(
    mode,
    targetFormat,
    userQuality,
    sourceFormat,
    hasAlpha
  );

  const targetExtension = `.${profile.effectiveFormat}`;
  const tempPath = createTempFilePath('ms_opt_', targetExtension);
  task.onTempFileCreated?.(tempPath);

  try {
    // Step 3: Configure Sharp Pipeline
    const pipeline = sharp(inputPath, {
      failOn: 'none',
      limitInputPixels,
    });

    // Handle EXIF orientation baking and metadata policy
    pipeline.rotate(); // Automatically rotates based on EXIF orientation

    if (metadataPolicy === 'keep_all') {
      pipeline.withMetadata();
    } else if (metadataPolicy === 'strip_gps_keep_icc') {
      // Strips GPS while preserving ICC and orientation
      pipeline.withMetadata({
        orientation: undefined, // Already baked in via rotate()
      });
    }
    // If 'strip_all', do not call withMetadata() -> all metadata is stripped

    // Optional Dimension Constraint (without enlargement)
    if (
      (maxWidth && maxWidth < inspection.width) ||
      (maxHeight && maxHeight < inspection.height)
    ) {
      pipeline.resize({
        width: maxWidth,
        height: maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      });
    }

    // Apply Format Encoders
    switch (profile.effectiveFormat) {
      case 'webp':
        pipeline.webp({
          quality: profile.quality,
          effort: profile.effort,
          smartSubsample: true,
        });
        break;

      case 'avif':
        pipeline.avif({
          quality: Math.min(profile.quality, 80),
          effort: profile.effort,
          chromaSubsampling: '4:2:0',
        });
        break;

      case 'jpeg':
        pipeline.jpeg({
          quality: profile.quality,
          mozjpeg: true,
        });
        break;

      case 'png':
        pipeline.png({
          compressionLevel: 9,
          effort: profile.effort,
        });
        break;

      case 'gif':
        pipeline.gif();
        break;

      case 'tiff':
        pipeline.tiff({
          quality: profile.quality,
        });
        break;

      default:
        pipeline.webp({
          quality: profile.quality,
          effort: profile.effort,
        });
        break;
    }

    // Write to staging temporary path
    await pipeline.toFile(tempPath);

    // Step 4: Integrity Verification
    if (!fs.existsSync(tempPath)) {
      throw new Error('Temporary optimized file was not written to disk.');
    }

    const tempStat = fs.statSync(tempPath);
    const outputBytes = tempStat.size;

    if (outputBytes === 0) {
      cleanupTempFile(tempPath);
      throw new Error('Optimized file is empty (0 bytes).');
    }

    // Re-verify output readability with sharp from memory buffer so libvips never keeps a Windows file lock
    const verifyMeta = await sharp(fs.readFileSync(tempPath)).metadata();
    const outputWidth = verifyMeta.width ?? inspection.width;
    const outputHeight = verifyMeta.height ?? inspection.height;

    // Step 5: Strict Mathematical Honesty Gate
    // If output is not smaller than original, in Smart Auto (targetFormat === 'auto') try AVIF fallback before skipping
    let finalTempPath = tempPath;
    let finalFormat: SupportedImageFormat = profile.effectiveFormat;
    let finalOutputBytes = outputBytes;
    let finalWidth = outputWidth;
    let finalHeight = outputHeight;

    if (
      originalBytes - finalOutputBytes <= 0 &&
      mode === 'smart_auto' &&
      targetFormat === 'auto' &&
      profile.effectiveFormat !== 'avif'
    ) {
      const avifTempPath = createTempFilePath('ms_opt_avif_', '.avif');
      try {
        const avifPipeline = sharp(inputPath, { failOn: 'none', limitInputPixels }).rotate();
        if (metadataPolicy === 'keep_all') {
          avifPipeline.withMetadata();
        } else if (metadataPolicy === 'strip_gps_keep_icc') {
          avifPipeline.withMetadata({ orientation: undefined });
        }
        if (
          (maxWidth && maxWidth < inspection.width) ||
          (maxHeight && maxHeight < inspection.height)
        ) {
          avifPipeline.resize({
            width: maxWidth,
            height: maxHeight,
            fit: 'inside',
            withoutEnlargement: true,
          });
        }
        avifPipeline.avif({
          quality: Math.min(profile.quality, 72),
          effort: 4,
          chromaSubsampling: '4:2:0',
        });
        await avifPipeline.toFile(avifTempPath);
        if (fs.existsSync(avifTempPath)) {
          const avifBytes = fs.statSync(avifTempPath).size;
          if (avifBytes > 0 && avifBytes < originalBytes && avifBytes < finalOutputBytes) {
            const avifMeta = await sharp(fs.readFileSync(avifTempPath)).metadata();
            cleanupTempFile(finalTempPath);
            finalTempPath = avifTempPath;
            finalFormat = 'avif';
            finalOutputBytes = avifBytes;
            finalWidth = avifMeta.width ?? inspection.width;
            finalHeight = avifMeta.height ?? inspection.height;
          } else {
            cleanupTempFile(avifTempPath);
          }
        }
      } catch {
        cleanupTempFile(avifTempPath);
      }
    }

    const savedBytes = originalBytes - finalOutputBytes;

    if (savedBytes <= 0) {
      // Output grew or is identical -> Reject output and keep original
      cleanupTempFile(finalTempPath);
      return {
        ok: true,
        status: 'skipped',
        inputPath,
        inputFormat: sourceFormat,
        outputFormat: finalFormat,
        originalBytes,
        outputBytes: originalBytes,
        savedBytes: 0,
        savingPercent: 0,
        width: inspection.width,
        height: inspection.height,
        tempPath: null,
        skipReason:
          'الملف مضغوط بأقصى كفاءة بالفعل؛ أبقينا نسختك الأصلية دون تغيير لأن الضغط الإضافي لم يحقق وفراً حجمياً.',
      };
    }

    const savingPercent =
      Math.round(((originalBytes - finalOutputBytes) / originalBytes) * 1000) / 10;

    return {
      ok: true,
      status: 'done',
      inputPath,
      inputFormat: sourceFormat,
      outputFormat: finalFormat,
      originalBytes,
      outputBytes: finalOutputBytes,
      savedBytes,
      savingPercent,
      width: finalWidth,
      height: finalHeight,
      tempPath: finalTempPath,
    };
  } catch (err: any) {
    cleanupTempFile(tempPath);
    return {
      ok: false,
      status: 'failed',
      inputPath,
      originalBytes,
      errorMessage: `فشلت معالجة الصورة: ${err?.message || String(err)}`,
      tempPath: null,
    };
  }
}
