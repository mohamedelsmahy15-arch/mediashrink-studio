/**
 * MediaShrink Studio — Storage Manager Service
 * Stage: S-03 / Gate G4 (P0: Single Image Vertical Slice)
 *
 * Manages atomic file operations, safe temporary workspaces, and non-destructive output saving.
 *
 * Core Guarantees:
 * 1. Non-Destructive Invariant: Original files are strictly NEVER overwritten or modified.
 * 2. Atomic Writing: Moves/copies via a staging `.tmp` file before renaming to target,
 *    preventing partial or corrupt files on sudden crash or power loss.
 * 3. Safe Collision Resolution: If destination path matches original or already exists,
 *    automatically appends unique suffix/numbering (e.g. `image_optimized (1).webp`).
 * 4. Dedicated Temp Workspace: Manages isolated temporary files for preview/processing.
 * 5. Clean Resource Management: Safely sweeps temporary files on completion or error.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PathSecurityError, resolveContainedSubdirectory } from './pathSecurity.js';

// ============================================================================
// 1. Constants & Temp Directory Setup
// ============================================================================

const BASE_TEMP_DIR_NAME = 'mediashrink-studio-temp';

/**
 * Returns the dedicated directory for temporary media operations,
 * ensuring it physically exists on disk.
 */
export function getTempDirectory(): string {
  const dirPath = path.join(os.tmpdir(), BASE_TEMP_DIR_NAME);
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
  return dirPath;
}

/**
 * Generates a unique, collision-free temporary file path for in-progress operations.
 */
