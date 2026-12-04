import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type OptimizationResult,
  type OptimizationTask,
} from './imageOptimizer';
import { cleanupTempFile } from './storageManager';
import type {
  MediaWorkerIncomingMessage,
  MediaWorkerOutgoingMessage,
  MediaWorkerPongResponse,
} from '../workers/mediaWorker';

export type WorkerOptimizeImageResult =
  | OptimizationResult
  | {
      ok: false;
      status: 'cancelled';
      inputPath: string;
      originalBytes: number;
      errorMessage: string;
      tempPath: null;
    };

export interface MediaWorkerProgressEvent {
  jobId: string;
  progress: number;
  stage: 'inspecting' | 'optimizing' | 'verifying';
}

export interface WorkerOptimizeImageOptions {
  jobId?: string;
  signal?: AbortSignal;
  onProgress?: (event: MediaWorkerProgressEvent) => void;
  onTempFileCreated?: (tempPath: string) => void;
  timeoutMs?: number;
}

interface WorkerProcessAdapter {
  readonly pid: number | undefined;
  readonly environment: 'electron-utility-process' | 'node-child-process';
  postMessage(message: MediaWorkerIncomingMessage): void;
  kill(): boolean;
  onMessage(handler: (message: MediaWorkerOutgoingMessage) => void): void;
  onExit(handler: (code: number) => void): void;
}

interface PendingPing {
  resolve: (res: MediaWorkerPongResponse) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ActiveImageJob {
  requestId: string;
  jobId: string;
  inputPath: string;
  tempPath: string | null;
  settled: boolean;
  cancelled: boolean;
  onProgress?: (event: MediaWorkerProgressEvent) => void;
  onTempFileCreated?: (tempPath: string) => void;
  resolve: (result: WorkerOptimizeImageResult) => void;
  abortHandler?: () => void;
  signal?: AbortSignal;
  timeoutTimer?: ReturnType<typeof setTimeout>;
}

function getElectronUtilityProcess(): typeof import('electron').utilityProcess | null {
  if (!process.versions?.electron) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electronMod = require('electron');
    if (electronMod && typeof electronMod === 'object' && electronMod.utilityProcess?.fork) {
      return electronMod.utilityProcess;
    }
  } catch {
    // Running outside Electron main process
  }
  return null;
}

function resolveWorkerEntryPath(): string {
  if (typeof __dirname === 'string') {
    const relativeFromCompiledService = path.resolve(__dirname, '../workers/mediaWorker.js');
    if (fs.existsSync(relativeFromCompiledService)) {
      return relativeFromCompiledService;
    }
  }

  const fromDistElectron = path.resolve(
    process.cwd(),
    'dist-electron/electron/workers/mediaWorker.js'
  );
  if (fs.existsSync(fromDistElectron)) {
    return fromDistElectron;
  }

  throw new Error(
    `Compiled mediaWorker.js not found. Expected at ${fromDistElectron}. Run build first.`
  );
}

function createWorkerAdapter(workerPath: string): WorkerProcessAdapter {
  const utilityProc = getElectronUtilityProcess();
  if (utilityProc) {
    const child = utilityProc.fork(workerPath, [], {
      serviceName: 'mediashrink-media-worker',
    });

    return {
      get pid() {
        return child.pid;
      },
      environment: 'electron-utility-process',
      postMessage(message) {
        child.postMessage(message);
      },
      kill() {
        return child.kill();
      },
      onMessage(handler) {
        child.on('message', (msg) => handler(msg as MediaWorkerOutgoingMessage));
      },
      onExit(handler) {
        child.on('exit', (code) => handler(code));
      },
    };
  }

  const child: ChildProcess = fork(workerPath, [], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });

  return {
    get pid() {
      return child.pid;
    },
    environment: 'node-child-process',
    postMessage(message) {
      child.send(message);
    },
    kill() {
      return child.kill('SIGKILL');
    },
    onMessage(handler) {
      child.on('message', (msg) => handler(msg as MediaWorkerOutgoingMessage));
    },
    onExit(handler) {
      child.on('exit', (code) => handler(code ?? 1));
    },
  };
}

export class MediaWorkerClient {
  private worker: WorkerProcessAdapter | null = null;
  private retiredAdapters = new WeakSet<WorkerProcessAdapter>();
  private isShuttingDown = false;
  private activeJob: ActiveImageJob | null = null;
  private pendingPings = new Map<string, PendingPing>();
  private queueTail: Promise<void> = Promise.resolve();
  private readonly workerPathOverride?: string;

  constructor(options?: { workerPath?: string }) {
    this.workerPathOverride = options?.workerPath;
  }

