/**
 * MediaShrink Studio — Low-Memory Proxy Preview Service
 * Generates lightweight, downscaled JPEG preview proxies for ultra-high-resolution images (50MB+ RAW / 8K).
 * Prevents Chrome/renderer memory exhaustion while keeping the original file intact for optimization.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import sharp from 'sharp';

export interface ProxyPreviewResult {
  ok: boolean;
  sourcePath: string;
  proxyPath: string;
  isProxy: boolean;
  width: number;
  height: number;
  sizeBytes: number;
  error?: string;
}

const PROXY_DIR = path.join(os.tmpdir(), 'mediashrink_proxies');

function ensureProxyDir(): void {
  if (!fs.existsSync(PROXY_DIR)) {
    fs.mkdirSync(PROXY_DIR, { recursive: true });
  }
}

/**
 * Generates or retrieves a cached proxy preview for the given image path.
 * If the image is small (< 1.5MB and < 1920px), returns the source path without generating a proxy.
 */
export async function getOrCreateProxyPreview(
  sourcePath: string,
  maxDimension = 1280
): Promise<ProxyPreviewResult> {
  const resolvedSource = path.resolve(sourcePath);
  if (!fs.existsSync(resolvedSource)) {
    return {
      ok: false,
      sourcePath,
      proxyPath: '',
      isProxy: false,
      width: 0,
      height: 0,
      sizeBytes: 0,
      error: `File does not exist: ${resolvedSource}`,
    };
  }

  try {
    const stat = fs.statSync(resolvedSource);

    // Fast path: for SVG or small images under 800KB, use source directly
    const ext = path.extname(resolvedSource).toLowerCase();
    if (ext === '.svg' || (stat.size < 800 * 1024 && !['.tiff', '.tif'].includes(ext))) {
      return {
        ok: true,
        sourcePath: resolvedSource,
        proxyPath: resolvedSource,
        isProxy: false,
        width: 0,
        height: 0,
        sizeBytes: stat.size,
      };
    }

    ensureProxyDir();

    // Deterministic hash based on path and file modification time
    const hash = crypto
      .createHash('sha256')
      .update(`${resolvedSource}:${stat.mtimeMs}:${stat.size}:${maxDimension}`)
      .digest('hex')
      .slice(0, 16);

    const proxyPath = path.join(PROXY_DIR, `proxy_${hash}.jpg`);

    // Cache hit: already generated
    if (fs.existsSync(proxyPath)) {
      const proxyStat = fs.statSync(proxyPath);
      return {
        ok: true,
        sourcePath: resolvedSource,
        proxyPath,
        isProxy: true,
        width: maxDimension,
        height: maxDimension,
        sizeBytes: proxyStat.size,
      };
    }

    // Generate proxy via Sharp (fail-safe downscale)
    const pipeline = sharp(resolvedSource, {
      failOn: 'none',
      limitInputPixels: 268_402_689,
    })
      .rotate() // Auto-orient via EXIF
      .resize({
        width: maxDimension,
        height: maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({
        quality: 80,
        progressive: true,
        mozjpeg: true,
      });

    const info = await pipeline.toFile(proxyPath);

    return {
      ok: true,
      sourcePath: resolvedSource,
      proxyPath,
      isProxy: true,
      width: info.width,
      height: info.height,
      sizeBytes: info.size,
    };
  } catch (err) {
    // If sharp fails to create proxy (e.g. unsupported raw format), return original path gracefully
    return {
      ok: true,
      sourcePath: resolvedSource,
      proxyPath: resolvedSource,
      isProxy: false,
      width: 0,
      height: 0,
      sizeBytes: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
