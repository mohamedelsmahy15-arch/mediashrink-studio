import sharp from 'sharp';
import {
  inspectImageFile,
  type ImageInspectionResult,
} from '../services/fileInspector';
import {
  optimizeImage,
  type OptimizationResult,
  type OptimizationTask,
} from '../services/imageOptimizer';
import { cleanupTempFile } from '../services/storageManager';

export interface MediaWorkerPingMessage {
  type: 'ping';
  id: string;
}

export interface MediaWorkerOptimizeImageMessage {
  type: 'optimize_image';
  id: string;
  jobId: string;
  task: Omit<OptimizationTask, 'onTempFileCreated'>;
}

export interface MediaWorkerCancelJobMessage {
  type: 'cancel_job';
  jobId: string;
}

export interface MediaWorkerSimulateCrashMessage {
  type: 'simulate_crash';
  id: string;
  exitCode?: number;
}

export interface MediaWorkerShutdownMessage {
  type: 'shutdown';
}

export interface MediaWorkerInspectMessage {
  type: 'inspect';
  id: string;
  filePath: string;
}

export interface MediaWorkerLegacyOptimizeMessage {
  type: 'optimize';
  id: string;
  task: OptimizationTask;
}

export type MediaWorkerIncomingMessage =
  | MediaWorkerPingMessage
  | MediaWorkerInspectMessage
  | MediaWorkerLegacyOptimizeMessage
  | MediaWorkerOptimizeImageMessage
  | MediaWorkerCancelJobMessage
  | MediaWorkerSimulateCrashMessage
  | MediaWorkerShutdownMessage;

export interface MediaWorkerPongResponse {
  type: 'pong';
  id: string;
  pid: number;
  versions: {
    sharp: string;
    vips: string;
  };
}

export interface MediaWorkerJobTempResponse {
  type: 'job_temp';
  id: string;
  jobId: string;
  tempPath: string;
}

export interface MediaWorkerImageProgressResponse {
  type: 'image_progress';
  id: string;
  jobId: string;
  progress: number;
  stage: 'inspecting' | 'optimizing' | 'verifying';
}

export interface MediaWorkerOptimizeImageResponse {
  type: 'optimize_image_result';
  id: string;
  jobId: string;
  cancelled: boolean;
  result: OptimizationResult;
}

export interface MediaWorkerInspectResponse {
  type: 'inspect_result';
  id: string;
  result: ImageInspectionResult;
}

export interface MediaWorkerLegacyOptimizeResponse {
  type: 'optimize_result';
  id: string;
  result: OptimizationResult;
}

export type MediaWorkerOutgoingMessage =
  | MediaWorkerPongResponse
  | MediaWorkerInspectResponse
  | MediaWorkerLegacyOptimizeResponse
  | MediaWorkerJobTempResponse
  | MediaWorkerImageProgressResponse
  | MediaWorkerOptimizeImageResponse;

const cancelledJobs = new Set<string>();
const activeTempFiles = new Map<string, string>();

function postToParent(message: MediaWorkerOutgoingMessage): void {
  if (process.parentPort) {
    process.parentPort.postMessage(message);
    return;
  }
  if (typeof process.send === 'function') {
    process.send(message);
  }
}