  private ensureWorker(): WorkerProcessAdapter {
    if (this.worker) {
      return this.worker;
    }

    this.isShuttingDown = false;
    const workerPath = this.workerPathOverride ?? resolveWorkerEntryPath();
    const adapter = createWorkerAdapter(workerPath);

    adapter.onMessage((msg) => this.handleWorkerMessage(adapter, msg));
    adapter.onExit((code) => this.handleWorkerExit(adapter, code));

    this.worker = adapter;
    return adapter;
  }

  private handleWorkerMessage(
    adapter: WorkerProcessAdapter,
    msg: MediaWorkerOutgoingMessage
  ): void {
    if (this.worker !== adapter) return;
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'pong') {
      const pending = this.pendingPings.get(msg.id);
      if (pending) {
        this.pendingPings.delete(msg.id);
        clearTimeout(pending.timer);
        pending.resolve(msg);
      }
      return;
    }

    if (msg.type === 'inspect_result' || msg.type === 'optimize_result') {
      return;
    }

    const job = this.activeJob;
    if (!job || job.settled || msg.id !== job.requestId || msg.jobId !== job.jobId) {
      return;
    }

    if (msg.type === 'job_temp') {
      job.tempPath = msg.tempPath;
      if (!job.cancelled && !job.signal?.aborted) {
        job.onTempFileCreated?.(msg.tempPath);
      }
      return;
    }

    if (msg.type === 'image_progress') {
      if (!job.cancelled && !job.signal?.aborted) {
        job.onProgress?.({
          jobId: msg.jobId,
          progress: msg.progress,
          stage: msg.stage,
        });
      }
      return;
    }

