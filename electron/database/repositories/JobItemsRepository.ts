/**
 * MediaShrink Studio — JobItems Repository
 * Stage: S-06-04-D
 *
 * Encapsulates all data access and domain logic for individual job items.
 * Manages records in the `job_items` table and enforces parent batch relational constraints.
 */

import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  CreateJobItemInput,
  DatabaseConstraintViolationError,
  JobItemFilter,
  JobItemRecord,
  JobItemRow,
  JobItemStatus,
  RecordNotFoundError,
  RepositoryValidationError,
  UpdateJobItemResultInput,
  UpdateJobItemStatusInput,
} from '../types.js';

const VALID_JOB_ITEM_STATUSES = new Set<JobItemStatus>([
  'pending',
  'analyzing',
  'ready',
  'processing',
  'done',
  'skipped',
  'failed',
  'cancelled',
]);

const ALLOWED_ORDER_BY = new Set<string>([
  'created_at',
  'updated_at',
  'file_name',
  'original_size',
]);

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

export class JobItemsRepository {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Creates a new job item associated with an existing batch session.
   * Validates parent batch existence, file paths, formats, sizes, and dimensions.
   */
  public createJobItem(input: CreateJobItemInput): JobItemRecord {
    if (!input || typeof input !== 'object') {
      throw new RepositoryValidationError('JobItem', 'input', 'CreateJobItemInput must be a valid object');
    }

    if (typeof input.batchId !== 'string' || input.batchId.trim().length === 0) {
      throw new RepositoryValidationError('JobItem', 'batchId', 'Batch ID must be a non-empty string', input.batchId);
    }
    const cleanBatchId = input.batchId.trim();

    // Verify parent batch exists before insertion
    const batchRow = this.db.prepare('SELECT id FROM batches WHERE id = ?').get(cleanBatchId);
    if (!batchRow) {
      throw new RecordNotFoundError('Batch', cleanBatchId);
    }

    if (typeof input.sourcePath !== 'string' || input.sourcePath.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'sourcePath',
        'sourcePath must be a non-empty string',
        input.sourcePath
      );
    }

