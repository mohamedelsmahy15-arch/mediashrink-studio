/**
 * MediaShrink Studio — Secure Database IPC Handlers
 * Stage: S-06-05 / Step 2.3
 *
 * Implements hardened IPC handlers for application settings and batch management.
 * Enforces strict security bounds:
 * 1. assertTrustedIpcSender for origin & frame authorization (rejects subframes & external origins).
 * 2. Database readiness gating via DatabaseLifecycleManager.
 * 3. Comprehensive boundary payload validation.
 * 4. Error sanitization (no internal SQL, file paths, or stack traces leaked).
 */

import path from 'node:path';
import type { IpcMain } from 'electron';
import {
  IPC_CHANNELS,
  type BatchFilter,
  type BatchRecord,
  type BatchStatus,
  type BatchWithItems,
  type CreateBatchInput,
  type GlobalBatchStats,
  type IpcError,
  type IpcResult,
  type SettingsRecord,
  type UpdateSettingsInput,
} from '../../shared/contracts.js';
import {
  DatabaseNotReadyError,
  DatabaseLifecycleManager,
  databaseLifecycle,
} from '../database/lifecycle.js';
import {
  DatabaseConstraintViolationError,
  RecordNotFoundError,
  RepositoryValidationError,
} from '../database/types.js';
import { assertTrustedIpcSender, type RendererTrustOptions } from './security.js';

export interface IpcMainLike {
  handle(channel: string, listener: (event: any, ...args: any[]) => any): void;
  removeHandler(channel: string): void;
}

function resolveIpcMain(): IpcMainLike {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron');
    if (electron && typeof electron === 'object' && electron.ipcMain) {
      return electron.ipcMain as IpcMain;
    }
  } catch {
    // Running outside of Electron runtime
  }
  return {
    handle: () => {},
    removeHandler: () => {},
  };
}

// ============================================================================
// 1. Whitelisted Constants for Boundary Validation
// ============================================================================

const VALID_LANGUAGES = new Set(['ar', 'en']);

const VALID_BATCH_STATUSES = new Set<BatchStatus>([
  'pending',
  'processing',
  'completed',
  'partial',
  'cancelled',
  'failed',
]);

const VALID_SOURCE_TYPES = new Set(['files', 'folder', 'zip']);

const VALID_OPTIMIZATION_MODES = new Set([
  'smart_auto',
  'balanced',
  'best_quality',
  'smallest_size',
  'custom_target',
]);

const VALID_TARGET_FORMATS = new Set([
  'auto',
  'webp',
  'avif',
  'png',
  'jpeg',
  'website_ready',
]);

const VALID_ORDER_BY = new Set(['created_at', 'updated_at', 'name', 'total_items']);

const VALID_ORDER_DIR = new Set(['ASC', 'DESC']);

export const MAX_BATCH_LIMIT = 100;

export const ALLOWED_UPDATE_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'language',
  'outputDirectory',
  'namingSuffix',
  'defaultQuality',
  'preserveColorProfile',
  'stripGpsMetadata',
  'maxFileSizeBytes',
  'maxDimensionPixels',
  'maxZipDepth',
  'workersCount',
  'telemetryOptIn',
]);

export const ALLOWED_CREATE_BATCH_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'outputDirectory',
  'sourceType',
  'mode',
  'targetFormat',
  'totalItems',
  'totalOriginalBytes',
]);

export const ALLOWED_BATCH_FILTER_KEYS: ReadonlySet<string> = new Set([
  'status',
  'sourceType',
  'limit',
  'offset',
  'orderBy',
  'orderDir',
]);

// ============================================================================
// 2. Safe Error Sanitization
// ============================================================================

/**
 * Maps domain and database errors to standardized IpcError objects.
 * Prevents leaking raw SQL syntax, internal database paths, or engine stack traces to the Renderer.
 */
