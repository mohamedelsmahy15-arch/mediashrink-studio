/**
 * MediaShrink Studio — Secure Database IPC Handlers Tests
 * Stage: S-06-05 / Step 2.3
 *
 * Comprehensive tests for database IPC channels:
 * - settings:get, settings:update, settings:reset
 * - batches:create, batches:getById, batches:getWithItems, batches:list, batches:delete, batches:getStats
 *
 * Verifies:
 * 1. Successful invocation and data return across all 9 channels.
 * 2. Boundary payload validation for all inputs.
 * 3. Origin & sender frame security guards (assertTrustedIpcSender).
 * 4. Subframe / iframe attack rejection.
 * 5. Safe error sanitization (VALIDATION_ERROR, NOT_FOUND, INTERNAL_ERROR) with zero SQL leakage.
 * 6. Readiness gating: blocking all queries when lifecycle is not ready.
 * 7. Query, filter, pagination, and deletion correctness.
 * 8. Isolated temporary database execution in %TEMP%.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  IPC_CHANNELS,
  type BatchRecord,
  type BatchWithItems,
  type GlobalBatchStats,
  type IpcResult,
  type SettingsRecord,
} from '../shared/contracts.js';
import { DatabaseLifecycleManager } from '../electron/database/lifecycle.js';
import { resolveDefaultMigrationsDir } from '../electron/database/migrationRunner.js';
import { type RendererTrustOptions } from '../electron/ipc/security.js';
import {
  registerDatabaseIpcHandlers,
  unregisterDatabaseIpcHandlers,
  sanitizeDatabaseError,
  validateOutputDirectory,
  validateUpdateSettingsPayload,
  validateCreateBatchPayload,
  validateBatchFilterPayload,
  MAX_BATCH_LIMIT,
  type IpcMainLike,
} from '../electron/ipc/databaseHandlers.js';

// Setup in-memory IPC dispatcher for test runner
const registeredHandlers = new Map<string, (event: unknown, payload?: unknown) => Promise<IpcResult<unknown>>>();

const testIpc: IpcMainLike = {
  removeHandler: (channel: string) => {
    registeredHandlers.delete(channel);
  },
  handle: (channel: string, fn: (event: unknown, payload?: unknown) => Promise<IpcResult<unknown>>) => {
    registeredHandlers.set(channel, fn);
  },
};

function createTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `mediashrink-db-ipc-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function cleanTempDir(dir: string): void {
  try {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  } catch {
    // ignore
  }
}

const DEFAULT_MIGRATIONS_DIR = resolveDefaultMigrationsDir();

const devTrustOptions: RendererTrustOptions = {
  loadMode: 'dev',
  devServerUrl: 'http://localhost:3000',
  prodHtmlPath: path.resolve(process.cwd(), 'dist/index.html'),
};

const mainFrameRef = { url: 'http://localhost:3000/' };
const trustedEvent = {
  senderFrame: mainFrameRef,
  sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' },
};

const untrustedEvent = {
  senderFrame: { url: 'https://attacker.example.com/' },
  sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' },
};

const subframeEvent = {
  senderFrame: { url: 'http://localhost:3000/subframe' },
  sender: { mainFrame: mainFrameRef, getURL: () => 'http://localhost:3000/' },
};

test('S-06-05 Database IPC 01: Successful invocation of all 9 database channels', async () => {
  const tempDir = createTempDir('ipc01');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    // 1. settings:get
    const getSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_GET)!;
    const settingsRes = (await getSettingsHandler(trustedEvent)) as IpcResult<SettingsRecord>;
    assert.equal(settingsRes.ok, true);
    if (settingsRes.ok) {
      assert.equal(settingsRes.data.id, 1);
      assert.equal(settingsRes.data.language, 'ar');
    }

    // 2. settings:update
    const updateSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_UPDATE)!;
    const updateRes = (await updateSettingsHandler(trustedEvent, {
      namingSuffix: '_compressed',
      defaultQuality: 90,
    })) as IpcResult<SettingsRecord>;
    assert.equal(updateRes.ok, true);
    if (updateRes.ok) {
      assert.equal(updateRes.data.namingSuffix, '_compressed');
      assert.equal(updateRes.data.defaultQuality, 90);
    }

    // 3. settings:reset
    const resetSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_RESET)!;
    const resetRes = (await resetSettingsHandler(trustedEvent)) as IpcResult<SettingsRecord>;
    assert.equal(resetRes.ok, true);
    if (resetRes.ok) {
      assert.equal(resetRes.data.namingSuffix, '_optimized');
    }

    // 4. batches:create
    const createBatchHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_CREATE)!;
    const createRes = (await createBatchHandler(trustedEvent, {
      name: 'Summer Gallery Batch',
      outputDirectory: 'C:/out',
      totalItems: 5,
    })) as IpcResult<BatchRecord>;
    assert.equal(createRes.ok, true);
    let batchId = '';
    if (createRes.ok) {
      assert.equal(createRes.data.name, 'Summer Gallery Batch');
      assert.equal(createRes.data.totalItems, 5);
      batchId = createRes.data.id;
    }

    // 5. batches:getById
    const getByIdHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_GET_BY_ID)!;
    const getByIdRes = (await getByIdHandler(trustedEvent, batchId)) as IpcResult<BatchRecord | null>;
    assert.equal(getByIdRes.ok, true);
    if (getByIdRes.ok) {
      assert.equal(getByIdRes.data?.id, batchId);
      assert.equal(getByIdRes.data?.name, 'Summer Gallery Batch');
    }

    // 6. batches:getWithItems
    const getWithItemsHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_GET_WITH_ITEMS)!;
    const getWithItemsRes = (await getWithItemsHandler(trustedEvent, batchId)) as IpcResult<BatchWithItems | null>;
    assert.equal(getWithItemsRes.ok, true);
    if (getWithItemsRes.ok) {
      assert.equal(getWithItemsRes.data?.id, batchId);
      assert.deepEqual(getWithItemsRes.data?.items, []);
    }

    // 7. batches:list
    const listHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_LIST)!;
    const listRes = (await listHandler(trustedEvent)) as IpcResult<BatchRecord[]>;
    assert.equal(listRes.ok, true);
    if (listRes.ok) {
      assert.equal(listRes.data.length, 1);
      assert.equal(listRes.data[0].id, batchId);
    }

    // 8. batches:getStats
    const getStatsHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_GET_STATS)!;
    const statsRes = (await getStatsHandler(trustedEvent)) as IpcResult<GlobalBatchStats>;
    assert.equal(statsRes.ok, true);
    if (statsRes.ok) {
      assert.equal(statsRes.data.totalBatches, 1);
      assert.equal(statsRes.data.totalItems, 5);
    }

    // 9. batches:delete
    const deleteHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_DELETE)!;
    const deleteRes = (await deleteHandler(trustedEvent, batchId)) as IpcResult<boolean>;
    assert.equal(deleteRes.ok, true);
    if (deleteRes.ok) {
      assert.equal(deleteRes.data, true);
    }

    // Confirm deletion via getById
    const verifyDeleted = (await getByIdHandler(trustedEvent, batchId)) as IpcResult<BatchRecord | null>;
    assert.equal(verifyDeleted.ok, true);
    if (verifyDeleted.ok) {
      assert.equal(verifyDeleted.data, null);
    }
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Database IPC 02: Boundary validation strictly rejects malformed payloads with INVALID_PAYLOAD', async () => {
  const tempDir = createTempDir('ipc02');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    // 1. settings:get rejects unexpected arguments
    const getSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_GET)!;
    const resGetArgs = await getSettingsHandler(trustedEvent, { extra: 'arg' });
    assert.equal(resGetArgs.ok, false);
    if (!resGetArgs.ok) {
      assert.equal(resGetArgs.error.code, 'INVALID_PAYLOAD');
    }

    // 2. settings:update rejects invalid quality (<10 or >100 or non-integer)
    const updateSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_UPDATE)!;
    const resBadQuality = await updateSettingsHandler(trustedEvent, { defaultQuality: 105 });
    assert.equal(resBadQuality.ok, false);
    if (!resBadQuality.ok) {
      assert.equal(resBadQuality.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadQuality.error.field, 'defaultQuality');
    }

    // 3. settings:update rejects invalid language
    const resBadLang = await updateSettingsHandler(trustedEvent, { language: 'fr' });
    assert.equal(resBadLang.ok, false);
    if (!resBadLang.ok) {
      assert.equal(resBadLang.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadLang.error.field, 'language');
    }

    // 4. batches:create rejects empty name or non-string name
    const createBatchHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_CREATE)!;
    const resEmptyName = await createBatchHandler(trustedEvent, { name: '   ', outputDirectory: 'C:/out' });
    assert.equal(resEmptyName.ok, false);
    if (!resEmptyName.ok) {
      assert.equal(resEmptyName.error.code, 'INVALID_PAYLOAD');
      assert.equal(resEmptyName.error.field, 'name');
    }

    // 5. batches:create rejects negative totalItems
    const resNegativeItems = await createBatchHandler(trustedEvent, { name: 'Batch', outputDirectory: 'C:/out', totalItems: -1 });
    assert.equal(resNegativeItems.ok, false);
    if (!resNegativeItems.ok) {
      assert.equal(resNegativeItems.error.code, 'INVALID_PAYLOAD');
      assert.equal(resNegativeItems.error.field, 'totalItems');
    }

    // 6. batches:getById rejects empty ID
    const getByIdHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_GET_BY_ID)!;
    const resEmptyId = await getByIdHandler(trustedEvent, '   ');
    assert.equal(resEmptyId.ok, false);
    if (!resEmptyId.ok) {
      assert.equal(resEmptyId.error.code, 'INVALID_PAYLOAD');
      assert.equal(resEmptyId.error.field, 'id');
    }

    // 7. batches:list rejects invalid status filter
    const listHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_LIST)!;
    const resBadFilter = await listHandler(trustedEvent, { status: 'invalid_status' });
    assert.equal(resBadFilter.ok, false);
    if (!resBadFilter.ok) {
      assert.equal(resBadFilter.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadFilter.error.field, 'status');
    }

    // 8. batches:list rejects invalid limit (negative)
    const resBadLimit = await listHandler(trustedEvent, { limit: -10 });
    assert.equal(resBadLimit.ok, false);
    if (!resBadLimit.ok) {
      assert.equal(resBadLimit.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadLimit.error.field, 'limit');
    }
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Database IPC 03: Untrusted senders are strictly rejected with UNTRUSTED_SENDER', async () => {
  const tempDir = createTempDir('ipc03');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    const channels = [
      IPC_CHANNELS.SETTINGS_GET,
      IPC_CHANNELS.SETTINGS_RESET,
      IPC_CHANNELS.BATCHES_LIST,
      IPC_CHANNELS.BATCHES_GET_STATS,
    ];

    for (const ch of channels) {
      const handler = registeredHandlers.get(ch)!;
      const res = await handler(untrustedEvent);
      assert.equal(res.ok, false, `Channel ${ch} must reject untrusted sender`);
      if (!res.ok) {
        assert.equal(res.error.code, 'UNTRUSTED_SENDER');
      }
    }
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Database IPC 04: Subframe and iframe IPC calls are strictly rejected', async () => {
  const tempDir = createTempDir('ipc04');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    const getSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_GET)!;
    const res = await getSettingsHandler(subframeEvent);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.code, 'UNTRUSTED_SENDER');
    }
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Database IPC 05: Safe error sanitization converts domain errors and redacts internal SQL', async () => {
  const {
    RecordNotFoundError,
    RepositoryValidationError,
    DatabaseConstraintViolationError,
  } = await import('../electron/database/types.js');

  // 1. RepositoryValidationError -> VALIDATION_ERROR
  const valErr = new RepositoryValidationError('Batch', 'name', 'Invalid batch name', '');
  const sanitizedVal = sanitizeDatabaseError(valErr);
  assert.equal(sanitizedVal.code, 'VALIDATION_ERROR');
  assert.equal(sanitizedVal.field, 'name');
  assert.match(sanitizedVal.message, /Invalid batch name/);

  // 2. RecordNotFoundError -> NOT_FOUND
  const notFoundErr = new RecordNotFoundError('Batch', 'b-1234');
  const sanitizedNotFound = sanitizeDatabaseError(notFoundErr);
  assert.equal(sanitizedNotFound.code, 'NOT_FOUND');
  assert.equal(sanitizedNotFound.field, 'id');

  // 3. DatabaseConstraintViolationError -> CONFLICT
  const conflictErr = new DatabaseConstraintViolationError('batches', 'UNIQUE constraint failed');
  const sanitizedConflict = sanitizeDatabaseError(conflictErr);
  assert.equal(sanitizedConflict.code, 'CONFLICT');
  assert.match(sanitizedConflict.message, /UNIQUE constraint failed/);

  // 4. Raw SQLite syntax or filesystem error -> INTERNAL_ERROR with redacted text
  const rawSqliteError = new Error('SqliteError: near "SELECT": syntax error in SELECT * FROM secret_table');
  const sanitizedSql = sanitizeDatabaseError(rawSqliteError);
  assert.equal(sanitizedSql.code, 'INTERNAL_ERROR');
  assert.equal(sanitizedSql.message, 'An internal database error occurred while processing the request.');
  assert.doesNotMatch(sanitizedSql.message, /SELECT/);
  assert.doesNotMatch(sanitizedSql.message, /secret_table/);
});

test('S-06-05 Database IPC 06: Database access is blocked when lifecycle is not ready', async () => {
  const lifecycle = new DatabaseLifecycleManager();
  assert.equal(lifecycle.isReady(), false);

  registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

  const channels = [
    IPC_CHANNELS.SETTINGS_GET,
    IPC_CHANNELS.SETTINGS_RESET,
    IPC_CHANNELS.BATCHES_LIST,
    IPC_CHANNELS.BATCHES_GET_STATS,
  ];

  for (const ch of channels) {
    const handler = registeredHandlers.get(ch)!;
    const res = await handler(trustedEvent);
    assert.equal(res.ok, false, `Channel ${ch} must reject when db is not ready`);
    if (!res.ok) {
      assert.equal(res.error.code, 'INTERNAL_ERROR');
      assert.match(res.error.message, /not initialized or ready/i);
    }
  }

  unregisterDatabaseIpcHandlers(testIpc);
});

test('S-06-05 Database IPC 07: Batches filtering, pagination, sorting and deletion integrity', async () => {
  const tempDir = createTempDir('ipc07');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    const createBatchHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_CREATE)!;
    const listHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_LIST)!;
    const deleteHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_DELETE)!;

    // Create 3 batches
    await createBatchHandler(trustedEvent, { name: 'Batch Alpha', outputDirectory: 'C:/out', totalItems: 10 });
    await createBatchHandler(trustedEvent, { name: 'Batch Beta', outputDirectory: 'C:/out', totalItems: 20 });
    await createBatchHandler(trustedEvent, { name: 'Batch Gamma', outputDirectory: 'C:/out', totalItems: 30 });

    // Test ordering ASC
    const ascRes = (await listHandler(trustedEvent, { orderBy: 'name', orderDir: 'ASC' })) as IpcResult<BatchRecord[]>;
    assert.equal(ascRes.ok, true);
    if (ascRes.ok) {
      assert.equal(ascRes.data.length, 3);
      assert.equal(ascRes.data[0].name, 'Batch Alpha');
      assert.equal(ascRes.data[2].name, 'Batch Gamma');
    }

    // Test ordering DESC
    const descRes = (await listHandler(trustedEvent, { orderBy: 'name', orderDir: 'DESC' })) as IpcResult<BatchRecord[]>;
    assert.equal(descRes.ok, true);
    if (descRes.ok) {
      assert.equal(descRes.data[0].name, 'Batch Gamma');
      assert.equal(descRes.data[2].name, 'Batch Alpha');
    }

    // Test pagination (limit 1, offset 1)
    const pageRes = (await listHandler(trustedEvent, { orderBy: 'name', orderDir: 'ASC', limit: 1, offset: 1 })) as IpcResult<BatchRecord[]>;
    assert.equal(pageRes.ok, true);
    if (pageRes.ok) {
      assert.equal(pageRes.data.length, 1);
      assert.equal(pageRes.data[0].name, 'Batch Beta');
    }

    // Deleting non-existent batch returns false
    const deleteNonExistent = (await deleteHandler(trustedEvent, '00000000-0000-0000-0000-000000000000')) as IpcResult<boolean>;
    assert.equal(deleteNonExistent.ok, true);
    if (deleteNonExistent.ok) {
      assert.equal(deleteNonExistent.data, false);
    }
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Database IPC 08: Step 2.5.1 IPC boundary hardening (limit ceiling, unknown keys, absolute outputDirectory)', async () => {
  const tempDir = createTempDir('ipc08');
  const dbPath = path.join(tempDir, 'test.db');
  const lifecycle = new DatabaseLifecycleManager();

  try {
    await lifecycle.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    registerDatabaseIpcHandlers(devTrustOptions, lifecycle, testIpc);

    const listHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_LIST)!;
    const updateSettingsHandler = registeredHandlers.get(IPC_CHANNELS.SETTINGS_UPDATE)!;
    const createBatchHandler = registeredHandlers.get(IPC_CHANNELS.BATCHES_CREATE)!;

    // 1. limit = 100 (valid at MAX_BATCH_LIMIT)
    assert.equal(MAX_BATCH_LIMIT, 100);
    const resLimit100 = (await listHandler(trustedEvent, { limit: 100 })) as IpcResult<BatchRecord[]>;
    assert.equal(resLimit100.ok, true, 'limit = 100 must be accepted');

    // 2. limit = 101 (rejected: exceeds MAX_BATCH_LIMIT)
    const resLimit101 = (await listHandler(trustedEvent, { limit: 101 })) as IpcResult<BatchRecord[]>;
    assert.equal(resLimit101.ok, false, 'limit = 101 must be rejected');
    if (!resLimit101.ok) {
      assert.equal(resLimit101.error.code, 'INVALID_PAYLOAD');
      assert.equal(resLimit101.error.field, 'limit');
      assert.match(resLimit101.error.message, /cannot exceed 100/i);
    }

    // 3. limit = 100000 (rejected: far exceeds MAX_BATCH_LIMIT)
    const resLimit100k = (await listHandler(trustedEvent, { limit: 100000 })) as IpcResult<BatchRecord[]>;
    assert.equal(resLimit100k.ok, false, 'limit = 100000 must be rejected');
    if (!resLimit100k.ok) {
      assert.equal(resLimit100k.error.code, 'INVALID_PAYLOAD');
      assert.equal(resLimit100k.error.field, 'limit');
    }

    // 4. limit سالب أو عشري (rejected: negative or decimal)
    const resNegativeLimit = (await listHandler(trustedEvent, { limit: -5 })) as IpcResult<BatchRecord[]>;
    assert.equal(resNegativeLimit.ok, false, 'Negative limit must be rejected');
    if (!resNegativeLimit.ok) {
      assert.equal(resNegativeLimit.error.code, 'INVALID_PAYLOAD');
      assert.equal(resNegativeLimit.error.field, 'limit');
    }

    const resDecimalLimit = (await listHandler(trustedEvent, { limit: 10.5 })) as IpcResult<BatchRecord[]>;
    assert.equal(resDecimalLimit.ok, false, 'Decimal limit must be rejected');
    if (!resDecimalLimit.ok) {
      assert.equal(resDecimalLimit.error.code, 'INVALID_PAYLOAD');
      assert.equal(resDecimalLimit.error.field, 'limit');
    }

    // 5. وجود unexpectedKey في إعدادات التطبيق (rejected)
    const resBadSettingsKey = (await updateSettingsHandler(trustedEvent, {
      defaultQuality: 80,
      unexpectedKey: 'unauthorized_val',
    })) as IpcResult<SettingsRecord>;
    assert.equal(resBadSettingsKey.ok, false, 'unexpectedKey in settings must be rejected');
    if (!resBadSettingsKey.ok) {
      assert.equal(resBadSettingsKey.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadSettingsKey.error.field, 'unexpectedKey');
      assert.match(resBadSettingsKey.error.message, /Unexpected or unauthorized property/i);
    }

    // 6. وجود unexpectedKey في بيانات إنشاء الدفعة (rejected)
    const resBadBatchKey = (await createBatchHandler(trustedEvent, {
      name: 'Batch with extra',
      outputDirectory: 'C:/out',
      unexpectedKey: 12345,
    })) as IpcResult<BatchRecord>;
    assert.equal(resBadBatchKey.ok, false, 'unexpectedKey in batch create must be rejected');
    if (!resBadBatchKey.ok) {
      assert.equal(resBadBatchKey.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadBatchKey.error.field, 'unexpectedKey');
      assert.match(resBadBatchKey.error.message, /Unexpected or unauthorized property/i);
    }

    // 7. وجود unexpectedKey في BatchFilter (rejected)
    const resBadFilterKey = (await listHandler(trustedEvent, {
      limit: 10,
      unexpectedKey: 'extra_filter',
    })) as IpcResult<BatchRecord[]>;
    assert.equal(resBadFilterKey.ok, false, 'unexpectedKey in BatchFilter must be rejected');
    if (!resBadFilterKey.ok) {
      assert.equal(resBadFilterKey.error.code, 'INVALID_PAYLOAD');
      assert.equal(resBadFilterKey.error.field, 'unexpectedKey');
      assert.match(resBadFilterKey.error.message, /Unexpected or unauthorized property/i);
    }

    // 8. outputDirectory فارغ (empty or whitespace string rejected)
    const resEmptyDirBatch = (await createBatchHandler(trustedEvent, {
      name: 'Empty Dir Batch',
      outputDirectory: '',
    })) as IpcResult<BatchRecord>;
    assert.equal(resEmptyDirBatch.ok, false, 'Empty outputDirectory must be rejected');
    if (!resEmptyDirBatch.ok) {
      assert.equal(resEmptyDirBatch.error.code, 'INVALID_PAYLOAD');
      assert.equal(resEmptyDirBatch.error.field, 'outputDirectory');
    }

    const resWhitespaceDirBatch = (await createBatchHandler(trustedEvent, {
      name: 'Whitespace Dir Batch',
      outputDirectory: '     ',
    })) as IpcResult<BatchRecord>;
    assert.equal(resWhitespaceDirBatch.ok, false, 'Whitespace outputDirectory must be rejected');
    if (!resWhitespaceDirBatch.ok) {
      assert.equal(resWhitespaceDirBatch.error.code, 'INVALID_PAYLOAD');
      assert.equal(resWhitespaceDirBatch.error.field, 'outputDirectory');
    }

    const resEmptyDirSettings = (await updateSettingsHandler(trustedEvent, {
      outputDirectory: '',
    })) as IpcResult<SettingsRecord>;
    assert.equal(resEmptyDirSettings.ok, false, 'Empty outputDirectory in settings must be rejected');
    if (!resEmptyDirSettings.ok) {
      assert.equal(resEmptyDirSettings.error.code, 'INVALID_PAYLOAD');
      assert.equal(resEmptyDirSettings.error.field, 'outputDirectory');
    }

    // 9. outputDirectory نسبي (relative directory rejected)
    const resRelativeDirBatch = (await createBatchHandler(trustedEvent, {
      name: 'Relative Dir Batch',
      outputDirectory: './my-relative-dir',
    })) as IpcResult<BatchRecord>;
    assert.equal(resRelativeDirBatch.ok, false, 'Relative outputDirectory in batch must be rejected');
    if (!resRelativeDirBatch.ok) {
      assert.equal(resRelativeDirBatch.error.code, 'INVALID_PAYLOAD');
      assert.equal(resRelativeDirBatch.error.field, 'outputDirectory');
      assert.match(resRelativeDirBatch.error.message, /must be an absolute path/i);
    }

    const resRelativeDirSettings = (await updateSettingsHandler(trustedEvent, {
      outputDirectory: 'relative/subfolder',
    })) as IpcResult<SettingsRecord>;
    assert.equal(resRelativeDirSettings.ok, false, 'Relative outputDirectory in settings must be rejected');
    if (!resRelativeDirSettings.ok) {
      assert.equal(resRelativeDirSettings.error.code, 'INVALID_PAYLOAD');
      assert.equal(resRelativeDirSettings.error.field, 'outputDirectory');
    }

    // 10. outputDirectory مطلق وصالح (valid absolute path accepted)
    const validBatchDir = 'C:/MediaShrink/HardenedOutput';
    const resValidBatch = (await createBatchHandler(trustedEvent, {
      name: 'Hardened Valid Batch',
      outputDirectory: validBatchDir,
      totalItems: 5,
    })) as IpcResult<BatchRecord>;
    assert.equal(resValidBatch.ok, true, 'Valid absolute outputDirectory in batch must be accepted');
    if (resValidBatch.ok) {
      assert.equal(resValidBatch.data.outputDirectory, validBatchDir);
    }

    const validSettingsDir = 'C:/MediaShrink/DefaultSettingsDir';
    const resValidSettings = (await updateSettingsHandler(trustedEvent, {
      outputDirectory: validSettingsDir,
    })) as IpcResult<SettingsRecord>;
    assert.equal(resValidSettings.ok, true, 'Valid absolute outputDirectory in settings must be accepted');
    if (resValidSettings.ok) {
      assert.equal(resValidSettings.data.outputDirectory, validSettingsDir);
    }

    // Direct unit assertions on validators
    assert.equal(validateOutputDirectory('C:/test').valid, true);
    assert.equal(validateOutputDirectory('relative/test').valid, false);
    assert.equal(validateOutputDirectory('   ').valid, false);
    assert.equal(validateUpdateSettingsPayload({ unknownKey: 1 }).valid, false);
    assert.equal(validateCreateBatchPayload({ name: 'ok', outputDirectory: 'C:/out', unknownKey: 1 }).valid, false);
    assert.equal(validateBatchFilterPayload({ unknownKey: 1 }).valid, false);
    assert.equal(validateBatchFilterPayload({ limit: 100 }).valid, true);
    assert.equal(validateBatchFilterPayload({ limit: 101 }).valid, false);
  } finally {
    unregisterDatabaseIpcHandlers(testIpc);
    await lifecycle.shutdown();
    cleanTempDir(tempDir);
  }
});
