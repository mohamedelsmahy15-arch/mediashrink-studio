/**
 * MediaShrink Studio — Batch Transaction Coordinator
 * Stage: S-06-04-E
 *
 * Coordinates atomic transactions between batches and job items in SQLite.
 * Enforces single source of truth, double-counting prevention, ceiling constraints,
 * and automatic atomic rollback on failure.
 */

import type Database from 'better-sqlite3';
import {
  BatchRecord,
  BatchRow,
  BatchStatus,
  JobItemRecord,
  JobItemRow,
  RecordNotFoundError,
  RepositoryValidationError,
  UpdateJobItemResultInput,
} from '../types.js';
import { BatchesRepository } from './BatchesRepository.js';
import { JobItemsRepository } from './JobItemsRepository.js';

function mapBatchRowToRecord(row: BatchRow): BatchRecord {
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    sourceType: row.source_type,
    outputDirectory: row.output_directory,
    mode: row.mode,
    targetFormat: row.target_format,
    totalItems: row.total_items,
    completedItems: row.completed_items,
    failedItems: row.failed_items,
    skippedItems: row.skipped_items,
    totalOriginalBytes: row.total_original_bytes,
    totalOutputBytes: row.total_output_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function mapJobItemRowToRecord(row: JobItemRow): JobItemRecord {
  return {
    id: row.id,
    batchId: row.batch_id,
    sourcePath: row.source_path,
    outputPath: row.output_path,
    tempPath: row.temp_path,
    fileName: row.file_name,
    originalSize: row.original_size,
    outputSize: row.output_size,
    originalFormat: row.original_format,
    outputFormat: row.output_format,
    width: row.width,
    height: row.height,
    outputWidth: row.output_width,
    outputHeight: row.output_height,
    hasAlpha: Boolean(row.has_alpha),
    hasGps: Boolean(row.has_gps),
    status: row.status,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface CoordinatedOperationResult {
  batch: BatchRecord;
  item: JobItemRecord;
}

export class BatchTransactionCoordinator {
  public readonly db: Database.Database;
  public readonly batchesRepo: BatchesRepository;
  public readonly jobItemsRepo: JobItemsRepository;

  constructor(db: Database.Database) {
    this.db = db;
    this.batchesRepo = new BatchesRepository(db);
    this.jobItemsRepo = new JobItemsRepository(db);
  }

  /**
   * Executes an arbitrary callback within a synchronous SQLite transaction.
   * If any error is thrown, the transaction is automatically rolled back.
   */
  public runInTransaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  /**
   * Transitions an item from non-terminal status to 'processing' and ensures
   * the parent batch is marked as 'processing' if it was 'pending'.
   */
  public startItem(batchId: string, itemId: string): CoordinatedOperationResult {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      throw new RepositoryValidationError('Batch', 'id', 'Batch ID must be a non-empty string', batchId);
    }
    if (typeof itemId !== 'string' || itemId.trim().length === 0) {
      throw new RepositoryValidationError('JobItem', 'id', 'Item ID must be a non-empty string', itemId);
    }

    const cleanBatchId = batchId.trim();
    const cleanItemId = itemId.trim();

    const executeTx = this.db.transaction(() => {
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      const itemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow | undefined;
      if (!itemRow) {
        throw new RecordNotFoundError('JobItem', cleanItemId);
      }

      if (itemRow.batch_id !== cleanBatchId) {
        throw new RepositoryValidationError(
          'JobItem',
          'batchId',
          `Item '${cleanItemId}' belongs to batch '${itemRow.batch_id}', not '${cleanBatchId}'`,
          { itemBatchId: itemRow.batch_id, requestedBatchId: cleanBatchId }
        );
      }

      if (
        itemRow.status === 'done' ||
        itemRow.status === 'failed' ||
        itemRow.status === 'skipped' ||
        itemRow.status === 'cancelled'
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Cannot start item '${cleanItemId}' because it is in terminal status '${itemRow.status}'`,
          itemRow.status
        );
      }

      const now = Date.now();

      this.db
        .prepare(`
          UPDATE job_items SET
            status = 'processing',
            error_message = NULL,
            updated_at = @now
          WHERE id = @id
        `)
        .run({ id: cleanItemId, now });

      if (batchRow.status === 'pending') {
        this.db
          .prepare(`
            UPDATE batches SET
              status = 'processing',
              updated_at = @now
            WHERE id = @id
          `)
          .run({ id: cleanBatchId, now });
      }

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      const updatedItemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;

      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        item: mapJobItemRowToRecord(updatedItemRow),
      };
    });

    return executeTx();
  }

  /**
   * Atomically records the successful optimization of a job item:
   * 1. Verifies parent batch and item existence and relational integrity.
   * 2. Rejects duplicate success recording if item is already in terminal state.
   * 3. Enforces that batch progress counters do not exceed totalItems.
   * 4. Updates item with output path, size, format, dimensions, status = 'done'.
   * 5. Increments batch completedItems by 1 and adds item outputSize to totalOutputBytes.
   * 6. Automatically marks batch as 'completed' (or 'partial' if failures exist) when all items finish.
   */
  public recordItemSuccess(
    batchId: string,
    itemId: string,
    result: UpdateJobItemResultInput
  ): CoordinatedOperationResult {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      throw new RepositoryValidationError('Batch', 'id', 'Batch ID must be a non-empty string', batchId);
    }
    if (typeof itemId !== 'string' || itemId.trim().length === 0) {
      throw new RepositoryValidationError('JobItem', 'id', 'Item ID must be a non-empty string', itemId);
    }
    if (!result || typeof result !== 'object') {
      throw new RepositoryValidationError('JobItem', 'result', 'UpdateJobItemResultInput must be a valid object');
    }
    if (typeof result.outputPath !== 'string' || result.outputPath.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'outputPath',
        'outputPath must be a non-empty string',
        result.outputPath
      );
    }
    if (
      typeof result.outputSize !== 'number' ||
      !Number.isInteger(result.outputSize) ||
      result.outputSize < 0
    ) {
      throw new RepositoryValidationError(
        'JobItem',
        'outputSize',
        'outputSize must be a non-negative integer',
        result.outputSize
      );
    }
    if (result.outputWidth !== undefined && result.outputWidth !== null) {
      if (
        typeof result.outputWidth !== 'number' ||
        !Number.isInteger(result.outputWidth) ||
        result.outputWidth <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputWidth',
          'outputWidth must be a positive integer',
          result.outputWidth
        );
      }
    }
    if (result.outputHeight !== undefined && result.outputHeight !== null) {
      if (
        typeof result.outputHeight !== 'number' ||
        !Number.isInteger(result.outputHeight) ||
        result.outputHeight <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputHeight',
          'outputHeight must be a positive integer',
          result.outputHeight
        );
      }
    }

    const cleanBatchId = batchId.trim();
    const cleanItemId = itemId.trim();

    const executeTx = this.db.transaction(() => {
      // 1. Fetch batch
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      // 2. Fetch item
      const itemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow | undefined;
      if (!itemRow) {
        throw new RecordNotFoundError('JobItem', cleanItemId);
      }

      // 3. Verify item belongs to batch
      if (itemRow.batch_id !== cleanBatchId) {
        throw new RepositoryValidationError(
          'JobItem',
          'batchId',
          `Item '${cleanItemId}' belongs to batch '${itemRow.batch_id}', not '${cleanBatchId}'`,
          { itemBatchId: itemRow.batch_id, requestedBatchId: cleanBatchId }
        );
      }

      // 4. Verify item status is not terminal (prevent double-counting)
      if (itemRow.status === 'done') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Item '${cleanItemId}' is already marked as done. Duplicate success recording is rejected.`,
          itemRow.status
        );
      }
      if (itemRow.status === 'failed' || itemRow.status === 'skipped' || itemRow.status === 'cancelled') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Cannot mark item '${cleanItemId}' as done because it is in terminal status '${itemRow.status}'`,
          itemRow.status
        );
      }

      // 5. Calculate new batch counters and check ceiling
      const newCompleted = batchRow.completed_items + 1;
      const newFailed = batchRow.failed_items;
      const newSkipped = batchRow.skipped_items;
      const totalProcessed = newCompleted + newFailed + newSkipped;

      if (batchRow.total_items > 0 && totalProcessed > batchRow.total_items) {
        throw new RepositoryValidationError(
          'Batch',
          'completedItems',
          `Sum of completed (${newCompleted}), failed (${newFailed}), and skipped (${newSkipped}) cannot exceed total items (${batchRow.total_items})`,
          { newCompleted, newFailed, newSkipped, totalItems: batchRow.total_items }
        );
      }

      const now = Date.now();

      // 6. Update job item
      const outputFormat = result.outputFormat !== undefined ? result.outputFormat : itemRow.output_format;
      const outputWidth = result.outputWidth !== undefined ? result.outputWidth : itemRow.output_width;
      const outputHeight = result.outputHeight !== undefined ? result.outputHeight : itemRow.output_height;

      this.db
        .prepare(`
          UPDATE job_items SET
            output_path = @outputPath,
            output_size = @outputSize,
            output_format = @outputFormat,
            output_width = @outputWidth,
            output_height = @outputHeight,
            status = 'done',
            error_message = NULL,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanItemId,
          outputPath: result.outputPath.trim(),
          outputSize: result.outputSize,
          outputFormat,
          outputWidth,
          outputHeight,
          now,
        });

      // 7. Determine new batch status & completed_at
      let newBatchStatus: BatchStatus = batchRow.status;
      let completedAt: number | null = batchRow.completed_at;

      if (batchRow.total_items > 0 && totalProcessed >= batchRow.total_items) {
        if (newFailed > 0) {
          newBatchStatus = 'partial';
        } else {
          newBatchStatus = 'completed';
        }
        completedAt = now;
      } else if (batchRow.status === 'pending') {
        newBatchStatus = 'processing';
      }

      const newTotalOutputBytes = batchRow.total_output_bytes + result.outputSize;

      this.db
        .prepare(`
          UPDATE batches SET
            completed_items = @completedItems,
            total_output_bytes = @totalOutputBytes,
            status = @status,
            completed_at = @completedAt,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanBatchId,
          completedItems: newCompleted,
          totalOutputBytes: newTotalOutputBytes,
          status: newBatchStatus,
          completedAt,
          now,
        });

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      const updatedItemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;

      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        item: mapJobItemRowToRecord(updatedItemRow),
      };
    });

    return executeTx();
  }

  /**
   * Atomically records the failure of a job item:
   * 1. Verifies parent batch and item existence and relational integrity.
   * 2. Rejects duplicate failure recording if item is already terminal.
   * 3. Enforces that batch progress counters do not exceed totalItems.
   * 4. Updates item status = 'failed' and records the errorMessage.
   * 5. Increments batch failedItems by 1.
   * 6. Automatically updates batch status to 'failed' or 'partial' when all items finish.
   */
  public recordItemFailure(
    batchId: string,
    itemId: string,
    errorMessage: string
  ): CoordinatedOperationResult {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      throw new RepositoryValidationError('Batch', 'id', 'Batch ID must be a non-empty string', batchId);
    }
    if (typeof itemId !== 'string' || itemId.trim().length === 0) {
      throw new RepositoryValidationError('JobItem', 'id', 'Item ID must be a non-empty string', itemId);
    }
    if (typeof errorMessage !== 'string' || errorMessage.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'errorMessage',
        'errorMessage must be a non-empty string',
        errorMessage
      );
    }

    const cleanBatchId = batchId.trim();
    const cleanItemId = itemId.trim();
    const cleanErrorMsg = errorMessage.trim();

    const executeTx = this.db.transaction(() => {
      // 1. Fetch batch
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      // 2. Fetch item
      const itemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow | undefined;
      if (!itemRow) {
        throw new RecordNotFoundError('JobItem', cleanItemId);
      }

      // 3. Verify item belongs to batch
      if (itemRow.batch_id !== cleanBatchId) {
        throw new RepositoryValidationError(
          'JobItem',
          'batchId',
          `Item '${cleanItemId}' belongs to batch '${itemRow.batch_id}', not '${cleanBatchId}'`,
          { itemBatchId: itemRow.batch_id, requestedBatchId: cleanBatchId }
        );
      }

      // 4. Verify item status is not terminal
      if (itemRow.status === 'failed') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Item '${cleanItemId}' is already marked as failed. Duplicate failure recording is rejected.`,
          itemRow.status
        );
      }
      if (itemRow.status === 'done' || itemRow.status === 'skipped' || itemRow.status === 'cancelled') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Cannot mark item '${cleanItemId}' as failed because it is in terminal status '${itemRow.status}'`,
          itemRow.status
        );
      }

      // 5. Calculate new batch counters and check ceiling
      const newCompleted = batchRow.completed_items;
      const newFailed = batchRow.failed_items + 1;
      const newSkipped = batchRow.skipped_items;
      const totalProcessed = newCompleted + newFailed + newSkipped;

      if (batchRow.total_items > 0 && totalProcessed > batchRow.total_items) {
        throw new RepositoryValidationError(
          'Batch',
          'failedItems',
          `Sum of completed (${newCompleted}), failed (${newFailed}), and skipped (${newSkipped}) cannot exceed total items (${batchRow.total_items})`,
          { newCompleted, newFailed, newSkipped, totalItems: batchRow.total_items }
        );
      }

      const now = Date.now();

      // 6. Update job item
      this.db
        .prepare(`
          UPDATE job_items SET
            status = 'failed',
            error_message = @errorMessage,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanItemId,
          errorMessage: cleanErrorMsg,
          now,
        });

      // 7. Determine new batch status & completed_at
      let newBatchStatus: BatchStatus = batchRow.status;
      let completedAt: number | null = batchRow.completed_at;

      if (batchRow.total_items > 0 && totalProcessed >= batchRow.total_items) {
        if (newCompleted === 0) {
          newBatchStatus = 'failed';
        } else {
          newBatchStatus = 'partial';
        }
        completedAt = now;
      } else if (batchRow.status === 'pending') {
        newBatchStatus = 'processing';
      }

      this.db
        .prepare(`
          UPDATE batches SET
            failed_items = @failedItems,
            status = @status,
            completed_at = @completedAt,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanBatchId,
          failedItems: newFailed,
          status: newBatchStatus,
          completedAt,
          now,
        });

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      const updatedItemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;

      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        item: mapJobItemRowToRecord(updatedItemRow),
      };
    });

    return executeTx();
  }

  /**
   * Atomically records skipping a job item:
   * 1. Verifies parent batch and item existence and relational integrity.
   * 2. Rejects duplicate skip recording if item is already terminal.
   * 3. Enforces that batch progress counters do not exceed totalItems.
   * 4. Updates item status = 'skipped' and records optional reason.
   * 5. Increments batch skippedItems by 1.
   * 6. Automatically updates batch status when all items finish.
   */
  public recordItemSkipped(
    batchId: string,
    itemId: string,
    reason?: string
  ): CoordinatedOperationResult {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      throw new RepositoryValidationError('Batch', 'id', 'Batch ID must be a non-empty string', batchId);
    }
    if (typeof itemId !== 'string' || itemId.trim().length === 0) {
      throw new RepositoryValidationError('JobItem', 'id', 'Item ID must be a non-empty string', itemId);
    }

    const cleanBatchId = batchId.trim();
    const cleanItemId = itemId.trim();
    const cleanReason = typeof reason === 'string' && reason.trim().length > 0 ? reason.trim() : null;

    const executeTx = this.db.transaction(() => {
      // 1. Fetch batch
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      // 2. Fetch item
      const itemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow | undefined;
      if (!itemRow) {
        throw new RecordNotFoundError('JobItem', cleanItemId);
      }

      // 3. Verify item belongs to batch
      if (itemRow.batch_id !== cleanBatchId) {
        throw new RepositoryValidationError(
          'JobItem',
          'batchId',
          `Item '${cleanItemId}' belongs to batch '${itemRow.batch_id}', not '${cleanBatchId}'`,
          { itemBatchId: itemRow.batch_id, requestedBatchId: cleanBatchId }
        );
      }

      // 4. Verify item status is not terminal
      if (itemRow.status === 'skipped') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Item '${cleanItemId}' is already marked as skipped. Duplicate skip recording is rejected.`,
          itemRow.status
        );
      }
      if (itemRow.status === 'done' || itemRow.status === 'failed' || itemRow.status === 'cancelled') {
        throw new RepositoryValidationError(
          'JobItem',
          'status',
          `Cannot mark item '${cleanItemId}' as skipped because it is in terminal status '${itemRow.status}'`,
          itemRow.status
        );
      }

      // 5. Calculate new batch counters and check ceiling
      const newCompleted = batchRow.completed_items;
      const newFailed = batchRow.failed_items;
      const newSkipped = batchRow.skipped_items + 1;
      const totalProcessed = newCompleted + newFailed + newSkipped;

      if (batchRow.total_items > 0 && totalProcessed > batchRow.total_items) {
        throw new RepositoryValidationError(
          'Batch',
          'skippedItems',
          `Sum of completed (${newCompleted}), failed (${newFailed}), and skipped (${newSkipped}) cannot exceed total items (${batchRow.total_items})`,
          { newCompleted, newFailed, newSkipped, totalItems: batchRow.total_items }
        );
      }

      const now = Date.now();

      // 6. Update job item
      this.db
        .prepare(`
          UPDATE job_items SET
            status = 'skipped',
            error_message = @reason,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanItemId,
          reason: cleanReason,
          now,
        });

      // 7. Determine new batch status & completed_at
      let newBatchStatus: BatchStatus = batchRow.status;
      let completedAt: number | null = batchRow.completed_at;

      if (batchRow.total_items > 0 && totalProcessed >= batchRow.total_items) {
        if (newFailed > 0) {
          newBatchStatus = 'partial';
        } else {
          newBatchStatus = 'completed';
        }
        completedAt = now;
      } else if (batchRow.status === 'pending') {
        newBatchStatus = 'processing';
      }

      this.db
        .prepare(`
          UPDATE batches SET
            skipped_items = @skippedItems,
            status = @status,
            completed_at = @completedAt,
            updated_at = @now
          WHERE id = @id
        `)
        .run({
          id: cleanBatchId,
          skippedItems: newSkipped,
          status: newBatchStatus,
          completedAt,
          now,
        });

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      const updatedItemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;

      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        item: mapJobItemRowToRecord(updatedItemRow),
      };
    });

    return executeTx();
  }

  /**
   * Atomically marks a non-terminal item as 'cancelled' (guarded by WHERE status IN (...)),
   * clears temp_path, and closes the parent batch as 'cancelled' if no active/pending items remain.
   */
  public recordItemCancelled(
    batchId: string,
    itemId: string,
    reason = 'تم إلغاء المعالجة.'
  ): CoordinatedOperationResult {
    const cleanBatchId = batchId.trim();
    const cleanItemId = itemId.trim();

    const executeTx = this.db.transaction(() => {
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      const itemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow | undefined;
      if (!itemRow) {
        throw new RecordNotFoundError('JobItem', cleanItemId);
      }
      if (itemRow.batch_id !== cleanBatchId) {
        throw new RepositoryValidationError(
          'JobItem',
          'batchId',
          `Item '${cleanItemId}' belongs to batch '${itemRow.batch_id}', not '${cleanBatchId}'`,
          { itemBatchId: itemRow.batch_id, requestedBatchId: cleanBatchId }
        );
      }

      if (
        itemRow.status === 'done' ||
        itemRow.status === 'failed' ||
        itemRow.status === 'skipped' ||
        itemRow.status === 'cancelled'
      ) {
        return {
          batch: mapBatchRowToRecord(batchRow),
          item: mapJobItemRowToRecord(itemRow),
        };
      }

      const now = Date.now();
      const updateRes = this.db
        .prepare(`
          UPDATE job_items SET
            status = 'cancelled',
            temp_path = NULL,
            error_message = @reason,
            updated_at = @now
          WHERE id = @id AND status IN ('pending', 'analyzing', 'ready', 'processing')
        `)
        .run({ id: cleanItemId, reason, now });

      if (updateRes.changes === 0) {
        const latestBatch = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
        const latestItem = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;
        return {
          batch: mapBatchRowToRecord(latestBatch),
          item: mapJobItemRowToRecord(latestItem),
        };
      }

      const remainingCountRow = this.db
        .prepare(
          "SELECT COUNT(*) as cnt FROM job_items WHERE batch_id = ? AND status IN ('pending', 'analyzing', 'ready', 'processing')"
        )
        .get(cleanBatchId) as { cnt: number };

      if ((remainingCountRow?.cnt ?? 0) === 0) {
        this.db
          .prepare(`
            UPDATE batches SET
              status = 'cancelled',
              completed_at = COALESCE(completed_at, @now),
              updated_at = @now
            WHERE id = @id AND status IN ('pending', 'processing')
          `)
          .run({ id: cleanBatchId, now });
      }

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      const updatedItemRow = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(cleanItemId) as JobItemRow;

      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        item: mapJobItemRowToRecord(updatedItemRow),
      };
    });

    return executeTx();
  }

  /**
   * Prepares an interrupted batch for recovery:
   * - Collects stale temp_path entries from 'processing' items
   * - Resets 'processing' items back to 'pending' (never touching 'done' or 'skipped')
   * - If no pending/analyzing/ready items remain, finalizes the batch status so it won't re-trigger recovery.
   */
  public prepareInterruptedBatchForRecovery(batchId: string): {
    batch: BatchRecord;
    items: JobItemRecord[];
    staleTempPaths: string[];
  } {
    const cleanBatchId = batchId.trim();

    const executeTx = this.db.transaction(() => {
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      const processingRows = this.db
        .prepare("SELECT id, temp_path FROM job_items WHERE batch_id = ? AND status = 'processing'")
        .all(cleanBatchId) as Array<{ id: string; temp_path: string | null }>;

      const staleTempPaths = processingRows
        .map((r) => r.temp_path)
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0);

      const now = Date.now();
      if (processingRows.length > 0) {
        this.db
          .prepare(`
            UPDATE job_items SET
              status = 'pending',
              temp_path = NULL,
              updated_at = @now
            WHERE batch_id = @batchId AND status = 'processing'
          `)
          .run({ batchId: cleanBatchId, now });
      }

      const itemRows = this.db
        .prepare('SELECT * FROM job_items WHERE batch_id = ? ORDER BY created_at ASC')
        .all(cleanBatchId) as JobItemRow[];

      const hasActionable = itemRows.some(
        (r) => r.status === 'pending' || r.status === 'analyzing' || r.status === 'ready'
      );

      if (!hasActionable && (batchRow.status === 'pending' || batchRow.status === 'processing')) {
        const hasCancelled = itemRows.some((r) => r.status === 'cancelled');
        const hasFailed = itemRows.some((r) => r.status === 'failed');
        const finalStatus: BatchStatus = hasCancelled
          ? 'cancelled'
          : hasFailed
            ? 'partial'
            : 'completed';

        this.db
          .prepare(`
            UPDATE batches SET
              status = @finalStatus,
              completed_at = COALESCE(completed_at, @now),
              updated_at = @now
            WHERE id = @batchId
          `)
          .run({ batchId: cleanBatchId, finalStatus, now });
      }

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        items: itemRows.map(mapJobItemRowToRecord),
        staleTempPaths,
      };
    });

    return executeTx();
  }

  /**
   * Dismisses an interrupted batch: marks all non-terminal items as 'cancelled',
   * clears temp_path, and closes the batch as 'cancelled' so recovery never reappears.
   */
  public dismissInterruptedBatch(batchId: string): {
    batch: BatchRecord;
    staleTempPaths: string[];
  } {
    const cleanBatchId = batchId.trim();

    const executeTx = this.db.transaction(() => {
      const batchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow | undefined;
      if (!batchRow) {
        throw new RecordNotFoundError('Batch', cleanBatchId);
      }

      const nonTerminalRows = this.db
        .prepare(
          "SELECT temp_path FROM job_items WHERE batch_id = ? AND status IN ('pending', 'analyzing', 'ready', 'processing')"
        )
        .all(cleanBatchId) as Array<{ temp_path: string | null }>;

      const staleTempPaths = nonTerminalRows
        .map((r) => r.temp_path)
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0);

      const now = Date.now();
      this.db
        .prepare(`
          UPDATE job_items SET
            status = 'cancelled',
            temp_path = NULL,
            error_message = 'تم تجاهل استرداد الجلسة.',
            updated_at = @now
          WHERE batch_id = @batchId AND status IN ('pending', 'analyzing', 'ready', 'processing')
        `)
        .run({ batchId: cleanBatchId, now });

      this.db
        .prepare(`
          UPDATE batches SET
            status = 'cancelled',
            completed_at = COALESCE(completed_at, @now),
            updated_at = @now
          WHERE id = @batchId AND status IN ('pending', 'processing')
        `)
        .run({ batchId: cleanBatchId, now });

      const updatedBatchRow = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(cleanBatchId) as BatchRow;
      return {
        batch: mapBatchRowToRecord(updatedBatchRow),
        staleTempPaths,
      };
    });

    return executeTx();
  }
}

// Aliases for architectural flexibility
export const BatchCoordinator = BatchTransactionCoordinator;
export type BatchCoordinator = BatchTransactionCoordinator;
export const AtomicCoordinator = BatchTransactionCoordinator;
export type AtomicCoordinator = BatchTransactionCoordinator;
