/**
 * MediaShrink Studio — Database & Repository Type Definitions
 * Stage: S-06-04-A
 *
 * This file defines the strictly-typed domain models, raw SQLite row interfaces,
 * operation input payloads, query filters, and repository error classes.
 *
 * Units & Conventions:
 * - Timestamps: Unix epoch in milliseconds (INTEGER in SQLite, number in TypeScript)
 * - Sizes: Bytes (INTEGER in SQLite, number in TypeScript, non-negative)
 * - Dimensions: Pixels (INTEGER in SQLite, number in TypeScript, positive)
 * - Quality: Integer percentage between 10 and 100 (default 82)
 * - Boolean flags: 0 | 1 in SQLite, converted to boolean in domain models
 * - Workers count: Concurrency level between 1 and 16 (default 4)
 * - Zip depth: Recursion levels, minimum 1 (default 1)
 */

// ============================================================================
// 1. Settings Types & Constraints
// ============================================================================

export type AppLanguage = 'ar' | 'en';

/**
 * Raw row format as stored in SQLite `settings` table.
 */
export interface SettingsRow {
  id: 1;
  language: AppLanguage;
  output_directory: string;
  naming_suffix: string;
  default_quality: number; // BETWEEN 10 AND 100
  preserve_color_profile: 0 | 1;
  strip_gps_metadata: 0 | 1;
  max_file_size_bytes: number; // > 0
  max_dimension_pixels: number; // > 0
  max_zip_depth: number; // >= 1
  workers_count: number; // BETWEEN 1 AND 16
  telemetry_opt_in: 0 | 1;
  created_at: number; // Unix epoch ms
  updated_at: number; // Unix epoch ms
}

/**
 * High-level domain model for application settings.
 */
export interface SettingsRecord {
  id: 1;
  language: AppLanguage;
  outputDirectory: string;
  namingSuffix: string;
  defaultQuality: number;
  preserveColorProfile: boolean;
  stripGpsMetadata: boolean;
  maxFileSizeBytes: number;
  maxDimensionPixels: number;
  maxZipDepth: number;
  workersCount: number;
  telemetryOptIn: boolean;
  createdAt: number;
  updatedAt: number;
}

/**
 * Input payload for partial settings update.
 */
export interface UpdateSettingsInput {
  language?: AppLanguage;
  outputDirectory?: string;
  namingSuffix?: string;
  defaultQuality?: number;
  preserveColorProfile?: boolean;
  stripGpsMetadata?: boolean;
  maxFileSizeBytes?: number;
  maxDimensionPixels?: number;
  maxZipDepth?: number;
  workersCount?: number;
  telemetryOptIn?: boolean;
}

// ============================================================================
// 2. Batches Types & Constraints
// ============================================================================

export type BatchStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'partial'
  | 'cancelled'
  | 'failed';

export type BatchSourceType = 'files' | 'folder' | 'zip';

export type OptimizationMode =
  | 'smart_auto'
  | 'balanced'
  | 'best_quality'
  | 'smallest_size'
  | 'custom_target';

export type TargetFormat =
  | 'auto'
  | 'webp'
  | 'avif'
  | 'png'
  | 'jpeg'
  | 'website_ready';

/**
 * Raw row format as stored in SQLite `batches` table.
 */
export interface BatchRow {
  id: string;
  name: string;
  status: BatchStatus;
  source_type: BatchSourceType;
  output_directory: string;
  mode: OptimizationMode;
  target_format: TargetFormat;
  total_items: number;
  completed_items: number;
  failed_items: number;
  skipped_items: number;
  total_original_bytes: number;
  total_output_bytes: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
}

/**
 * High-level domain model for batch sessions.
 */
