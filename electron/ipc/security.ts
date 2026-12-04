import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const MEDIA_PROTOCOL_SCHEME = 'mediashrink-file';

export const ALLOWED_MEDIA_EXTENSIONS: ReadonlySet<string> = new Set([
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
  '.tif',
  '.tiff',
  '.mp4',
  '.webm',
  '.mov',
  '.mkv',
  '.avi',
  '.m4v',
]);

export const MEDIA_MIME_TYPES: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jpe': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/mp4',
};

export interface SanitizedMediaProtocolResult {
  valid: boolean;
  statusCode: number;
  error?: string;
  resolvedPath?: string;
  mimeType?: string;
}

export function sanitizeMediaProtocolUrl(
  rawUrl: string | undefined | null,
  options?: {
    platform?: NodeJS.Platform;
    checkExists?: boolean;
  }
): SanitizedMediaProtocolResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, statusCode: 400, error: 'Empty or invalid URL' };
  }

  // Reject null bytes immediately
  if (rawUrl.includes('\0') || rawUrl.includes('%00')) {
    return { valid: false, statusCode: 400, error: 'Null bytes are strictly forbidden' };
  }

  // Pre-URL-parse traversal detection (catches raw and encoded %2e%2e before any normalization)
  const traversalTokenRegex = /(?:^|[\\/]|%2f|%5c)(?:\.\.|%2e%2e|\.%2e|%2e\.)(?:[\\/]|%2f|%5c|$)/i;
  if (traversalTokenRegex.test(rawUrl)) {
    return { valid: false, statusCode: 403, error: 'Path traversal sequences are strictly forbidden' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, statusCode: 400, error: 'Malformed URL' };
  }

  if (parsed.protocol !== `${MEDIA_PROTOCOL_SCHEME}:`) {
    return { valid: false, statusCode: 400, error: `Invalid protocol scheme: ${parsed.protocol}` };
  }

  // Reject remote SMB / UNC / unauthorized network hosts (authorize localhost or empty host only)
  const host = parsed.hostname ? parsed.hostname.toLowerCase() : '';
  if (host !== '' && host !== 'localhost') {
    return { valid: false, statusCode: 403, error: 'Network / UNC hosts are strictly forbidden' };
  }

  const platform = options?.platform ?? process.platform;
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch {
    return { valid: false, statusCode: 400, error: 'URI decode failed' };
  }

  // Check for traversal sequences on decoded pathname before path normalization
  const traversalRegex = /(?:^|[\\/])\.\.(?:[\\/]|$)/;
  if (traversalRegex.test(decodedPathname)) {
    return { valid: false, statusCode: 403, error: 'Path traversal sequences are strictly forbidden' };
  }

  // Reject raw UNC backslashes in URL pathname
  if (decodedPathname.includes('\\\\') || rawUrl.includes('\\\\')) {
    return { valid: false, statusCode: 403, error: 'UNC paths are strictly forbidden' };
  }

  // On Windows, strip leading slashes before drive letter (e.g. "/E:/path" -> "E:/path")
  let rawFilePath = decodedPathname;
  if (platform === 'win32') {
    rawFilePath = rawFilePath.replace(/^\/+([a-zA-Z]:)/, '$1');
  }

  // Canonicalize and resolve path
  const resolvedPath =
    platform === 'win32'
      ? path.win32.normalize(rawFilePath)
      : path.posix.normalize(rawFilePath);

  // Must be an absolute path
  const isAbs =
    platform === 'win32'
      ? path.win32.isAbsolute(resolvedPath)
      : path.posix.isAbsolute(resolvedPath);

  if (!isAbs) {
    return { valid: false, statusCode: 403, error: 'Relative paths are forbidden' };
  }

  // Redundant traversal check post-normalization
  if (resolvedPath.includes('..')) {
    return { valid: false, statusCode: 403, error: 'Path traversal sequences are forbidden' };
  }

  // Verify drive letter and reject Alternate Data Streams (ADS) on Windows
  if (platform === 'win32') {
    if (!/^[a-zA-Z]:[\\/]/.test(resolvedPath)) {
      return { valid: false, statusCode: 403, error: 'Invalid Windows drive letter path' };
    }
    // Reject any colon after the drive letter (e.g. C:\path\file.jpg:stream)
    if (resolvedPath.slice(2).includes(':')) {
      return { valid: false, statusCode: 403, error: 'NTFS alternate data streams are forbidden' };
    }
  }

  // Reject reserved DOS device names
  const baseNameWithoutExt = path.basename(resolvedPath).split('.')[0].toUpperCase();
  const DOS_DEVICES = new Set([
    'CON', 'PRN', 'AUX', 'NUL',
    'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
    'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
  ]);
  if (platform === 'win32' && DOS_DEVICES.has(baseNameWithoutExt)) {
    return { valid: false, statusCode: 403, error: 'DOS device names are strictly forbidden' };
  }

  // Extension whitelist check
  const ext = path.extname(resolvedPath).toLowerCase();
  if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      statusCode: 403,
      error: `File extension '${ext}' is not an authorized media format`,
    };
  }

  const mimeType = MEDIA_MIME_TYPES[ext] ?? 'application/octet-stream';

  if (options?.checkExists !== false) {
    if (!fs.existsSync(resolvedPath)) {
      return { valid: false, statusCode: 404, error: 'Media file does not exist' };
    }
    try {
      const stat = fs.statSync(resolvedPath);
      if (!stat.isFile()) {
        return { valid: false, statusCode: 403, error: 'Target path is not a regular file' };
      }
    } catch {
      return { valid: false, statusCode: 403, error: 'Unable to access target file' };
    }
  }

  return {
    valid: true,
    statusCode: 200,
    resolvedPath,
    mimeType,
  };
}

