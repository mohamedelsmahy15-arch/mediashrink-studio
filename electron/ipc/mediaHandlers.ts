/**
 * MediaShrink Studio — Media & Dialog IPC Handlers
 * Stage: S-07-C (Real File Dialogs & End-to-End Image Optimization)
 *
 * Implements native file picking dialogs and connects renderer optimization requests
 * directly to the real Sharp imageOptimizer and atomic storageManager engines.
 */

import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import {
  IPC_CHANNELS,
  type FileInspectionResult,
  type GenerateProxyInput,
  type GenerateProxyOutput,
  type IpcResult,
  type OptimizeFileInput,
  type OptimizeFileOutput,
  type OptimizeVideoInput,
  type OptimizeVideoOutput,
  type TraverseDirectoryInput,
  type TraverseDirectoryOutput,
} from '../../shared/contracts.js';
import { assertTrustedIpcSender, type RendererTrustOptions } from './security.js';
import type { DatabaseLifecycleManager } from '../database/lifecycle.js';
import { inspectImageFile } from '../services/fileInspector.js';
import {
  getSharedMediaWorkerClient,
  shutdownSharedMediaWorkerClient,
} from '../services/mediaWorkerClient.js';
import { traverseDirectory } from '../services/directoryTraverser.js';
import { getOrCreateProxyPreview } from '../services/proxyService.js';
import { detectFfmpeg, optimizeVideo } from '../services/videoOptimizer.js';
import { cleanupTempFile as cleanupVideoTempFile } from '../services/storageManager.js';
import {
  PathSecurityError,
  isForbiddenSystemDirectory,
  resolveContainedSubdirectory,
  validateSafeOutputDirectory,
  validateShellOpenPath,
} from '../services/pathSecurity.js';
import {
  cleanupTempFile,
  resolveSafeDestinationPath,
  saveOptimizedFileAtomic,
} from '../services/storageManager.js';

export interface IpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => any): void;
  removeHandler(channel: string): void;
}

function resolveElectronModule(): any {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('electron');
  } catch {
    return null;
  }
}

let activeIpc: IpcMainLike | null = null;

interface ActiveMediaJobEntry {
  controller: AbortController;
  senderId: number;
  completed: boolean;
}

const activeVideoJobs = new Map<string, ActiveMediaJobEntry>();
const activeImageJobs = new Map<string, ActiveMediaJobEntry>();

function isValidJobId(jobId: unknown): jobId is string {
  return typeof jobId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(jobId);
}

const isValidVideoJobId = isValidJobId;

function collectInitialAuthorizedOpenDirs(electron: any): Set<string> {
  const roots = new Set<string>([os.tmpdir()]);
  const appModule = electron?.app;
  if (appModule && typeof appModule.getPath === 'function') {
    for (const key of ['pictures', 'videos', 'documents', 'downloads', 'desktop', 'userData']) {
      try {
        const p = appModule.getPath(key);
        if (typeof p === 'string' && p.trim().length > 0) {
          roots.add(p);
        }
      } catch {
        // Ignore unavailable special folder
      }
    }
  }
  return roots;
}

function tryResolveSafeAuthorizedDir(rawDir: unknown): string | null {
  if (typeof rawDir !== 'string' || rawDir.trim().length === 0) {
    return null;
  }
  try {
    const validatedDir = validateSafeOutputDirectory(rawDir);
    if (isForbiddenSystemDirectory(validatedDir)) {
      return null;
    }
    if (!fs.existsSync(validatedDir)) {
      return null;
    }
    const canonicalDir = fs.realpathSync.native(validatedDir);
    if (isForbiddenSystemDirectory(canonicalDir)) {
      return null;
    }
    const stat = fs.statSync(canonicalDir);
    if (!stat.isDirectory()) {
      return null;
    }
    return canonicalDir;
  } catch {
    return null;
  }
}