    if (msg.type === 'optimize_image_result') {
      this.finalizeActiveJob(job, () => {
        if (msg.cancelled || job.cancelled || job.signal?.aborted) {
          if (job.tempPath) cleanupTempFile(job.tempPath);
          if (msg.result?.tempPath) cleanupTempFile(msg.result.tempPath);
          job.resolve({
            ok: false,
            status: 'cancelled',
            inputPath: job.inputPath,
            originalBytes: msg.result?.originalBytes ?? 0,
            errorMessage: 'تم إلغاء معالجة الصورة.',
            tempPath: null,
          });
          return;
        }
        job.resolve(msg.result);
      });
    }
  }

  private handleWorkerExit(adapter: WorkerProcessAdapter, code: number): void {
    if (this.retiredAdapters.has(adapter)) {
      return;
    }
    if (this.worker !== null && this.worker !== adapter) {
      return;
    }
    if (this.worker === adapter) {
      this.worker = null;
    }

    for (const [id, pending] of this.pendingPings.entries()) {
      this.pendingPings.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new Error(`Media worker exited before pong (code ${code}).`));
    }

    const job = this.activeJob;
    if (!job || job.settled) {
      return;
    }

    this.finalizeActiveJob(job, () => {
      if (job.tempPath) {
        cleanupTempFile(job.tempPath);
      }

      if (job.cancelled || job.signal?.aborted) {
        job.resolve({
          ok: false,
          status: 'cancelled',
          inputPath: job.inputPath,
          originalBytes: 0,
          errorMessage: 'تم إلغاء معالجة الصورة.',
          tempPath: null,
        });
        return;
      }

      const reason = this.isShuttingDown
        ? 'تم إيقاف عامل معالجة الصور.'
        : `تعطل عامل معالجة الصور بشكل غير متوقع (exit code ${code}).`;

      job.resolve({
        ok: false,
        status: 'failed',
        inputPath: job.inputPath,
        originalBytes: 0,
        errorMessage: reason,
        tempPath: null,
      });
    });
  }

  private finalizeActiveJob(job: ActiveImageJob, finish: () => void): void {
    if (job.settled) return;
    job.settled = true;

    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = undefined;
    }
    if (job.signal && job.abortHandler) {
      job.signal.removeEventListener('abort', job.abortHandler);
    }
    if (this.activeJob === job) {
      this.activeJob = null;
    }

    finish();
  }

  private killCurrentWorker(): void {
    const adapter = this.worker;
    if (!adapter) return;
    this.retiredAdapters.add(adapter);
    this.worker = null;
    try {
      adapter.kill();
    } catch {
      // Ignore kill errors if process already exited
    }
  }

  public getWorkerInfo(): {
    active: boolean;
    pid: number | undefined;
    environment: 'electron-utility-process' | 'node-child-process' | null;
  } {
    return {
      active: this.worker !== null,
      pid: this.worker?.pid,
      environment: this.worker?.environment ?? null,
    };
  }

  public async ping(timeoutMs = 10_000): Promise<MediaWorkerPongResponse> {
    const adapter = this.ensureWorker();
    const id = randomUUID();

    return new Promise<MediaWorkerPongResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingPings.delete(id);
        reject(new Error(`Media worker ping timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pendingPings.set(id, { resolve, reject, timer });
      try {
        adapter.postMessage({ type: 'ping', id });
      } catch (err) {
        this.pendingPings.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public simulateCrash(exitCode = 42): void {
    const adapter = this.ensureWorker();
    adapter.postMessage({
      type: 'simulate_crash',
      id: randomUUID(),
      exitCode,
    });
  }

  public optimizeImage(
    task: Omit<OptimizationTask, 'onTempFileCreated'>,
    options?: WorkerOptimizeImageOptions
  ): Promise<WorkerOptimizeImageResult> {
    const run = (): Promise<WorkerOptimizeImageResult> => {
      if (options?.signal?.aborted) {
        return Promise.resolve({
          ok: false,
          status: 'cancelled',
          inputPath: task.inputPath,
          originalBytes: 0,
          errorMessage: 'تم إلغاء معالجة الصورة.',
          tempPath: null,
        });
      }

      const jobId = options?.jobId ?? randomUUID();
      const requestId = randomUUID();
      const adapter = this.ensureWorker();

      return new Promise<WorkerOptimizeImageResult>((resolve) => {
        const job: ActiveImageJob = {
          requestId,
          jobId,
          inputPath: task.inputPath,
          tempPath: null,
          settled: false,
          cancelled: false,
          onProgress: options?.onProgress,
          onTempFileCreated: options?.onTempFileCreated,
          resolve,
          signal: options?.signal,
        };

        this.activeJob = job;

        const onAbort = () => {
          if (job.settled || job.cancelled) return;
          job.cancelled = true;
          try {
            adapter.postMessage({ type: 'cancel_job', jobId });
          } catch {
            // Worker may already be exiting
          }
          if (job.tempPath) {
            cleanupTempFile(job.tempPath);
          }
          // Terminate the worker immediately so native libvips work does not hang cancellation,
          // and a fresh worker will respawn automatically for the next job.
          this.killCurrentWorker();
          this.finalizeActiveJob(job, () => {
            if (job.tempPath) cleanupTempFile(job.tempPath);
            job.resolve({
              ok: false,
              status: 'cancelled',
              inputPath: job.inputPath,
              originalBytes: 0,
              errorMessage: 'تم إلغاء معالجة الصورة.',
              tempPath: null,
            });
          });
        };

        job.abortHandler = onAbort;
        options?.signal?.addEventListener('abort', onAbort, { once: true });

        if (options?.timeoutMs && options.timeoutMs > 0) {
          job.timeoutTimer = setTimeout(() => {
            if (job.settled) return;
            this.killCurrentWorker();
            this.finalizeActiveJob(job, () => {
              if (job.tempPath) cleanupTempFile(job.tempPath);
              job.resolve({
                ok: false,
                status: 'failed',
                inputPath: job.inputPath,
                originalBytes: 0,
                errorMessage: `انتهت مهلة معالجة الصورة (${options.timeoutMs}ms).`,
                tempPath: null,
              });
            });
          }, options.timeoutMs);
        }

        try {
          adapter.postMessage({
            type: 'optimize_image',
            id: requestId,
            jobId,
            task,
          });
        } catch (err) {
          this.finalizeActiveJob(job, () => {
            if (job.tempPath) cleanupTempFile(job.tempPath);
            job.resolve({
              ok: false,
              status: 'failed',
              inputPath: job.inputPath,
              originalBytes: 0,
              errorMessage:
                err instanceof Error ? err.message : 'تعذر إرسال مهمة الصورة إلى العامل المعزول.',
              tempPath: null,
            });
          });
        }
      });
    };

    const next = this.queueTail.then(run, run);
    this.queueTail = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  public async shutdown(): Promise<void> {
    this.isShuttingDown = true;
    const adapter = this.worker;
    if (!adapter) return;

    this.retiredAdapters.add(adapter);
    this.worker = null;
    try {
      adapter.postMessage({ type: 'shutdown' });
    } catch {
      // Ignore postMessage errors during shutdown
    }
    try {
      adapter.kill();
    } catch {
      // Ignore kill errors
    }
  }
}

let sharedWorkerClient: MediaWorkerClient | null = null;

export function getSharedMediaWorkerClient(): MediaWorkerClient {
  if (!sharedWorkerClient) {
    sharedWorkerClient = new MediaWorkerClient();
  }
  return sharedWorkerClient;
}

export async function shutdownSharedMediaWorkerClient(): Promise<void> {
  if (!sharedWorkerClient) return;
  await sharedWorkerClient.shutdown();
  sharedWorkerClient = null;
}