export interface RendererTrustOptions {
  loadMode: 'dev' | 'prod';
  devServerUrl: string;
  prodHtmlPath: string;
  platform?: NodeJS.Platform;
}

function normalizeFileUrlPathname(rawPathname: string, platform: NodeJS.Platform): string {
  const decoded = decodeURIComponent(rawPathname).replace(/\\/g, '/');
  if (platform === 'win32') {
    // URL pathname for Windows drive paths looks like "/C:/Users/..."
    return decoded.replace(/^\/+([a-zA-Z]:)/, '$1').toLowerCase();
  }
  return decoded;
}

function normalizeLocalPathToUrlPathname(filePath: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    return path.win32.resolve(filePath).replace(/\\/g, '/').toLowerCase();
  }
  return pathToFileURL(path.posix.resolve(filePath)).pathname;
}

export function isTrustedRendererUrl(rawUrl: string | undefined | null, options: RendererTrustOptions): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (options.loadMode === 'dev') {
    let devOrigin: string;
    try {
      const parsedDev = new URL(options.devServerUrl);
      if (parsedDev.protocol !== 'http:' && parsedDev.protocol !== 'https:') {
        return false;
      }
      devOrigin = parsedDev.origin;
    } catch {
      return false;
    }
    return parsed.origin === devOrigin;
  }

  if (parsed.protocol !== 'file:') {
    return false;
  }

  // Reject remote SMB / UNC file:// hosts (e.g. file://attacker/share/dist/index.html)
  if (parsed.hostname && parsed.hostname.toLowerCase() !== 'localhost') {
    return false;
  }

  const platform = options.platform ?? process.platform;
  const incomingPath = normalizeFileUrlPathname(parsed.pathname, platform);
  const expectedPath = normalizeLocalPathToUrlPathname(options.prodHtmlPath, platform);

  return incomingPath === expectedPath;
}

export function isAllowedDevServerUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

export function isSafeWindowNavigation(targetUrl: string | undefined | null, options: RendererTrustOptions): boolean {
  return isTrustedRendererUrl(targetUrl, options);
}

const ALLOWED_EXTERNAL_HOSTS: ReadonlySet<string> = new Set([]);

export function isAllowedExternalUrl(rawUrl: string | undefined | null): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  return ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase());
}

/**
 * Production CSP directives excluding frame-ancestors (which is HTTP-header only).
 * All fonts are bundled locally via @fontsource (OFL-1.1) with zero external CDN origins.
 */
export function buildProdMetaCspHeader(): string {
  return [
    `default-src 'self'`,
    `script-src 'self'`,
    `style-src 'self' 'unsafe-inline'`,
    `font-src 'self' data:`,
    `img-src 'self' ${MEDIA_PROTOCOL_SCHEME}: data: blob:`,
    `media-src 'self' ${MEDIA_PROTOCOL_SCHEME}: data: blob:`,
    `connect-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
  ].join('; ');
}

export function buildCspHeader(options: { isDev: boolean; devOrigin?: string }): string {
  if (options.isDev) {
    const devHttp = options.devOrigin ?? 'http://localhost:3000';
    const devWs = devHttp.replace(/^http/i, 'ws');
    return [
      `default-src 'self' ${devHttp}`,
      `script-src 'self' 'unsafe-inline' ${devHttp}`,
      `style-src 'self' 'unsafe-inline' ${devHttp}`,
      `font-src 'self' ${devHttp} data:`,
      `img-src 'self' ${devHttp} ${MEDIA_PROTOCOL_SCHEME}: data: blob:`,
      `media-src 'self' ${devHttp} ${MEDIA_PROTOCOL_SCHEME}: data: blob:`,
      `connect-src 'self' ${devHttp} ${devWs}`,
      `object-src 'none'`,
      `base-uri 'self'`,
      `frame-ancestors 'none'`,
    ].join('; ');
  }

  // Strict production CSP (no 'unsafe-inline' in script-src, no localhost or CDN dependencies).
  return `${buildProdMetaCspHeader()}; frame-ancestors 'none'`;
}

export function normalizeSafeLocalPath(filePath: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32'
    ? path.win32.resolve(filePath).toLowerCase()
    : path.posix.resolve(filePath);
}

export interface IpcSenderFrameLike {
  url?: string;
}

export interface IpcSenderLike {
  mainFrame?: unknown;
}

export interface IpcSenderEventLike {
  senderFrame?: IpcSenderFrameLike | null;
  sender?: IpcSenderLike | null;
}

export function assertTrustedIpcSender(
  event: IpcSenderEventLike,
  trustOptions: RendererTrustOptions
): boolean {
  const frame = event.senderFrame;
  if (!frame || typeof frame.url !== 'string' || frame.url.length === 0) {
    return false;
  }

  // Reject any non-top-level subframe even if senderFrame exists
  const mainFrame = event.sender?.mainFrame;
  if (mainFrame && frame !== mainFrame) {
    return false;
  }

  return isTrustedRendererUrl(frame.url, trustOptions);
}