async function handleOptimizeImage(msg: MediaWorkerOptimizeImageMessage): Promise<void> {
  const { id, jobId, task } = msg;

  if (cancelledJobs.has(jobId)) {
    cancelledJobs.delete(jobId);
    postToParent({
      type: 'optimize_image_result',
      id,
      jobId,
      cancelled: true,
      result: {
        ok: false,
        status: 'failed',
        inputPath: task.inputPath,
        originalBytes: 0,
        errorMessage: 'تم إلغاء معالجة الصورة.',
        tempPath: null,
      },
    });
    return;
  }

  postToParent({
    type: 'image_progress',
    id,
    jobId,
    progress: 15,
    stage: 'inspecting',
  });

  // Yield a microtask/macrotask so cancel_job arriving concurrently can be observed before Sharp starts
  await new Promise<void>((resolve) => setImmediate(resolve));

  if (cancelledJobs.has(jobId)) {
    cancelledJobs.delete(jobId);
    postToParent({
      type: 'optimize_image_result',
      id,
      jobId,
      cancelled: true,
      result: {
        ok: false,
        status: 'failed',
        inputPath: task.inputPath,
        originalBytes: 0,
        errorMessage: 'تم إلغاء معالجة الصورة.',
        tempPath: null,
      },
    });
    return;
  }

  postToParent({
    type: 'image_progress',
    id,
    jobId,
    progress: 45,
    stage: 'optimizing',
  });

  const result = await optimizeImage({
    ...task,
    onTempFileCreated: (tempPath: string) => {
      activeTempFiles.set(jobId, tempPath);
      postToParent({
        type: 'job_temp',
        id,
        jobId,
        tempPath,
      });
    },
  });

  if (cancelledJobs.has(jobId)) {
    cancelledJobs.delete(jobId);
    const trackedTemp = activeTempFiles.get(jobId) ?? result.tempPath;
    activeTempFiles.delete(jobId);
    if (trackedTemp) {
      cleanupTempFile(trackedTemp);
    }
    postToParent({
      type: 'optimize_image_result',
      id,
      jobId,
      cancelled: true,
      result: {
        ok: false,
        status: 'failed',
        inputPath: task.inputPath,
        originalBytes: result.originalBytes,
        errorMessage: 'تم إلغاء معالجة الصورة.',
        tempPath: null,
      },
    });
    return;
  }

  activeTempFiles.delete(jobId);

  if (result.ok) {
    postToParent({
      type: 'image_progress',
      id,
      jobId,
      progress: 90,
      stage: 'verifying',
    });
  }

  postToParent({
    type: 'optimize_image_result',
    id,
    jobId,
    cancelled: false,
    result,
  });
}

export async function handleIncomingMessage(
  raw: unknown
): Promise<MediaWorkerOutgoingMessage | undefined> {
  if (!raw || typeof raw !== 'object') return undefined;
  const msg = raw as MediaWorkerIncomingMessage;

  if (msg.type === 'ping') {
    const res: MediaWorkerPongResponse = {
      type: 'pong',
      id: msg.id,
      pid: process.pid,
      versions: {
        sharp: sharp.versions.sharp,
        vips: sharp.versions.vips,
      },
    };
    postToParent(res);
    return res;
  }

  if (msg.type === 'inspect') {
    const result = await inspectImageFile(msg.filePath);
    const res: MediaWorkerInspectResponse = {
      type: 'inspect_result',
      id: msg.id,
      result,
    };
    postToParent(res);
    return res;
  }

  if (msg.type === 'optimize') {
    const result = await optimizeImage(msg.task);
    const res: MediaWorkerLegacyOptimizeResponse = {
      type: 'optimize_result',
      id: msg.id,
      result,
    };
    postToParent(res);
    return res;
  }

  if (msg.type === 'cancel_job') {
    if (typeof msg.jobId === 'string' && msg.jobId) {
      cancelledJobs.add(msg.jobId);
      const trackedTemp = activeTempFiles.get(msg.jobId);
      if (trackedTemp) {
        cleanupTempFile(trackedTemp);
      }
    }
    return undefined;
  }

  if (msg.type === 'simulate_crash') {
    const code = typeof msg.exitCode === 'number' && Number.isInteger(msg.exitCode)
      ? msg.exitCode
      : 42;
    process.exit(code);
  }

  if (msg.type === 'shutdown') {
    for (const tempPath of activeTempFiles.values()) {
      cleanupTempFile(tempPath);
    }
    activeTempFiles.clear();
    process.exit(0);
  }

  if (msg.type === 'optimize_image') {
    await handleOptimizeImage(msg);
  }

  return undefined;
}

if (process.parentPort) {
  process.parentPort.on('message', (event: { data: unknown }) => {
    void handleIncomingMessage(event?.data);
  });
} else {
  process.on('message', (message: unknown) => {
    void handleIncomingMessage(message);
  });
}
