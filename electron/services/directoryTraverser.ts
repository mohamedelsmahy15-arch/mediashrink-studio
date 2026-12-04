/**
 * MediaShrink Studio — Directory Traverser Service
 * Recursively scans local directories on Windows/macOS/Linux for supported media files.
 * Preserves folder hierarchies while strictly enforcing path safety and depth limits.
 */

import fs from 'node:fs';
import path from 'node:path';

export interface DiscoveredMediaFile {
  fullPath: string;
  relativePath: string;
  fileName: string;
  extension: string;
  sizeBytes: number;
  mediaType: 'image' | 'video';
}

export interface DirectoryTraverseResult {
  rootPath: string;
  totalFilesFound: number;
  totalSizeBytes: number;
  files: DiscoveredMediaFile[];
  truncated: boolean;
}

export interface TraverseOptions {
  recursive?: boolean;
  maxDepth?: number;
  maxFiles?: number;
}

const SUPPORTED_IMAGE_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.svg',
  '.bmp',
  '.tiff',
  '.tif',
]);

const SUPPORTED_VIDEO_EXTS = new Set([
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.avi',
  '.m4v',
]);

/**
 * Recursively traverses a folder and collects all supported media files.
 */
export async function traverseDirectory(
  rootDirectoryPath: string,
  options: TraverseOptions = {}
): Promise<DirectoryTraverseResult> {
  const resolvedRoot = path.resolve(rootDirectoryPath);
  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`Directory does not exist: ${resolvedRoot}`);
  }

  const stat = fs.statSync(resolvedRoot);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${resolvedRoot}`);
  }

  const recursive = options.recursive ?? true;
  const maxDepth = options.maxDepth ?? 15;
  const maxFiles = options.maxFiles ?? 2000;

  const files: DiscoveredMediaFile[] = [];
  let totalSizeBytes = 0;
  let truncated = false;

  function scan(currentDir: string, currentDepth: number): void {
    if (files.length >= maxFiles) {
      truncated = true;
      return;
    }

    if (currentDepth > maxDepth) {
      return;
    }

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      // Skip inaccessible or permission-restricted directories safely
      return;
    }

    // Sort entries alphabetically for deterministic traversal
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true;
        break;
      }

      // Ignore hidden files and Windows system folders
      if (entry.name.startsWith('.') || entry.name.toLowerCase() === '$recycle.bin') {
        continue;
      }

      const fullPath = path.join(currentDir, entry.name);

      if (entry.isDirectory()) {
        if (recursive) {
          scan(fullPath, currentDepth + 1);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        let mediaType: 'image' | 'video' | null = null;

        if (SUPPORTED_IMAGE_EXTS.has(ext)) {
          mediaType = 'image';
        } else if (SUPPORTED_VIDEO_EXTS.has(ext)) {
          mediaType = 'video';
        }

        if (mediaType) {
          try {
            const fileStat = fs.statSync(fullPath);
            const relativePath = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');

            files.push({
              fullPath,
              relativePath,
              fileName: entry.name,
              extension: ext,
              sizeBytes: fileStat.size,
              mediaType,
            });

            totalSizeBytes += fileStat.size;
          } catch {
            // Skip unreadable files
          }
        }
      }
    }
  }

  scan(resolvedRoot, 0);

  return {
    rootPath: resolvedRoot,
    totalFilesFound: files.length,
    totalSizeBytes,
    files,
    truncated,
  };
}
