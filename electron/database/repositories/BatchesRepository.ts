/**
 * MediaShrink Studio — Batches Repository
 * Stage: S-06-04-C
 *
 * Encapsulates all data access and domain logic for batch processing sessions.
 * Manages records in the `batches` table and coordinates cascade relations with `job_items`.
 */

import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  BatchFilter,
  BatchRecord,
  BatchRow,
  BatchSourceType,
  BatchStatus,
  BatchWithItems,
  CreateBatchInput,
  DatabaseConstraintViolationError,
  GlobalBatchStats,
  JobItemRecord,
  JobItemRow,
  OptimizationMode,
  RecordNotFoundError,
  RepositoryValidationError,
  TargetFormat,
  UpdateBatchProgressInput,
  UpdateBatchStatusInput,
} from '../types.js';

const VALID_BATCH_STATUSES = new Set<BatchStatus>([
  'pending',
  'processing',
  'completed',
  'partial',
  'cancelled',
  'failed',
]);

const VALID_SOURCE_TYPES = new Set<BatchSourceType>([
  'files',
  'folder',
  'zip',
]);

const VALID_OPTIMIZATION_MODES = new Set<OptimizationMode>([
  'smart_auto',
  'balanced',
  'best_quality',
  'smallest_size',
  'custom_target',
]);

const VALID_TARGET_FORMATS = new Set<TargetFormat>([
  'auto',
  'webp',
  'avif',
  'png',
  'jpeg',
  'website_ready',
]);

const ALLOWED_ORDER_BY = new Set<string>([
  'created_at',
  'updated_at',
  'name',
  'total_items',
]);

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