export function createTempFilePath(prefix = 'ms_opt_', extension = '.tmp'): string {
  const tempDir = getTempDirectory();
  const uniqueId = `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const ext = extension.startsWith('.') ? extension : `.${extension}`;
  return path.join(tempDir, `${prefix}${uniqueId}${ext}`);
}

// ============================================================================
// 2. Non-Destructive Destination Path Resolution
// ============================================================================

export interface SafeDestinationOptions {
  namingSuffix?: string;
  allowOverwrite?: boolean;
  subfolderPath?: string;
}

/**
 * Computes a completely safe output path that NEVER clobbers the source file.
 *
 * Rules:
 * 1. If output directory is the same as source directory and extensions match:
 *    Mandatory suffix is added (default: `_optimized`).
 * 2. If destination path already exists on disk (and allowOverwrite is false):
 *    Adds sequential numbering `(1)`, `(2)`, etc.
 * 3. Guarantees: `path.resolve(destination) !== path.resolve(sourcePath)`
 */
export function resolveSafeDestinationPath(
  sourcePath: string,
  outputDirectory: string,
  targetExtension: string,
  options: SafeDestinationOptions = {}
): string {
  const resolvedSource = path.resolve(sourcePath);
  const resolvedOutputDir = resolveContainedSubdirectory(outputDirectory, options.subfolderPath);
  const sourceParsed = path.parse(resolvedSource);
  const defaultSuffix = options.namingSuffix ?? '_optimized';
  if (
    typeof defaultSuffix !== 'string' ||
    defaultSuffix.includes('/') ||
    defaultSuffix.includes('\\') ||
    defaultSuffix.includes(':') ||
    defaultSuffix.includes('\0') ||
    defaultSuffix.includes('..')
  ) {
    throw new PathSecurityError('namingSuffix contains forbidden path characters.', 'INVALID_PATH');
  }
  const allowOverwrite = options.allowOverwrite ?? false;

  const targetExt = targetExtension.startsWith('.') ? targetExtension : `.${targetExtension}`;

  let baseName = sourceParsed.name;

  // Rule 1: Same directory & matching extension -> MUST apply suffix
  const isSameDir = path.dirname(resolvedSource).toLowerCase() === resolvedOutputDir.toLowerCase();
  const isSameExt = sourceParsed.ext.toLowerCase() === targetExt.toLowerCase();

  if (isSameDir && isSameExt) {
    if (!baseName.endsWith(defaultSuffix)) {
      baseName = `${baseName}${defaultSuffix}`;
    }
  }

  let candidatePath = path.join(resolvedOutputDir, `${baseName}${targetExt}`);

  // Hard safety invariant: NEVER match source path under any circumstance
  if (path.resolve(candidatePath).toLowerCase() === resolvedSource.toLowerCase()) {
    candidatePath = path.join(resolvedOutputDir, `${baseName}${defaultSuffix}${targetExt}`);
  }

  // Rule 2: If file exists and overwrite is not explicitly enabled, resolve collision with numbering
  if (!allowOverwrite && fs.existsSync(candidatePath)) {
    let counter = 1;
    let collisionFreePath = path.join(resolvedOutputDir, `${baseName} (${counter})${targetExt}`);

    while (fs.existsSync(collisionFreePath) || path.resolve(collisionFreePath).toLowerCase() === resolvedSource.toLowerCase()) {
      counter++;
      collisionFreePath = path.join(resolvedOutputDir, `${baseName} (${counter})${targetExt}`);
    }

    candidatePath = collisionFreePath;
  }

  return candidatePath;
}

// ============================================================================
// 3. Atomic File Saving
// ============================================================================

export interface AtomicSaveResult {
  ok: boolean;
  destinationPath: string;
  savedBytes: number;
  error?: string;
}

/**
 * Saves a temporary file to its final destination atomically.
 * Writes to `<destination>.atomic.tmp` first, then renames to the final target path.
 * Ensures the destination file is never left in a partial or corrupt state.
 */
export async function saveOptimizedFileAtomic(
  tempFilePath: string,
  destinationPath: string
): Promise<AtomicSaveResult> {
  try {
    if (!fs.existsSync(tempFilePath)) {
      return {
        ok: false,
        destinationPath,
        savedBytes: 0,
        error: `Temporary source file does not exist: ${tempFilePath}`,
      };
    }

    const tempStat = fs.statSync(tempFilePath);
    if (tempStat.size === 0) {
      return {
        ok: false,
        destinationPath,
        savedBytes: 0,
        error: 'Cannot save empty file (0 bytes).',
      };
    }

    const destDir = path.dirname(destinationPath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    // Staging file in target directory ensures rename is on the same volume (atomic)
    const stagingPath = path.join(
      destDir,
      `.atomic_${Date.now()}_${path.basename(destinationPath)}`
    );

    // Copy to staging path on target volume
    fs.copyFileSync(tempFilePath, stagingPath);

    // Atomic rename (Windows POSIX atomic rename on same drive)
    fs.renameSync(stagingPath, destinationPath);

    const destStat = fs.statSync(destinationPath);

    return {
      ok: true,
      destinationPath,
      savedBytes: destStat.size,
    };
  } catch (err: any) {
    return {
      ok: false,
      destinationPath,
      savedBytes: 0,
      error: `Failed to save file atomically: ${err?.message || String(err)}`,
    };
  }
}

// ============================================================================
// 4. Temporary File Cleanup
// ============================================================================

/**
 * Safely deletes a temporary file without throwing errors.
 */
export function cleanupTempFile(filePath: string | null | undefined): void {
  if (!filePath || typeof filePath !== 'string') return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Silently ignore cleanup failures (e.g. file lock or already unlinked)
  }
}

/**
 * Sweeps orphaned files older than maxAgeMs in the temp directory.
 */
export function sweepOldTempFiles(maxAgeMs = 3600_000): number {
  const tempDir = getTempDirectory();
  let cleanedCount = 0;
  try {
    const files = fs.readdirSync(tempDir);
    const now = Date.now();
    for (const file of files) {
      const fullPath = path.join(tempDir, file);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(fullPath);
          cleanedCount++;
        }
      } catch {
        // Continue sweeping
      }
    }
  } catch {
    // Ignore directory scan errors
  }
  return cleanedCount;
}
