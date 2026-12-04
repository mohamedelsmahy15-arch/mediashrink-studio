import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import Database from 'better-sqlite3';
import {
  checkDatabaseIntegrity,
  closeDatabase,
  DatabaseConflictError,
  initDatabase,
  openDatabase,
  PRODUCTION_DB_CONFIG,
} from '../electron/database/db.js';
import {
  discoverMigrations,
  getAppliedMigrations,
  getCurrentSchemaVersion,
  MigrationBackupError,
  MigrationChecksumMismatchError,
  MigrationError,
  MigrationForeignKeyViolationError,
  MigrationSequenceGapError,
  MissingAppliedMigrationFileError,
  resolveDefaultMigrationsDir,
  runMigrations,
  UnsupportedSchemaVersionError,
} from '../electron/database/migrationRunner.js';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `mediashrink-s06-test-${prefix}-`));
}

function cleanTempDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best effort on Windows if momentary file handle locks occur
  }
}

test('S-06-03 DB Core 01: Open database, WAL mode, foreign keys, synchronous NORMAL, and busy timeout', () => {
  const tempDir = createTempDir('core01');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = openDatabase({ dbPath });
    try {
      assert.equal(fs.existsSync(dbPath), true, 'Database file must be created on disk');

      const journal = String(db.pragma('journal_mode', { simple: true })).toLowerCase();
      assert.equal(journal, 'wal', 'Journal mode must be WAL');

      const foreignKeys = db.pragma('foreign_keys', { simple: true });
      assert.equal(foreignKeys, 1, 'Foreign keys must be enabled (1)');

      const synchronous = db.pragma('synchronous', { simple: true });
      assert.equal(synchronous, 1, 'Synchronous must be NORMAL (1)');

      const busyTimeout = db.pragma('busy_timeout', { simple: true });
      assert.equal(busyTimeout, PRODUCTION_DB_CONFIG.busyTimeoutMs, 'Busy timeout must match config (5000ms)');

      const integrity = checkDatabaseIntegrity(db);
      assert.equal(integrity.ok, true, 'Fresh database integrity check must return ok');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 02: Migration discovery finds 001 and 002 strictly ordered without sequence gaps', () => {
  const migrationsDir = resolveDefaultMigrationsDir();
  assert.equal(fs.existsSync(migrationsDir), true, 'Migrations directory must exist');

  const discovered = discoverMigrations(migrationsDir);
  assert.equal(discovered.length, 2, 'Must discover exactly 2 migration files (001 and 002)');

  assert.equal(discovered[0].version, 1);
  assert.equal(discovered[0].name, 'initial_schema');
  assert.ok(discovered[0].checksum, 'Migration 001 must have sha256 checksum');

  assert.equal(discovered[1].version, 2);
  assert.equal(discovered[1].name, 'align_schema');
  assert.ok(discovered[1].checksum, 'Migration 002 must have sha256 checksum');
});

test('S-06-03 DB Core 03: Sequential migration execution 001 then 002 sets user_version = 2 and generates exact S-06-01 schema', async () => {
  const tempDir = createTempDir('core03');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      assert.equal(getCurrentSchemaVersion(db), 0);

      const result = await runMigrations(db, { migrationsDir });
      assert.equal(result.success, true);
      assert.equal(result.appliedCount, 2, 'Must apply both 001 and 002');
      assert.equal(result.startingVersion, 0);
      assert.equal(result.finalVersion, 2);
      assert.equal(getCurrentSchemaVersion(db), 2);

      // Verify _migrations records
      const applied = getAppliedMigrations(db);
      assert.equal(applied.length, 2);
      assert.equal(applied[0].version, 1);
      assert.equal(applied[1].version, 2);

      // 1. Verify settings table (14 columns, Integer timestamps)
      const settingsCols = db.pragma('table_info(settings)') as { name: string; type: string }[];
      const settingsColNames = settingsCols.map((c) => c.name);
      const expectedSettingsCols = [
        'id',
        'language',
        'output_directory',
        'naming_suffix',
        'default_quality',
        'preserve_color_profile',
        'strip_gps_metadata',
        'max_file_size_bytes',
        'max_dimension_pixels',
        'max_zip_depth',
        'workers_count',
        'telemetry_opt_in',
        'created_at',
        'updated_at',
      ];
      assert.equal(settingsColNames.length, expectedSettingsCols.length);
      for (const col of expectedSettingsCols) {
        assert.ok(settingsColNames.includes(col), `settings must have column ${col}`);
      }
      const settingsCreatedAt = settingsCols.find((c) => c.name === 'created_at');
      assert.equal(settingsCreatedAt?.type.toUpperCase(), 'INTEGER', 'created_at must be INTEGER (Unix ms)');

      // 2. Verify batches table (16 columns)
      const batchesCols = db.pragma('table_info(batches)') as { name: string; type: string }[];
      const batchesColNames = batchesCols.map((c) => c.name);
      const expectedBatchesCols = [
        'id',
        'name',
        'status',
        'source_type',
        'output_directory',
        'mode',
        'target_format',
        'total_items',
        'completed_items',
        'failed_items',
        'skipped_items',
        'total_original_bytes',
        'total_output_bytes',
        'created_at',
        'updated_at',
        'completed_at',
      ];
      assert.equal(batchesColNames.length, expectedBatchesCols.length);
      for (const col of expectedBatchesCols) {
        assert.ok(batchesColNames.includes(col), `batches must have column ${col}`);
      }

      // 3. Verify job_items table (20 columns)
      const jobCols = db.pragma('table_info(job_items)') as { name: string; type: string }[];
      const jobColNames = jobCols.map((c) => c.name);
      const expectedJobCols = [
        'id',
        'batch_id',
        'source_path',
        'output_path',
        'temp_path',
        'file_name',
        'original_size',
        'output_size',
        'original_format',
        'output_format',
        'width',
        'height',
        'output_width',
        'output_height',
        'has_alpha',
        'has_gps',
        'status',
        'error_message',
        'created_at',
        'updated_at',
      ];
      assert.equal(jobColNames.length, expectedJobCols.length);
      for (const col of expectedJobCols) {
        assert.ok(jobColNames.includes(col), `job_items must have column ${col}`);
      }

      // 4. Verify all 5 Indexes
      const indexList = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
        .all() as { name: string }[];
      const indexNames = indexList.map((i) => i.name);
      assert.ok(indexNames.includes('idx_batches_status'));
      assert.ok(indexNames.includes('idx_batches_created_at'));
      assert.ok(indexNames.includes('idx_job_items_batch_id'));
      assert.ok(indexNames.includes('idx_job_items_status'));
      assert.ok(indexNames.includes('idx_job_items_batch_status'));

      // Verify ZERO BLOB columns
      for (const table of ['settings', 'batches', 'job_items']) {
        const cols = db.pragma(`table_info(${table})`) as { name: string; type: string }[];
        for (const col of cols) {
          assert.notEqual(col.type.toUpperCase(), 'BLOB', `Table ${table} must not have BLOB columns`);
        }
      }
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 04: Data preservation during schema upgrade from 001 to 002', async () => {
  const tempDir = createTempDir('core04');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run migration 001 only
      await runMigrations(db, { migrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Populate v1 data
      db.prepare(
        `UPDATE settings SET language = 'en', default_quality = 95 WHERE id = 1`
      ).run();

      db.prepare(
        `INSERT INTO batches (id, status, source_type, output_directory, total_items, completed_items)
         VALUES ('batch-legacy-1', 'completed', 'images', 'C:/output/dir', 1, 1)`
      ).run();

      db.prepare(
        `INSERT INTO job_items (id, batch_id, input_path, original_size_bytes, output_size_bytes, status)
         VALUES ('item-legacy-1', 'batch-legacy-1', 'C:/images/sunset.jpg', 123456, 65432, 'completed')`
      ).run();

      // Step 2: Run migration 002
      const resultV2 = await runMigrations(db, { migrationsDir, targetVersion: 2 });
      assert.equal(resultV2.appliedCount, 1);
      assert.equal(resultV2.finalVersion, 2);

      // Step 3: Verify preserved data
      const settings = db.prepare('SELECT * FROM settings WHERE id = 1').get() as {
        language: string;
        default_quality: number;
        naming_suffix: string;
        created_at: number;
      };
      assert.equal(settings.language, 'en', 'User language must be preserved');
      assert.equal(settings.default_quality, 95, 'User quality must be preserved');
      assert.equal(settings.naming_suffix, '_optimized', 'Default suffix populated');
      assert.equal(typeof settings.created_at, 'number', 'created_at converted to integer timestamp');

      const batch = db.prepare("SELECT * FROM batches WHERE id = 'batch-legacy-1'").get() as {
        name: string;
        source_type: string;
        status: string;
        completed_at: number | null;
      };
      assert.equal(batch.name, 'Batch batch-legacy-1');
      assert.equal(batch.source_type, 'files', "source_type 'images' mapped to 'files'");
      assert.equal(batch.status, 'completed');
      assert.ok(batch.completed_at, 'completed_at populated for completed batch');

      const item = db.prepare("SELECT * FROM job_items WHERE id = 'item-legacy-1'").get() as {
        source_path: string;
        original_size: number;
        output_size: number;
        status: string;
      };
      assert.equal(item.source_path, 'C:/images/sunset.jpg', 'source_path mapped from input_path');
      assert.equal(item.original_size, 123456, 'original_size mapped from original_size_bytes');
      assert.equal(item.output_size, 65432, 'output_size mapped from output_size_bytes');
      assert.equal(item.status, 'done', "status 'completed' mapped to 'done'");
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 05: Re-running migrations is idempotent and returns appliedCount = 0', async () => {
  const tempDir = createTempDir('core05');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      const first = await runMigrations(db, { migrationsDir });
      assert.equal(first.appliedCount, 2);

      const second = await runMigrations(db, { migrationsDir });
      assert.equal(second.appliedCount, 0, 'No migrations should re-run on up-to-date database');
      assert.equal(second.startingVersion, 2);
      assert.equal(second.finalVersion, 2);
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 06: Foreign key cascades and constraints strictly enforced on S-06-01 schema', async () => {
  const tempDir = createTempDir('core06');
  const dbPath = path.join(tempDir, 'test.db');

  try {
    const db = openDatabase({ dbPath });
    try {
      await runMigrations(db);

      // Reject job_item with nonexistent batch_id
      assert.throws(
        () => {
          db.prepare(
            `INSERT INTO job_items (id, batch_id, source_path, file_name, original_size, original_format, created_at, updated_at)
             VALUES ('j-orphan', 'no-batch', 'C:/fake.png', 'fake.png', 100, 'png', 1000, 1000)`
          ).run();
        },
        /FOREIGN KEY constraint failed/
      );

      // Insert valid batch and related job_items
      db.prepare(
        `INSERT INTO batches (id, name, status, source_type, output_directory, created_at, updated_at)
         VALUES ('b-cascade', 'Test Batch', 'processing', 'files', 'C:/out', 1000, 1000)`
      ).run();

      db.prepare(
        `INSERT INTO job_items (id, batch_id, source_path, file_name, original_size, original_format, created_at, updated_at)
         VALUES ('j-1', 'b-cascade', 'C:/img1.jpg', 'img1.jpg', 200, 'jpeg', 1000, 1000),
                ('j-2', 'b-cascade', 'C:/img2.jpg', 'img2.jpg', 300, 'jpeg', 1000, 1000)`
      ).run();

      // Delete batch and verify ON DELETE CASCADE
      db.prepare("DELETE FROM batches WHERE id = 'b-cascade'").run();
      const count = db.prepare("SELECT count(*) as c FROM job_items WHERE batch_id = 'b-cascade'").get() as { c: number };
      assert.equal(count.c, 0, 'Child job_items must be deleted when parent batch is deleted');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 07: Atomic rollback when migration SQL contains syntax or runtime error', async () => {
  const tempDir = createTempDir('core07');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  fs.writeFileSync(
    path.join(customMigrationsDir, '001_good.sql'),
    'CREATE TABLE first_table (id INTEGER PRIMARY KEY, title TEXT);'
  );
  fs.writeFileSync(
    path.join(customMigrationsDir, '002_faulty.sql'),
    'CREATE TABLE second_table (id INTEGER PRIMARY KEY); INVALID_SQL_SYNTAX_ERROR;'
  );

  try {
    const db = openDatabase({ dbPath });
    try {
      await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);
      db.prepare("INSERT INTO first_table (id, title) VALUES (1, 'initial')").run();

      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationError);
          assert.equal(err.failedVersion, 2);
          return true;
        }
      );

      // Verify atomic rollback: version remains 1, second_table not created, initial data preserved
      assert.equal(getCurrentSchemaVersion(db), 1);
      const checkTable = db.prepare("SELECT count(*) as c FROM sqlite_master WHERE name = 'second_table'").get() as {
        c: number;
      };
      assert.equal(checkTable.c, 0);
      const preserved = db.prepare('SELECT title FROM first_table WHERE id = 1').get() as { title: string };
      assert.equal(preserved.title, 'initial');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 08: Atomic rollback when post-migration integrity_check fails inside transaction', async () => {
  const tempDir = createTempDir('core08');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  fs.writeFileSync(
    path.join(customMigrationsDir, '001_base.sql'),
    'CREATE TABLE audit_log (id INTEGER PRIMARY KEY, note TEXT);'
  );

  try {
    const db = openDatabase({ dbPath });
    try {
      await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Add migration 002
      fs.writeFileSync(
        path.join(customMigrationsDir, '002_corrupting.sql'),
        'CREATE TABLE temp_sample (id INTEGER PRIMARY KEY);'
      );

      // Temporarily mock checkDatabaseIntegrity to simulate failure inside transaction
      let integrityCallCount = 0;
      const originalPragma = db.pragma.bind(db);
      // @ts-expect-error Mocking pragma for integrity failure simulation inside transaction
      db.pragma = (command: string, options?: unknown) => {
        if (typeof command === 'string' && command.includes('integrity_check')) {
          integrityCallCount++;
          // First call is pre-migration check; subsequent call is inside transaction
          if (integrityCallCount > 1) {
            return 'corrupted index structure detected';
          }
          return 'ok';
        }
        return originalPragma(command, options as never);
      };

      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationError);
          assert.match(err.message, /integrity check failed inside transaction/i);
          return true;
        }
      );

      // Restore pragma
      db.pragma = originalPragma;

      // Verify transaction rolled back completely: user_version remains 1, temp_sample was rolled back
      assert.equal(getCurrentSchemaVersion(db), 1);
      const checkTemp = db.prepare("SELECT count(*) as c FROM sqlite_master WHERE name = 'temp_sample'").get() as {
        c: number;
      };
      assert.equal(checkTemp.c, 0, 'temp_sample must not exist due to rollback');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 09: Pre-migration backup failure halts migration immediately to prevent data loss', async () => {
  const tempDir = createTempDir('core09');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  fs.writeFileSync(
    path.join(customMigrationsDir, '001_v1.sql'),
    'CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT);'
  );
  fs.writeFileSync(
    path.join(customMigrationsDir, '002_v2.sql'),
    'CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER);'
  );

  try {
    const db = openDatabase({ dbPath });
    try {
      // Run v1
      await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Attempt v2 with an invalid/unwritable backup directory (illegal path on Windows)
      const invalidBackupDir = path.join(tempDir, 'invalid:\0dir*?<>');

      await assert.rejects(
        async () => {
          await runMigrations(db, {
            migrationsDir: customMigrationsDir,
            backupDir: invalidBackupDir,
          });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationBackupError, 'Must throw MigrationBackupError');
          assert.equal(err.startingVersion, 1);
          assert.equal(err.targetVersion, 2);
          return true;
        }
      );

      // Verify database was untouched: orders table must NOT exist, user_version remains 1
      assert.equal(getCurrentSchemaVersion(db), 1);
      const ordersTable = db.prepare("SELECT count(*) as c FROM sqlite_master WHERE name = 'orders'").get() as {
        c: number;
      };
      assert.equal(ordersTable.c, 0, 'Migration must be halted when backup fails');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 10: Automatic pre-migration backup creates valid SQLite snapshot on existing database', async () => {
  const tempDir = createTempDir('core10');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  const backupDir = path.join(tempDir, 'backups');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  fs.writeFileSync(
    path.join(customMigrationsDir, '001_v1.sql'),
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO notes VALUES (1, 'saved note');"
  );
  fs.writeFileSync(
    path.join(customMigrationsDir, '002_v2.sql'),
    'CREATE TABLE tags (id INTEGER PRIMARY KEY, label TEXT);'
  );

  try {
    const db = openDatabase({ dbPath });
    try {
      await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      const resultV2 = await runMigrations(db, { migrationsDir: customMigrationsDir, backupDir });
      assert.equal(resultV2.appliedCount, 1);
      assert.ok(resultV2.backupPath);
      assert.equal(fs.existsSync(resultV2.backupPath), true);

      // Verify backup is a valid SQLite database with notes table
      const backupDb = new Database(resultV2.backupPath, { readonly: true });
      try {
        const note = backupDb.prepare('SELECT text FROM notes WHERE id = 1').get() as { text: string };
        assert.equal(note.text, 'saved note');
      } finally {
        backupDb.close();
      }
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 11: Rejection of unsupported future schema versions', async () => {
  const tempDir = createTempDir('core11');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      db.pragma('user_version = 999');

      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof UnsupportedSchemaVersionError);
          assert.equal(err.currentVersion, 999);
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



test('S-06-03 DB Core 12: MigrationSequenceGapError detects missing intermediate migration versions (e.g. 1 and 3 without 2)', () => {
  const tempDir = createTempDir('core12');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  fs.writeFileSync(path.join(customMigrationsDir, '001_initial.sql'), 'CREATE TABLE a (id INT);');
  fs.writeFileSync(path.join(customMigrationsDir, '003_future.sql'), 'CREATE TABLE b (id INT);');

  assert.throws(
    () => {
      discoverMigrations(customMigrationsDir);
    },
    (err: unknown) => {
      assert.ok(err instanceof MigrationSequenceGapError);
      assert.equal(err.expectedVersion, 2);
      assert.equal(err.foundVersion, 3);
      return true;
    }
  );

  cleanTempDir(tempDir);
});

test('S-06-03 DB Core 13: MigrationChecksumMismatchError detects altered or tampered migration files', async () => {
  const tempDir = createTempDir('core13');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  const m1File = path.join(customMigrationsDir, '001_step.sql');
  fs.writeFileSync(m1File, 'CREATE TABLE original_tbl (id INT);');

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run original migration
      await runMigrations(db, { migrationsDir: customMigrationsDir });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Step 2: Tamper with 001_step.sql on disk
      fs.writeFileSync(m1File, 'CREATE TABLE original_tbl (id INT, tampered_col TEXT);');

      // Step 3: Run migration runner again — must detect checksum mismatch
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationChecksumMismatchError);
          assert.equal(err.version, 1);
          assert.equal(err.migrationName, 'step');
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



test('S-06-03 DB Core 14: MissingAppliedMigrationFileError detects missing applied migration file on disk', async () => {
  const tempDir = createTempDir('core14');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  const m1File = path.join(customMigrationsDir, '001_first.sql');
  fs.writeFileSync(m1File, 'CREATE TABLE first_tbl (id INT);');

  try {
    const db = openDatabase({ dbPath });
    try {
      await runMigrations(db, { migrationsDir: customMigrationsDir });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Delete the migration file from disk
      fs.unlinkSync(m1File);

      // Attempt to run migrations
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MissingAppliedMigrationFileError);
          assert.equal(err.version, 1);
          assert.equal(err.migrationName, 'first');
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



test('S-06-03 DB Core 15: DatabaseConflictError thrown when initDatabase called with different options while active connection open', () => {
  const tempDir = createTempDir('core15');
  const dbPathA = path.join(tempDir, 'dbA.db');
  const dbPathB = path.join(tempDir, 'dbB.db');

  try {
    closeDatabase(); // Ensure clean state

    // Initialize with dbPathA
    const instanceA = initDatabase({ dbPath: dbPathA });
    assert.ok(instanceA.open);

    // Call initDatabase with same options -> returns same instance
    const instanceA2 = initDatabase({ dbPath: dbPathA });
    assert.equal(instanceA, instanceA2);

    // Call initDatabase with conflicting dbPath -> throws DatabaseConflictError
    assert.throws(
      () => {
        initDatabase({ dbPath: dbPathB });
      },
      (err: unknown) => {
        assert.ok(err instanceof DatabaseConflictError);
        assert.match(err.message, /Cannot reinitialize database with different options/);
        return true;
      }
    );

    // Close and re-open with dbPathB -> succeeds
    closeDatabase();
    const instanceB = initDatabase({ dbPath: dbPathB });
    assert.ok(instanceB.open);
    assert.notEqual(instanceA, instanceB);

    closeDatabase();
  } finally {
    closeDatabase();
    cleanTempDir(tempDir);
  }
});

test('S-06-03 DB Core 16: Database integrity verification and corrupted database rejection', () => {
  const tempDir = createTempDir('core16');
  const dbPath = path.join(tempDir, 'corrupted.db');

  try {
    fs.writeFileSync(dbPath, Buffer.from('NOT A SQLITE FILE HEADER 1234567890 CORRUPTED BYTES'));

    assert.throws(
      () => {
        const db = openDatabase({ dbPath });
        try {
          checkDatabaseIntegrity(db);
        } finally {
          db.close();
        }
      },
      /file is not a database|corrupt/i
    );
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 DB Core 17: Compiled CJS dist-electron artifacts exist and loadable via CommonJS require', () => {
  const req = createRequire(import.meta.url);
  const compiledDbPath = path.join(process.cwd(), 'dist-electron/electron/database/db.js');
  const compiledRunnerPath = path.join(process.cwd(), 'dist-electron/electron/database/migrationRunner.js');

  assert.equal(fs.existsSync(compiledDbPath), true, 'dist-electron/electron/database/db.js must exist');
  assert.equal(fs.existsSync(compiledRunnerPath), true, 'dist-electron/electron/database/migrationRunner.js must exist');

  const compiledDb = req(compiledDbPath) as {
    openDatabase?: unknown;
    initDatabase?: unknown;
    closeDatabase?: unknown;
    DatabaseConflictError?: unknown;
  };
  assert.equal(typeof compiledDb.openDatabase, 'function');
  assert.equal(typeof compiledDb.initDatabase, 'function');
  assert.equal(typeof compiledDb.closeDatabase, 'function');
  assert.equal(typeof compiledDb.DatabaseConflictError, 'function');

  const compiledRunner = req(compiledRunnerPath) as {
    runMigrations?: unknown;
    discoverMigrations?: unknown;
    MigrationBackupError?: unknown;
    MigrationSequenceGapError?: unknown;
    MigrationChecksumMismatchError?: unknown;
  };
  assert.equal(typeof compiledRunner.runMigrations, 'function');
  assert.equal(typeof compiledRunner.discoverMigrations, 'function');
  assert.equal(typeof compiledRunner.MigrationBackupError, 'function');
  assert.equal(typeof compiledRunner.MigrationSequenceGapError, 'function');
  assert.equal(typeof compiledRunner.MigrationChecksumMismatchError, 'function');
});

test('S-06-03 V-07: Preservation of default_quality = 80 without forced upgrade to 82', async () => {
  const tempDir = createTempDir('v07');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run migration 001 only (where default is 80)
      await runMigrations(db, { migrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Verify initial default_quality in v1 is 80
      const v1Settings = db.prepare('SELECT default_quality FROM settings WHERE id = 1').get() as {
        default_quality: number;
      };
      assert.equal(v1Settings.default_quality, 80, 'Initial default_quality in v1 must be 80');

      // Explicitly update default_quality to 80 to represent explicit user choice
      db.prepare('UPDATE settings SET default_quality = 80 WHERE id = 1').run();

      // Step 2: Run migration 002
      const result = await runMigrations(db, { migrationsDir, targetVersion: 2 });
      assert.equal(result.appliedCount, 1);
      assert.equal(result.finalVersion, 2);

      // Step 3: Assert default_quality remains 80 and was NOT forcibly changed to 82
      const v2Settings = db.prepare('SELECT default_quality FROM settings WHERE id = 1').get() as {
        default_quality: number;
      };
      assert.equal(v2Settings.default_quality, 80, 'User preference of 80 must be strictly preserved, not overwritten to 82');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 V-08: Pre-migration backup enforced for existing database with user tables even when user_version = 0', async () => {
  const tempDir = createTempDir('v08');
  const dbPath = path.join(tempDir, 'legacy.db');
  const backupDir = path.join(tempDir, 'backups');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    // Create an unmigrated database that contains a legacy user table
    const db = openDatabase({ dbPath });
    try {
      db.exec(`
        CREATE TABLE legacy_users (
          id INTEGER PRIMARY KEY,
          username TEXT NOT NULL
        );
        INSERT INTO legacy_users (id, username) VALUES (1, 'legacy_admin');
      `);

      // Ensure user_version is 0 and no _migrations table exists
      assert.equal(getCurrentSchemaVersion(db), 0);
      assert.ok(fs.statSync(dbPath).size > 0);

      // Run migrations with backupDir specified
      const result = await runMigrations(db, { migrationsDir, backupDir });

      // Must have created a pre-migration backup because user tables existed
      assert.ok(result.backupPath, 'Backup path must not be null when user tables exist');
      assert.ok(fs.existsSync(result.backupPath!), 'Backup file must exist on disk');

      // Verify the backup contains the legacy data
      const backupDb = new Database(result.backupPath!);
      try {
        const legacyRow = backupDb.prepare('SELECT username FROM legacy_users WHERE id = 1').get() as {
          username: string;
        };
        assert.equal(legacyRow.username, 'legacy_admin', 'Backup must contain legacy table contents');
      } finally {
        backupDb.close();
      }
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-03 V-08 Fail-Closed: sqlite_master query failure immediately aborts migration with MigrationBackupError without modifying database', async () => {
  const tempDir = createTempDir('v08-failclosed');
  const dbPath = path.join(tempDir, 'failclosed.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      // Create user table
      db.exec(`
        CREATE TABLE existing_data (id INT PRIMARY KEY, val TEXT);
        INSERT INTO existing_data VALUES (1, 'initial_val');
      `);
      assert.equal(getCurrentSchemaVersion(db), 0);

      // Simulate failure when querying sqlite_master
      const originalPrepare = db.prepare.bind(db);
      db.prepare = ((sql: string) => {
        if (typeof sql === 'string' && sql.includes('sqlite_master')) {
          throw new Error('Simulated disk I/O error inspecting sqlite_master');
        }
        return originalPrepare(sql);
      }) as typeof db.prepare;

      // Attempt migration — must fail-closed immediately
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationBackupError, 'Must throw MigrationBackupError');
          assert.match(err.message, /Failed to inspect database tables for backup verification/);
          assert.ok(err.originalError instanceof Error);
          assert.equal(err.originalError.message, 'Simulated disk I/O error inspecting sqlite_master');
          return true;
        }
      );

      // Restore prepare to verify DB state
      db.prepare = originalPrepare;

      // Assert database was NOT modified
      assert.equal(getCurrentSchemaVersion(db), 0, 'Schema version must remain 0');
      const row = db.prepare('SELECT val FROM existing_data WHERE id = 1').get() as { val: string };
      assert.equal(row.val, 'initial_val', 'Existing data must remain intact');
      const tableCount = (
        db.prepare("SELECT COUNT(*) as count FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get() as {
          count: number;
        }
      ).count;
      assert.equal(tableCount, 0, 'No migration tables (e.g. settings) must have been created');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 V-09: DatabaseConflictError independently guards path, readonly, fileMustExist, and timeout', () => {
  const tempDir = createTempDir('v09');
  const dbPathA = path.join(tempDir, 'dbA.db');
  const dbPathB = path.join(tempDir, 'dbB.db');

  try {
    closeDatabase(); // Ensure clean baseline

    // Initialize with default options
    const instanceA = initDatabase({ dbPath: dbPathA });
    assert.ok(instanceA.open);

    // Matching call with exact default values must succeed
    const instanceA2 = initDatabase({
      dbPath: dbPathA,
      readonly: false,
      fileMustExist: false,
      timeout: PRODUCTION_DB_CONFIG.busyTimeoutMs,
    });
    assert.equal(instanceA, instanceA2, 'Identical or default options must return same instance');

    // Case 1: Conflicting path
    assert.throws(
      () => initDatabase({ dbPath: dbPathB }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseConflictError);
        assert.match(err.message, /Current: .* Requested: .*/);
        return true;
      }
    );

    // Case 2: Conflicting readonly
    assert.throws(
      () => initDatabase({ dbPath: dbPathA, readonly: true }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseConflictError);
        assert.match(err.message, /readonly: true/);
        return true;
      }
    );

    // Case 3: Conflicting fileMustExist
    assert.throws(
      () => initDatabase({ dbPath: dbPathA, fileMustExist: true }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseConflictError);
        assert.match(err.message, /fileMustExist: true/);
        return true;
      }
    );

    // Case 4: Conflicting timeout
    assert.throws(
      () => initDatabase({ dbPath: dbPathA, timeout: 10000 }),
      (err: unknown) => {
        assert.ok(err instanceof DatabaseConflictError);
        assert.match(err.message, /timeout: 10000/);
        return true;
      }
    );

    closeDatabase();
  } finally {
    closeDatabase();
    cleanTempDir(tempDir);
  }
});

test('S-06-03 V-10: File name extraction correctly handles Windows, POSIX, duplicate folders, standalone, and Arabic UTF-8 paths', async () => {
  const tempDir = createTempDir('v10');
  const dbPath = path.join(tempDir, 'test.db');
  const migrationsDir = resolveDefaultMigrationsDir();

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run migration 001
      await runMigrations(db, { migrationsDir, targetVersion: 1 });

      // Create a batch
      db.prepare(`
        INSERT INTO batches (id, status, source_type, output_directory, total_items, completed_items)
        VALUES ('batch-paths-test', 'completed', 'images', 'C:/output', 5, 5)
      `).run();

      // Test path varieties:
      const testCases = [
        { id: 'item-win', path: 'C:\\Users\\John\\Pictures\\summer_photo.jpg', expectedName: 'summer_photo.jpg' },
        { id: 'item-posix', path: '/var/storage/media/landscape_view.webp', expectedName: 'landscape_view.webp' },
        { id: 'item-dup', path: 'D:\\photos\\photos\\archive\\photos\\dup_folder.png', expectedName: 'dup_folder.png' },
        { id: 'item-standalone', path: 'standalone_graphic.avif', expectedName: 'standalone_graphic.avif' },
        { id: 'item-arabic', path: 'C:\\بيانات_المستخدم\\صور_الرحلة\\صورة_طبيعية_جميلة.jpg', expectedName: 'صورة_طبيعية_جميلة.jpg' },
        { id: 'item-trailing-win', path: 'C:\\images\\folder\\', expectedName: 'C:\\images\\folder\\' },
        { id: 'item-trailing-posix', path: '/var/media/sub/', expectedName: '/var/media/sub/' },
      ];

      for (const tc of testCases) {
        db.prepare(`
          INSERT INTO job_items (id, batch_id, input_path, original_size_bytes, output_size_bytes, status)
          VALUES (?, 'batch-paths-test', ?, 1000, 500, 'completed')
        `).run(tc.id, tc.path);
      }

      // Step 2: Run migration 002
      await runMigrations(db, { migrationsDir, targetVersion: 2 });

      // Step 3: Verify all items preserved exact source_path and extracted accurate file_name
      for (const tc of testCases) {
        const item = db.prepare('SELECT source_path, file_name FROM job_items WHERE id = ?').get(tc.id) as {
          source_path: string;
          file_name: string;
        };
        assert.ok(item.file_name.length > 0, `file_name must never be empty for ${tc.id}`);
        assert.equal(item.source_path, tc.path, `source_path must remain exactly identical for ${tc.id}`);
        assert.equal(item.file_name, tc.expectedName, `file_name must be accurately extracted for ${tc.id}`);
      }
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});



test('S-06-03 V-11: Checksum verification rejects NULL, empty, malformed, and mismatched SHA-256', async () => {
  const tempDir = createTempDir('v11');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  const m1File = path.join(customMigrationsDir, '001_initial.sql');
  fs.writeFileSync(m1File, 'CREATE TABLE demo_tbl (id INT);');

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run valid migration
      await runMigrations(db, { migrationsDir: customMigrationsDir });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Case A: NULL checksum in _migrations
      db.prepare('UPDATE _migrations SET checksum = NULL WHERE version = 1').run();
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationChecksumMismatchError);
          assert.equal(err.expectedChecksum, '<empty>');
          return true;
        }
      );

      // Case B: Empty string checksum in _migrations
      db.prepare("UPDATE _migrations SET checksum = '   ' WHERE version = 1").run();
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationChecksumMismatchError);
          assert.equal(err.expectedChecksum, '<empty>');
          return true;
        }
      );

      // Case C: Malformed hash (not 64 hex characters)
      db.prepare("UPDATE _migrations SET checksum = 'invalid-hex-format' WHERE version = 1").run();
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationChecksumMismatchError);
          assert.equal(err.expectedChecksum, 'invalid-hex-format');
          return true;
        }
      );

      // Case D: Valid 64-hex format but mismatched SHA-256
      const mismatchedHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      db.prepare('UPDATE _migrations SET checksum = ? WHERE version = 1').run(mismatchedHash);
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationChecksumMismatchError);
          assert.equal(err.expectedChecksum, mismatchedHash);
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



test('S-06-03 V-12: PRAGMA foreign_key_check inside migration transaction halts migration and rolls back completely upon FK violation', async () => {
  const tempDir = createTempDir('v12');
  const dbPath = path.join(tempDir, 'test.db');
  const customMigrationsDir = path.join(tempDir, 'migrations');
  fs.mkdirSync(customMigrationsDir, { recursive: true });

  // Migration 001 creates valid parent and child tables
  const m1File = path.join(customMigrationsDir, '001_init.sql');
  fs.writeFileSync(
    m1File,
    `CREATE TABLE parent (id TEXT PRIMARY KEY);
     CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED);
     INSERT INTO parent (id) VALUES ('p-1');
     INSERT INTO child (id, parent_id) VALUES ('c-1', 'p-1');`
  );

  // Migration 002 introduces an orphan child row violating foreign key constraints
  const m2File = path.join(customMigrationsDir, '002_fk_violation.sql');
  fs.writeFileSync(
    m2File,
    `INSERT INTO child (id, parent_id) VALUES ('c-orphan', 'non-existent-parent');`
  );

  try {
    const db = openDatabase({ dbPath });
    try {
      // Step 1: Run 001 successfully
      await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 1 });
      assert.equal(getCurrentSchemaVersion(db), 1);

      // Step 2: Run 002 which contains FK violations
      await assert.rejects(
        async () => {
          await runMigrations(db, { migrationsDir: customMigrationsDir, targetVersion: 2 });
        },
        (err: unknown) => {
          assert.ok(err instanceof MigrationError, 'Must throw MigrationError');
          assert.equal(err.failedVersion, 2);
          assert.ok(
            err.originalError instanceof MigrationForeignKeyViolationError,
            'Original error must be MigrationForeignKeyViolationError'
          );
          assert.equal(err.originalError.violations.length, 1);
          assert.equal(err.originalError.violations[0].table, 'child');
          return true;
        }
      );

      // Step 3: Verify atomic rollback: schema version remains 1 and orphan row was NOT committed
      assert.equal(getCurrentSchemaVersion(db), 1, 'Version must remain 1 after FK violation rollback');
      const childCount = (db.prepare('SELECT COUNT(*) as count FROM child').get() as { count: number }).count;
      assert.equal(childCount, 1, 'Child table must have only the original 1 record; orphan insertion rolled back');

      // Verify CASCADE relationship still works properly on parent/child
      db.prepare("DELETE FROM parent WHERE id = 'p-1'").run();
      const remainingChildren = (db.prepare('SELECT COUNT(*) as count FROM child').get() as { count: number }).count;
      assert.equal(remainingChildren, 0, 'Cascade delete must function cleanly after rollback');
    } finally {
      db.close();
    }
  } finally {
    cleanTempDir(tempDir);
  }
});


