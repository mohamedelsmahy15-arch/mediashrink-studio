/**
 * MediaShrink Studio — Batch Queue Coordinator
 * Stage: A-02.5 (UI Queue Integration & Real Cancellation Closure)
 *
 * Isolates Desktop real batch execution + AbortController lifecycle from Web Preview
 * simulation, preventing concurrent batch runs and silent simulation fallbacks.
 */

import type { SampleFileItem } from '../../prototype/types';
import {
  executeBatchOptimization,
  type BatchExecutionResult,
  type BatchOptimizationOptions,
} from './optimizationService';
import { isDesktopEnvironment } from './settingsService';

export interface BatchCoordinatorDeps {
  isDesktop: () => boolean;
  executeRealBatch: typeof executeBatchOptimization;
  runSimulation: (items: SampleFileItem[]) => void;
}

export interface BatchRunCallbacks {
  onQueueReset?: (initialItems: SampleFileItem[]) => void;
  onComplete?: (result: BatchExecutionResult) => void;
  onError?: (error: Error) => void;
}

export type BatchStartOutcome =
  | { started: false; reason: 'ALREADY_RUNNING' | 'NO_VALID_FILES' }
  | { started: true; mode: 'simulation' }
  | { started: true; mode: 'desktop'; result: BatchExecutionResult };

export class BatchQueueCoordinator {
  private running = false;
  private abortController: AbortController | null = null;
  private readonly deps: BatchCoordinatorDeps;

  constructor(deps?: Partial<BatchCoordinatorDeps>) {
    this.deps = {
      isDesktop: deps?.isDesktop ?? isDesktopEnvironment,
      executeRealBatch: deps?.executeRealBatch ?? executeBatchOptimization,
      runSimulation: deps?.runSimulation ?? (() => {}),
    };
  }

  public isRunning(): boolean {
    return this.running;
  }

  public cancel(): boolean {
    if (!this.abortController) {
      return false;
    }
    this.abortController.abort();
    return true;
  }

  public async start(
    files: SampleFileItem[],
    options: Omit<BatchOptimizationOptions, 'signal'>,
    callbacks: BatchRunCallbacks = {}
  ): Promise<BatchStartOutcome> {
    if (this.running) {
      return { started: false, reason: 'ALREADY_RUNNING' };
    }

    const validFiles = files.filter((f) => f.status !== 'failed');
    if (validFiles.length === 0) {
      return { started: false, reason: 'NO_VALID_FILES' };
    }

    // Web Preview mode: clearly separated simulation path
    if (!this.deps.isDesktop()) {
      this.deps.runSimulation(files);
      return { started: true, mode: 'simulation' };
    }

    // Desktop mode: real execution ONLY, never falls back to simulation
    const controller = new AbortController();
    this.abortController = controller;
    this.running = true;

    const resetItems = files.map((f) =>
      f.status === 'failed' ? f : { ...f, status: 'pending' as const, progress: 0 }
    );
    callbacks.onQueueReset?.(resetItems);

    try {
      const result = await this.deps.executeRealBatch(files, {
        ...options,
        signal: controller.signal,
      });
      callbacks.onComplete?.(result);
      return { started: true, mode: 'desktop', result };
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      callbacks.onError?.(errorObj);
      return {
        started: true,
        mode: 'desktop',
        result: {
          batchId: null,
          totalItems: files.length,
          completedItems: 0,
          skippedItems: 0,
          failedItems: validFiles.length,
          cancelledItems: 0,
          totalOriginalBytes: 0,
          totalOutputBytes: 0,
          totalSavedBytes: 0,
          items: files.map((f) =>
            f.status === 'failed'
              ? f
              : {
                  ...f,
                  status: 'failed',
                  progress: 0,
                  whyExplanation: { ar: errorObj.message, en: errorObj.message },
                }
          ),
        },
      };
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }
}