    if (typeof input.fileName !== 'string' || input.fileName.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'fileName',
        'fileName must be a non-empty string',
        input.fileName
      );
    }

    if (
      typeof input.originalSize !== 'number' ||
      !Number.isInteger(input.originalSize) ||
      input.originalSize < 0
    ) {
      throw new RepositoryValidationError(
        'JobItem',
        'originalSize',
        'originalSize must be a non-negative integer',
        input.originalSize
      );
    }

    if (typeof input.originalFormat !== 'string' || input.originalFormat.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'originalFormat',
        'originalFormat must be a non-empty string',
        input.originalFormat
      );
    }

    if (input.width !== undefined && input.width !== null) {
      if (typeof input.width !== 'number' || !Number.isInteger(input.width) || input.width <= 0) {
        throw new RepositoryValidationError('JobItem', 'width', 'width must be a positive integer', input.width);
      }
    }

    if (input.height !== undefined && input.height !== null) {
      if (typeof input.height !== 'number' || !Number.isInteger(input.height) || input.height <= 0) {
        throw new RepositoryValidationError('JobItem', 'height', 'height must be a positive integer', input.height);
      }
    }

    if (input.outputWidth !== undefined && input.outputWidth !== null) {
      if (
        typeof input.outputWidth !== 'number' ||
        !Number.isInteger(input.outputWidth) ||
        input.outputWidth <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputWidth',
          'outputWidth must be a positive integer',
          input.outputWidth
        );
      }
    }

    if (input.outputHeight !== undefined && input.outputHeight !== null) {
      if (
        typeof input.outputHeight !== 'number' ||
        !Number.isInteger(input.outputHeight) ||
        input.outputHeight <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputHeight',
          'outputHeight must be a positive integer',
          input.outputHeight
        );
      }
    }

    const status: JobItemStatus = input.status ?? 'pending';
    if (!VALID_JOB_ITEM_STATUSES.has(status)) {
      throw new RepositoryValidationError('JobItem', 'status', 'Invalid job item status', status);
    }

    const id = input.id && input.id.trim().length > 0 ? input.id.trim() : crypto.randomUUID();
    const now = Date.now();

    const insertSql = `
      INSERT INTO job_items (
        id,
        batch_id,
        source_path,
        output_path,
        temp_path,
        file_name,
        original_size,
        output_size,
        original_format,
        output_format,
        width,
        height,
        output_width,
        output_height,
        has_alpha,
        has_gps,
        status,
        error_message,
        created_at,
        updated_at
      ) VALUES (
        @id,
        @batch_id,
        @source_path,
        @output_path,
        @temp_path,
        @file_name,
        @original_size,
        @output_size,
        @original_format,
        @output_format,
        @width,
        @height,
        @output_width,
        @output_height,
        @has_alpha,
        @has_gps,
        @status,
        @error_message,
        @created_at,
        @updated_at
      )
    `;

    try {
      this.db.prepare(insertSql).run({
        id,
        batch_id: cleanBatchId,
        source_path: input.sourcePath.trim(),
        output_path: input.outputPath ?? null,
        temp_path: input.tempPath ?? null,
        file_name: input.fileName.trim(),
        original_size: input.originalSize,
        output_size: null,
        original_format: input.originalFormat.trim().toLowerCase(),
        output_format: input.outputFormat ?? null,
        width: input.width ?? null,
        height: input.height ?? null,
        output_width: input.outputWidth ?? null,
        output_height: input.outputHeight ?? null,
        has_alpha: input.hasAlpha ? 1 : 0,
        has_gps: input.hasGps ? 1 : 0,
        status,
        error_message: input.errorMessage ?? null,
        created_at: now,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'JobItem',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    const created = this.getJobItemById(id);
    if (!created) {
      throw new RecordNotFoundError('JobItem', id);
    }
    return created;
  }

  /**
   * Retrieves a single job item record by its ID.
   */
  public getJobItemById(id: string): JobItemRecord | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null;
    }

    const row = this.db.prepare('SELECT * FROM job_items WHERE id = ?').get(id.trim()) as JobItemRow | undefined;
    return row ? mapJobItemRowToRecord(row) : null;
  }

  /**
   * Lists job items belonging to a specific batch with optional status filtering, whitelisted sorting, and pagination.
   */
  public listJobItems(batchId: string, filter?: JobItemFilter): JobItemRecord[] {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      return [];
    }

    const whereClauses: string[] = ['batch_id = ?'];
    const params: unknown[] = [batchId.trim()];

    if (filter?.status) {
      if (Array.isArray(filter.status)) {
        if (filter.status.length > 0) {
          for (const s of filter.status) {
            if (!VALID_JOB_ITEM_STATUSES.has(s)) {
              throw new RepositoryValidationError('JobItem', 'status', 'Invalid job item status in filter', s);
            }
          }
          const placeholders = filter.status.map(() => '?').join(', ');
          whereClauses.push(`status IN (${placeholders})`);
          params.push(...filter.status);
        }
      } else {
        if (!VALID_JOB_ITEM_STATUSES.has(filter.status)) {
          throw new RepositoryValidationError(
            'JobItem',
            'status',
            'Invalid job item status in filter',
            filter.status
          );
        }
        whereClauses.push('status = ?');
        params.push(filter.status);
      }
    }

    const orderByCol = filter?.orderBy && ALLOWED_ORDER_BY.has(filter.orderBy) ? filter.orderBy : 'created_at';
    const orderDir = filter?.orderDir?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

    let sql = `SELECT * FROM job_items WHERE ${whereClauses.join(' AND ')} ORDER BY ${orderByCol} ${orderDir}`;

    if (filter?.limit !== undefined) {
      if (typeof filter.limit !== 'number' || !Number.isInteger(filter.limit) || filter.limit <= 0) {
        throw new RepositoryValidationError('JobItem', 'limit', 'Limit must be a positive integer', filter.limit);
      }
      sql += ` LIMIT ?`;
      params.push(filter.limit);

      if (filter?.offset !== undefined) {
        if (typeof filter.offset !== 'number' || !Number.isInteger(filter.offset) || filter.offset < 0) {
          throw new RepositoryValidationError(
            'JobItem',
            'offset',
            'Offset must be a non-negative integer',
            filter.offset
          );
        }
        sql += ` OFFSET ?`;
        params.push(filter.offset);
      }
    }

    const rows = this.db.prepare(sql).all(...params) as JobItemRow[];
    return rows.map(mapJobItemRowToRecord);
  }

  /**
   * Alias for listJobItems.
   */
  public listJobItemsByBatch(batchId: string, filter?: JobItemFilter): JobItemRecord[] {
    return this.listJobItems(batchId, filter);
  }

  /**
   * Updates an item's execution status and optional error message.
   */
  public updateJobItemStatus(id: string, input: UpdateJobItemStatusInput): JobItemRecord {
    const existing = this.getJobItemById(id);
    if (!existing) {
      throw new RecordNotFoundError('JobItem', id);
    }

    if (!input || !VALID_JOB_ITEM_STATUSES.has(input.status)) {
      throw new RepositoryValidationError('JobItem', 'status', 'Invalid job item status', input?.status);
    }

    let errorMessage = existing.errorMessage;
    if (input.errorMessage !== undefined) {
      errorMessage = input.errorMessage;
    } else if (input.status !== 'failed') {
      errorMessage = null;
    }

    const now = Date.now();
    const sql = `
      UPDATE job_items SET
        status = @status,
        error_message = @error_message,
        updated_at = @updated_at
      WHERE id = @id
    `;

    try {
      this.db.prepare(sql).run({
        id,
        status: input.status,
        error_message: errorMessage,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'JobItem',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getJobItemById(id)!;
  }

  /**
   * Updates an item upon successful optimization: stores output path, output size, format, dimensions,
   * sets status to 'done', and clears any previous error message.
   */
  public updateJobItemResult(id: string, input: UpdateJobItemResultInput): JobItemRecord {
    const existing = this.getJobItemById(id);
    if (!existing) {
      throw new RecordNotFoundError('JobItem', id);
    }

    if (!input || typeof input !== 'object') {
      throw new RepositoryValidationError('JobItem', 'input', 'UpdateJobItemResultInput must be a valid object');
    }

    if (typeof input.outputPath !== 'string' || input.outputPath.trim().length === 0) {
      throw new RepositoryValidationError(
        'JobItem',
        'outputPath',
        'outputPath must be a non-empty string',
        input.outputPath
      );
    }

    if (
      typeof input.outputSize !== 'number' ||
      !Number.isInteger(input.outputSize) ||
      input.outputSize < 0
    ) {
      throw new RepositoryValidationError(
        'JobItem',
        'outputSize',
        'outputSize must be a non-negative integer',
        input.outputSize
      );
    }

    if (input.outputWidth !== undefined && input.outputWidth !== null) {
      if (
        typeof input.outputWidth !== 'number' ||
        !Number.isInteger(input.outputWidth) ||
        input.outputWidth <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputWidth',
          'outputWidth must be a positive integer',
          input.outputWidth
        );
      }
    }

    if (input.outputHeight !== undefined && input.outputHeight !== null) {
      if (
        typeof input.outputHeight !== 'number' ||
        !Number.isInteger(input.outputHeight) ||
        input.outputHeight <= 0
      ) {
        throw new RepositoryValidationError(
          'JobItem',
          'outputHeight',
          'outputHeight must be a positive integer',
          input.outputHeight
        );
      }
    }

    const outputFormat = input.outputFormat !== undefined ? input.outputFormat : existing.outputFormat;
    const outputWidth = input.outputWidth !== undefined ? input.outputWidth : existing.outputWidth;
    const outputHeight = input.outputHeight !== undefined ? input.outputHeight : existing.outputHeight;
    const now = Date.now();

    const sql = `
      UPDATE job_items SET
        output_path = @output_path,
        output_size = @output_size,
        output_format = @output_format,
        output_width = @output_width,
        output_height = @output_height,
        status = 'done',
        error_message = NULL,
        updated_at = @updated_at
      WHERE id = @id
    `;

    try {
      this.db.prepare(sql).run({
        id,
        output_path: input.outputPath.trim(),
        output_size: input.outputSize,
        output_format: outputFormat,
        output_width: outputWidth,
        output_height: outputHeight,
        updated_at: now,
      });
    } catch (error) {
      throw new DatabaseConstraintViolationError(
        'JobItem',
        error instanceof Error ? error.message : String(error),
        error
      );
    }

    return this.getJobItemById(id)!;
  }

  /**
   * Explicitly records or clears the active staging temp_path for crash recovery cleanup.
   */
  public setTempPath(id: string, tempPath: string | null): void {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return;
    }
    const cleanTemp = typeof tempPath === 'string' && tempPath.trim().length > 0 ? tempPath.trim() : null;
    this.db
      .prepare('UPDATE job_items SET temp_path = ?, updated_at = ? WHERE id = ?')
      .run(cleanTemp, Date.now(), id.trim());
  }

  /**
   * Deletes a single job item by ID.
   * Returns true if deleted, false if ID not found.
   */
  public deleteJobItem(id: string): boolean {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return false;
    }

    const result = this.db.prepare('DELETE FROM job_items WHERE id = ?').run(id.trim());
    return result.changes > 0;
  }

  /**
   * Returns the count of job items in a batch, optionally filtered by status.
   */
  public countJobItems(batchId: string, status?: JobItemStatus): number {
    if (typeof batchId !== 'string' || batchId.trim().length === 0) {
      return 0;
    }

    if (status) {
      if (!VALID_JOB_ITEM_STATUSES.has(status)) {
        throw new RepositoryValidationError('JobItem', 'status', 'Invalid job item status', status);
      }
      const row = this.db
        .prepare('SELECT COUNT(*) as count FROM job_items WHERE batch_id = ? AND status = ?')
        .get(batchId.trim(), status) as { count: number };
      return row ? Number(row.count) : 0;
    }

    const row = this.db
      .prepare('SELECT COUNT(*) as count FROM job_items WHERE batch_id = ?')
      .get(batchId.trim()) as { count: number };
    return row ? Number(row.count) : 0;
  }
}
