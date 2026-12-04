/**
 * MediaShrink Studio — Centralized Filesystem & Path Security Utility
 * Stage: A-01 (P0 Security Hardening: Path Traversal & Filesystem Boundary)
 *
 * Enforces strict, cross-platform (Windows-hardened) path boundary validation:
 * - Rejects Path Traversal (..), UNC/SMB network paths, drive-relative paths (C:foo),
 *   NTFS Alternate Data Streams (ADS), null bytes, and Windows reserved DOS device names.
 * - Enforces strict containment of `subfolderPath` inside `outputDirectory` using
 *   case-insensitive Windows normalization + segment-by-segment symlink/junction checks.
 * - Enforces strict allowlist & non-creation policy for `shell:openPath`.
 */

import fs from 'node:fs';
import path from 'node:path';

export type PathSecurityErrorCode =
  | 'INVALID_PATH'
  | 'PATH_TRAVERSAL'
  | 'SYMLINK_ESCAPE'
  | 'UNAUTHORIZED_PATH';

export class PathSecurityError extends Error {
  public readonly code: PathSecurityErrorCode;

  constructor(message: string, code: PathSecurityErrorCode = 'INVALID_PATH') {
    super(message);
    this.name = 'PathSecurityError';
    this.code = code;
  }
}

const WINDOWS_DOS_DEVICES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

function getPathModule(platform: NodeJS.Platform): typeof path.win32 | typeof path.posix {
  return platform === 'win32' ? path.win32 : path.posix;
}

function isWindowsReservedSegment(segment: string): boolean {
  const baseName = segment.split('.')[0].toUpperCase();
  return WINDOWS_DOS_DEVICES.has(baseName);
}

function hasTrailingDotOrSpace(segment: string): boolean {
  return segment.endsWith('.') || segment.endsWith(' ');
}

function hasUncPrefix(rawPath: string): boolean {
  return rawPath.startsWith('\\\\') || rawPath.startsWith('//');
}

function isDriveRelativeWindowsPath(rawPath: string): boolean {
  // Matches "C:foo" or "C:..\bar" where drive letter is NOT followed by "/" or "\"
  return /^[a-zA-Z]:(?![\\/])/.test(rawPath);
}

function splitNonEmptySegments(rawPath: string): string[] {
  return rawPath.split(/[\\/]+/).filter((seg) => seg.length > 0);
}

/**
 * Checks whether `targetPath` is strictly equal to or inside `basePath`.
 * Handles Windows case-insensitivity and cross-drive isolation safely.
 */
export function isPathInsideBase(
  basePath: string,
  targetPath: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  const pathMod = getPathModule(platform);
  const resolvedBase = pathMod.resolve(basePath);
  const resolvedTarget = pathMod.resolve(targetPath);

  const normalizedBase = platform === 'win32' ? resolvedBase.toLowerCase() : resolvedBase;
  const normalizedTarget = platform === 'win32' ? resolvedTarget.toLowerCase() : resolvedTarget;

  const rel = pathMod.relative(normalizedBase, normalizedTarget);
  return rel === '' || (!rel.startsWith('..') && !pathMod.isAbsolute(rel));
}

/**
 * Resolves the canonical realpath of `targetPath` if it exists, or its deepest
 * existing ancestor joined with the remaining non-existent segments.
 */
function resolveCanonicalOrDeepest(
  targetPath: string,
  platform: NodeJS.Platform
): string {
  const pathMod = getPathModule(platform);
  const resolved = pathMod.resolve(targetPath);

  if (fs.existsSync(resolved)) {
    return fs.realpathSync.native(resolved);
  }

  const missingSegments: string[] = [];
  let cursor = resolved;

  while (true) {
    const parent = pathMod.dirname(cursor);
    if (parent === cursor) {
      // Reached filesystem root without existing directory (e.g. unmounted drive D:\)
      return resolved;
    }
    missingSegments.unshift(pathMod.basename(cursor));
    cursor = parent;

    if (fs.existsSync(cursor)) {
      const realAncestor = fs.realpathSync.native(cursor);
      return pathMod.join(realAncestor, ...missingSegments);
    }
  }
}