export interface BatchRecord {
  id: string;
  name: string;
  status: BatchStatus;
  sourceType: BatchSourceType;
  outputDirectory: string;
  mode: OptimizationMode;
  targetFormat: TargetFormat;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems: number;
  totalOriginalBytes: number;
  totalOutputBytes: number;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

/**
 * Input payload for creating a new batch session.
 */
export interface CreateBatchInput {
  id?: string;
  name: string;
  outputDirectory: string;
  sourceType?: BatchSourceType;
  mode?: OptimizationMode;
  targetFormat?: TargetFormat;
  totalItems?: number;
  totalOriginalBytes?: number;
}

/**
 * Input payload for updating batch status.
 */
export interface UpdateBatchStatusInput {
  status: BatchStatus;
  completedAt?: number | null;
}

/**
 * Input payload for incrementing or updating batch progress counters.
 */
export interface UpdateBatchProgressInput {
  completedItems?: number;
  failedItems?: number;
  skippedItems?: number;
  totalOutputBytes?: number;
}

/**
 * Query filter for listing batch records with pagination.
 */
export interface BatchFilter {
  status?: BatchStatus | BatchStatus[];
  sourceType?: BatchSourceType;
  limit?: number;
  offset?: number;
  orderBy?: 'created_at' | 'updated_at' | 'name' | 'total_items';
  orderDir?: 'ASC' | 'DESC';
}

/**
 * Aggregated summary statistics for all batches.
 */
export interface GlobalBatchStats {
  totalBatches: number;
  totalItems: number;
  totalCompletedItems: number;
  totalFailedItems: number;
  totalOriginalBytes: number;
  totalOutputBytes: number;
  totalSavedBytes: number;
}

// ============================================================================
// 3. Job Items Types & Constraints
// ============================================================================

export type JobItemStatus =
  | 'pending'
  | 'analyzing'
  | 'ready'
  | 'processing'
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

/**
 * Raw row format as stored in SQLite `job_items` table.
 */
export interface JobItemRow {
  id: string;
  batch_id: string;
  source_path: string;
  output_path: string | null;
  temp_path: string | null;
  file_name: string;
  original_size: number;
  output_size: number | null;
  original_format: string;
  output_format: string | null;
  width: number | null;
  height: number | null;
  output_width: number | null;
  output_height: number | null;
  has_alpha: 0 | 1;
  has_gps: 0 | 1;
  status: JobItemStatus;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

/**
 * High-level domain model for a single job item.
 */
export interface JobItemRecord {
  id: string;
  batchId: string;
  sourcePath: string;
  outputPath: string | null;
  tempPath: string | null;
  fileName: string;
  originalSize: number;
  outputSize: number | null;
  originalFormat: string;
  outputFormat: string | null;
  width: number | null;
  height: number | null;
  outputWidth: number | null;
  outputHeight: number | null;
  hasAlpha: boolean;
  hasGps: boolean;
  status: JobItemStatus;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
}

/**
 * Input payload for adding a new job item to a batch.
 */
export interface CreateJobItemInput {
  id?: string;
  batchId: string;
  sourcePath: string;
  fileName: string;
  originalSize: number;
  originalFormat: string;
  outputPath?: string | null;
  tempPath?: string | null;
  outputFormat?: string | null;
  width?: number | null;
  height?: number | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  hasAlpha?: boolean;
  hasGps?: boolean;
  status?: JobItemStatus;
  errorMessage?: string | null;
}

/**
 * Input payload when updating an item's status.
 */
export interface UpdateJobItemStatusInput {
  status: JobItemStatus;
  errorMessage?: string | null;
}

/**
 * Input payload when an item optimization completes successfully.
 */
export interface UpdateJobItemResultInput {
  outputPath: string;
  outputSize: number;
  outputFormat?: string | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  status?: 'done';
}

/**
 * Query filter for listing job items belonging to a batch.
 */
export interface JobItemFilter {
  status?: JobItemStatus | JobItemStatus[];
  limit?: number;
  offset?: number;
  orderBy?: 'created_at' | 'updated_at' | 'file_name' | 'original_size';
  orderDir?: 'ASC' | 'DESC';
}

/**
 * Aggregate model containing a batch along with all its job items.
 */
export interface BatchWithItems extends BatchRecord {
  items: JobItemRecord[];
}

// ============================================================================
// 4. Repository Error Hierarchy
// ============================================================================

/**
 * Base class for all data-access and repository exceptions.
 */
export class RepositoryError extends Error {
  public readonly entityName?: string;

  constructor(message: string, entityName?: string) {
    super(message);
    this.name = 'RepositoryError';
    this.entityName = entityName;
  }
}

/**
 * Thrown when a queried entity cannot be found by its primary key.
 */
export class RecordNotFoundError extends RepositoryError {
  public readonly id: string | number;

  constructor(entityName: string, id: string | number) {
    super(`${entityName} with id '${id}' not found.`, entityName);
    this.name = 'RecordNotFoundError';
    this.id = id;
  }
}

/**
 * Thrown when input data violates domain logic or value range constraints.
 */
export class RepositoryValidationError extends RepositoryError {
  public readonly fieldName: string;
  public readonly value: unknown;

  constructor(entityName: string, fieldName: string, message: string, value?: unknown) {
    super(`Validation failed on ${entityName}.${fieldName}: ${message}`, entityName);
    this.name = 'RepositoryValidationError';
    this.fieldName = fieldName;
    this.value = value;
  }
}

/**
 * Thrown when a SQLite schema constraint (UNIQUE, FOREIGN KEY, CHECK) is violated.
 */
export class DatabaseConstraintViolationError extends RepositoryError {
  public readonly originalError: unknown;

  constructor(entityName: string, message: string, originalError: unknown) {
    super(`Constraint violation on ${entityName}: ${message}`, entityName);
    this.name = 'DatabaseConstraintViolationError';
    this.originalError = originalError;
  }
}
