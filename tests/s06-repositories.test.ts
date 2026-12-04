/**
 * MediaShrink Studio — S-06-04 Repository Layer Tests
 * Stages: S-06-04-B (Settings), S-06-04-C (Batches), S-06-04-D (JobItems) & S-06-04-E (BatchTransactionCoordinator)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDatabase } from '../electron/database/db.js';
import { resolveDefaultMigrationsDir, runMigrations } from '../electron/database/migrationRunner.js';
import {
  DEFAULT_SETTINGS,
  SettingsRepository,
} from '../electron/database/repositories/SettingsRepository.js';
import { BatchesRepository } from '../electron/database/repositories/BatchesRepository.js';
import { JobItemsRepository } from '../electron/database/repositories/JobItemsRepository.js';
import { BatchTransactionCoordinator } from '../electron/database/repositories/BatchTransactionCoordinator.js';
import {
  BatchRecord,
  BatchWithItems,
  GlobalBatchStats,
  JobItemRecord,
  RecordNotFoundError,
  RepositoryValidationError,
  SettingsRecord,
} from '../electron/database/types.js';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `mediashrink-repo-test-${prefix}-`));
}

function cleanTempDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best effort on Windows
  }
}

async function createMigratedDb(dbPath: string) {
  const db = openDatabase({ dbPath });
  const migrationsDir = resolveDefaultMigrationsDir();
  await runMigrations(db, { migrationsDir });
  return db;
}

test('S-06-04-B 01: Default settings creation when database is initialized without settings record', async () => {
  const tempDir = createTempDir('s01');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      // Clear out the settings table populated by migration 001 to simulate completely fresh state
      db.prepare('DELETE FROM settings').run();
      const countBefore = (db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number }).count;
      assert.equal(countBefore, 0);

      const repo = new SettingsRepository(db);
      const settings = repo.getSettings();

      assert.equal(settings.id, 1);
      assert.equal(settings.language, DEFAULT_SETTINGS.language);
      assert.equal(settings.outputDirectory, DEFAULT_SETTINGS.outputDirectory);
      assert.equal(settings.namingSuffix, DEFAULT_SETTINGS.namingSuffix);
      assert.equal(settings.defaultQuality, DEFAULT_SETTINGS.defaultQuality);
      assert.equal(settings.preserveColorProfile, DEFAULT_SETTINGS.preserveColorProfile);
      assert.equal(settings.stripGpsMetadata, DEFAULT_SETTINGS.stripGpsMetadata);
      assert.equal(settings.maxFileSizeBytes, DEFAULT_SETTINGS.maxFileSizeBytes);
      assert.equal(settings.maxDimensionPixels, DEFAULT_SETTINGS.maxDimensionPixels);
      assert.equal(settings.maxZipDepth, DEFAULT_SETTINGS.maxZipDepth);
      assert.equal(settings.workersCount, DEFAULT_SETTINGS.workersCount);
      assert.equal(settings.telemetryOptIn, DEFAULT_SETTINGS.telemetryOptIn);
      assert.ok(typeof settings.createdAt === 'number' && settings.createdAt > 0);
      assert.ok(typeof settings.updatedAt === 'number' && settings.updatedAt > 0);

      // Verify row exists in DB
      const countAfter = (db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number }).count;
      assert.equal(countAfter, 1);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 02: Reading existing settings returns exact stored record without modifying it', async () => {
  const tempDir = createTempDir('s02');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);
      const initial = repo.getSettings();

      // Read a second time
      const second = repo.getSettings();
      assert.deepEqual(initial, second);
      assert.equal(initial.createdAt, second.createdAt);
      assert.equal(initial.updatedAt, second.updatedAt);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 03: Updating each settings field individually persists accurately', async () => {
  const tempDir = createTempDir('s03');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);

      // 1. Language
      const s1 = repo.updateSettings({ language: 'en' });
      assert.equal(s1.language, 'en');

      // 2. Output directory
      const s2 = repo.updateSettings({ outputDirectory: 'C:\\Users\\Custom\\Output' });
      assert.equal(s2.outputDirectory, 'C:\\Users\\Custom\\Output');
      assert.equal(s2.language, 'en', 'Previous updates must be preserved');

      // 3. Naming suffix
      const s3 = repo.updateSettings({ namingSuffix: '_shrink' });
      assert.equal(s3.namingSuffix, '_shrink');

      // 4. Default quality
      const s4 = repo.updateSettings({ defaultQuality: 92 });
      assert.equal(s4.defaultQuality, 92);

      // 5. Preserve color profile
      const s5 = repo.updateSettings({ preserveColorProfile: false });
      assert.equal(s5.preserveColorProfile, false);

      // 6. Strip GPS metadata
      const s6 = repo.updateSettings({ stripGpsMetadata: false });
      assert.equal(s6.stripGpsMetadata, false);

      // 7. Max file size bytes
      const s7 = repo.updateSettings({ maxFileSizeBytes: 52428800 });
      assert.equal(s7.maxFileSizeBytes, 52428800);

      // 8. Max dimension pixels
      const s8 = repo.updateSettings({ maxDimensionPixels: 8000 });
      assert.equal(s8.maxDimensionPixels, 8000);

      // 9. Max zip depth
      const s9 = repo.updateSettings({ maxZipDepth: 3 });
      assert.equal(s9.maxZipDepth, 3);

      // 10. Workers count
      const s10 = repo.updateSettings({ workersCount: 8 });
      assert.equal(s10.workersCount, 8);

      // 11. Telemetry opt in
      const s11 = repo.updateSettings({ telemetryOptIn: true });
      assert.equal(s11.telemetryOptIn, true);

      // Verify DB matches final record
      const fromDb = repo.getSettings();
      assert.deepEqual(s11, fromDb);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 04: Partial multi-field updates modify only specified fields leaving others untouched', async () => {
  const tempDir = createTempDir('s04');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);
      const baseline = repo.getSettings();

      // Update only defaultQuality and workersCount
      const updated = repo.updateSettings({
        defaultQuality: 95,
        workersCount: 2,
      });

      assert.equal(updated.defaultQuality, 95);
      assert.equal(updated.workersCount, 2);
      // Untouched fields must match baseline
      assert.equal(updated.language, baseline.language);
      assert.equal(updated.outputDirectory, baseline.outputDirectory);
      assert.equal(updated.namingSuffix, baseline.namingSuffix);
      assert.equal(updated.preserveColorProfile, baseline.preserveColorProfile);
      assert.equal(updated.stripGpsMetadata, baseline.stripGpsMetadata);
      assert.equal(updated.maxFileSizeBytes, baseline.maxFileSizeBytes);
      assert.equal(updated.maxDimensionPixels, baseline.maxDimensionPixels);
      assert.equal(updated.maxZipDepth, baseline.maxZipDepth);
      assert.equal(updated.telemetryOptIn, baseline.telemetryOptIn);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 05: Invalid values are strictly rejected with RepositoryValidationError before reaching database', async () => {
  const tempDir = createTempDir('s05');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);

      // Invalid language
      assert.throws(
        () => repo.updateSettings({ language: 'fr' as unknown as 'ar' }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'language');
          return true;
        }
      );

      // Invalid quality (< 10)
      assert.throws(
        () => repo.updateSettings({ defaultQuality: 9 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'defaultQuality');
          return true;
        }
      );

      // Invalid quality (> 100)
      assert.throws(
        () => repo.updateSettings({ defaultQuality: 101 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'defaultQuality');
          return true;
        }
      );

      // Non-integer quality
      assert.throws(
        () => repo.updateSettings({ defaultQuality: 85.5 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'defaultQuality');
          return true;
        }
      );

      // Invalid workersCount (< 1)
      assert.throws(
        () => repo.updateSettings({ workersCount: 0 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'workersCount');
          return true;
        }
      );

      // Invalid workersCount (> 16)
      assert.throws(
        () => repo.updateSettings({ workersCount: 17 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'workersCount');
          return true;
        }
      );

      // Invalid maxZipDepth (< 1)
      assert.throws(
        () => repo.updateSettings({ maxZipDepth: 0 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'maxZipDepth');
          return true;
        }
      );

      // Invalid maxFileSizeBytes (negative or zero)
      assert.throws(
        () => repo.updateSettings({ maxFileSizeBytes: 0 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'maxFileSizeBytes');
          return true;
        }
      );

      // Invalid maxDimensionPixels (negative or zero)
      assert.throws(
        () => repo.updateSettings({ maxDimensionPixels: -100 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'maxDimensionPixels');
          return true;
        }
      );

      // Non-boolean preserveColorProfile
      assert.throws(
        () => repo.updateSettings({ preserveColorProfile: 'yes' as unknown as boolean }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'preserveColorProfile');
          return true;
        }
      );

      // Non-string outputDirectory
      assert.throws(
        () => repo.updateSettings({ outputDirectory: 12345 as unknown as string }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'outputDirectory');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 06: Boolean flags (preserveColorProfile, stripGpsMetadata, telemetryOptIn) correctly map between 0/1 in SQLite and boolean in TypeScript', async () => {
  const tempDir = createTempDir('s06');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);

      // Set all to false
      repo.updateSettings({
        preserveColorProfile: false,
        stripGpsMetadata: false,
        telemetryOptIn: false,
      });

      // Check SQLite raw values
      const rawFalse = db.prepare('SELECT preserve_color_profile, strip_gps_metadata, telemetry_opt_in FROM settings WHERE id = 1').get() as {
        preserve_color_profile: number;
        strip_gps_metadata: number;
        telemetry_opt_in: number;
      };
      assert.equal(rawFalse.preserve_color_profile, 0);
      assert.equal(rawFalse.strip_gps_metadata, 0);
      assert.equal(rawFalse.telemetry_opt_in, 0);

      // Check domain model mapping
      const recordFalse = repo.getSettings();
      assert.equal(recordFalse.preserveColorProfile, false);
      assert.equal(recordFalse.stripGpsMetadata, false);
      assert.equal(recordFalse.telemetryOptIn, false);

      // Set all to true
      repo.updateSettings({
        preserveColorProfile: true,
        stripGpsMetadata: true,
        telemetryOptIn: true,
      });

      // Check SQLite raw values
      const rawTrue = db.prepare('SELECT preserve_color_profile, strip_gps_metadata, telemetry_opt_in FROM settings WHERE id = 1').get() as {
        preserve_color_profile: number;
        strip_gps_metadata: number;
        telemetry_opt_in: number;
      };
      assert.equal(rawTrue.preserve_color_profile, 1);
      assert.equal(rawTrue.strip_gps_metadata, 1);
      assert.equal(rawTrue.telemetry_opt_in, 1);

      // Check domain model mapping
      const recordTrue = repo.getSettings();
      assert.equal(recordTrue.preserveColorProfile, true);
      assert.equal(recordTrue.stripGpsMetadata, true);
      assert.equal(recordTrue.telemetryOptIn, true);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 07: resetSettings restores all approved defaults while preserving id = 1 and createdAt', async () => {
  const tempDir = createTempDir('s07');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);

      // First change multiple settings
      const modified = repo.updateSettings({
        language: 'en',
        outputDirectory: 'D:\\custom\\output',
        namingSuffix: '_custom',
        defaultQuality: 99,
        preserveColorProfile: false,
        stripGpsMetadata: false,
        maxFileSizeBytes: 1000000,
        maxDimensionPixels: 4000,
        maxZipDepth: 5,
        workersCount: 16,
        telemetryOptIn: true,
      });

      assert.equal(modified.language, 'en');
      assert.equal(modified.defaultQuality, 99);

      // Now reset settings
      const reset = repo.resetSettings();

      assert.equal(reset.id, 1);
      assert.equal(reset.language, DEFAULT_SETTINGS.language);
      assert.equal(reset.outputDirectory, DEFAULT_SETTINGS.outputDirectory);
      assert.equal(reset.namingSuffix, DEFAULT_SETTINGS.namingSuffix);
      assert.equal(reset.defaultQuality, DEFAULT_SETTINGS.defaultQuality);
      assert.equal(reset.preserveColorProfile, DEFAULT_SETTINGS.preserveColorProfile);
      assert.equal(reset.stripGpsMetadata, DEFAULT_SETTINGS.stripGpsMetadata);
      assert.equal(reset.maxFileSizeBytes, DEFAULT_SETTINGS.maxFileSizeBytes);
      assert.equal(reset.maxDimensionPixels, DEFAULT_SETTINGS.maxDimensionPixels);
      assert.equal(reset.maxZipDepth, DEFAULT_SETTINGS.maxZipDepth);
      assert.equal(reset.workersCount, DEFAULT_SETTINGS.workersCount);
      assert.equal(reset.telemetryOptIn, DEFAULT_SETTINGS.telemetryOptIn);
      assert.equal(reset.createdAt, modified.createdAt, 'Original createdAt must be preserved');
      assert.ok(reset.updatedAt >= modified.updatedAt, 'updatedAt must be updated');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 08: updated_at timestamp updates upon every modification', async () => {
  const tempDir = createTempDir('s08');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);
      const initial = repo.getSettings();

      // Wait a few milliseconds to ensure timestamp difference
      await new Promise((resolve) => setTimeout(resolve, 15));

      const updated = repo.updateSettings({ defaultQuality: 90 });
      assert.ok(updated.updatedAt > initial.updatedAt, 'updatedAt must advance on update');

      await new Promise((resolve) => setTimeout(resolve, 15));
      const reset = repo.resetSettings();
      assert.ok(reset.updatedAt > updated.updatedAt, 'updatedAt must advance on reset');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 09: Singleton integrity: only 1 row exists in settings table and duplicate inserts are rejected', async () => {
  const tempDir = createTempDir('s09');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);
      repo.getSettings();

      const count = (db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number }).count;
      assert.equal(count, 1);

      // Attempt manual insert with id = 2 -> must fail CHECK (id = 1)
      assert.throws(
        () => {
          db.prepare(`
            INSERT INTO settings (id, language, output_directory, created_at, updated_at)
            VALUES (2, 'en', '', 123456, 123456)
          `).run();
        },
        /CHECK constraint failed/i
      );

      // Verify row count is still 1
      const countAfter = (db.prepare('SELECT COUNT(*) as count FROM settings').get() as { count: number }).count;
      assert.equal(countAfter, 1);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-B 10: Complete temporary database isolation and zero residual files', async () => {
  const tempDir = createTempDir('s10');
  const dbPath = path.join(tempDir, 'isolated.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new SettingsRepository(db);
      const settings = repo.updateSettings({ language: 'en', defaultQuality: 75 });
      assert.equal(settings.defaultQuality, 75);
    } finally {
      db.close();
    }
    assert.equal(fs.existsSync(dbPath), true);
  } finally {
    cleanTempDir(tempDir);
    assert.equal(fs.existsSync(tempDir), false, 'Temporary directory must be completely cleaned up');
  }
});

// ============================================================================
// Stages: S-06-04-C (BatchesRepository Tests)
// ============================================================================

test('S-06-04-C 01: Create batch with valid inputs and default UUID', async () => {
  const tempDir = createTempDir('c01');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      // 1. Create with defaults
      const b1 = repo.createBatch({
        name: 'Auto Batch',
        outputDirectory: 'C:/MediaShrink/Output',
      });

      assert.ok(b1.id && typeof b1.id === 'string');
      assert.match(b1.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      assert.equal(b1.name, 'Auto Batch');
      assert.equal(b1.status, 'pending');
      assert.equal(b1.sourceType, 'files');
      assert.equal(b1.outputDirectory, 'C:/MediaShrink/Output');
      assert.equal(b1.mode, 'smart_auto');
      assert.equal(b1.targetFormat, 'auto');
      assert.equal(b1.totalItems, 0);
      assert.equal(b1.completedItems, 0);
      assert.equal(b1.failedItems, 0);
      assert.equal(b1.skippedItems, 0);
      assert.equal(b1.totalOriginalBytes, 0);
      assert.equal(b1.totalOutputBytes, 0);
      assert.equal(b1.completedAt, null);
      assert.ok(b1.createdAt > 0);
      assert.ok(b1.updatedAt > 0);

      // 2. Create with explicit inputs and custom ID
      const customId = 'custom-batch-uuid-001';
      const b2 = repo.createBatch({
        id: customId,
        name: 'Archive Optimization',
        outputDirectory: 'D:/Compressed',
        sourceType: 'zip',
        mode: 'smallest_size',
        targetFormat: 'webp',
        totalItems: 42,
        totalOriginalBytes: 104857600,
      });

      assert.equal(b2.id, customId);
      assert.equal(b2.name, 'Archive Optimization');
      assert.equal(b2.sourceType, 'zip');
      assert.equal(b2.mode, 'smallest_size');
      assert.equal(b2.targetFormat, 'webp');
      assert.equal(b2.totalItems, 42);
      assert.equal(b2.totalOriginalBytes, 104857600);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 02: Retrieve batch by ID and return null for non-existent ID', async () => {
  const tempDir = createTempDir('c02');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      const created = repo.createBatch({
        name: 'Lookup Test',
        outputDirectory: 'C:/out',
      });

      const found = repo.getBatchById(created.id);
      assert.notEqual(found, null);
      assert.equal(found?.id, created.id);
      assert.equal(found?.name, 'Lookup Test');

      // Non-existent ID returns null
      assert.equal(repo.getBatchById('00000000-0000-0000-0000-000000000000'), null);
      assert.equal(repo.getBatchById('non-existent'), null);
      assert.equal(repo.getBatchById(''), null);
      assert.equal(repo.getBatchById('   '), null);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 03: Retrieve batch with items via getBatchWithItems', async () => {
  const tempDir = createTempDir('c03');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      repo.createBatch({
        id: 'batch-with-items-1',
        name: 'Parent Batch',
        outputDirectory: 'C:/out',
        totalItems: 2,
      });

      // Insert job items directly
      db.prepare(`
        INSERT INTO job_items (
          id, batch_id, source_path, output_path, temp_path, file_name,
          original_size, output_size, original_format, output_format,
          width, height, output_width, output_height, has_alpha, has_gps,
          status, error_message, created_at, updated_at
        ) VALUES
        ('item-1', 'batch-with-items-1', 'C:/in/img1.jpg', 'C:/out/img1.webp', NULL, 'img1.jpg', 50000, 25000, 'jpeg', 'webp', 1920, 1080, 1920, 1080, 0, 1, 'done', NULL, 100, 200),
        ('item-2', 'batch-with-items-1', 'C:/in/img2.png', NULL, NULL, 'img2.png', 80000, NULL, 'png', NULL, 800, 600, NULL, NULL, 1, 0, 'pending', NULL, 150, 150)
      `).run();

      const batchWithItems = repo.getBatchWithItems('batch-with-items-1');
      assert.notEqual(batchWithItems, null);
      assert.equal(batchWithItems?.id, 'batch-with-items-1');
      assert.equal(batchWithItems?.items.length, 2);

      // Verify item 1 mapping
      const i1 = batchWithItems!.items[0];
      assert.equal(i1.id, 'item-1');
      assert.equal(i1.fileName, 'img1.jpg');
      assert.equal(i1.originalSize, 50000);
      assert.equal(i1.outputSize, 25000);
      assert.equal(i1.hasAlpha, false);
      assert.equal(i1.hasGps, true);
      assert.equal(i1.status, 'done');

      // Verify item 2 mapping
      const i2 = batchWithItems!.items[1];
      assert.equal(i2.id, 'item-2');
      assert.equal(i2.fileName, 'img2.png');
      assert.equal(i2.originalSize, 80000);
      assert.equal(i2.outputSize, null);
      assert.equal(i2.hasAlpha, true);
      assert.equal(i2.hasGps, false);
      assert.equal(i2.status, 'pending');

      // Non-existent batch returns null
      assert.equal(repo.getBatchWithItems('non-existent'), null);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 04: Filter batches by status (single/array) and sourceType', async () => {
  const tempDir = createTempDir('c04');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      const b1 = repo.createBatch({ id: 'b1', name: 'B1', outputDirectory: 'C:/out', sourceType: 'folder' });
      const b2 = repo.createBatch({ id: 'b2', name: 'B2', outputDirectory: 'C:/out', sourceType: 'folder' });
      repo.updateBatchStatus(b2.id, { status: 'processing' });
      const b3 = repo.createBatch({ id: 'b3', name: 'B3', outputDirectory: 'C:/out', sourceType: 'zip' });
      repo.updateBatchStatus(b3.id, { status: 'completed' });
      const b4 = repo.createBatch({ id: 'b4', name: 'B4', outputDirectory: 'C:/out', sourceType: 'zip' });
      repo.updateBatchStatus(b4.id, { status: 'failed' });

      // Single status
      const completedList = repo.listBatches({ status: 'completed' });
      assert.equal(completedList.length, 1);
      assert.equal(completedList[0].id, 'b3');

      // Array status
      const activeList = repo.listBatches({ status: ['pending', 'processing'] });
      assert.equal(activeList.length, 2);
      const activeIds = activeList.map((b) => b.id).sort();
      assert.deepEqual(activeIds, ['b1', 'b2']);

      // Filter by sourceType
      const zipList = repo.listBatches({ sourceType: 'zip' });
      assert.equal(zipList.length, 2);
      const zipIds = zipList.map((b) => b.id).sort();
      assert.deepEqual(zipIds, ['b3', 'b4']);

      // Combined status and sourceType
      const combined = repo.listBatches({ status: 'completed', sourceType: 'zip' });
      assert.equal(combined.length, 1);
      assert.equal(combined[0].id, 'b3');

      const noMatch = repo.listBatches({ status: 'completed', sourceType: 'folder' });
      assert.equal(noMatch.length, 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 05: Pagination limit and offset with negative value rejection', async () => {
  const tempDir = createTempDir('c05');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      for (let i = 1; i <= 5; i++) {
        repo.createBatch({ id: `batch-p${i}`, name: `Batch P0${i}`, outputDirectory: 'C:/out' });
      }

      // Page 1: 2 items
      const p1 = repo.listBatches({ limit: 2, offset: 0, orderBy: 'name', orderDir: 'ASC' });
      assert.equal(p1.length, 2);
      assert.equal(p1[0].name, 'Batch P01');
      assert.equal(p1[1].name, 'Batch P02');

      // Page 2: 2 items
      const p2 = repo.listBatches({ limit: 2, offset: 2, orderBy: 'name', orderDir: 'ASC' });
      assert.equal(p2.length, 2);
      assert.equal(p2[0].name, 'Batch P03');
      assert.equal(p2[1].name, 'Batch P04');

      // Page 3: 1 item
      const p3 = repo.listBatches({ limit: 2, offset: 4, orderBy: 'name', orderDir: 'ASC' });
      assert.equal(p3.length, 1);
      assert.equal(p3[0].name, 'Batch P05');

      // Reject non-positive or float limit
      assert.throws(
        () => repo.listBatches({ limit: 0 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'limit'
      );
      assert.throws(
        () => repo.listBatches({ limit: -5 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'limit'
      );
      assert.throws(
        () => repo.listBatches({ limit: 2.5 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'limit'
      );

      // Reject negative or float offset
      assert.throws(
        () => repo.listBatches({ limit: 10, offset: -1 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'offset'
      );
      assert.throws(
        () => repo.listBatches({ limit: 10, offset: 1.5 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'offset'
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 06: Whitelisted ORDER BY columns and SQL injection resilience', async () => {
  const tempDir = createTempDir('c06');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      repo.createBatch({ id: 'b-a', name: 'Alpha', outputDirectory: 'C:/out', totalItems: 30 });
      repo.createBatch({ id: 'b-b', name: 'Beta', outputDirectory: 'C:/out', totalItems: 10 });
      repo.createBatch({ id: 'b-g', name: 'Gamma', outputDirectory: 'C:/out', totalItems: 20 });

      // Sort by name ASC
      const byNameAsc = repo.listBatches({ orderBy: 'name', orderDir: 'ASC' });
      assert.deepEqual(byNameAsc.map((b) => b.name), ['Alpha', 'Beta', 'Gamma']);

      // Sort by name DESC
      const byNameDesc = repo.listBatches({ orderBy: 'name', orderDir: 'DESC' });
      assert.deepEqual(byNameDesc.map((b) => b.name), ['Gamma', 'Beta', 'Alpha']);

      // Sort by total_items ASC
      const byItemsAsc = repo.listBatches({ orderBy: 'total_items', orderDir: 'ASC' });
      assert.deepEqual(byItemsAsc.map((b) => b.totalItems), [10, 20, 30]);

      // Attempt SQL Injection in orderBy
      const maliciousOrderBy = 'name; DROP TABLE batches; --' as any;
      const safeFallback = repo.listBatches({ orderBy: maliciousOrderBy });
      assert.equal(safeFallback.length, 3);

      // Attempt SQL Injection in orderDir
      const maliciousOrderDir = 'ASC; DROP TABLE batches; --' as any;
      const safeDirFallback = repo.listBatches({ orderDir: maliciousOrderDir });
      assert.equal(safeDirFallback.length, 3);

      // Verify table still exists and data is untouched
      const tableCheck = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='batches'").get();
      assert.ok(tableCheck, 'Batches table must not be dropped by injection');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 07: Update batch status with automatic and manual completed_at', async () => {
  const tempDir = createTempDir('c07');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      const batch = repo.createBatch({ name: 'Status Test', outputDirectory: 'C:/out' });
      assert.equal(batch.status, 'pending');
      assert.equal(batch.completedAt, null);

      // Transition to processing (completedAt remains null)
      const processing = repo.updateBatchStatus(batch.id, { status: 'processing' });
      assert.equal(processing.status, 'processing');
      assert.equal(processing.completedAt, null);

      // Transition to completed without explicit completedAt -> automatically set
      const completed = repo.updateBatchStatus(batch.id, { status: 'completed' });
      assert.equal(completed.status, 'completed');
      assert.ok(typeof completed.completedAt === 'number' && completed.completedAt > 0);

      // Manual completedAt override
      const customTimestamp = 1710000000000;
      const manual = repo.updateBatchStatus(batch.id, { status: 'completed', completedAt: customTimestamp });
      assert.equal(manual.completedAt, customTimestamp);

      // Transition back to processing clears completedAt
      const backToProcessing = repo.updateBatchStatus(batch.id, { status: 'processing' });
      assert.equal(backToProcessing.status, 'processing');
      assert.equal(backToProcessing.completedAt, null);

      // Non-existent ID throws RecordNotFoundError
      assert.throws(
        () => repo.updateBatchStatus('non-existent-id', { status: 'completed' }),
        (err: any) => err instanceof RecordNotFoundError
      );

      // Invalid status throws RepositoryValidationError
      assert.throws(
        () => repo.updateBatchStatus(batch.id, { status: 'unknown_status' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'status'
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 08: Update batch progress counters with partial updates', async () => {
  const tempDir = createTempDir('c08');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      const batch = repo.createBatch({
        name: 'Progress Test',
        outputDirectory: 'C:/out',
        totalItems: 10,
        totalOriginalBytes: 50000,
      });

      // Partial update: completedItems only
      const p1 = repo.updateBatchProgress(batch.id, { completedItems: 4 });
      assert.equal(p1.completedItems, 4);
      assert.equal(p1.failedItems, 0);
      assert.equal(p1.skippedItems, 0);
      assert.equal(p1.totalOutputBytes, 0);

      // Partial update: failedItems only (completedItems preserved)
      const p2 = repo.updateBatchProgress(batch.id, { failedItems: 2 });
      assert.equal(p2.completedItems, 4);
      assert.equal(p2.failedItems, 2);
      assert.equal(p2.skippedItems, 0);

      // Partial update: skippedItems & totalOutputBytes
      const p3 = repo.updateBatchProgress(batch.id, { skippedItems: 1, totalOutputBytes: 25000 });
      assert.equal(p3.completedItems, 4);
      assert.equal(p3.failedItems, 2);
      assert.equal(p3.skippedItems, 1);
      assert.equal(p3.totalOutputBytes, 25000);

      // Empty update object returns unmodified record
      const pEmpty = repo.updateBatchProgress(batch.id, {});
      assert.equal(pEmpty.completedItems, 4);
      assert.equal(pEmpty.failedItems, 2);
      assert.equal(pEmpty.skippedItems, 1);
      assert.equal(pEmpty.totalOutputBytes, 25000);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 09: Enforce totalItems ceiling (preventing sum > totalItems)', async () => {
  const tempDir = createTempDir('c09');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      const batch = repo.createBatch({
        name: 'Ceiling Enforcement',
        outputDirectory: 'C:/out',
        totalItems: 10,
      });

      // 1. Initial single update exceeding totalItems
      assert.throws(
        () => repo.updateBatchProgress(batch.id, { completedItems: 11 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'completedItems'
      );

      // 2. Sum of multiple fields exceeding totalItems
      assert.throws(
        () => repo.updateBatchProgress(batch.id, { completedItems: 6, failedItems: 5 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'completedItems'
      );

      // 3. Valid update below ceiling
      const valid1 = repo.updateBatchProgress(batch.id, { completedItems: 5, failedItems: 3 });
      assert.equal(valid1.completedItems, 5);
      assert.equal(valid1.failedItems, 3);
      assert.equal(valid1.skippedItems, 0);

      // 4. Partial update that would push sum above ceiling (5 + 3 + 3 = 11 > 10)
      assert.throws(
        () => repo.updateBatchProgress(batch.id, { skippedItems: 3 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'completedItems'
      );

      // Verify existing state was preserved after rejected partial update
      const current = repo.getBatchById(batch.id)!;
      assert.equal(current.completedItems, 5);
      assert.equal(current.failedItems, 3);
      assert.equal(current.skippedItems, 0);

      // 5. Updating exactly to ceiling (5 + 3 + 2 = 10 == 10) succeeds
      const ceilingHit = repo.updateBatchProgress(batch.id, { skippedItems: 2 });
      assert.equal(ceilingHit.completedItems, 5);
      assert.equal(ceilingHit.failedItems, 3);
      assert.equal(ceilingHit.skippedItems, 2);

      // 6. Reject negative values
      assert.throws(
        () => repo.updateBatchProgress(batch.id, { completedItems: -1 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'completedItems'
      );

      // 7. Reject float values
      assert.throws(
        () => repo.updateBatchProgress(batch.id, { completedItems: 2.5 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'completedItems'
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 10: ON DELETE CASCADE automatically deletes associated job_items', async () => {
  const tempDir = createTempDir('c10');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      repo.createBatch({
        id: 'cascade-batch-uuid',
        name: 'Cascade Batch',
        outputDirectory: 'C:/out',
        totalItems: 3,
      });

      // Insert 3 child items into job_items
      db.prepare(`
        INSERT INTO job_items (
          id, batch_id, source_path, output_path, temp_path, file_name,
          original_size, output_size, original_format, output_format,
          width, height, output_width, output_height, has_alpha, has_gps,
          status, error_message, created_at, updated_at
        ) VALUES
        ('c-item-1', 'cascade-batch-uuid', 'C:/in/1.jpg', NULL, NULL, '1.jpg', 100, NULL, 'jpeg', NULL, 100, 100, NULL, NULL, 0, 0, 'pending', NULL, 10, 10),
        ('c-item-2', 'cascade-batch-uuid', 'C:/in/2.jpg', NULL, NULL, '2.jpg', 200, NULL, 'jpeg', NULL, 100, 100, NULL, NULL, 0, 0, 'pending', NULL, 20, 20),
        ('c-item-3', 'cascade-batch-uuid', 'C:/in/3.jpg', NULL, NULL, '3.jpg', 300, NULL, 'jpeg', NULL, 100, 100, NULL, NULL, 0, 0, 'pending', NULL, 30, 30)
      `).run();

      const countBefore = (db.prepare("SELECT COUNT(*) as count FROM job_items WHERE batch_id = 'cascade-batch-uuid'").get() as { count: number }).count;
      assert.equal(countBefore, 3);

      // Delete the batch
      const deleted = repo.deleteBatch('cascade-batch-uuid');
      assert.equal(deleted, true);

      // Verify batch is gone
      assert.equal(repo.getBatchById('cascade-batch-uuid'), null);

      // Verify child job items were deleted automatically via CASCADE
      const countAfter = (db.prepare("SELECT COUNT(*) as count FROM job_items WHERE batch_id = 'cascade-batch-uuid'").get() as { count: number }).count;
      assert.equal(countAfter, 0, 'Job items must be cascade-deleted');

      // Deleting non-existent ID returns false
      assert.equal(repo.deleteBatch('non-existent'), false);
      assert.equal(repo.deleteBatch(''), false);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 11: GlobalBatchStats calculation and totalSavedBytes computation', async () => {
  const tempDir = createTempDir('c11');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      // 1. Initial stats on empty database
      const initialStats = repo.getBatchSummaryStats();
      assert.deepEqual(initialStats, {
        totalBatches: 0,
        totalItems: 0,
        totalCompletedItems: 0,
        totalFailedItems: 0,
        totalOriginalBytes: 0,
        totalOutputBytes: 0,
        totalSavedBytes: 0,
      });

      // 2. Add batch 1: original 100,000, output 40,000 -> saved 60,000
      const b1 = repo.createBatch({
        name: 'Batch 1',
        outputDirectory: 'C:/out',
        totalItems: 10,
        totalOriginalBytes: 100000,
      });
      repo.updateBatchProgress(b1.id, { completedItems: 8, failedItems: 2, totalOutputBytes: 40000 });

      // 3. Add batch 2: original 200,000, output 90,000 -> saved 110,000
      const b2 = repo.createBatch({
        name: 'Batch 2',
        outputDirectory: 'C:/out',
        totalItems: 20,
        totalOriginalBytes: 200000,
      });
      repo.updateBatchProgress(b2.id, { completedItems: 15, failedItems: 1, totalOutputBytes: 90000 });

      const stats = repo.getBatchSummaryStats();
      assert.equal(stats.totalBatches, 2);
      assert.equal(stats.totalItems, 30);
      assert.equal(stats.totalCompletedItems, 23);
      assert.equal(stats.totalFailedItems, 3);
      assert.equal(stats.totalOriginalBytes, 300000);
      assert.equal(stats.totalOutputBytes, 130000);
      assert.equal(stats.totalSavedBytes, 170000);

      // 4. Edge case: output bytes larger than original (e.g. uncompressed) -> saved clamped to 0
      db.prepare('DELETE FROM batches').run();
      const b3 = repo.createBatch({
        name: 'Inflated Batch',
        outputDirectory: 'C:/out',
        totalItems: 5,
        totalOriginalBytes: 1000,
      });
      repo.updateBatchProgress(b3.id, { completedItems: 5, totalOutputBytes: 1500 });
      const edgeStats = repo.getBatchSummaryStats();
      assert.equal(edgeStats.totalSavedBytes, 0, 'totalSavedBytes must never be negative');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 12: Arabic and UTF-8 Unicode names and outputDirectory paths', async () => {
  const tempDir = createTempDir('c12');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      const arabicName = 'جلسة معالجة صور المعرض الصيفي ٢٠٢٦ 📸';
      const arabicDir = 'D:/الصور_المحسنة/المعرض_النهائي';

      const created = repo.createBatch({
        name: arabicName,
        outputDirectory: arabicDir,
        totalItems: 5,
      });

      assert.equal(created.name, arabicName);
      assert.equal(created.outputDirectory, arabicDir);

      const fetched = repo.getBatchById(created.id);
      assert.equal(fetched?.name, arabicName);
      assert.equal(fetched?.outputDirectory, arabicDir);

      // List and sort with Arabic names
      repo.createBatch({ name: 'أحمد للصور', outputDirectory: 'C:/out' });
      repo.createBatch({ name: 'يوسف للصور', outputDirectory: 'C:/out' });

      const sorted = repo.listBatches({ orderBy: 'name', orderDir: 'ASC' });
      assert.ok(sorted.length >= 3);
      assert.equal(sorted.some((b) => b.name === arabicName), true);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 13: Reject invalid inputs with RepositoryValidationError', async () => {
  const tempDir = createTempDir('c13');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);

      // 1. Empty or whitespace name
      assert.throws(
        () => repo.createBatch({ name: '', outputDirectory: 'C:/out' }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'name'
      );
      assert.throws(
        () => repo.createBatch({ name: '   ', outputDirectory: 'C:/out' }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'name'
      );

      // 2. Non-string output directory
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 123 as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'outputDirectory'
      );

      // 3. Invalid sourceType
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', sourceType: 'invalid_type' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'sourceType'
      );

      // 4. Invalid mode
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', mode: 'ultra_turbo' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'mode'
      );

      // 5. Invalid targetFormat
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', targetFormat: 'gif' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'targetFormat'
      );

      // 6. Negative or float totalItems
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', totalItems: -1 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'totalItems'
      );
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', totalItems: 3.14 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'totalItems'
      );

      // 7. Negative or float totalOriginalBytes
      assert.throws(
        () => repo.createBatch({ name: 'Valid', outputDirectory: 'C:/out', totalOriginalBytes: -100 }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'totalOriginalBytes'
      );

      // 8. Invalid status in listBatches
      assert.throws(
        () => repo.listBatches({ status: 'invalid_status' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'status'
      );

      // 9. Invalid sourceType in listBatches
      assert.throws(
        () => repo.listBatches({ sourceType: 'invalid_source' as any }),
        (err: any) => err instanceof RepositoryValidationError && err.fieldName === 'sourceType'
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-C 14: Temporary database isolation and clean teardown in %TEMP%', async () => {
  const tempDir = createTempDir('c14');
  const dbPath = path.join(tempDir, 'isolated_batches.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const repo = new BatchesRepository(db);
      const batch = repo.createBatch({ name: 'Isolated Batch', outputDirectory: 'C:/out', totalItems: 5 });
      repo.updateBatchStatus(batch.id, { status: 'completed' });
      repo.updateBatchProgress(batch.id, { completedItems: 5, totalOutputBytes: 1000 });

      assert.equal(repo.getBatchById(batch.id)?.status, 'completed');
    } finally {
      db.close();
    }
    assert.equal(fs.existsSync(dbPath), true);
  } finally {
    cleanTempDir(tempDir);
    assert.equal(fs.existsSync(tempDir), false, 'Temporary directory must be completely removed');
  }
});

// ============================================================================
// Stages: S-06-04-D (JobItemsRepository Tests)
// ============================================================================

test('S-06-04-D 01: Create job item with valid inputs, auto-generated UUID, and defaults', async () => {
  const tempDir = createTempDir('d01');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);

      const batch = batchRepo.createBatch({ name: 'Batch 1', outputDirectory: 'C:/out' });

      // 1. Minimum valid inputs with auto-generated UUID
      const item1 = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/photos/nature.jpg',
        fileName: 'nature.jpg',
        originalSize: 204800,
        originalFormat: 'jpeg',
      });

      assert.ok(item1.id && typeof item1.id === 'string');
      assert.match(item1.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      assert.equal(item1.batchId, batch.id);
      assert.equal(item1.sourcePath, 'C:/photos/nature.jpg');
      assert.equal(item1.fileName, 'nature.jpg');
      assert.equal(item1.originalSize, 204800);
      assert.equal(item1.originalFormat, 'jpeg');
      assert.equal(item1.outputPath, null);
      assert.equal(item1.tempPath, null);
      assert.equal(item1.outputSize, null);
      assert.equal(item1.outputFormat, null);
      assert.equal(item1.width, null);
      assert.equal(item1.height, null);
      assert.equal(item1.outputWidth, null);
      assert.equal(item1.outputHeight, null);
      assert.equal(item1.hasAlpha, false);
      assert.equal(item1.hasGps, false);
      assert.equal(item1.status, 'pending');
      assert.equal(item1.errorMessage, null);
      assert.ok(item1.createdAt > 0);
      assert.ok(item1.updatedAt > 0);

      // 2. Custom ID and explicit optional fields
      const customId = 'custom-job-uuid-1234';
      const item2 = jobRepo.createJobItem({
        id: customId,
        batchId: batch.id,
        sourcePath: 'C:/photos/portrait.png',
        fileName: 'portrait.png',
        originalSize: 512000,
        originalFormat: 'PNG',
        width: 1920,
        height: 1080,
        hasAlpha: true,
        hasGps: true,
        status: 'analyzing',
      });

      assert.equal(item2.id, customId);
      assert.equal(item2.originalFormat, 'png'); // normalized to lowercase
      assert.equal(item2.width, 1920);
      assert.equal(item2.height, 1080);
      assert.equal(item2.hasAlpha, true);
      assert.equal(item2.hasGps, true);
      assert.equal(item2.status, 'analyzing');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 02: Retrieve job item by ID and handle non-existent, empty, or whitespace IDs', async () => {
  const tempDir = createTempDir('d02');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Batch', outputDirectory: 'C:/out' });

      const created = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/pic.jpg',
        fileName: 'pic.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      const fetched = jobRepo.getJobItemById(created.id);
      assert.notEqual(fetched, null);
      assert.equal(fetched?.id, created.id);
      assert.equal(fetched?.fileName, 'pic.jpg');

      // Non-existent ID
      assert.equal(jobRepo.getJobItemById('00000000-0000-0000-0000-000000000000'), null);
      assert.equal(jobRepo.getJobItemById('missing-item-id'), null);
      assert.equal(jobRepo.getJobItemById(''), null);
      assert.equal(jobRepo.getJobItemById('   '), null);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 03: Relational integrity: reject creating job item for non-existent parent batch', async () => {
  const tempDir = createTempDir('d03');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const jobRepo = new JobItemsRepository(db);

      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: '00000000-0000-0000-0000-000000000000',
            sourcePath: 'C:/in/orphan.jpg',
            fileName: 'orphan.jpg',
            originalSize: 100,
            originalFormat: 'jpeg',
          }),
        (err: unknown) => {
          assert.ok(err instanceof RecordNotFoundError);
          assert.equal(err.entityName, 'Batch');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 04: Filter job items by single status and status array', async () => {
  const tempDir = createTempDir('d04');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Filter Test', outputDirectory: 'C:/out' });

      const item1 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/1.jpg', fileName: '1.jpg', originalSize: 10, originalFormat: 'jpeg', status: 'pending' });
      const item2 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/2.jpg', fileName: '2.jpg', originalSize: 20, originalFormat: 'jpeg', status: 'processing' });
      const item3 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/3.jpg', fileName: '3.jpg', originalSize: 30, originalFormat: 'jpeg', status: 'done' });
      const item4 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/4.jpg', fileName: '4.jpg', originalSize: 40, originalFormat: 'jpeg', status: 'failed' });

      // Single status filter
      const doneList = jobRepo.listJobItems(batch.id, { status: 'done' });
      assert.equal(doneList.length, 1);
      assert.equal(doneList[0].id, item3.id);

      // Array status filter
      const activeList = jobRepo.listJobItems(batch.id, { status: ['pending', 'processing'] });
      assert.equal(activeList.length, 2);
      const activeIds = activeList.map((i) => i.id).sort();
      assert.deepEqual(activeIds, [item1.id, item2.id].sort());

      // Non-matching status filter
      const skippedList = jobRepo.listJobItems(batch.id, { status: 'skipped' });
      assert.equal(skippedList.length, 0);

      // Invalid status in filter throws
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { status: 'invalid_status' as any }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 05: Pagination limit and offset with negative and float value rejection', async () => {
  const tempDir = createTempDir('d05');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Pagination Test', outputDirectory: 'C:/out' });

      for (let i = 1; i <= 5; i++) {
        jobRepo.createJobItem({
          batchId: batch.id,
          sourcePath: `C:/in/file0${i}.jpg`,
          fileName: `file0${i}.jpg`,
          originalSize: i * 1000,
          originalFormat: 'jpeg',
        });
      }

      // Page 1: 2 items
      const p1 = jobRepo.listJobItems(batch.id, { limit: 2, offset: 0, orderBy: 'file_name', orderDir: 'ASC' });
      assert.equal(p1.length, 2);
      assert.equal(p1[0].fileName, 'file01.jpg');
      assert.equal(p1[1].fileName, 'file02.jpg');

      // Page 2: 2 items
      const p2 = jobRepo.listJobItems(batch.id, { limit: 2, offset: 2, orderBy: 'file_name', orderDir: 'ASC' });
      assert.equal(p2.length, 2);
      assert.equal(p2[0].fileName, 'file03.jpg');
      assert.equal(p2[1].fileName, 'file04.jpg');

      // Page 3: 1 item
      const p3 = jobRepo.listJobItems(batch.id, { limit: 2, offset: 4, orderBy: 'file_name', orderDir: 'ASC' });
      assert.equal(p3.length, 1);
      assert.equal(p3[0].fileName, 'file05.jpg');

      // Negative, zero, float limit
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { limit: 0 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'limit');
          return true;
        }
      );
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { limit: -2 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'limit');
          return true;
        }
      );
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { limit: 1.5 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'limit');
          return true;
        }
      );

      // Negative or float offset
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { limit: 10, offset: -1 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'offset');
          return true;
        }
      );
      assert.throws(
        () => jobRepo.listJobItems(batch.id, { limit: 10, offset: 2.7 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'offset');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 06: Whitelisted ORDER BY columns and SQL injection resilience', async () => {
  const tempDir = createTempDir('d06');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Order Test', outputDirectory: 'C:/out' });

      jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/c.jpg', fileName: 'c.jpg', originalSize: 300, originalFormat: 'jpeg' });
      jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/a.jpg', fileName: 'a.jpg', originalSize: 100, originalFormat: 'jpeg' });
      jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/b.jpg', fileName: 'b.jpg', originalSize: 200, originalFormat: 'jpeg' });

      // Sort by file_name ASC
      const byNameAsc = jobRepo.listJobItems(batch.id, { orderBy: 'file_name', orderDir: 'ASC' });
      assert.deepEqual(byNameAsc.map((i) => i.fileName), ['a.jpg', 'b.jpg', 'c.jpg']);

      // Sort by file_name DESC
      const byNameDesc = jobRepo.listJobItems(batch.id, { orderBy: 'file_name', orderDir: 'DESC' });
      assert.deepEqual(byNameDesc.map((i) => i.fileName), ['c.jpg', 'b.jpg', 'a.jpg']);

      // Sort by original_size ASC
      const bySizeAsc = jobRepo.listJobItems(batch.id, { orderBy: 'original_size', orderDir: 'ASC' });
      assert.deepEqual(bySizeAsc.map((i) => i.originalSize), [100, 200, 300]);

      // SQL injection in orderBy
      const maliciousOrderBy = 'file_name; DROP TABLE job_items; --' as any;
      const safeOrderByFallback = jobRepo.listJobItems(batch.id, { orderBy: maliciousOrderBy });
      assert.equal(safeOrderByFallback.length, 3);

      // SQL injection in orderDir
      const maliciousOrderDir = 'ASC; DROP TABLE job_items; --' as any;
      const safeDirFallback = jobRepo.listJobItems(batch.id, { orderDir: maliciousOrderDir });
      assert.equal(safeDirFallback.length, 3);

      // Verify table still exists
      const tableCheck = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='job_items'").get();
      assert.ok(tableCheck, 'job_items table must not be dropped by injection');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 07: Update job item status with error message handling and timestamp advancement', async () => {
  const tempDir = createTempDir('d07');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Status Update', outputDirectory: 'C:/out' });

      const item = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/pic.jpg',
        fileName: 'pic.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });
      assert.equal(item.status, 'pending');

      await new Promise((resolve) => setTimeout(resolve, 10));

      // Transition to processing
      const processing = jobRepo.updateJobItemStatus(item.id, { status: 'processing' });
      assert.equal(processing.status, 'processing');
      assert.equal(processing.errorMessage, null);
      assert.ok(processing.updatedAt > item.updatedAt);

      // Transition to failed with errorMessage
      const failed = jobRepo.updateJobItemStatus(item.id, { status: 'failed', errorMessage: 'Sharp pipeline failed' });
      assert.equal(failed.status, 'failed');
      assert.equal(failed.errorMessage, 'Sharp pipeline failed');

      // Retry: transition from failed back to processing clears error message
      const retrying = jobRepo.updateJobItemStatus(item.id, { status: 'processing' });
      assert.equal(retrying.status, 'processing');
      assert.equal(retrying.errorMessage, null);

      // Non-existent item throws RecordNotFoundError
      assert.throws(
        () => jobRepo.updateJobItemStatus('non-existent-id', { status: 'processing' }),
        (err: unknown) => {
          assert.ok(err instanceof RecordNotFoundError);
          assert.equal(err.entityName, 'JobItem');
          return true;
        }
      );

      // Invalid status throws RepositoryValidationError
      assert.throws(
        () => jobRepo.updateJobItemStatus(item.id, { status: 'unknown_status' as any }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 08: Update job item result on optimization success', async () => {
  const tempDir = createTempDir('d08');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Result Test', outputDirectory: 'C:/out' });

      const item = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/pic.jpg',
        fileName: 'pic.jpg',
        originalSize: 500000,
        originalFormat: 'jpeg',
        width: 1920,
        height: 1080,
      });

      // Update optimization result
      const result = jobRepo.updateJobItemResult(item.id, {
        outputPath: 'C:/out/pic.webp',
        outputSize: 150000,
        outputFormat: 'webp',
        outputWidth: 1280,
        outputHeight: 720,
      });

      assert.equal(result.status, 'done');
      assert.equal(result.outputPath, 'C:/out/pic.webp');
      assert.equal(result.outputSize, 150000);
      assert.equal(result.outputFormat, 'webp');
      assert.equal(result.width, 1920); // original preserved
      assert.equal(result.height, 1080); // original preserved
      assert.equal(result.outputWidth, 1280);
      assert.equal(result.outputHeight, 720);
      assert.equal(result.errorMessage, null);
      assert.ok(result.updatedAt >= item.updatedAt);

      // Non-existent item throws RecordNotFoundError
      assert.throws(
        () =>
          jobRepo.updateJobItemResult('missing-id', {
            outputPath: 'C:/out/pic.webp',
            outputSize: 1000,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RecordNotFoundError);
          assert.equal(err.entityName, 'JobItem');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 09: Boolean conversion for hasAlpha and hasGps between SQLite integers and TypeScript boolean', async () => {
  const tempDir = createTempDir('d09');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Boolean Test', outputDirectory: 'C:/out' });

      const itemFalse = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/noalpha.jpg',
        fileName: 'noalpha.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
        hasAlpha: false,
        hasGps: false,
      });

      const itemTrue = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/alpha.png',
        fileName: 'alpha.png',
        originalSize: 2000,
        originalFormat: 'png',
        hasAlpha: true,
        hasGps: true,
      });

      // Verify domain mapping
      assert.equal(itemFalse.hasAlpha, false);
      assert.equal(itemFalse.hasGps, false);
      assert.equal(itemTrue.hasAlpha, true);
      assert.equal(itemTrue.hasGps, true);

      // Verify raw SQLite rows are strictly 0 and 1
      const rowFalse = db.prepare('SELECT has_alpha, has_gps FROM job_items WHERE id = ?').get(itemFalse.id) as {
        has_alpha: number;
        has_gps: number;
      };
      assert.equal(rowFalse.has_alpha, 0);
      assert.equal(rowFalse.has_gps, 0);

      const rowTrue = db.prepare('SELECT has_alpha, has_gps FROM job_items WHERE id = ?').get(itemTrue.id) as {
        has_alpha: number;
        has_gps: number;
      };
      assert.equal(rowTrue.has_alpha, 1);
      assert.equal(rowTrue.has_gps, 1);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 10: Correct handling of NULL values across optional columns', async () => {
  const tempDir = createTempDir('d10');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Null Test', outputDirectory: 'C:/out' });

      const item = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/bare.jpg',
        fileName: 'bare.jpg',
        originalSize: 5000,
        originalFormat: 'jpeg',
      });

      assert.strictEqual(item.outputPath, null);
      assert.strictEqual(item.tempPath, null);
      assert.strictEqual(item.outputSize, null);
      assert.strictEqual(item.outputFormat, null);
      assert.strictEqual(item.width, null);
      assert.strictEqual(item.height, null);
      assert.strictEqual(item.outputWidth, null);
      assert.strictEqual(item.outputHeight, null);
      assert.strictEqual(item.errorMessage, null);

      // Verify directly from raw database row
      const raw = db.prepare('SELECT * FROM job_items WHERE id = ?').get(item.id) as any;
      assert.strictEqual(raw.output_path, null);
      assert.strictEqual(raw.temp_path, null);
      assert.strictEqual(raw.output_size, null);
      assert.strictEqual(raw.output_format, null);
      assert.strictEqual(raw.width, null);
      assert.strictEqual(raw.height, null);
      assert.strictEqual(raw.output_width, null);
      assert.strictEqual(raw.output_height, null);
      assert.strictEqual(raw.error_message, null);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 11: Rejection of negative sizes and float/fractional sizes', async () => {
  const tempDir = createTempDir('d11');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Size Test', outputDirectory: 'C:/out' });

      // Negative originalSize
      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: batch.id,
            sourcePath: 'C:/in/1.jpg',
            fileName: '1.jpg',
            originalSize: -1,
            originalFormat: 'jpeg',
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'originalSize');
          return true;
        }
      );

      // Float originalSize
      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: batch.id,
            sourcePath: 'C:/in/1.jpg',
            fileName: '1.jpg',
            originalSize: 1024.75,
            originalFormat: 'jpeg',
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'originalSize');
          return true;
        }
      );

      const validItem = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/valid.jpg',
        fileName: 'valid.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      // Negative outputSize in updateJobItemResult
      assert.throws(
        () =>
          jobRepo.updateJobItemResult(validItem.id, {
            outputPath: 'C:/out/valid.webp',
            outputSize: -10,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'outputSize');
          return true;
        }
      );

      // Float outputSize in updateJobItemResult
      assert.throws(
        () =>
          jobRepo.updateJobItemResult(validItem.id, {
            outputPath: 'C:/out/valid.webp',
            outputSize: 500.5,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'outputSize');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 12: Rejection of invalid, zero, negative, and float dimensions', async () => {
  const tempDir = createTempDir('d12');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Dimension Test', outputDirectory: 'C:/out' });

      // Zero width
      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: batch.id,
            sourcePath: 'C:/in/1.jpg',
            fileName: '1.jpg',
            originalSize: 1000,
            originalFormat: 'jpeg',
            width: 0,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'width');
          return true;
        }
      );

      // Negative width
      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: batch.id,
            sourcePath: 'C:/in/1.jpg',
            fileName: '1.jpg',
            originalSize: 1000,
            originalFormat: 'jpeg',
            width: -1920,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'width');
          return true;
        }
      );

      // Float height
      assert.throws(
        () =>
          jobRepo.createJobItem({
            batchId: batch.id,
            sourcePath: 'C:/in/1.jpg',
            fileName: '1.jpg',
            originalSize: 1000,
            originalFormat: 'jpeg',
            height: 1080.5,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'height');
          return true;
        }
      );

      const validItem = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/valid.jpg',
        fileName: 'valid.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      // Zero outputWidth
      assert.throws(
        () =>
          jobRepo.updateJobItemResult(validItem.id, {
            outputPath: 'C:/out/valid.webp',
            outputSize: 500,
            outputWidth: 0,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'outputWidth');
          return true;
        }
      );

      // Negative outputHeight
      assert.throws(
        () =>
          jobRepo.updateJobItemResult(validItem.id, {
            outputPath: 'C:/out/valid.webp',
            outputSize: 500,
            outputHeight: -720,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'outputHeight');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 13: Arabic and UTF-8 Unicode support for file names and paths', async () => {
  const tempDir = createTempDir('d13');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({
        name: 'دفعة الصور العائلية',
        outputDirectory: 'D:/الصور_المحسنة',
      });

      const arabicFileName = 'شاطئ_الإسكندرية_٢٠٢٦ 🌅.jpg';
      const arabicSourcePath = 'C:/الصور_الأصلية/شاطئ_الإسكندرية_٢٠٢٦ 🌅.jpg';

      const item = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: arabicSourcePath,
        fileName: arabicFileName,
        originalSize: 4500000,
        originalFormat: 'jpeg',
      });

      assert.equal(item.fileName, arabicFileName);
      assert.equal(item.sourcePath, arabicSourcePath);

      // Update with Arabic output path
      const arabicOutputPath = 'D:/الصور_المحسنة/شاطئ_الإسكندرية_٢٠٢٦_مضغوطة 🌅.webp';
      const updated = jobRepo.updateJobItemResult(item.id, {
        outputPath: arabicOutputPath,
        outputSize: 950000,
        outputFormat: 'webp',
      });

      assert.equal(updated.outputPath, arabicOutputPath);

      const fetched = jobRepo.getJobItemById(item.id);
      assert.equal(fetched?.fileName, arabicFileName);
      assert.equal(fetched?.outputPath, arabicOutputPath);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 14: Deletion of job items and count verification', async () => {
  const tempDir = createTempDir('d14');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);
      const batch = batchRepo.createBatch({ name: 'Count Test', outputDirectory: 'C:/out' });

      assert.equal(jobRepo.countJobItems(batch.id), 0);

      const i1 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/1.jpg', fileName: '1.jpg', originalSize: 100, originalFormat: 'jpeg', status: 'pending' });
      const i2 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/2.jpg', fileName: '2.jpg', originalSize: 200, originalFormat: 'jpeg', status: 'done' });
      const i3 = jobRepo.createJobItem({ batchId: batch.id, sourcePath: 'C:/in/3.jpg', fileName: '3.jpg', originalSize: 300, originalFormat: 'jpeg', status: 'done' });

      assert.equal(jobRepo.countJobItems(batch.id), 3);
      assert.equal(jobRepo.countJobItems(batch.id, 'done'), 2);
      assert.equal(jobRepo.countJobItems(batch.id, 'pending'), 1);
      assert.equal(jobRepo.countJobItems(batch.id, 'failed'), 0);

      // Delete item 1
      const deleted = jobRepo.deleteJobItem(i1.id);
      assert.equal(deleted, true);
      assert.equal(jobRepo.getJobItemById(i1.id), null);
      assert.equal(jobRepo.countJobItems(batch.id), 2);

      // Deleting non-existent ID
      assert.equal(jobRepo.deleteJobItem('non-existent'), false);
      assert.equal(jobRepo.deleteJobItem(''), false);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-D 15: Temporary database isolation and clean teardown in %TEMP%', async () => {
  const tempDir = createTempDir('d15');
  const dbPath = path.join(tempDir, 'isolated_jobs.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const batchRepo = new BatchesRepository(db);
      const jobRepo = new JobItemsRepository(db);

      const batch = batchRepo.createBatch({ name: 'Temp Batch', outputDirectory: 'C:/out' });
      const item = jobRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/isolated.jpg',
        fileName: 'isolated.jpg',
        originalSize: 12345,
        originalFormat: 'jpeg',
      });

      assert.equal(jobRepo.getJobItemById(item.id)?.originalSize, 12345);
    } finally {
      db.close();
    }
    assert.equal(fs.existsSync(dbPath), true);
  } finally {
    cleanTempDir(tempDir);
    assert.equal(fs.existsSync(tempDir), false, 'Temporary directory must be completely removed');
  }
});

// ============================================================================
// Stages: S-06-04-E (BatchTransactionCoordinator Tests)
// ============================================================================

test('S-06-04-E 01: Successful item processing atomically increments completedItems and totalOutputBytes', async () => {
  const tempDir = createTempDir('e01');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E01',
        outputDirectory: 'C:/out',
        totalItems: 2,
        totalOriginalBytes: 20000,
      });

      const item1 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/1.jpg',
        fileName: '1.jpg',
        originalSize: 10000,
        originalFormat: 'jpeg',
      });

      coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/2.jpg',
        fileName: '2.jpg',
        originalSize: 10000,
        originalFormat: 'jpeg',
      });

      const result = coordinator.recordItemSuccess(batch.id, item1.id, {
        outputPath: 'C:/out/1.webp',
        outputSize: 4500,
        outputFormat: 'webp',
        outputWidth: 800,
        outputHeight: 600,
      });

      // Item assertions
      assert.equal(result.item.id, item1.id);
      assert.equal(result.item.status, 'done');
      assert.equal(result.item.outputPath, 'C:/out/1.webp');
      assert.equal(result.item.outputSize, 4500);
      assert.equal(result.item.outputFormat, 'webp');
      assert.equal(result.item.outputWidth, 800);
      assert.equal(result.item.outputHeight, 600);
      assert.equal(result.item.errorMessage, null);

      // Batch assertions
      assert.equal(result.batch.id, batch.id);
      assert.equal(result.batch.completedItems, 1);
      assert.equal(result.batch.failedItems, 0);
      assert.equal(result.batch.skippedItems, 0);
      assert.equal(result.batch.totalOutputBytes, 4500);
      assert.equal(result.batch.status, 'processing'); // 1 of 2 done
      assert.equal(result.batch.completedAt, null);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 02: Duplicate success recording is strictly rejected without modifying counters', async () => {
  const tempDir = createTempDir('e02');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E02',
        outputDirectory: 'C:/out',
        totalItems: 2,
      });

      const item = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/1.jpg',
        fileName: '1.jpg',
        originalSize: 5000,
        originalFormat: 'jpeg',
      });

      // First call succeeds
      coordinator.recordItemSuccess(batch.id, item.id, {
        outputPath: 'C:/out/1.webp',
        outputSize: 2000,
      });

      // Duplicate call throws
      assert.throws(
        () =>
          coordinator.recordItemSuccess(batch.id, item.id, {
            outputPath: 'C:/out/1_dup.webp',
            outputSize: 2000,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );

      // Verify batch in DB remained at 1 completed item and 2000 output bytes
      const currentBatch = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(currentBatch.completedItems, 1);
      assert.equal(currentBatch.totalOutputBytes, 2000);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 03: Item failure recording atomically increments failedItems and sets error message', async () => {
  const tempDir = createTempDir('e03');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E03',
        outputDirectory: 'C:/out',
        totalItems: 2,
      });

      const item1 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/corrupt.jpg',
        fileName: 'corrupt.jpg',
        originalSize: 3000,
        originalFormat: 'jpeg',
      });

      const item2 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/valid.jpg',
        fileName: 'valid.jpg',
        originalSize: 5000,
        originalFormat: 'jpeg',
      });

      // Record failure on item 1
      const res = coordinator.recordItemFailure(batch.id, item1.id, 'Unsupported bit-depth or corrupt JPEG');
      assert.equal(res.item.status, 'failed');
      assert.equal(res.item.errorMessage, 'Unsupported bit-depth or corrupt JPEG');
      assert.equal(res.batch.failedItems, 1);
      assert.equal(res.batch.completedItems, 0);
      assert.equal(res.batch.status, 'processing');

      // Now complete item 2 -> batch finishes with 1 done + 1 failed -> status becomes 'partial'
      const finalRes = coordinator.recordItemSuccess(batch.id, item2.id, {
        outputPath: 'C:/out/valid.webp',
        outputSize: 2500,
      });
      assert.equal(finalRes.batch.completedItems, 1);
      assert.equal(finalRes.batch.failedItems, 1);
      assert.equal(finalRes.batch.status, 'partial');
      assert.ok(typeof finalRes.batch.completedAt === 'number' && finalRes.batch.completedAt > 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 04: Duplicate failure recording is strictly rejected without modifying counters', async () => {
  const tempDir = createTempDir('e04');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E04',
        outputDirectory: 'C:/out',
        totalItems: 1,
      });

      const item = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/err.jpg',
        fileName: 'err.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      coordinator.recordItemFailure(batch.id, item.id, 'I/O Timeout');

      // Duplicate failure call throws
      assert.throws(
        () => coordinator.recordItemFailure(batch.id, item.id, 'Second failure attempt'),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );

      const currentBatch = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(currentBatch.failedItems, 1);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 05: Item skip recording atomically increments skippedItems and records reason', async () => {
  const tempDir = createTempDir('e05');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E05',
        outputDirectory: 'C:/out',
        totalItems: 2,
      });

      const item = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/already_optimal.webp',
        fileName: 'already_optimal.webp',
        originalSize: 1000,
        originalFormat: 'webp',
      });

      const res = coordinator.recordItemSkipped(batch.id, item.id, 'Image is already optimal WebP');
      assert.equal(res.item.status, 'skipped');
      assert.equal(res.item.errorMessage, 'Image is already optimal WebP');
      assert.equal(res.batch.skippedItems, 1);
      assert.equal(res.batch.completedItems, 0);
      assert.equal(res.batch.failedItems, 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 06: Duplicate skip recording is strictly rejected without modifying counters', async () => {
  const tempDir = createTempDir('e06');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E06',
        outputDirectory: 'C:/out',
        totalItems: 1,
      });

      const item = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/skip.png',
        fileName: 'skip.png',
        originalSize: 1000,
        originalFormat: 'png',
      });

      coordinator.recordItemSkipped(batch.id, item.id, 'User skipped');

      assert.throws(
        () => coordinator.recordItemSkipped(batch.id, item.id, 'Second skip attempt'),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );

      const currentBatch = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(currentBatch.skippedItems, 1);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 07: Atomic rollback when transaction fails mid-execution', async () => {
  const tempDir = createTempDir('e07');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E07',
        outputDirectory: 'C:/out',
        totalItems: 1,
      });

      const item = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/rollback.jpg',
        fileName: 'rollback.jpg',
        originalSize: 5000,
        originalFormat: 'jpeg',
      });

      // Verify atomic rollback when an exception occurs inside transaction block
      assert.throws(() => {
        coordinator.runInTransaction(() => {
          // 1. First statement executes in SQLite
          db.prepare("UPDATE job_items SET status = 'done', output_size = 1234 WHERE id = ?").run(item.id);
          // 2. Exception thrown before transaction commits
          throw new Error('Simulated crash during multi-table update');
        });
      });

      // Assert item state was completely rolled back in database
      const itemAfterRollback = coordinator.jobItemsRepo.getJobItemById(item.id)!;
      assert.equal(itemAfterRollback.status, 'pending');
      assert.equal(itemAfterRollback.outputSize, null);

      // Assert batch was untouched
      const batchAfterRollback = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(batchAfterRollback.completedItems, 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 08: Enforce totalItems ceiling (prevent completed + failed + skipped > totalItems)', async () => {
  const tempDir = createTempDir('e08');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E08',
        outputDirectory: 'C:/out',
        totalItems: 1,
      });

      const item1 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/1.jpg',
        fileName: '1.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      const item2 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/2.jpg',
        fileName: '2.jpg',
        originalSize: 1000,
        originalFormat: 'jpeg',
      });

      // Complete item 1 -> batch completedItems hits totalItems (1/1)
      coordinator.recordItemSuccess(batch.id, item1.id, {
        outputPath: 'C:/out/1.webp',
        outputSize: 500,
      });

      // Attempting to complete item 2 would exceed totalItems (2 > 1) -> must throw
      assert.throws(
        () =>
          coordinator.recordItemSuccess(batch.id, item2.id, {
            outputPath: 'C:/out/2.webp',
            outputSize: 500,
          }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'completedItems');
          return true;
        }
      );

      // Attempting to fail item 2 would also exceed totalItems -> must throw
      assert.throws(
        () => coordinator.recordItemFailure(batch.id, item2.id, 'Some error'),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'failedItems');
          return true;
        }
      );

      // Attempting to skip item 2 would also exceed totalItems -> must throw
      assert.throws(
        () => coordinator.recordItemSkipped(batch.id, item2.id, 'Some reason'),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'skippedItems');
          return true;
        }
      );

      // Database state remains strictly at 1/1
      const currentBatch = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(currentBatch.completedItems, 1);
      assert.equal(currentBatch.failedItems, 0);
      assert.equal(currentBatch.skippedItems, 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 09: Sequential conflict prevention on identical items and worker race isolation', async () => {
  const tempDir = createTempDir('e09');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E09',
        outputDirectory: 'C:/out',
        totalItems: 2,
      });

      const item1 = coordinator.jobItemsRepo.createJobItem({
        batchId: batch.id,
        sourcePath: 'C:/in/race.jpg',
        fileName: 'race.jpg',
        originalSize: 4000,
        originalFormat: 'jpeg',
      });

      // Simulate worker 1 starting item
      const started = coordinator.startItem(batch.id, item1.id);
      assert.equal(started.item.status, 'processing');
      assert.equal(started.batch.status, 'processing');

      // Worker 1 completes item
      coordinator.recordItemSuccess(batch.id, item1.id, {
        outputPath: 'C:/out/race.webp',
        outputSize: 1800,
      });

      // Worker 2 attempts to fail or complete the same item -> rejected
      assert.throws(
        () => coordinator.recordItemFailure(batch.id, item1.id, 'Late failure message'),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'status');
          return true;
        }
      );

      // Verify item remains done and counter is exactly 1
      const itemFinal = coordinator.jobItemsRepo.getJobItemById(item1.id)!;
      assert.equal(itemFinal.status, 'done');
      const batchFinal = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(batchFinal.completedItems, 1);
      assert.equal(batchFinal.failedItems, 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 10: Integrity and precise summation of totalOutputBytes across multiple items', async () => {
  const tempDir = createTempDir('e10');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({
        name: 'Batch E10',
        outputDirectory: 'C:/out',
        totalItems: 3,
        totalOriginalBytes: 150000,
      });

      const i1 = coordinator.jobItemsRepo.createJobItem({ batchId: batch.id, sourcePath: '1.jpg', fileName: '1.jpg', originalSize: 50000, originalFormat: 'jpeg' });
      const i2 = coordinator.jobItemsRepo.createJobItem({ batchId: batch.id, sourcePath: '2.jpg', fileName: '2.jpg', originalSize: 50000, originalFormat: 'jpeg' });
      const i3 = coordinator.jobItemsRepo.createJobItem({ batchId: batch.id, sourcePath: '3.jpg', fileName: '3.jpg', originalSize: 50000, originalFormat: 'jpeg' });

      coordinator.recordItemSuccess(batch.id, i1.id, { outputPath: '1.webp', outputSize: 12345 });
      coordinator.recordItemSuccess(batch.id, i2.id, { outputPath: '2.webp', outputSize: 67890 });
      coordinator.recordItemSkipped(batch.id, i3.id, 'Format already smallest');

      const finalBatch = coordinator.batchesRepo.getBatchById(batch.id)!;
      assert.equal(finalBatch.totalOutputBytes, 80235); // 12345 + 67890
      assert.equal(finalBatch.completedItems, 2);
      assert.equal(finalBatch.skippedItems, 1);
      assert.equal(finalBatch.status, 'completed');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 11: Batch status consistency after completion (completed, partial, failed)', async () => {
  const tempDir = createTempDir('e11');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);

      // Case A: 100% success -> 'completed'
      const bA = coordinator.batchesRepo.createBatch({ name: 'Batch A', outputDirectory: 'C:/out', totalItems: 2 });
      const a1 = coordinator.jobItemsRepo.createJobItem({ batchId: bA.id, sourcePath: 'a1.jpg', fileName: 'a1.jpg', originalSize: 100, originalFormat: 'jpeg' });
      const a2 = coordinator.jobItemsRepo.createJobItem({ batchId: bA.id, sourcePath: 'a2.jpg', fileName: 'a2.jpg', originalSize: 100, originalFormat: 'jpeg' });
      coordinator.recordItemSuccess(bA.id, a1.id, { outputPath: 'a1.webp', outputSize: 50 });
      const resA = coordinator.recordItemSuccess(bA.id, a2.id, { outputPath: 'a2.webp', outputSize: 50 });
      assert.equal(resA.batch.status, 'completed');
      assert.ok(typeof resA.batch.completedAt === 'number' && resA.batch.completedAt > 0);

      // Case B: 100% failure -> 'failed'
      const bB = coordinator.batchesRepo.createBatch({ name: 'Batch B', outputDirectory: 'C:/out', totalItems: 1 });
      const bItem = coordinator.jobItemsRepo.createJobItem({ batchId: bB.id, sourcePath: 'b1.jpg', fileName: 'b1.jpg', originalSize: 100, originalFormat: 'jpeg' });
      const resB = coordinator.recordItemFailure(bB.id, bItem.id, 'Format unsupported');
      assert.equal(resB.batch.status, 'failed');
      assert.ok(typeof resB.batch.completedAt === 'number' && resB.batch.completedAt > 0);

      // Case C: 1 success, 1 failure -> 'partial'
      const bC = coordinator.batchesRepo.createBatch({ name: 'Batch C', outputDirectory: 'C:/out', totalItems: 2 });
      const c1 = coordinator.jobItemsRepo.createJobItem({ batchId: bC.id, sourcePath: 'c1.jpg', fileName: 'c1.jpg', originalSize: 100, originalFormat: 'jpeg' });
      const c2 = coordinator.jobItemsRepo.createJobItem({ batchId: bC.id, sourcePath: 'c2.jpg', fileName: 'c2.jpg', originalSize: 100, originalFormat: 'jpeg' });
      coordinator.recordItemSuccess(bC.id, c1.id, { outputPath: 'c1.webp', outputSize: 50 });
      const resC = coordinator.recordItemFailure(bC.id, c2.id, 'Write failure');
      assert.equal(resC.batch.status, 'partial');
      assert.ok(typeof resC.batch.completedAt === 'number' && resC.batch.completedAt > 0);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 12: Rejection of non-existent batchId or itemId', async () => {
  const tempDir = createTempDir('e12');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({ name: 'Valid Batch', outputDirectory: 'C:/out', totalItems: 1 });
      const item = coordinator.jobItemsRepo.createJobItem({ batchId: batch.id, sourcePath: '1.jpg', fileName: '1.jpg', originalSize: 100, originalFormat: 'jpeg' });

      // Non-existent batchId
      assert.throws(
        () => coordinator.recordItemSuccess('00000000-0000-0000-0000-000000000000', item.id, { outputPath: 'out.webp', outputSize: 50 }),
        (err: unknown) => {
          assert.ok(err instanceof RecordNotFoundError);
          assert.equal(err.entityName, 'Batch');
          return true;
        }
      );

      // Non-existent itemId
      assert.throws(
        () => coordinator.recordItemSuccess(batch.id, '00000000-0000-0000-0000-000000000000', { outputPath: 'out.webp', outputSize: 50 }),
        (err: unknown) => {
          assert.ok(err instanceof RecordNotFoundError);
          assert.equal(err.entityName, 'JobItem');
          return true;
        }
      );

      // Empty string IDs
      assert.throws(
        () => coordinator.recordItemSuccess('', item.id, { outputPath: 'out.webp', outputSize: 50 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'id');
          return true;
        }
      );
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 13: Prevent cross-batch contamination (item belonging to another batch)', async () => {
  const tempDir = createTempDir('e13');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);

      const batchA = coordinator.batchesRepo.createBatch({ name: 'Batch A', outputDirectory: 'C:/outA', totalItems: 1 });
      coordinator.jobItemsRepo.createJobItem({ batchId: batchA.id, sourcePath: 'a.jpg', fileName: 'a.jpg', originalSize: 100, originalFormat: 'jpeg' });

      const batchB = coordinator.batchesRepo.createBatch({ name: 'Batch B', outputDirectory: 'C:/outB', totalItems: 1 });
      const itemB = coordinator.jobItemsRepo.createJobItem({ batchId: batchB.id, sourcePath: 'b.jpg', fileName: 'b.jpg', originalSize: 100, originalFormat: 'jpeg' });

      // Attempt to update item B with batch A -> cross-batch violation
      assert.throws(
        () => coordinator.recordItemSuccess(batchA.id, itemB.id, { outputPath: 'C:/out/b.webp', outputSize: 50 }),
        (err: unknown) => {
          assert.ok(err instanceof RepositoryValidationError);
          assert.equal(err.fieldName, 'batchId');
          return true;
        }
      );

      // Verify neither batch nor item were corrupted
      assert.equal(coordinator.batchesRepo.getBatchById(batchA.id)?.completedItems, 0);
      assert.equal(coordinator.batchesRepo.getBatchById(batchB.id)?.completedItems, 0);
      assert.equal(coordinator.jobItemsRepo.getJobItemById(itemB.id)?.status, 'pending');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-04-E 14: Temporary database isolation and clean teardown in %TEMP%', async () => {
  const tempDir = createTempDir('e14');
  const dbPath = path.join(tempDir, 'isolated_coordinator.db');

  try {
    const db = await createMigratedDb(dbPath);
    try {
      const coordinator = new BatchTransactionCoordinator(db);
      const batch = coordinator.batchesRepo.createBatch({ name: 'Isolated Coordinator Batch', outputDirectory: 'C:/out', totalItems: 1 });
      const item = coordinator.jobItemsRepo.createJobItem({ batchId: batch.id, sourcePath: 'in.jpg', fileName: 'in.jpg', originalSize: 100, originalFormat: 'jpeg' });

      const res = coordinator.recordItemSuccess(batch.id, item.id, { outputPath: 'out.webp', outputSize: 40 });
      assert.equal(res.batch.status, 'completed');
    } finally {
      db.close();
    }
    assert.equal(fs.existsSync(dbPath), true);
  } finally {
    cleanTempDir(tempDir);
    assert.equal(fs.existsSync(tempDir), false, 'Temporary directory must be completely removed');
  }
});