/**
 * Validates that an absolute `outputDirectory` is structurally safe and non-malicious.
 * Does NOT require the directory to already exist on disk.
 */
export function validateSafeOutputDirectory(
  rawDir: unknown,
  platform: NodeJS.Platform = process.platform
): string {
  if (typeof rawDir !== 'string') {
    throw new PathSecurityError('outputDirectory must be a string.', 'INVALID_PATH');
  }

  const trimmed = rawDir.trim();
  if (trimmed.length === 0) {
    throw new PathSecurityError('outputDirectory cannot be empty.', 'INVALID_PATH');
  }

  if (trimmed.includes('\0')) {
    throw new PathSecurityError('outputDirectory contains null bytes.', 'INVALID_PATH');
  }

  if (hasUncPrefix(trimmed)) {
    throw new PathSecurityError('UNC and SMB network paths are forbidden for outputDirectory.', 'UNAUTHORIZED_PATH');
  }

  if (platform === 'win32') {
    if (isDriveRelativeWindowsPath(trimmed)) {
      throw new PathSecurityError('Windows drive-relative paths are forbidden.', 'INVALID_PATH');
    }
    if (!/^[a-zA-Z]:[\\/]/.test(trimmed)) {
      throw new PathSecurityError('outputDirectory must be an absolute local drive path.', 'INVALID_PATH');
    }
    // Reject any colon after drive letter prefix (NTFS ADS)
    if (trimmed.slice(2).includes(':')) {
      throw new PathSecurityError('NTFS Alternate Data Streams (ADS) are forbidden.', 'INVALID_PATH');
    }
  } else {
    if (!path.posix.isAbsolute(trimmed)) {
      throw new PathSecurityError('outputDirectory must be an absolute path.', 'INVALID_PATH');
    }
  }

  // Reject explicit '..' traversal segments in raw input
  const rawSegments = splitNonEmptySegments(
    platform === 'win32' ? trimmed.slice(2) : trimmed
  );
  for (const seg of rawSegments) {
    if (seg === '..' || seg === '.') {
      throw new PathSecurityError('Path traversal segments (.. or .) are forbidden in outputDirectory.', 'PATH_TRAVERSAL');
    }
    if (platform === 'win32') {
      if (isWindowsReservedSegment(seg)) {
        throw new PathSecurityError(`Reserved Windows device name '${seg}' is forbidden.`, 'INVALID_PATH');
      }
      if (hasTrailingDotOrSpace(seg)) {
        throw new PathSecurityError(`Trailing dot or space in path segment '${seg}' is forbidden.`, 'INVALID_PATH');
      }
    }
  }

  const pathMod = getPathModule(platform);
  const resolved = pathMod.resolve(trimmed);

  // If outputDirectory exists on disk, ensure it is a directory (not a regular file)
  if (fs.existsSync(resolved)) {
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new PathSecurityError('outputDirectory exists on disk but is not a directory.', 'INVALID_PATH');
    }
  }

  return resolved;
}

/**
 * Validates `subfolderPath` as a strictly relative subdirectory and guarantees that
 * the resolved path (and all existing intermediate symlinks/junctions) stays inside `outputDirectory`.
 */