export class BatchesRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Creates a new batch record in the database.
   */
  public createBatch(input: CreateBatchInput): BatchRecord {
    if (!input || typeof input !== 'object') {
      throw new RepositoryValidationError('Batch', 'input', 'CreateBatchInput must be a valid object');
    }

    if (typeof input.name !== 'string' || input.name.trim().length === 0) {
      throw new RepositoryValidationError('Batch', 'name', 'Batch name must be a non-empty string', input.name);
    }

    if (typeof input.outputDirectory !== 'string') {
      throw new RepositoryValidationError(
        'Batch',
        'outputDirectory',
        'Output directory must be a string',
        input.outputDirectory
      );
    }

    const sourceType = input.sourceType ?? 'files';
    if (!VALID_SOURCE_TYPES.has(sourceType)) {
      throw new RepositoryValidationError('Batch', 'sourceType', 'Invalid source type', sourceType);
    }

    const mode = input.mode ?? 'smart_auto';
    if (!VALID_OPTIMIZATION_MODES.has(mode)) {
      throw new RepositoryValidationError('Batch', 'mode', 'Invalid optimization mode', mode);
    }

    const targetFormat = input.targetFormat ?? 'auto';
    if (!VALID_TARGET_FORMATS.has(targetFormat)) {
      throw new RepositoryValidationError('Batch', 'targetFormat', 'Invalid target format', targetFormat);
    }

    const totalItems = input.totalItems ?? 0;
    if (typeof totalItems !== 'number' || !Number.isInteger(totalItems) || totalItems < 0) {
      throw new RepositoryValidationError(
        'Batch',
        'totalItems',
        'totalItems must be a non-negative integer',
        totalItems
      );
    }

    const totalOriginalBytes = input.totalOriginalBytes ?? 0;
    if (
      typeof totalOriginalBytes !== 'number' ||
      !Number.isInteger(totalOriginalBytes) ||
      totalOriginalBytes < 0
    ) {
      throw new RepositoryValidationError(
        'Batch',
        'totalOriginalBytes',
        'totalOriginalBytes must be a non-negative integer',
        totalOriginalBytes
      );
    }

    const id = input.id && input.id.trim().length > 0 ? input.id.trim() : crypto.randomUUID();
    const now = Date.now();

    const insertSql = `
      INSERT INTO batches (
        id,
        name,
        status,
        source_type,
        output_directory,
        mode,
        target_format,
        total_items,
        completed_items,
        failed_items,
        skipped_items,
        total_original_bytes,
        total_output_bytes,
        created_at,
        updated_at,
        completed_at
      ) VALUES (
        @id,
        @name,
        'pending',
        @source_type,
        @output_directory,
        @mode,
        @target_format,
        @total_items,
        0,
        0,
        0,
        @total_original_bytes,
        0,
        @created_at,
        @updated_at,
        NULL
      )
    `;

    try {
      this.db.prepare(insertSql).run({
        id,
        name: input.name.trim(),
        source_type: sourceType,
        output_directory: input.outputDirectory,
        mode,
        target_format: targetFormat,
        total_items: totalItems,
        total_original_bytes: totalOriginalBytes,
        created_at: now,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'Batch',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    const created = this.getBatchById(id);
    if (!created) {
      throw new RecordNotFoundError('Batch', id);
    }
    return created;
  }

  /**
   * Retrieves a single batch record by its primary key ID.
   */
  public getBatchById(id: string): BatchRecord | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null;
    }

    const row = this.db.prepare('SELECT * FROM batches WHERE id = ?').get(id) as BatchRow | undefined;
    return row ? mapBatchRowToRecord(row) : null;
  }

  /**
   * Retrieves a batch record along with all its associated job items in a single call.
   */
  public getBatchWithItems(id: string): BatchWithItems | null {
    const batch = this.getBatchById(id);
    if (!batch) {
      return null;
    }

    const itemRows = this.db
      .prepare('SELECT * FROM job_items WHERE batch_id = ? ORDER BY created_at ASC')
      .all(id) as JobItemRow[];

    const items = itemRows.map(mapJobItemRowToRecord);

    return {
      ...batch,
      items,
    };
  }

  /**
   * Lists batches with optional filtering, sorting, and pagination.
   * Employs strict whitelist validation on sorting columns to prevent SQL injection.
   */
  public listBatches(filter?: BatchFilter): BatchRecord[] {
    const whereClauses: string[] = [];
    const params: unknown[] = [];

    if (filter?.status) {
      if (Array.isArray(filter.status)) {
        if (filter.status.length > 0) {
          for (const s of filter.status) {
            if (!VALID_BATCH_STATUSES.has(s)) {
              throw new RepositoryValidationError('Batch', 'status', 'Invalid batch status in filter', s);
            }
          }
          const placeholders = filter.status.map(() => '?').join(', ');
          whereClauses.push(`status IN (${placeholders})`);
          params.push(...filter.status);
        }
      } else {
        if (!VALID_BATCH_STATUSES.has(filter.status)) {
          throw new RepositoryValidationError('Batch', 'status', 'Invalid batch status in filter', filter.status);
        }
        whereClauses.push('status = ?');
        params.push(filter.status);
      }
    }

    if (filter?.sourceType) {
      if (!VALID_SOURCE_TYPES.has(filter.sourceType)) {
        throw new RepositoryValidationError('Batch', 'sourceType', 'Invalid source type in filter', filter.sourceType);
      }
      whereClauses.push('source_type = ?');
      params.push(filter.sourceType);
    }

    const orderByCol = filter?.orderBy && ALLOWED_ORDER_BY.has(filter.orderBy) ? filter.orderBy : 'created_at';
    const orderDir = filter?.orderDir?.toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    let sql = `SELECT * FROM batches`;
    if (whereClauses.length > 0) {
      sql += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    sql += ` ORDER BY ${orderByCol} ${orderDir}`;

    if (filter?.limit !== undefined) {
      if (typeof filter.limit !== 'number' || !Number.isInteger(filter.limit) || filter.limit <= 0) {
        throw new RepositoryValidationError('Batch', 'limit', 'Limit must be a positive integer', filter.limit);
      }
      sql += ` LIMIT ?`;
      params.push(filter.limit);

      if (filter?.offset !== undefined) {
        if (typeof filter.offset !== 'number' || !Number.isInteger(filter.offset) || filter.offset < 0) {
          throw new RepositoryValidationError('Batch', 'offset', 'Offset must be a non-negative integer', filter.offset);
        }
        sql += ` OFFSET ?`;
        params.push(filter.offset);
      }
    }

    const rows = this.db.prepare(sql).all(...params) as BatchRow[];
    return rows.map(mapBatchRowToRecord);
  }

  /**
   * Updates a batch's execution status and optional completion timestamp.
   */
  public updateBatchStatus(id: string, input: UpdateBatchStatusInput): BatchRecord {
    const existing = this.getBatchById(id);
    if (!existing) {
      throw new RecordNotFoundError('Batch', id);
    }

    if (!input || !VALID_BATCH_STATUSES.has(input.status)) {
      throw new RepositoryValidationError('Batch', 'status', 'Invalid batch status', input?.status);
    }

    let completedAt: number | null = null;
    if (input.completedAt !== undefined) {
      if (
        input.completedAt !== null &&
        (typeof input.completedAt !== 'number' || !Number.isInteger(input.completedAt) || input.completedAt <= 0)
      ) {
        throw new RepositoryValidationError(
          'Batch',
          'completedAt',
          'completedAt must be a positive integer or null',
          input.completedAt
        );
      }
      completedAt = input.completedAt;
    } else if (
      input.status === 'completed' ||
      input.status === 'failed' ||
      input.status === 'cancelled' ||
      input.status === 'partial'
    ) {
      completedAt = existing.completedAt ?? Date.now();
    }

    const now = Date.now();
    const updateSql = `
      UPDATE batches SET
        status = @status,
        completed_at = @completed_at,
        updated_at = @updated_at
      WHERE id = @id
    `;

    try {
      this.db.prepare(updateSql).run({
        id,
        status: input.status,
        completed_at: completedAt,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'Batch',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getBatchById(id)!;
  }

  /**
   * Updates batch progress counters (completed, failed, skipped items, output bytes).
   * Validates non-negativity and integer constraints.
   */
  public updateBatchProgress(id: string, input: UpdateBatchProgressInput): BatchRecord {
    const existing = this.getBatchById(id);
    if (!existing) {
      throw new RecordNotFoundError('Batch', id);
    }

    if (!input || typeof input !== 'object') {
      throw new RepositoryValidationError('Batch', 'input', 'Progress input must be a valid object', input);
    }

    const setClauses: string[] = [];
    const params: Record<string, unknown> = { id };

    if (input.completedItems !== undefined) {
      if (
        typeof input.completedItems !== 'number' ||
        !Number.isInteger(input.completedItems) ||
        input.completedItems < 0
      ) {
        throw new RepositoryValidationError(
          'Batch',
          'completedItems',
          'completedItems must be a non-negative integer',
          input.completedItems
        );
      }
      setClauses.push('completed_items = @completed_items');
      params.completed_items = input.completedItems;
    }

    if (input.failedItems !== undefined) {
      if (
        typeof input.failedItems !== 'number' ||
        !Number.isInteger(input.failedItems) ||
        input.failedItems < 0
      ) {
        throw new RepositoryValidationError(
          'Batch',
          'failedItems',
          'failedItems must be a non-negative integer',
          input.failedItems
        );
      }
      setClauses.push('failed_items = @failed_items');
      params.failed_items = input.failedItems;
    }

    if (input.skippedItems !== undefined) {
      if (
        typeof input.skippedItems !== 'number' ||
        !Number.isInteger(input.skippedItems) ||
        input.skippedItems < 0
      ) {
        throw new RepositoryValidationError(
          'Batch',
          'skippedItems',
          'skippedItems must be a non-negative integer',
          input.skippedItems
        );
      }
      setClauses.push('skipped_items = @skipped_items');
      params.skipped_items = input.skippedItems;
    }

    if (input.totalOutputBytes !== undefined) {
      if (
        typeof input.totalOutputBytes !== 'number' ||
        !Number.isInteger(input.totalOutputBytes) ||
        input.totalOutputBytes < 0
      ) {
        throw new RepositoryValidationError(
          'Batch',
          'totalOutputBytes',
          'totalOutputBytes must be a non-negative integer',
          input.totalOutputBytes
        );
      }
      setClauses.push('total_output_bytes = @total_output_bytes');
      params.total_output_bytes = input.totalOutputBytes;
    }

    // Inspect target counter values (supporting partial updates) and enforce totalItems ceiling
    const targetCompleted = input.completedItems !== undefined ? input.completedItems : existing.completedItems;
    const targetFailed = input.failedItems !== undefined ? input.failedItems : existing.failedItems;
    const targetSkipped = input.skippedItems !== undefined ? input.skippedItems : existing.skippedItems;

    if (targetCompleted + targetFailed + targetSkipped > existing.totalItems) {
      throw new RepositoryValidationError(
        'Batch',
        'completedItems',
        `Sum of completed (${targetCompleted}), failed (${targetFailed}), and skipped (${targetSkipped}) cannot exceed total items (${existing.totalItems})`,
        { targetCompleted, targetFailed, targetSkipped, totalItems: existing.totalItems }
      );
    }

    if (setClauses.length === 0) {
      return existing;
    }

    const now = Date.now();
    setClauses.push('updated_at = @updated_at');
    params.updated_at = now;

    const sql = `UPDATE batches SET ${setClauses.join(', ')} WHERE id = @id`;

    try {
      this.db.prepare(sql).run(params);
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'Batch',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getBatchById(id)!;
  }

  /**
   * Lists interrupted batches (`pending` or `processing`) along with their job items.
   */
  public listInterruptedBatches(): BatchWithItems[] {
    const rows = this.db
      .prepare("SELECT * FROM batches WHERE status IN ('pending', 'processing') ORDER BY created_at DESC")
      .all() as BatchRow[];

    return rows.map((row) => {
      const itemRows = this.db
        .prepare('SELECT * FROM job_items WHERE batch_id = ? ORDER BY created_at ASC')
        .all(row.id) as JobItemRow[];
      return {
        ...mapBatchRowToRecord(row),
        items: itemRows.map(mapJobItemRowToRecord),
      };
    });
  }

  /**
   * Deletes a batch record.
   * Child `job_items` are deleted automatically via SQLite `ON DELETE CASCADE`.
   * Returns true if a record was deleted, false if the ID was not found.
   */
  public deleteBatch(id: string): boolean {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return false;
    }

    const result = this.db.prepare('DELETE FROM batches WHERE id = ?').run(id);
    return result.changes > 0;
  }

  /**
   * Computes global aggregated statistics across all batches in the database.
   */
  public getBatchSummaryStats(): GlobalBatchStats {
    const row = this.db
      .prepare(`
        SELECT
          COUNT(*) as total_batches,
          COALESCE(SUM(total_items), 0) as total_items,
          COALESCE(SUM(completed_items), 0) as total_completed_items,
          COALESCE(SUM(failed_items), 0) as total_failed_items,
          COALESCE(SUM(total_original_bytes), 0) as total_original_bytes,
          COALESCE(SUM(total_output_bytes), 0) as total_output_bytes
        FROM batches
      `)
      .get() as {
        total_batches: number;
        total_items: number;
        total_completed_items: number;
        total_failed_items: number;
        total_original_bytes: number;
        total_output_bytes: number;
      };

    const totalOriginal = Number(row?.total_original_bytes || 0);
    const totalOutput = Number(row?.total_output_bytes || 0);
    const totalSavedBytes = Math.max(0, totalOriginal - totalOutput);

    return {
      totalBatches: Number(row?.total_batches || 0),
      totalItems: Number(row?.total_items || 0),
      totalCompletedItems: Number(row?.total_completed_items || 0),
      totalFailedItems: Number(row?.total_failed_items || 0),
      totalOriginalBytes: totalOriginal,
      totalOutputBytes: totalOutput,
      totalSavedBytes,
    };
  }
}