export function sanitizeDatabaseError(error: unknown): IpcError {
  if (error instanceof RepositoryValidationError) {
    return {
      code: 'VALIDATION_ERROR',
      message: error.message,
      field: error.fieldName,
    };
  }

  if (error instanceof RecordNotFoundError) {
    return {
      code: 'NOT_FOUND',
      message: error.message,
      field: 'id',
    };
  }

  if (error instanceof DatabaseConstraintViolationError) {
    return {
      code: 'CONFLICT',
      message: error.message,
    };
  }

  if (error instanceof DatabaseNotReadyError) {
    return {
      code: 'INTERNAL_ERROR',
      message: 'Database is not initialized or not ready.',
    };
  }

  // Generic / SQLite / System errors: Log safely on Main process console, redact details to Renderer
  // eslint-disable-next-line no-console
  console.error('[DATABASE_IPC_ERROR]', error instanceof Error ? error.stack : error);

  return {
    code: 'INTERNAL_ERROR',
    message: 'An internal database error occurred while processing the request.',
  };
}

// ============================================================================
// 3. Payload Boundary Validators
// ============================================================================

export function validateStringId(
  id: unknown,
  fieldName = 'id'
): { valid: true; id: string } | { valid: false; error: IpcError } {
  if (typeof id !== 'string' || id.trim().length === 0) {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `${fieldName} must be a non-empty string.`,
        field: fieldName,
      },
    };
  }
  return { valid: true, id: id.trim() };
}

export function validateOutputDirectory(
  dir: unknown,
  fieldName = 'outputDirectory'
): { valid: true; directory: string } | { valid: false; error: IpcError } {
  if (typeof dir !== 'string') {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `${fieldName} must be a string.`,
        field: fieldName,
      },
    };
  }

  const trimmed = dir.trim();
  if (trimmed.length === 0) {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `${fieldName} cannot be empty or whitespace.`,
        field: fieldName,
      },
    };
  }

  if (trimmed.includes('\0')) {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `${fieldName} contains invalid characters.`,
        field: fieldName,
      },
    };
  }

  const isAbs =
    path.isAbsolute(trimmed) ||
    path.win32.isAbsolute(trimmed) ||
    path.posix.isAbsolute(trimmed);

  if (!isAbs) {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `${fieldName} must be an absolute path.`,
        field: fieldName,
      },
    };
  }

  return { valid: true, directory: trimmed };
}