export function resolveContainedSubdirectory(
  outputDirectory: unknown,
  subfolderPath?: unknown,
  platform: NodeJS.Platform = process.platform
): string {
  const baseDir = validateSafeOutputDirectory(outputDirectory, platform);

  if (subfolderPath === undefined || subfolderPath === null) {
    return baseDir;
  }

  if (typeof subfolderPath !== 'string') {
    throw new PathSecurityError('subfolderPath must be a string.', 'INVALID_PATH');
  }

  if (subfolderPath.length === 0) {
    return baseDir;
  }

  if (subfolderPath.includes('\0')) {
    throw new PathSecurityError('subfolderPath contains null bytes.', 'INVALID_PATH');
  }

  if (subfolderPath.trim().length === 0) {
    throw new PathSecurityError('subfolderPath cannot be whitespace-only.', 'INVALID_PATH');
  }

  // Reject UNC, absolute, or root-relative prefixes
  if (hasUncPrefix(subfolderPath) || subfolderPath.startsWith('/') || subfolderPath.startsWith('\\')) {
    throw new PathSecurityError('subfolderPath must be relative and cannot start with a root separator or UNC prefix.', 'PATH_TRAVERSAL');
  }

  // Reject any colon (catches C:\..., C:relative, and NTFS ADS stream names)
  if (subfolderPath.includes(':')) {
    throw new PathSecurityError('Colons, drive letters, and ADS streams are forbidden in subfolderPath.', 'INVALID_PATH');
  }

  const segments = splitNonEmptySegments(subfolderPath);
  if (segments.length === 0) {
    return baseDir;
  }

  for (const seg of segments) {
    if (seg === '..' || seg === '.') {
      throw new PathSecurityError(`Traversal segment '${seg}' is forbidden in subfolderPath.`, 'PATH_TRAVERSAL');
    }
    if (platform === 'win32') {
      if (isWindowsReservedSegment(seg)) {
        throw new PathSecurityError(`Reserved Windows device name '${seg}' is forbidden in subfolderPath.`, 'INVALID_PATH');
      }
      if (hasTrailingDotOrSpace(seg)) {
        throw new PathSecurityError(`Trailing dot or space in subfolderPath segment '${seg}' is forbidden.`, 'INVALID_PATH');
      }
    }
  }

  const pathMod = getPathModule(platform);
  const candidateDir = pathMod.resolve(baseDir, ...segments);

  if (!isPathInsideBase(baseDir, candidateDir, platform)) {
    throw new PathSecurityError('Resolved subfolderPath escapes outputDirectory boundary.', 'PATH_TRAVERSAL');
  }

  // Symlink & Junction Escape Defense across existing intermediate segments
  if (fs.existsSync(baseDir)) {
    const canonicalBase = fs.realpathSync.native(baseDir);
    let cursor = baseDir;

    for (const seg of segments) {
      cursor = pathMod.join(cursor, seg);
      let lstat: fs.Stats;
      try {
        lstat = fs.lstatSync(cursor);
      } catch (err: any) {
        if (err?.code === 'ENOENT') {
          // Segment and deeper descendants do not exist yet; safe to create inside current ancestor
          break;
        }
        throw new PathSecurityError(`Cannot inspect intermediate path '${cursor}': ${err?.message || String(err)}`, 'INVALID_PATH');
      }

      if (lstat.isSymbolicLink()) {
        let realTarget: string;
        try {
          realTarget = fs.realpathSync.native(cursor);
        } catch {
          throw new PathSecurityError(`Broken symlink detected in subfolderPath: '${seg}'.`, 'SYMLINK_ESCAPE');
        }

        if (!isPathInsideBase(canonicalBase, realTarget, platform)) {
          throw new PathSecurityError(
            `Symlink/junction '${seg}' resolves outside outputDirectory boundary.`,
            'SYMLINK_ESCAPE'
          );
        }
      } else if (!lstat.isDirectory()) {
        throw new PathSecurityError(`Intermediate path '${seg}' exists and is not a directory.`, 'INVALID_PATH');
      }
    }
  }

  return candidateDir;
}

/**
 * Checks whether a Windows path points to a sensitive OS system directory or drive root.
 */
