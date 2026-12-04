/**
 * MediaShrink Studio — Settings Service Tests
 * Stage: S-07-A.1
 *
 * Verifies:
 * 1. Bidirectional unit converters:
 *    - bytesToMb, formatBytesToMbString, mbToBytes, parseMbStringToBytes
 *    - formatDimensionString, parseDimensionString
 * 2. Boundary and edge-case handling (zeros, negatives, floats, casing, whitespaces, invalid inputs).
 * 3. Runtime environment detection (isDesktopEnvironment) for Node, Browser/Web-preview, and Electron.
 * 4. Strict Web Preview protection: fetchSettings, saveSettings, and resetToDefaults explicitly fail
 *    with an error when the Electron bridge is missing (never pretending success without SQLite persistence).
 * 5. Full IPC communication and IpcResult propagation when running in a valid Electron desktop environment:
 *    - Successful fetch, save, and reset.
 *    - Accurate error pass-through (VALIDATION_ERROR, NOT_FOUND, INTERNAL_ERROR).
 *    - Resilient handling of unexpected exceptions thrown by the bridge.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BYTES_PER_MB,
  isDesktopEnvironment,
  bytesToMb,
  formatBytesToMbString,
  mbToBytes,
  parseMbStringToBytes,
  formatDimensionString,
  parseDimensionString,
  fetchSettings,
  saveSettings,
  resetToDefaults,
} from '../src/services/settingsService.js';
import type {
  IpcResult,
  SettingsRecord,
  UpdateSettingsInput,
} from '../shared/contracts.js';

// Sample mock settings record for testing
const MOCK_SETTINGS: SettingsRecord = {
  id: 1,
  theme: 'dark',
  defaultLossless: false,
  defaultPreserveMetadata: true,
  defaultStripGps: true,
  maxConcurrentBatches: 2,
  maxWorkersPerBatch: 4,
  maxFileSizeBytes: 104857600, // 100 MB
  maxDimensionPixels: 16000,
  defaultOutputDirectory: null,
  createdAt: '2026-03-29T10:00:00.000Z',
  updatedAt: '2026-03-29T10:00:00.000Z',
};

// ============================================================================
// 1. Data Converters: Bytes <-> MB
// ============================================================================

test('bytesToMb converts standard byte counts to MB', () => {
  assert.equal(bytesToMb(BYTES_PER_MB), 1);
  assert.equal(bytesToMb(104857600), 100);
  assert.equal(bytesToMb(52428800), 50);
  assert.equal(bytesToMb(1572864), 1.5);
});

test('bytesToMb handles edge cases, zeros, negatives, and invalid numbers', () => {
  assert.equal(bytesToMb(0), 0);
  assert.equal(bytesToMb(-100), 0);
  assert.equal(bytesToMb(NaN), 0);
  // @ts-expect-error Testing invalid runtime input
  assert.equal(bytesToMb('invalid'), 0);
  // @ts-expect-error Testing null input
  assert.equal(bytesToMb(null), 0);
});

test('formatBytesToMbString returns formatted user-facing strings', () => {
  assert.equal(formatBytesToMbString(104857600), '100 MB');
  assert.equal(formatBytesToMbString(BYTES_PER_MB), '1 MB');
  assert.equal(formatBytesToMbString(0), '0 MB');
  assert.equal(formatBytesToMbString(-500), '0 MB');
  assert.equal(formatBytesToMbString(1572864), '1.5 MB');
});

test('mbToBytes converts MB numbers to integer bytes', () => {
  assert.equal(mbToBytes(0), 0);
  assert.equal(mbToBytes(1), 1048576);
  assert.equal(mbToBytes(100), 104857600);
  assert.equal(mbToBytes(50), 52428800);
  assert.equal(mbToBytes(1.5), 1572864);
});

test('mbToBytes returns null for negative, NaN, or non-numeric values', () => {
  assert.equal(mbToBytes(-1), null);
  assert.equal(mbToBytes(NaN), null);
  // @ts-expect-error Testing invalid input
  assert.equal(mbToBytes('100'), null);
  // @ts-expect-error Testing invalid input
  assert.equal(mbToBytes(undefined), null);
});

test('parseMbStringToBytes parses various string formats correctly', () => {
  assert.equal(parseMbStringToBytes('100 MB'), 104857600);
  assert.equal(parseMbStringToBytes('100MB'), 104857600);
  assert.equal(parseMbStringToBytes('100 mb'), 104857600);
  assert.equal(parseMbStringToBytes('  100 MB  '), 104857600);
  assert.equal(parseMbStringToBytes('100'), 104857600);
  assert.equal(parseMbStringToBytes('50'), 52428800);
  assert.equal(parseMbStringToBytes('1.5 MB'), 1572864);
});

test('parseMbStringToBytes returns null for invalid, negative, or zero inputs', () => {
  assert.equal(parseMbStringToBytes(''), null);
  assert.equal(parseMbStringToBytes('   '), null);
  assert.equal(parseMbStringToBytes('0 MB'), null);
  assert.equal(parseMbStringToBytes('0'), null);
  assert.equal(parseMbStringToBytes('-50 MB'), null);
  assert.equal(parseMbStringToBytes('abc MB'), null);
  assert.equal(parseMbStringToBytes('100 GB'), null);
  // @ts-expect-error Testing non-string input
  assert.equal(parseMbStringToBytes(null), null);
  // @ts-expect-error Testing non-string input
  assert.equal(parseMbStringToBytes(100), null);
});

// ============================================================================
// 2. Data Converters: Dimensions (Pixels <-> Formatted String)
// ============================================================================

test('formatDimensionString returns formatted square pixel strings', () => {
  assert.equal(formatDimensionString(16000), '16000 × 16000 px');
  assert.equal(formatDimensionString(8192), '8192 × 8192 px');
  assert.equal(formatDimensionString(1920), '1920 × 1920 px');
});

test('formatDimensionString handles zero, negative, and invalid values gracefully', () => {
  assert.equal(formatDimensionString(0), '0 × 0 px');
  assert.equal(formatDimensionString(-100), '0 × 0 px');
  assert.equal(formatDimensionString(NaN), '0 × 0 px');
  // @ts-expect-error Testing non-number input
  assert.equal(formatDimensionString('16000'), '0 × 0 px');
});

test('parseDimensionString parses various dimension formats', () => {
  assert.equal(parseDimensionString('16000 × 16000 px'), 16000);
  assert.equal(parseDimensionString('16000 x 16000'), 16000);
  assert.equal(parseDimensionString('16000 X 16000 px'), 16000);
  assert.equal(parseDimensionString('16000*16000'), 16000);
  assert.equal(parseDimensionString('16000 px'), 16000);
  assert.equal(parseDimensionString('16000'), 16000);
  assert.equal(parseDimensionString('  8192 × 8192 px  '), 8192);
  // Rectangular dimensions should take the maximum edge
  assert.equal(parseDimensionString('1080 x 1920 px'), 1920);
  assert.equal(parseDimensionString('3840 x 2160'), 3840);
});

test('parseDimensionString returns null for empty, zero, negative, or invalid formats', () => {
  assert.equal(parseDimensionString(''), null);
  assert.equal(parseDimensionString('   '), null);
  assert.equal(parseDimensionString('0 × 0 px'), null);
  assert.equal(parseDimensionString('0'), null);
  assert.equal(parseDimensionString('-16000'), null);
  assert.equal(parseDimensionString('invalid'), null);
  // @ts-expect-error Testing non-string input
  assert.equal(parseDimensionString(null), null);
  // @ts-expect-error Testing non-string input
  assert.equal(parseDimensionString(16000), null);
});

// ============================================================================
// 3. Environment Detection & Web Preview Protection
// ============================================================================

test('isDesktopEnvironment returns false when window is undefined or bridge is missing', () => {
  // In Node test runner, window is initially undefined
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    delete globalThis.window;
    assert.equal(isDesktopEnvironment(), false);

    // Mock window without mediashrinkAPI (Web Preview)
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {} as unknown as Window & typeof globalThis;
    assert.equal(isDesktopEnvironment(), false);

    // Mock window with incomplete mediashrinkAPI
    // @ts-expect-error mocking globalThis.window
    globalThis.window = { mediashrinkAPI: {} } as unknown as Window & typeof globalThis;
    assert.equal(isDesktopEnvironment(), false);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('fetchSettings returns an explicit error when Electron bridge is missing (Web Preview mode)', async () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {} as unknown as Window & typeof globalThis;

    const result = await fetchSettings();
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'INTERNAL_ERROR');
      assert.match(result.error.message, /Web Preview mode/i);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('saveSettings rejects saving in Web Preview mode and NEVER claims success without SQLite', async () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {} as unknown as Window & typeof globalThis;

    const result = await saveSettings({ theme: 'light' });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'INTERNAL_ERROR');
      assert.match(result.error.message, /Web Preview mode/i);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('resetToDefaults rejects reset in Web Preview mode', async () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {} as unknown as Window & typeof globalThis;

    const result = await resetToDefaults();
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'INTERNAL_ERROR');
      assert.match(result.error.message, /Web Preview mode/i);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

// ============================================================================
// 4. Live Electron Desktop Bridge Mock Tests
// ============================================================================

test('isDesktopEnvironment returns true when complete mediashrinkAPI bridge is mounted', () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async () => ({ ok: true, data: MOCK_SETTINGS }),
          update: async () => ({ ok: true, data: MOCK_SETTINGS }),
          reset: async () => ({ ok: true, data: MOCK_SETTINGS }),
        },
      },
    } as unknown as Window & typeof globalThis;

    assert.equal(isDesktopEnvironment(), true);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('fetchSettings successfully fetches settings from the bridge', async () => {
  const originalWindow = globalThis.window;
  try {
    let getCalled = false;
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async (): Promise<IpcResult<SettingsRecord>> => {
            getCalled = true;
            return { ok: true, data: MOCK_SETTINGS };
          },
          update: async () => ({ ok: true, data: MOCK_SETTINGS }),
          reset: async () => ({ ok: true, data: MOCK_SETTINGS }),
        },
      },
    } as unknown as Window & typeof globalThis;

    const result = await fetchSettings();
    assert.equal(getCalled, true);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.data, MOCK_SETTINGS);
      assert.equal(result.data.maxFileSizeBytes, 104857600);
      assert.equal(result.data.maxDimensionPixels, 16000);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('saveSettings sends partial update payload and receives updated settings', async () => {
  const originalWindow = globalThis.window;
  try {
    let receivedPayload: UpdateSettingsInput | null = null;
    const updatedSettings: SettingsRecord = {
      ...MOCK_SETTINGS,
      theme: 'light',
      maxFileSizeBytes: 52428800,
    };

    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async () => ({ ok: true, data: MOCK_SETTINGS }),
          update: async (partial: UpdateSettingsInput): Promise<IpcResult<SettingsRecord>> => {
            receivedPayload = partial;
            return { ok: true, data: updatedSettings };
          },
          reset: async () => ({ ok: true, data: MOCK_SETTINGS }),
        },
      },
    } as unknown as Window & typeof globalThis;

    const payload: UpdateSettingsInput = { theme: 'light', maxFileSizeBytes: 52428800 };
    const result = await saveSettings(payload);

    assert.deepEqual(receivedPayload, payload);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.data.theme, 'light');
      assert.equal(result.data.maxFileSizeBytes, 52428800);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('resetToDefaults triggers reset via bridge and receives restored default settings', async () => {
  const originalWindow = globalThis.window;
  try {
    let resetCalled = false;
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async () => ({ ok: true, data: MOCK_SETTINGS }),
          update: async () => ({ ok: true, data: MOCK_SETTINGS }),
          reset: async (): Promise<IpcResult<SettingsRecord>> => {
            resetCalled = true;
            return { ok: true, data: MOCK_SETTINGS };
          },
        },
      },
    } as unknown as Window & typeof globalThis;

    const result = await resetToDefaults();
    assert.equal(resetCalled, true);
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.data, MOCK_SETTINGS);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('saveSettings propagates IPC validation and backend errors accurately', async () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async () => ({ ok: true, data: MOCK_SETTINGS }),
          update: async (): Promise<IpcResult<SettingsRecord>> => ({
            ok: false,
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Invalid maxFileSizeBytes: must be greater than 0',
              field: 'maxFileSizeBytes',
            },
          }),
          reset: async () => ({ ok: true, data: MOCK_SETTINGS }),
        },
      },
    } as unknown as Window & typeof globalThis;

    const result = await saveSettings({ maxFileSizeBytes: -1 });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.error.code, 'VALIDATION_ERROR');
      assert.equal(result.error.field, 'maxFileSizeBytes');
      assert.match(result.error.message, /Invalid maxFileSizeBytes/);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});

test('settingsService handles bridge exceptions cleanly and wraps them in INTERNAL_ERROR', async () => {
  const originalWindow = globalThis.window;
  try {
    // @ts-expect-error mocking globalThis.window
    globalThis.window = {
      mediashrinkAPI: {
        settings: {
          get: async () => {
            throw new Error('IPC channel disconnected unexpectedly');
          },
          update: async () => {
            throw new Error('IPC timeout');
          },
          reset: async () => {
            throw new Error('IPC failed');
          },
        },
      },
    } as unknown as Window & typeof globalThis;

    const getRes = await fetchSettings();
    assert.equal(getRes.ok, false);
    if (!getRes.ok) {
      assert.equal(getRes.error.code, 'INTERNAL_ERROR');
      assert.match(getRes.error.message, /IPC channel disconnected unexpectedly/);
    }

    const updateRes = await saveSettings({ theme: 'dark' });
    assert.equal(updateRes.ok, false);
    if (!updateRes.ok) {
      assert.equal(updateRes.error.code, 'INTERNAL_ERROR');
      assert.match(updateRes.error.message, /IPC timeout/);
    }

    const resetRes = await resetToDefaults();
    assert.equal(resetRes.ok, false);
    if (!resetRes.ok) {
      assert.equal(resetRes.error.code, 'INTERNAL_ERROR');
      assert.match(resetRes.error.message, /IPC failed/);
    }
  } finally {
    globalThis.window = originalWindow;
  }
});