export function validateUpdateSettingsPayload(
  payload: unknown
): { valid: true; data: UpdateSettingsInput } | { valid: false; error: IpcError } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      valid: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: 'Settings update payload must be a non-null object.',
      },
    };
  }

  const p = payload as Record<string, unknown>;

  for (const key of Object.keys(p)) {
    if (!ALLOWED_UPDATE_SETTINGS_KEYS.has(key)) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: `Unexpected or unauthorized property: ${key}`,
          field: key,
        },
      };
    }
  }

  if (p.language !== undefined) {
    if (typeof p.language !== 'string' || !VALID_LANGUAGES.has(p.language)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: "Language must be 'ar' or 'en'.", field: 'language' },
      };
    }
  }

  if (p.outputDirectory !== undefined) {
    const dirValidation = validateOutputDirectory(p.outputDirectory, 'outputDirectory');
    if (!dirValidation.valid) {
      return { valid: false, error: dirValidation.error };
    }
  }

  if (p.namingSuffix !== undefined) {
    if (typeof p.namingSuffix !== 'string') {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'namingSuffix must be a string.', field: 'namingSuffix' },
      };
    }
  }

  if (p.defaultQuality !== undefined) {
    if (
      typeof p.defaultQuality !== 'number' ||
      !Number.isInteger(p.defaultQuality) ||
      p.defaultQuality < 10 ||
      p.defaultQuality > 100
    ) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: 'defaultQuality must be an integer between 10 and 100.',
          field: 'defaultQuality',
        },
      };
    }
  }

  if (p.preserveColorProfile !== undefined && typeof p.preserveColorProfile !== 'boolean') {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'preserveColorProfile must be a boolean.', field: 'preserveColorProfile' },
    };
  }

  if (p.stripGpsMetadata !== undefined && typeof p.stripGpsMetadata !== 'boolean') {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'stripGpsMetadata must be a boolean.', field: 'stripGpsMetadata' },
    };
  }

  if (p.maxFileSizeBytes !== undefined) {
    if (typeof p.maxFileSizeBytes !== 'number' || !Number.isInteger(p.maxFileSizeBytes) || p.maxFileSizeBytes <= 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'maxFileSizeBytes must be a positive integer.', field: 'maxFileSizeBytes' },
      };
    }
  }

  if (p.maxDimensionPixels !== undefined) {
    if (typeof p.maxDimensionPixels !== 'number' || !Number.isInteger(p.maxDimensionPixels) || p.maxDimensionPixels <= 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'maxDimensionPixels must be a positive integer.', field: 'maxDimensionPixels' },
      };
    }
  }

  if (p.maxZipDepth !== undefined) {
    if (typeof p.maxZipDepth !== 'number' || !Number.isInteger(p.maxZipDepth) || p.maxZipDepth < 1) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'maxZipDepth must be an integer >= 1.', field: 'maxZipDepth' },
      };
    }
  }

  if (p.workersCount !== undefined) {
    if (
      typeof p.workersCount !== 'number' ||
      !Number.isInteger(p.workersCount) ||
      p.workersCount < 1 ||
      p.workersCount > 16
    ) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'workersCount must be an integer between 1 and 16.', field: 'workersCount' },
      };
    }
  }

  if (p.telemetryOptIn !== undefined && typeof p.telemetryOptIn !== 'boolean') {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'telemetryOptIn must be a boolean.', field: 'telemetryOptIn' },
    };
  }

  return { valid: true, data: p as unknown as UpdateSettingsInput };
}

export function validateCreateBatchPayload(
  payload: unknown
): { valid: true; data: CreateBatchInput } | { valid: false; error: IpcError } {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'Batch creation payload must be a non-null object.' },
    };
  }

  const p = payload as Record<string, unknown>;

  for (const key of Object.keys(p)) {
    if (!ALLOWED_CREATE_BATCH_KEYS.has(key)) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: `Unexpected or unauthorized property: ${key}`,
          field: key,
        },
      };
    }
  }

  if (typeof p.name !== 'string' || p.name.trim().length === 0) {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'Batch name must be a non-empty string.', field: 'name' },
    };
  }

  const dirValidation = validateOutputDirectory(p.outputDirectory, 'outputDirectory');
  if (!dirValidation.valid) {
    return { valid: false, error: dirValidation.error };
  }

  if (p.id !== undefined) {
    if (typeof p.id !== 'string' || p.id.trim().length === 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'Batch id must be a non-empty string.', field: 'id' },
      };
    }
  }

  if (p.sourceType !== undefined) {
    if (typeof p.sourceType !== 'string' || !VALID_SOURCE_TYPES.has(p.sourceType)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: "sourceType must be 'files', 'folder', or 'zip'.", field: 'sourceType' },
      };
    }
  }

  if (p.mode !== undefined) {
    if (typeof p.mode !== 'string' || !VALID_OPTIMIZATION_MODES.has(p.mode)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'Invalid optimization mode.', field: 'mode' },
      };
    }
  }

  if (p.targetFormat !== undefined) {
    if (typeof p.targetFormat !== 'string' || !VALID_TARGET_FORMATS.has(p.targetFormat)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'Invalid target format.', field: 'targetFormat' },
      };
    }
  }

  if (p.totalItems !== undefined) {
    if (typeof p.totalItems !== 'number' || !Number.isInteger(p.totalItems) || p.totalItems < 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'totalItems must be a non-negative integer.', field: 'totalItems' },
      };
    }
  }

  if (p.totalOriginalBytes !== undefined) {
    if (typeof p.totalOriginalBytes !== 'number' || !Number.isInteger(p.totalOriginalBytes) || p.totalOriginalBytes < 0) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: 'totalOriginalBytes must be a non-negative integer.',
          field: 'totalOriginalBytes',
        },
      };
    }
  }

  return { valid: true, data: p as unknown as CreateBatchInput };
}

