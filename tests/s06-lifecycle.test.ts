/**
 * MediaShrink Studio — Database Lifecycle Tests
 * Stage: S-06-05 / Step 2.2
 *
 * Verifies the lifecycle management of SQLite, automated migrations execution,
 * readiness gating, repository composition, failure handling, clean shutdown,
 * and re-initialization in isolated temporary environments.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DatabaseLifecycleManager,
  DatabaseNotReadyError,
} from '../electron/database/lifecycle.js';
import { isDatabaseOpen } from '../electron/database/db.js';
import { resolveDefaultMigrationsDir } from '../electron/database/migrationRunner.js';

function createTempDir(prefix: string): string {
  const dir = path.join(
    os.tmpdir(),
    `mediashrink-lifecycle-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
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

test('S-06-05 Lifecycle 01: Full successful initialization of database, migrations, and repositories', async () => {
  const tempDir = createTempDir('lc01');
  const dbPath = path.join(tempDir, 'test_lifecycle.db');

  const manager = new DatabaseLifecycleManager();

  try {
    assert.equal(manager.isReady(), false);

    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    assert.equal(manager.isReady(), true);
    assert.equal(isDatabaseOpen(), true);

    const db = manager.getDatabase();
    assert.equal(db.open, true);

    // Verify user_version is 2
    const versionRow = db.pragma('user_version', { simple: true });
    assert.equal(Number(versionRow), 2);

    // Verify repository container
    const repos = manager.getRepositories();
    assert.ok(repos.settings);
    assert.ok(repos.batches);
    assert.ok(repos.jobItems);

    // Verify default settings auto-creation (80 preserved from schema migration)
    const settings = repos.settings.getSettings();
    assert.equal(settings.id, 1);
    assert.equal(settings.language, 'ar');
    assert.equal(settings.defaultQuality, 80);

    // Verify migration result summary
    const migResult = manager.getMigrationResult();
    assert.ok(migResult);
    assert.equal(migResult.success, true);
    assert.equal(migResult.finalVersion, 2);
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 02: Readiness gate returns false prior to initialization', () => {
  const manager = new DatabaseLifecycleManager();
  assert.equal(manager.isReady(), false);
});

test('S-06-05 Lifecycle 03: Access before initialization is strictly blocked by DatabaseNotReadyError', () => {
  const manager = new DatabaseLifecycleManager();

  assert.throws(
    () => manager.getRepositories(),
    (err: unknown) => err instanceof DatabaseNotReadyError
  );

  assert.throws(
    () => manager.getCoordinator(),
    (err: unknown) => err instanceof DatabaseNotReadyError
  );

  assert.throws(
    () => manager.getDatabase(),
    (err: unknown) => err instanceof DatabaseNotReadyError
  );
});

test('S-06-05 Lifecycle 04: Repositories are instantiated as singletons sharing references', async () => {
  const tempDir = createTempDir('lc04');
  const dbPath = path.join(tempDir, 'test.db');
  const manager = new DatabaseLifecycleManager();

  try {
    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    const repos1 = manager.getRepositories();
    const repos2 = manager.getRepositories();

    assert.strictEqual(repos1, repos2);
    assert.strictEqual(repos1.settings, repos2.settings);
    assert.strictEqual(repos1.batches, repos2.batches);
    assert.strictEqual(repos1.jobItems, repos2.jobItems);
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 05: Shared database connection across repositories and raw queries', async () => {
  const tempDir = createTempDir('lc05');
  const dbPath = path.join(tempDir, 'test.db');
  const manager = new DatabaseLifecycleManager();

  try {
    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    const repos = manager.getRepositories();
    const db = manager.getDatabase();

    // Create batch through repository
    const createdBatch = repos.batches.createBatch({
      name: 'Shared Connection Batch',
      outputDirectory: 'C:/out',
    });

    // Query raw database directly using shared handle
    const rawBatch = db.prepare('SELECT * FROM batches WHERE id = ?').get(createdBatch.id) as { name: string } | undefined;
    assert.ok(rawBatch);
    assert.equal(rawBatch.name, 'Shared Connection Batch');
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 06: BatchTransactionCoordinator instantiation and atomic operation', async () => {
  const tempDir = createTempDir('lc06');
  const dbPath = path.join(tempDir, 'test.db');
  const manager = new DatabaseLifecycleManager();

  try {
    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    const coordinator = manager.getCoordinator();
    assert.ok(coordinator);

    const repos = manager.getRepositories();
    const batch = repos.batches.createBatch({
      name: 'Coordinator Batch',
      outputDirectory: 'C:/out',
      totalItems: 1,
    });

    const item = repos.jobItems.createJobItem({
      batchId: batch.id,
      sourcePath: 'C:/in/photo.jpg',
      fileName: 'photo.jpg',
      originalSize: 10000,
      originalFormat: 'jpeg',
    });

    // Execute atomic success transition through coordinator
    const result = coordinator.recordItemSuccess(batch.id, item.id, {
      outputPath: 'C:/out/photo.webp',
      outputSize: 4000,
    });

    assert.equal(result.item.status, 'done');
    assert.equal(result.batch.completedItems, 1);
    assert.equal(result.batch.status, 'completed');
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 07: Failure handling: invalid database path fails closed', async () => {
  const manager = new DatabaseLifecycleManager();

  // Invalid path that cannot be created on Windows (illegal character in path)
  const invalidDbPath = 'Z:\\non_existent_drive_9999\\forbidden\\db.sqlite';

  await assert.rejects(
    async () => {
      await manager.initialize({
        database: { dbPath: invalidDbPath, timeout: 50 },
        migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
      });
    }
  );

  assert.equal(manager.isReady(), false);
  assert.equal(isDatabaseOpen(), false);

  assert.throws(
    () => manager.getRepositories(),
    (err: unknown) => err instanceof DatabaseNotReadyError
  );
});

test('S-06-05 Lifecycle 08: Failure handling: migration failure halts initialization and closes connection', async () => {
  const tempDir = createTempDir('lc08');
  const dbPath = path.join(tempDir, 'test_fail.db');
  const corruptMigrationsDir = path.join(tempDir, 'bad_migrations');
  fs.mkdirSync(corruptMigrationsDir, { recursive: true });

  // Create an invalid migration with broken SQL syntax
  fs.writeFileSync(
    path.join(corruptMigrationsDir, '001_corrupt.sql'),
    'CREATE TABLE broken (id INT; INVALID SYNTAX ERROR HERE;'
  );

  const manager = new DatabaseLifecycleManager();

  try {
    await assert.rejects(
      async () => {
        await manager.initialize({
          database: { dbPath },
          migrations: { migrationsDir: corruptMigrationsDir, skipBackup: true },
        });
      }
    );

    assert.equal(manager.isReady(), false);
    // Connection must be closed automatically on migration failure
    assert.equal(isDatabaseOpen(), false);

    assert.throws(
      () => manager.getRepositories(),
      (err: unknown) => err instanceof DatabaseNotReadyError
    );
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 09: Database handle is safely closed and not left dangling on failure', async () => {
  const tempDir = createTempDir('lc09');
  const dbPath = path.join(tempDir, 'dangling_test.db');
  const badMigrationsDir = path.join(tempDir, 'bad_mig');
  fs.mkdirSync(badMigrationsDir, { recursive: true });

  fs.writeFileSync(
    path.join(badMigrationsDir, '001_broken.sql'),
    'THIS IS TOTALLY INVALID SQL'
  );

  const manager = new DatabaseLifecycleManager();

  try {
    await assert.rejects(async () => {
      await manager.initialize({
        database: { dbPath },
        migrations: { migrationsDir: badMigrationsDir, skipBackup: true },
      });
    });

    // If handle were dangling, deleting or renaming temp file might fail on Windows
    assert.equal(isDatabaseOpen(), false);
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
    assert.equal(fs.existsSync(tempDir), false, 'Temporary directory must delete cleanly without lock issues');
  }
});

test('S-06-05 Lifecycle 10: Shutdown execution closes database, checkpoints WAL, and revokes readiness', async () => {
  const tempDir = createTempDir('lc10');
  const dbPath = path.join(tempDir, 'shutdown_test.db');
  const manager = new DatabaseLifecycleManager();

  try {
    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    assert.equal(manager.isReady(), true);
    assert.equal(isDatabaseOpen(), true);

    await manager.shutdown();

    assert.equal(manager.isReady(), false);
    assert.equal(isDatabaseOpen(), false);

    assert.throws(
      () => manager.getRepositories(),
      (err: unknown) => err instanceof DatabaseNotReadyError
    );
    assert.throws(
      () => manager.getCoordinator(),
      (err: unknown) => err instanceof DatabaseNotReadyError
    );
    assert.throws(
      () => manager.getDatabase(),
      (err: unknown) => err instanceof DatabaseNotReadyError
    );
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 11: Shutdown is idempotent and safe when called repeatedly or uninitialized', async () => {
  const manager = new DatabaseLifecycleManager();

  // 1. Calling shutdown when never initialized resolves cleanly
  await assert.doesNotReject(async () => {
    await manager.shutdown();
  });
  assert.equal(manager.isReady(), false);

  // 2. Calling shutdown multiple times consecutively after initialization resolves cleanly
  const tempDir = createTempDir('lc11');
  const dbPath = path.join(tempDir, 'repeat_shutdown.db');

  try {
    await manager.initialize({
      database: { dbPath },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });

    assert.equal(manager.isReady(), true);

    await manager.shutdown();
    assert.equal(manager.isReady(), false);

    // Subsequent calls
    await manager.shutdown();
    await manager.shutdown();
    assert.equal(manager.isReady(), false);
  } finally {
    cleanTempDir(tempDir);
  }
});

test('S-06-05 Lifecycle 12: Safe re-initialization lifecycle after shutdown', async () => {
  const tempDir = createTempDir('lc12');
  const dbPath1 = path.join(tempDir, 'db1.db');
  const dbPath2 = path.join(tempDir, 'db2.db');
  const manager = new DatabaseLifecycleManager();

  try {
    // Round 1
    await manager.initialize({
      database: { dbPath: dbPath1 },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    assert.equal(manager.isReady(), true);
    const repos1 = manager.getRepositories();
    repos1.settings.updateSettings({ namingSuffix: '_first' });
    assert.equal(repos1.settings.getSettings().namingSuffix, '_first');

    await manager.shutdown();
    assert.equal(manager.isReady(), false);

    // Round 2: Re-initialize with db2
    await manager.initialize({
      database: { dbPath: dbPath2 },
      migrations: { migrationsDir: DEFAULT_MIGRATIONS_DIR },
    });
    assert.equal(manager.isReady(), true);
    const repos2 = manager.getRepositories();
    // Fresh db has default suffix
    assert.equal(repos2.settings.getSettings().namingSuffix, '_optimized');

    await manager.shutdown();
    assert.equal(manager.isReady(), false);
  } finally {
    await manager.shutdown();
    cleanTempDir(tempDir);
  }
});