function getEffectiveAuthorizedOpenDirs(
  baseAuthorizedDirs: Set<string>,
  lifecycle?: DatabaseLifecycleManager
): string[] {
  const roots = new Set<string>(baseAuthorizedDirs);
  if (lifecycle?.isReady()) {
    try {
      const savedOutputDir = lifecycle.getRepositories().settings.getSettings().outputDirectory;
      const safeSavedDir = tryResolveSafeAuthorizedDir(savedOutputDir);
      if (safeSavedDir) {
        roots.add(safeSavedDir);
      }
    } catch {
      // Fail-closed: if reading persisted settings fails, do not expand authorized directories
    }
  }
  return Array.from(roots);
}

export function registerMediaIpcHandlers(
  trustOptions: RendererTrustOptions,
  customIpc?: IpcMainLike,
  lifecycle?: DatabaseLifecycleManager
): void {
  const electron = resolveElectronModule();
  const ipc = customIpc ?? electron?.ipcMain;
  if (!ipc) return;

  activeIpc = ipc;
  unregisterMediaIpcHandlers();

  const authorizedOpenDirs = collectInitialAuthorizedOpenDirs(electron);
  if (lifecycle?.isReady()) {
    try {
      const savedOutputDir = lifecycle.getRepositories().settings.getSettings().outputDirectory;
      const safeSavedDir = tryResolveSafeAuthorizedDir(savedOutputDir);
      if (safeSavedDir) {
        authorizedOpenDirs.add(safeSavedDir);
      }
    } catch {
      // Fail-closed on startup settings read failure
    }
  }

  // 1. Native Windows Open File Dialog
  ipc.handle(
    IPC_CHANNELS.DIALOG_OPEN_FILES,
    async (event: any, payload?: { title?: string }): Promise<IpcResult<string[]>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      const dialogModule = electron?.dialog;
      const BrowserWindowClass = electron?.BrowserWindow;

      if (!dialogModule || !BrowserWindowClass) {
        return { ok: true, data: [] };
      }

      const win = BrowserWindowClass.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) {
        return {
          ok: false,
          error: { code: 'WINDOW_UNAVAILABLE', message: 'Target window is unavailable.' },
        };
      }

      const result = await dialogModule.showOpenDialog(win, {
        title: payload?.title ?? 'اختر الصور أو الفيديوهات / Select Images or Videos',
        properties: ['openFile', 'multiSelections'],
        filters: [
          {
            name: 'Media Files (صور وفيديو)',
            extensions: [
              'jpg',
              'jpeg',
              'jpe',
              'jfif',
              'png',
              'webp',
              'avif',
              'gif',
              'svg',
              'tiff',
              'tif',
              'mp4',
              'webm',
              'mov',
              'mkv',
              'avi',
              'm4v',
            ],
          },
          {
            name: 'Images (صور)',
            extensions: ['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'avif', 'gif', 'svg', 'tiff', 'tif'],
          },
          {
            name: 'Videos (فيديو)',
            extensions: ['mp4', 'webm', 'mov', 'mkv', 'avi', 'm4v'],
          },
          { name: 'All Files (كل الملفات)', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePaths) {
        return { ok: true, data: [] };
      }

      return { ok: true, data: result.filePaths };
    }
  );

  // 2. Native Windows Open Folder Dialog
  ipc.handle(
    IPC_CHANNELS.DIALOG_OPEN_FOLDER,
    async (event: any, payload?: { title?: string }): Promise<IpcResult<string | null>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      const dialogModule = electron?.dialog;
      const BrowserWindowClass = electron?.BrowserWindow;

      if (!dialogModule || !BrowserWindowClass) {
        return { ok: true, data: null };
      }

      const win = BrowserWindowClass.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) {
        return {
          ok: false,
          error: { code: 'WINDOW_UNAVAILABLE', message: 'Target window is unavailable.' },
        };
      }

      const result = await dialogModule.showOpenDialog(win, {
        title: payload?.title ?? 'اختر مجلد الإخراج أو الصور / Select Folder',
        properties: ['openDirectory'],
      });

      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { ok: true, data: null };
      }

      const selectedDir = result.filePaths[0];
      const safeDir = tryResolveSafeAuthorizedDir(selectedDir);
      if (safeDir) {
        authorizedOpenDirs.add(safeDir);
      }
      return { ok: true, data: selectedDir };
    }
  );

  // 3. Inspect Image File via fileInspector
  ipc.handle(
    IPC_CHANNELS.MEDIA_INSPECT_FILE,
    async (event: any, filePath: unknown): Promise<IpcResult<FileInspectionResult>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (typeof filePath !== 'string' || !filePath.trim()) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid or missing file path.' },
        };
      }

      try {
        const ext = path.extname(filePath).toLowerCase();
        const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v']);
        if (VIDEO_EXTS.has(ext)) {
          if (!fs.existsSync(filePath)) {
            return {
              ok: true,
              data: {
                isValid: false,
                claimedExtension: ext,
                detectedFormat: 'unknown',
                isExtensionMatched: false,
                width: 0,
                height: 0,
                fileSizeBytes: 0,
                hasGpsMetadata: false,
                rejectionReason: 'ملف الفيديو غير موجود على القرص.',
              },
            };
          }
          const stat = fs.statSync(filePath);
          if (!stat.isFile() || stat.size === 0) {
            return {
              ok: true,
              data: {
                isValid: false,
                claimedExtension: ext,
                detectedFormat: 'unknown',
                isExtensionMatched: false,
                width: 0,
                height: 0,
                fileSizeBytes: stat.size,
                hasGpsMetadata: false,
                rejectionReason: 'ملف الفيديو فارغ أو غير صالح.',
              },
            };
          }

          let vidW = 0;
          let vidH = 0;
          try {
            const ffmpegInfo = await detectFfmpeg();
            if (ffmpegInfo.available && ffmpegInfo.executablePath) {
              const { spawn } = await import('node:child_process');
              const dims = await new Promise<{ w: number; h: number }>((resolve) => {
                const p = spawn(ffmpegInfo.executablePath!, ['-i', filePath], {
                  shell: false,
                  windowsHide: true,
                });
                let errText = '';
                const timer = setTimeout(() => {
                  try { p.kill(); } catch {}
                  resolve({ w: 0, h: 0 });
                }, 3000);
                p.stderr.on('data', (d) => { errText += d.toString(); });
                p.on('close', () => {
                  clearTimeout(timer);
                  const m = errText.match(/Stream #0:\d+[^\n]*Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})\b/);
                  if (m) {
                    resolve({ w: parseInt(m[1], 10), h: parseInt(m[2], 10) });
                  } else {
                    resolve({ w: 0, h: 0 });
                  }
                });
                p.on('error', () => { clearTimeout(timer); resolve({ w: 0, h: 0 }); });
              });
              vidW = dims.w;
              vidH = dims.h;
            }
          } catch {
            // Optional dimension probe
          }

          return {
            ok: true,
            data: {
              isValid: true,
              claimedExtension: ext,
              detectedFormat: ext.slice(1),
              isExtensionMatched: true,
              width: vidW,
              height: vidH,
              fileSizeBytes: stat.size,
              hasGpsMetadata: false,
            },
          };
        }

        const inspection = await inspectImageFile(filePath);
        if (inspection.ok) {
          return {
            ok: true,
            data: {
              isValid: true,
              claimedExtension: inspection.claimedExtension,
              detectedFormat: inspection.format,
              isExtensionMatched: !inspection.extensionMismatch,
              width: inspection.width,
              height: inspection.height,
              fileSizeBytes: inspection.sizeBytes,
              hasGpsMetadata: inspection.hasGps,
            },
          };
        }
        return {
          ok: true,
          data: {
            isValid: false,
            claimedExtension: inspection.claimedExtension ?? '',
            detectedFormat: inspection.detectedFormat ?? 'unknown',
            isExtensionMatched: false,
            width: 0,
            height: 0,
            fileSizeBytes: inspection.sizeBytes ?? 0,
            hasGpsMetadata: false,
            rejectionReason: inspection.message,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  );

  // 4. Real Image Optimization via Sharp + Atomic Storage
  ipc.handle(
    IPC_CHANNELS.MEDIA_OPTIMIZE_FILE,
    async (event: any, payload: unknown): Promise<IpcResult<OptimizeFileOutput>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Payload must be an object.' },
        };
      }

      const input = payload as OptimizeFileInput;
      if (!input.inputPath || typeof input.inputPath !== 'string') {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'inputPath is required.' },
        };
      }

      if (!input.outputDirectory || typeof input.outputDirectory !== 'string') {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'outputDirectory is required.' },
        };
      }

      try {
        const safeBaseDir = validateSafeOutputDirectory(input.outputDirectory);
        resolveContainedSubdirectory(safeBaseDir, input.subfolderPath);
        if (!isForbiddenSystemDirectory(safeBaseDir)) {
          authorizedOpenDirs.add(safeBaseDir);
        }
      } catch (pathErr) {
        return {
          ok: false,
          error: {
            code: pathErr instanceof PathSecurityError && pathErr.code !== 'INVALID_PATH'
              ? 'VALIDATION_ERROR'
              : 'INVALID_PAYLOAD',
            message: pathErr instanceof Error ? pathErr.message : String(pathErr),
          },
        };
      }

      const jobId =
        typeof input.jobId === 'string' && input.jobId.trim().length > 0
          ? input.jobId.trim()
          : randomUUID();

      if (!isValidJobId(jobId)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid jobId format.' },
        };
      }

      if (activeImageJobs.has(jobId)) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: `Image job '${jobId}' is already active.` },
        };
      }

      if (!fs.existsSync(input.inputPath)) {
        return {
          ok: true,
          data: {
            status: 'failed',
            inputPath: input.inputPath,
            originalBytes: 0,
            outputBytes: 0,
            savedBytes: 0,
            savingPercent: 0,
            originalFormat: 'unknown',
            outputFormat: 'unknown',
            errorMessage: 'الملف المدخل غير موجود على القرص (Source file not found)',
          },
        };
      }

      const controller = new AbortController();
      const senderId = typeof event.sender?.id === 'number' ? event.sender.id : 0;
      const jobEntry: ActiveMediaJobEntry = {
        controller,
        senderId,
        completed: false,
      };
      activeImageJobs.set(jobId, jobEntry);

      const handleSenderDestroyed = () => {
        if (!jobEntry.completed) {
          controller.abort();
        }
      };
      if (event.sender && typeof event.sender.once === 'function') {
        event.sender.once('destroyed', handleSenderDestroyed);
      }

      try {
        const workerClient = getSharedMediaWorkerClient();
        const optResult = await workerClient.optimizeImage(
          {
            inputPath: input.inputPath,
            mode: input.mode ?? 'smart_auto',
            targetFormat: input.targetFormat ?? 'auto',
            quality: input.quality,
            metadataPolicy: input.metadataPolicy ?? 'strip_gps_keep_icc',
            maxWidth: input.maxWidth,
            maxHeight: input.maxHeight,
          },
          {
            jobId,
            signal: controller.signal,
            onProgress: (evt) => {
              const current = activeImageJobs.get(jobId);
              if (!current || current.completed || controller.signal.aborted) {
                return;
              }
              if (
                event.sender &&
                typeof event.sender.send === 'function' &&
                (typeof event.sender.isDestroyed !== 'function' || !event.sender.isDestroyed())
              ) {
                event.sender.send(IPC_CHANNELS.MEDIA_IMAGE_PROGRESS, {
                  jobId,
                  progressPercent: evt.progress,
                  stage: evt.stage,
                });
              }
            },
          }
        );

        if (optResult.status === 'cancelled' || controller.signal.aborted) {
          if (optResult.tempPath) {
            cleanupTempFile(optResult.tempPath);
          }
          return {
            ok: true,
            data: {
              status: 'cancelled',
              cancelled: true,
              inputPath: input.inputPath,
              originalBytes: optResult.originalBytes,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
              originalFormat: 'unknown',
              outputFormat: 'unknown',
              errorMessage:
                optResult.status === 'cancelled'
                  ? optResult.errorMessage
                  : 'تم إلغاء معالجة الصورة.',
            },
          };
        }

        if (optResult.status === 'failed') {
          return {
            ok: true,
            data: {
              status: 'failed',
              inputPath: input.inputPath,
              originalBytes: optResult.originalBytes,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
              originalFormat: 'unknown',
              outputFormat: 'unknown',
              errorMessage: optResult.errorMessage,
            },
          };
        }

        if (optResult.status === 'skipped') {
          return {
            ok: true,
            data: {
              status: 'skipped',
              inputPath: input.inputPath,
              originalBytes: optResult.originalBytes,
              outputBytes: optResult.outputBytes,
              savedBytes: 0,
              savingPercent: 0,
              originalFormat: optResult.inputFormat,
              outputFormat: optResult.outputFormat,
              width: optResult.width,
              height: optResult.height,
              skipReason: optResult.skipReason,
            },
          };
        }

        // status === 'done': Save atomically to destination directory
        const destinationPath = resolveSafeDestinationPath(
          input.inputPath,
          input.outputDirectory,
          optResult.outputFormat,
          {
            namingSuffix: input.namingSuffix ?? '_optimized',
            subfolderPath: input.subfolderPath,
          }
        );

        const saveRes = await saveOptimizedFileAtomic(optResult.tempPath, destinationPath);
        cleanupTempFile(optResult.tempPath);

        if (!saveRes.ok) {
          return {
            ok: true,
            data: {
              status: 'failed',
              inputPath: input.inputPath,
              originalBytes: optResult.originalBytes,
              outputBytes: optResult.outputBytes,
              savedBytes: 0,
              savingPercent: 0,
              originalFormat: optResult.inputFormat,
              outputFormat: optResult.outputFormat,
              errorMessage: `تعذر حفظ الملف النهائي ذرياً: ${saveRes.error ?? 'Unknown error'}`,
            },
          };
        }

        return {
          ok: true,
          data: {
            status: 'done',
            inputPath: input.inputPath,
            outputPath: destinationPath,
            originalBytes: optResult.originalBytes,
            outputBytes: optResult.outputBytes,
            savedBytes: optResult.savedBytes,
            savingPercent: optResult.savingPercent,
            originalFormat: optResult.inputFormat,
            outputFormat: optResult.outputFormat,
            width: optResult.width,
            height: optResult.height,
          },
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      } finally {
        jobEntry.completed = true;
        activeImageJobs.delete(jobId);
        if (event.sender && typeof event.sender.removeListener === 'function') {
          event.sender.removeListener('destroyed', handleSenderDestroyed);
        }
      }
    }
  );

  // 4b. Cancel Active Image Job
  ipc.handle(
    IPC_CHANNELS.MEDIA_CANCEL_FILE,
    async (event: any, jobId: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!isValidJobId(jobId)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid or missing jobId.' },
        };
      }

      const job = activeImageJobs.get(jobId);
      if (!job || job.completed) {
        return { ok: true, data: false };
      }

      const callerSenderId = typeof event.sender?.id === 'number' ? event.sender.id : 0;
      if (job.senderId !== callerSenderId) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Cannot cancel an image job owned by another sender.' },
        };
      }

      job.controller.abort();
      return { ok: true, data: true };
    }
  );

  // 5. Open Directory or File in Windows Explorer
  ipc.handle(
    IPC_CHANNELS.SHELL_OPEN_PATH,
    async (event: any, targetPath: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      const allowedDirs = getEffectiveAuthorizedOpenDirs(authorizedOpenDirs, lifecycle);
      const validation = validateShellOpenPath(targetPath, allowedDirs);
      if (!validation.valid) {
        return {
          ok: false,
          error: {
            code: validation.code === 'UNAUTHORIZED_PATH' ? 'VALIDATION_ERROR' : validation.code,
            message: validation.message,
          },
        };
      }

      const shellModule = electron?.shell;
      if (shellModule?.openPath) {
        const err = await shellModule.openPath(validation.resolvedPath);
        if (err) {
          return {
            ok: false,
            error: { code: 'INTERNAL_ERROR', message: `تعذر فتح المسار: ${err}` },
          };
        }
        return { ok: true, data: true };
      }

      return { ok: true, data: true };
    }
  );

  // 6. Highlight / Select Item in Windows Explorer
  ipc.handle(
    IPC_CHANNELS.SHELL_SHOW_ITEM,
    async (event: any, itemPath: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      let validatedItemPath: string;
      try {
        validatedItemPath = validateSafeOutputDirectory(itemPath);
      } catch (pathErr) {
        // Note: validateSafeOutputDirectory throws INVALID_PATH if itemPath exists and is not a directory.
        // For SHELL_SHOW_ITEM, a regular file is expected, so re-check if it failed only because it's a file.
        if (
          pathErr instanceof PathSecurityError &&
          pathErr.message.includes('not a directory') &&
          typeof itemPath === 'string'
        ) {
          validatedItemPath = path.resolve(itemPath.trim());
        } else {
          return {
            ok: false,
            error: {
              code: pathErr instanceof PathSecurityError && pathErr.code !== 'INVALID_PATH'
                ? 'VALIDATION_ERROR'
                : 'INVALID_PAYLOAD',
              message: pathErr instanceof Error ? pathErr.message : 'Invalid item path.',
            },
          };
        }
      }

      if (isForbiddenSystemDirectory(validatedItemPath)) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: 'Accessing system directories is forbidden.' },
        };
      }

      const shellModule = electron?.shell;
      if (shellModule?.showItemInFolder) {
        if (fs.existsSync(validatedItemPath)) {
          try {
            const canonicalItemPath = fs.realpathSync.native(validatedItemPath);
            if (isForbiddenSystemDirectory(canonicalItemPath)) {
              return {
                ok: false,
                error: { code: 'VALIDATION_ERROR', message: 'Accessing system directories is forbidden.' },
              };
            }
          } catch {
            return {
              ok: false,
              error: { code: 'NOT_FOUND', message: `تعذر الوصول إلى المسار: ${validatedItemPath}` },
            };
          }
          shellModule.showItemInFolder(validatedItemPath);
          return { ok: true, data: true };
        }
        // If file doesn't exist, validate containing folder strictly before opening
        const parentDir = path.dirname(validatedItemPath);
        const allowedDirs = getEffectiveAuthorizedOpenDirs(authorizedOpenDirs, lifecycle);
        const parentValidation = validateShellOpenPath(parentDir, allowedDirs);
        if (parentValidation.valid && shellModule.openPath) {
          await shellModule.openPath(parentValidation.resolvedPath);
          return { ok: true, data: true };
        }
        return {
          ok: false,
          error: { code: 'NOT_FOUND', message: `الملف غير موجود على القرص: ${validatedItemPath}` },
        };
      }

      return { ok: true, data: true };
    }
  );

  // 7. Recursive Directory Traversal
  ipc.handle(
    IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY,
    async (event: any, payload: unknown): Promise<IpcResult<TraverseDirectoryOutput>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!payload || typeof payload !== 'object' || !('directoryPath' in payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'directoryPath is required.' },
        };
      }

      const input = payload as TraverseDirectoryInput;
      try {
        const result = await traverseDirectory(input.directoryPath, {
          recursive: input.recursive,
          maxDepth: input.maxDepth,
          maxFiles: input.maxFiles,
        });
        return { ok: true, data: result };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  );

  // 8. Low-Memory Proxy Preview Generation
  ipc.handle(
    IPC_CHANNELS.MEDIA_GENERATE_PROXY,
    async (event: any, payload: unknown): Promise<IpcResult<GenerateProxyOutput>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!payload || typeof payload !== 'object' || !('sourcePath' in payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'sourcePath is required.' },
        };
      }

      const input = payload as GenerateProxyInput;
      try {
        const result = await getOrCreateProxyPreview(input.sourcePath, input.maxDimension);
        return { ok: true, data: result };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      }
    }
  );

  // 9. Hardware-Accelerated Isolated Video Optimization
  ipc.handle(
    IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO,
    async (event: any, payload: unknown): Promise<IpcResult<OptimizeVideoOutput>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('inputPath' in payload) || !('outputDirectory' in payload)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'inputPath and outputDirectory are required.' },
        };
      }

      const input = payload as OptimizeVideoInput;
      if (typeof input.inputPath !== 'string' || !input.inputPath.trim() || typeof input.outputDirectory !== 'string' || !input.outputDirectory.trim()) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'inputPath and outputDirectory must be non-empty strings.' },
        };
      }

      if (input.jobId !== undefined && !isValidVideoJobId(input.jobId)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid jobId format.' },
        };
      }

      const jobId =
        input.jobId ?? `vid_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      if (activeVideoJobs.has(jobId)) {
        return {
          ok: false,
          error: { code: 'VALIDATION_ERROR', message: `Video job '${jobId}' is already active.` },
        };
      }

      try {
        const safeBaseDir = validateSafeOutputDirectory(input.outputDirectory);
        resolveContainedSubdirectory(safeBaseDir, input.subfolderPath);
        if (!isForbiddenSystemDirectory(safeBaseDir)) {
          authorizedOpenDirs.add(safeBaseDir);
        }
      } catch (pathErr) {
        return {
          ok: false,
          error: {
            code: pathErr instanceof PathSecurityError && pathErr.code !== 'INVALID_PATH'
              ? 'VALIDATION_ERROR'
              : 'INVALID_PAYLOAD',
            message: pathErr instanceof Error ? pathErr.message : String(pathErr),
          },
        };
      }

      const controller = new AbortController();
      const senderId = typeof event.sender?.id === 'number' ? event.sender.id : 0;
      const jobEntry: ActiveMediaJobEntry = {
        controller,
        senderId,
        completed: false,
      };
      activeVideoJobs.set(jobId, jobEntry);

      const handleSenderDestroyed = () => {
        if (!jobEntry.completed) {
          controller.abort();
        }
      };
      if (event.sender && typeof event.sender.once === 'function') {
        event.sender.once('destroyed', handleSenderDestroyed);
      }

      try {
        const vidResult = await optimizeVideo({
          inputPath: input.inputPath,
          targetFormat: input.targetFormat,
          mode: input.mode,
          crf: input.crf,
          maxWidth: input.maxWidth,
          maxHeight: input.maxHeight,
          signal: controller.signal,
          onProgress: (progressPercent) => {
            const current = activeVideoJobs.get(jobId);
            if (!current || current.completed || controller.signal.aborted) {
              return;
            }
            if (
              event.sender &&
              typeof event.sender.send === 'function' &&
              (typeof event.sender.isDestroyed !== 'function' || !event.sender.isDestroyed())
            ) {
              event.sender.send(IPC_CHANNELS.MEDIA_VIDEO_PROGRESS, {
                jobId,
                progressPercent,
              });
            }
          },
        });

        if (vidResult.status === 'cancelled' || controller.signal.aborted) {
          if (vidResult.tempPath) {
            cleanupVideoTempFile(vidResult.tempPath);
          }
          return {
            ok: true,
            data: {
              status: 'cancelled',
              cancelled: true,
              inputPath: input.inputPath,
              originalBytes: vidResult.originalBytes,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
              durationSeconds: vidResult.durationSeconds,
              codecUsed: vidResult.codecUsed,
              errorMessage: vidResult.errorMessage ?? 'تم إلغاء معالجة الفيديو (Cancelled).',
            },
          };
        }

        if (vidResult.status === 'failed') {
          return {
            ok: true,
            data: {
              status: 'failed',
              inputPath: input.inputPath,
              originalBytes: vidResult.originalBytes,
              outputBytes: 0,
              savedBytes: 0,
              savingPercent: 0,
              errorMessage: vidResult.errorMessage,
            },
          };
        }

        if (vidResult.status === 'skipped') {
          return {
            ok: true,
            data: {
              status: 'skipped',
              inputPath: input.inputPath,
              originalBytes: vidResult.originalBytes,
              outputBytes: vidResult.outputBytes,
              savedBytes: 0,
              savingPercent: 0,
              durationSeconds: vidResult.durationSeconds,
              codecUsed: vidResult.codecUsed,
            },
          };
        }

        // status === 'done': Save atomically
        const targetExt = input.targetFormat === 'webm' ? '.webm' : '.mp4';
        const destinationPath = resolveSafeDestinationPath(
          input.inputPath,
          input.outputDirectory,
          targetExt,
          {
            namingSuffix: input.namingSuffix ?? '_optimized',
            subfolderPath: input.subfolderPath,
          }
        );

        const saveRes = await saveOptimizedFileAtomic(vidResult.tempPath!, destinationPath);
        cleanupTempFile(vidResult.tempPath!);

        if (!saveRes.ok) {
          return {
            ok: true,
            data: {
              status: 'failed',
              inputPath: input.inputPath,
              originalBytes: vidResult.originalBytes,
              outputBytes: vidResult.outputBytes,
              savedBytes: 0,
              savingPercent: 0,
              errorMessage: `تعذر حفظ الفيديو النهائي ذرياً: ${saveRes.error ?? 'Unknown error'}`,
            },
          };
        }

        return {
          ok: true,
          data: {
            status: 'done',
            inputPath: input.inputPath,
            outputPath: destinationPath,
            originalBytes: vidResult.originalBytes,
            outputBytes: vidResult.outputBytes,
            savedBytes: vidResult.savedBytes,
            savingPercent: vidResult.savingPercent,
            durationSeconds: vidResult.durationSeconds,
            codecUsed: vidResult.codecUsed,
          },
        };
      } catch (err) {
        return {
          ok: false,
          error: {
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : String(err),
          },
        };
      } finally {
        jobEntry.completed = true;
        activeVideoJobs.delete(jobId);
        if (event.sender && typeof event.sender.removeListener === 'function') {
          event.sender.removeListener('destroyed', handleSenderDestroyed);
        }
      }
    }
  );

  // 10. Cancel Active Video Optimization Job
  ipc.handle(
    IPC_CHANNELS.MEDIA_CANCEL_VIDEO,
    async (event: any, jobId: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' },
        };
      }

      if (!isValidVideoJobId(jobId)) {
        return {
          ok: false,
          error: { code: 'INVALID_PAYLOAD', message: 'Invalid or missing jobId.' },
        };
      }

      const job = activeVideoJobs.get(jobId);
      if (!job || job.completed) {
        return { ok: true, data: false };
      }

      const callerSenderId = typeof event.sender?.id === 'number' ? event.sender.id : 0;
      if (job.senderId !== callerSenderId) {
        return {
          ok: false,
          error: { code: 'UNTRUSTED_SENDER', message: 'Cannot cancel a video job owned by another sender.' },
        };
      }

      job.controller.abort();
      return { ok: true, data: true };
    }
  );
}

export function unregisterMediaIpcHandlers(): void {
  for (const job of activeVideoJobs.values()) {
    job.completed = true;
    try {
      job.controller.abort();
    } catch {
      // ignore
    }
  }
  activeVideoJobs.clear();

  for (const job of activeImageJobs.values()) {
    job.completed = true;
    try {
      job.controller.abort();
    } catch {
      // ignore
    }
  }
  activeImageJobs.clear();

  void shutdownSharedMediaWorkerClient();

  if (!activeIpc) return;
  activeIpc.removeHandler(IPC_CHANNELS.DIALOG_OPEN_FILES);
  activeIpc.removeHandler(IPC_CHANNELS.DIALOG_OPEN_FOLDER);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_INSPECT_FILE);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_OPTIMIZE_FILE);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_CANCEL_FILE);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_TRAVERSE_DIRECTORY);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_GENERATE_PROXY);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_OPTIMIZE_VIDEO);
  activeIpc.removeHandler(IPC_CHANNELS.MEDIA_CANCEL_VIDEO);
  activeIpc.removeHandler(IPC_CHANNELS.SHELL_OPEN_PATH);
  activeIpc.removeHandler(IPC_CHANNELS.SHELL_SHOW_ITEM);
}