export function validateBatchFilterPayload(
  payload: unknown
): { valid: true; data?: BatchFilter } | { valid: false; error: IpcError } {
  if (payload === undefined) {
    return { valid: true, data: undefined };
  }

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return {
      valid: false,
      error: { code: 'INVALID_PAYLOAD', message: 'Filter payload must be an object.' },
    };
  }

  const p = payload as Record<string, unknown>;

  for (const key of Object.keys(p)) {
    if (!ALLOWED_BATCH_FILTER_KEYS.has(key)) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: `Unexpected or unauthorized property: ${key}`,
          field: key,
        },
      };
    }
  }

  if (p.status !== undefined) {
    if (Array.isArray(p.status)) {
      for (const st of p.status) {
        if (typeof st !== 'string' || !VALID_BATCH_STATUSES.has(st as BatchStatus)) {
          return {
            valid: false,
            error: { code: 'INVALID_PAYLOAD', message: `Invalid status in array: ${String(st)}`, field: 'status' },
          };
        }
      }
    } else if (typeof p.status !== 'string' || !VALID_BATCH_STATUSES.has(p.status as BatchStatus)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: `Invalid status: ${String(p.status)}`, field: 'status' },
      };
    }
  }

  if (p.sourceType !== undefined) {
    if (typeof p.sourceType !== 'string' || !VALID_SOURCE_TYPES.has(p.sourceType)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: `Invalid sourceType: ${String(p.sourceType)}`, field: 'sourceType' },
      };
    }
  }

  if (p.limit !== undefined) {
    if (typeof p.limit !== 'number' || !Number.isInteger(p.limit) || p.limit <= 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'limit must be a positive integer.', field: 'limit' },
      };
    }
    if (p.limit > MAX_BATCH_LIMIT) {
      return {
        valid: false,
        error: {
          code: 'INVALID_PAYLOAD',
          message: `limit cannot exceed ${MAX_BATCH_LIMIT}.`,
          field: 'limit',
        },
      };
    }
  }

  if (p.offset !== undefined) {
    if (typeof p.offset !== 'number' || !Number.isInteger(p.offset) || p.offset < 0) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: 'offset must be a non-negative integer.', field: 'offset' },
      };
    }
  }

  if (p.orderBy !== undefined) {
    if (typeof p.orderBy !== 'string' || !VALID_ORDER_BY.has(p.orderBy)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: `Invalid orderBy column: ${String(p.orderBy)}`, field: 'orderBy' },
      };
    }
  }

  if (p.orderDir !== undefined) {
    if (typeof p.orderDir !== 'string' || !VALID_ORDER_DIR.has(p.orderDir)) {
      return {
        valid: false,
        error: { code: 'INVALID_PAYLOAD', message: "orderDir must be 'ASC' or 'DESC'.", field: 'orderDir' },
      };
    }
  }

  return { valid: true, data: p as unknown as BatchFilter };
}

// ============================================================================
// 4. Registration of Secure Handlers
// ============================================================================

export function unregisterDatabaseIpcHandlers(ipc: IpcMainLike = resolveIpcMain()): void {
  ipc.removeHandler(IPC_CHANNELS.SETTINGS_GET);
  ipc.removeHandler(IPC_CHANNELS.SETTINGS_UPDATE);
  ipc.removeHandler(IPC_CHANNELS.SETTINGS_RESET);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_CREATE);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_GET_BY_ID);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_GET_WITH_ITEMS);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_LIST);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_DELETE);
  ipc.removeHandler(IPC_CHANNELS.BATCHES_GET_STATS);
}