export function isForbiddenSystemDirectory(
  resolvedDir: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (platform !== 'win32') {
    const posixNorm = path.posix.resolve(resolvedDir);
    return posixNorm === '/' || posixNorm === '/etc' || posixNorm === '/usr' || posixNorm === '/bin' || posixNorm === '/sbin';
  }

  const lower = path.win32.resolve(resolvedDir).toLowerCase();
  // Drive root like "c:\"
  if (/^[a-z]:\\?$/.test(lower)) {
    return true;
  }

  const sysRoot = (process.env.SystemRoot || 'C:\\Windows').toLowerCase();
  const programFiles = (process.env.ProgramFiles || 'C:\\Program Files').toLowerCase();
  const programFilesX86 = (process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase();
  const programData = (process.env.ProgramData || 'C:\\ProgramData').toLowerCase();

  return (
    isPathInsideBase(sysRoot, lower, 'win32') ||
    isPathInsideBase(programFiles, lower, 'win32') ||
    isPathInsideBase(programFilesX86, lower, 'win32') ||
    isPathInsideBase(programData, lower, 'win32')
  );
}

export type ShellOpenValidationResult =
  | { valid: true; resolvedPath: string }
  | { valid: false; code: 'INVALID_PAYLOAD' | 'UNAUTHORIZED_PATH' | 'NOT_FOUND'; message: string };

/**
 * Validates `shell:openPath` targets strictly:
 * - Rejects traversal, UNC, drive-relative, ADS, DOS devices, and non-directory targets.
 * - NEVER creates directories on disk.
 * - Requires the target to exist and be contained within `allowedRoots` (and never a system directory).
 */
export function validateShellOpenPath(
  rawPath: unknown,
  allowedRoots: readonly string[],
  platform: NodeJS.Platform = process.platform
): ShellOpenValidationResult {
  let validatedDir: string;
  try {
    validatedDir = validateSafeOutputDirectory(rawPath, platform);
  } catch (err) {
    if (err instanceof PathSecurityError) {
      return {
        valid: false,
        code: err.code === 'UNAUTHORIZED_PATH' || err.code === 'PATH_TRAVERSAL' ? 'UNAUTHORIZED_PATH' : 'INVALID_PAYLOAD',
        message: err.message,
      };
    }
    return { valid: false, code: 'INVALID_PAYLOAD', message: 'Invalid path.' };
  }

  if (!fs.existsSync(validatedDir)) {
    return {
      valid: false,
      code: 'NOT_FOUND',
      message: `المسار غير موجود على القرص: ${validatedDir}`,
    };
  }

  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(validatedDir);
  } catch {
    return {
      valid: false,
      code: 'NOT_FOUND',
      message: `تعذر الوصول إلى المسار: ${validatedDir}`,
    };
  }

  let canonicalTarget: string;
  try {
    canonicalTarget = fs.realpathSync.native(validatedDir);
  } catch {
    return {
      valid: false,
      code: 'UNAUTHORIZED_PATH',
      message: 'Broken symlink or inaccessible directory.',
    };
  }

  // Must be a directory (never open/execute files via shell:openPath)
  const targetStat = lstat.isSymbolicLink() ? fs.statSync(canonicalTarget) : lstat;
  if (!targetStat.isDirectory()) {
    return {
      valid: false,
      code: 'UNAUTHORIZED_PATH',
      message: 'shell:openPath only permits opening existing directories.',
    };
  }

  if (isForbiddenSystemDirectory(canonicalTarget, platform)) {
    return {
      valid: false,
      code: 'UNAUTHORIZED_PATH',
      message: 'Opening OS system directories or drive roots is forbidden.',
    };
  }

  const normalizedRoots = allowedRoots
    .filter((r) => typeof r === 'string' && r.trim().length > 0)
    .map((r) => resolveCanonicalOrDeepest(r, platform));

  const isAuthorized = normalizedRoots.some((root) =>
    isPathInsideBase(root, canonicalTarget, platform)
  );

  if (!isAuthorized) {
    return {
      valid: false,
      code: 'UNAUTHORIZED_PATH',
      message: `المسار خارج نطاق المجلدات المصرح بفتحها: ${validatedDir}`,
    };
  }

  return { valid: true, resolvedPath: canonicalTarget };
}
