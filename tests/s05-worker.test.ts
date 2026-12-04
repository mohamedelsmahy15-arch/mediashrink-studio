import test from 'node:test';
import assert from 'node:assert/strict';
import { runS05ZipSpike } from '../electron/zip/s05ZipSpike.js';

test('S-05-04 ZIP Worker & Coordinator Probe: streaming compression, extraction, Arabic names, and fault isolation', async () => {
  const result = await runS05ZipSpike();

  // 1. Overall OK
  assert.equal(result.ok, true, `Expected S-05 spike to pass, got error: ${result.errorMessage}`);

  // 2. Process Isolation & Distinct PIDs
  assert.ok(result.workerPid, 'Worker PID must be reported');
  assert.equal(result.pidsDistinct, true, 'Worker PID must be distinct from Main PID');
  assert.notEqual(result.workerPid, result.mainPid, 'Worker PID must not equal Main PID');

  // 3. Streaming ZIP Creation
  assert.equal(result.createZipResult.ok, true, 'ZIP creation must succeed');
  assert.equal(result.createZipResult.verified, true, 'Created ZIP file must exist and have non-zero size');
  assert.equal(result.createZipResult.entryCount, 3, 'Must create archive with 3 entries');

  // 4. Streaming ZIP Extraction & Backpressure
  assert.equal(result.extractZipResult.ok, true, 'ZIP extraction must succeed');
  assert.equal(result.extractZipResult.verified, true, 'Extracted files must match original contents');
  assert.equal(result.extractZipResult.entryCount, 3, 'Must extract all 3 entries');

  // 5. Arabic UTF-8 Filename Preservation
  assert.equal(result.arabicFilenameVerified, true, 'Arabic filenames and content must be preserved exactly');

  // 6. Binary Integrity / CRC Verification
  assert.equal(result.crcIntegrityVerified, true, 'Binary buffer contents must match byte-for-byte');

  // 7. Corrupted Archive Rejection
  assert.equal(result.corruptArchiveRejected, true, 'Corrupted ZIP must be rejected gracefully with error');

  // 8. Process Fault Isolation (Crash Simulation)
  assert.equal(result.resilienceVerified, true, 'Coordinator must survive worker crash');
  assert.equal(result.workerCrashCode, 42, 'Worker crash exit code must be 42');

  // 9. Session Temporary Folder Cleanup
  assert.equal(result.tempSessionCleaned, true, 'Temporary session folder must be completely deleted after run');
});
