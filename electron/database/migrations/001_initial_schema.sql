-- MediaShrink Studio — Migration 001: Initial Production Schema
-- Stage: S-06-03 Production Database Core & Migration Runner

-- ============================================================================
-- 1. Settings Table (Singleton Configuration Row: id = 1)
-- ============================================================================
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  language TEXT NOT NULL DEFAULT 'ar' CHECK (language IN ('ar', 'en')),
  output_directory TEXT,
  default_quality INTEGER NOT NULL DEFAULT 80 CHECK (default_quality BETWEEN 10 AND 100),
  preserve_color_profile INTEGER NOT NULL DEFAULT 1 CHECK (preserve_color_profile IN (0, 1)),
  strip_gps_metadata INTEGER NOT NULL DEFAULT 1 CHECK (strip_gps_metadata IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed default settings row if table is freshly created
INSERT OR IGNORE INTO settings (
  id,
  language,
  output_directory,
  default_quality,
  preserve_color_profile,
  strip_gps_metadata
) VALUES (
  1,
  'ar',
  NULL,
  80,
  1,
  1
);

-- ============================================================================
-- 2. Batches Table (Compression Run Records)
-- ============================================================================
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled')),
  source_type TEXT NOT NULL CHECK (source_type IN ('images', 'zip')),
  output_directory TEXT NOT NULL,
  total_items INTEGER NOT NULL DEFAULT 0 CHECK (total_items >= 0),
  completed_items INTEGER NOT NULL DEFAULT 0 CHECK (completed_items >= 0),
  failed_items INTEGER NOT NULL DEFAULT 0 CHECK (failed_items >= 0),
  total_original_bytes INTEGER NOT NULL DEFAULT 0 CHECK (total_original_bytes >= 0),
  total_output_bytes INTEGER NOT NULL DEFAULT 0 CHECK (total_output_bytes >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 3. Job Items Table (Per-File Compression Records)
-- ============================================================================
CREATE TABLE IF NOT EXISTS job_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES batches(id) ON DELETE CASCADE,
  input_path TEXT NOT NULL,
  output_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'skipped')),
  original_size_bytes INTEGER NOT NULL CHECK (original_size_bytes >= 0),
  output_size_bytes INTEGER CHECK (output_size_bytes IS NULL OR output_size_bytes >= 0),
  compression_ratio REAL CHECK (compression_ratio IS NULL OR compression_ratio >= 0.0),
  error_message TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ============================================================================
-- 4. Performance Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_batches_status ON batches(status);
CREATE INDEX IF NOT EXISTS idx_batches_created_at ON batches(created_at);
CREATE INDEX IF NOT EXISTS idx_job_items_batch_id ON job_items(batch_id);
CREATE INDEX IF NOT EXISTS idx_job_items_status ON job_items(status);