export function registerDatabaseIpcHandlers(
  trustOptions: RendererTrustOptions,
  lifecycle: DatabaseLifecycleManager = databaseLifecycle,
  ipc: IpcMainLike = resolveIpcMain()
): void {
  unregisterDatabaseIpcHandlers(ipc);

  // --------------------------------------------------------------------------
  // Settings Handlers
  // --------------------------------------------------------------------------

  ipc.handle(
    IPC_CHANNELS.SETTINGS_GET,
    async (event, payload?: unknown): Promise<IpcResult<SettingsRecord>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }
      if (payload !== undefined) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'settings:get does not accept arguments.' } };
      }

      try {
        const repos = lifecycle.getRepositories();
        const settings = repos.settings.getSettings();
        return { ok: true, data: settings };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.SETTINGS_UPDATE,
    async (event, payload: unknown): Promise<IpcResult<SettingsRecord>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateUpdateSettingsPayload(payload);
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const updated = repos.settings.updateSettings(validated.data);
        return { ok: true, data: updated };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.SETTINGS_RESET,
    async (event, payload?: unknown): Promise<IpcResult<SettingsRecord>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }
      if (payload !== undefined) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'settings:reset does not accept arguments.' } };
      }

      try {
        const repos = lifecycle.getRepositories();
        const reset = repos.settings.resetSettings();
        return { ok: true, data: reset };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  // --------------------------------------------------------------------------
  // Batches Handlers
  // --------------------------------------------------------------------------

  ipc.handle(
    IPC_CHANNELS.BATCHES_CREATE,
    async (event, payload: unknown): Promise<IpcResult<BatchRecord>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateCreateBatchPayload(payload);
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const created = repos.batches.createBatch(validated.data);
        return { ok: true, data: created };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_GET_BY_ID,
    async (event, payload: unknown): Promise<IpcResult<BatchRecord | null>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateStringId(payload, 'id');
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const batch = repos.batches.getBatchById(validated.id);
        return { ok: true, data: batch };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_GET_WITH_ITEMS,
    async (event, payload: unknown): Promise<IpcResult<BatchWithItems | null>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateStringId(payload, 'id');
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const batchWithItems = repos.batches.getBatchWithItems(validated.id);
        return { ok: true, data: batchWithItems };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_LIST,
    async (event, payload?: unknown): Promise<IpcResult<BatchRecord[]>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateBatchFilterPayload(payload);
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const batches = repos.batches.listBatches(validated.data);
        return { ok: true, data: batches };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_DELETE,
    async (event, payload: unknown): Promise<IpcResult<boolean>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }

      const validated = validateStringId(payload, 'id');
      if (!validated.valid) {
        return { ok: false, error: validated.error };
      }

      try {
        const repos = lifecycle.getRepositories();
        const deleted = repos.batches.deleteBatch(validated.id);
        return { ok: true, data: deleted };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );

  ipc.handle(
    IPC_CHANNELS.BATCHES_GET_STATS,
    async (event, payload?: unknown): Promise<IpcResult<GlobalBatchStats>> => {
      if (!assertTrustedIpcSender(event, trustOptions)) {
        return { ok: false, error: { code: 'UNTRUSTED_SENDER', message: 'Rejected IPC call from untrusted origin.' } };
      }
      if (!lifecycle.isReady()) {
        return { ok: false, error: { code: 'INTERNAL_ERROR', message: 'Database is not initialized or ready.' } };
      }
      if (payload !== undefined) {
        return { ok: false, error: { code: 'INVALID_PAYLOAD', message: 'batches:getStats does not accept arguments.' } };
      }

      try {
        const repos = lifecycle.getRepositories();
        const stats = repos.batches.getBatchSummaryStats();
        return { ok: true, data: stats };
      } catch (error) {
        return { ok: false, error: sanitizeDatabaseError(error) };
      }
    }
  );
}
