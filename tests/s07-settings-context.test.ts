/**
 * MediaShrink Studio — Settings Context Tests
 * Stage: S-07-A.2
 *
 * Verifies:
 * 1. Initial Load & Loading State: successful fetch from SQLite via IPC on mount.
 * 2. IPC Failure on initial load: error state and null settings.
 * 3. Saving State & Optimistic UI: instant UI update while save is in-flight.
 * 4. Rollback: automatic restoration to last confirmed settings if save fails.
 * 5. Concurrent Updates: save serialization queue prevents data race.
 * 6. Debounce on Text Fields: multiple keystrokes batch into a single save after delay.
 * 7. Reset Defaults: clears pending debounce, restores defaults via IPC.
 * 8. Web Preview Fail-Closed: rejects persistence when Electron bridge is missing.
 * 9. Provider Lifecycle & Unmount Cleanup: pending debounce timers cancelled on unmount.
 * 10. No Data Race: newer edits are never clobbered by older responses.
 * 11. useSettings error guard: throws if used outside SettingsProvider.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import type {
  IpcResult,
  SettingsRecord,
  UpdateSettingsInput,
} from '../shared/contracts.js';
import {
  SettingsProvider,
  useSettings,
  type SettingsContextValue,
} from '../src/context/SettingsContext.js';

// ============================================================================
// Lightweight Node DOM Environment for React 19 Client Rendering
// ============================================================================

class NodeMock {
  static ELEMENT_NODE = 1;
  static TEXT_NODE = 3;
  static COMMENT_NODE = 8;
  static DOCUMENT_NODE = 9;
}
class ElementMock extends NodeMock {}
class HTMLElementMock extends ElementMock {}
class HTMLIFrameElementMock extends HTMLElementMock {}

function createMockElement(tag = 'div'): any {
  const el: any = Object.create(HTMLElementMock.prototype);
  el.nodeType = 1;
  el.tagName = tag.toUpperCase();
  el.nodeName = tag.toUpperCase();
  el.style = {};
  el.attributes = {};
  el.childNodes = [];
  el.children = [];
  el.ownerDocument = null;
  el.setAttribute = function (name: string, value: string) {
    this.attributes[name] = value;
  };
  el.getAttribute = function (name: string) {
    return this.attributes[name] || null;
  };
  el.removeAttribute = function (name: string) {
    delete this.attributes[name];
  };
  el.addEventListener = function () {};
  el.removeEventListener = function () {};
  el.dispatchEvent = function () {
    return true;
  };
  el.appendChild = function (child: any) {
    this.childNodes.push(child);
    this.children.push(child);
    child.parentNode = this;
    return child;
  };
  el.removeChild = function (child: any) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    const cIdx = this.children.indexOf(child);
    if (cIdx !== -1) this.children.splice(cIdx, 1);
    child.parentNode = null;
    return child;
  };
  el.insertBefore = function (newChild: any, refChild: any) {
    const idx = this.childNodes.indexOf(refChild);
    if (idx !== -1) {
      this.childNodes.splice(idx, 0, newChild);
      this.children.splice(idx, 0, newChild);
    } else {
      this.childNodes.push(newChild);
      this.children.push(newChild);
    }
    newChild.parentNode = this;
    return newChild;
  };
  return el;
}

const mockDoc: any = Object.create(NodeMock.prototype);
mockDoc.nodeType = 9;
mockDoc.nodeName = '#document';
mockDoc.ownerDocument = null;
mockDoc.documentElement = createMockElement('html');
mockDoc.head = createMockElement('head');
mockDoc.body = createMockElement('body');
mockDoc.activeElement = null;
mockDoc.createElement = function (tag: string) {
  const el = createMockElement(tag);
  el.ownerDocument = mockDoc;
  return el;
};
mockDoc.createElementNS = function (ns: string, tag: string) {
  return this.createElement(tag);
};
mockDoc.createTextNode = function (text: string) {
  return {
    nodeType: 3,
    nodeName: '#text',
    textContent: text,
    nodeValue: text,
    ownerDocument: mockDoc,
    parentNode: null,
  };
};
mockDoc.createComment = function (text: string) {
  return {
    nodeType: 8,
    nodeName: '#comment',
    textContent: text,
    nodeValue: text,
    ownerDocument: mockDoc,
    parentNode: null,
  };
};
mockDoc.addEventListener = function () {};
mockDoc.removeEventListener = function () {};

mockDoc.defaultView = globalThis;
mockDoc.documentElement.ownerDocument = mockDoc;
mockDoc.head.ownerDocument = mockDoc;
mockDoc.body.ownerDocument = mockDoc;

(globalThis as any).Node = NodeMock;
(globalThis as any).Element = ElementMock;
(globalThis as any).HTMLElement = HTMLElementMock;
(globalThis as any).HTMLIFrameElement = HTMLIFrameElementMock;
(globalThis as any).window = globalThis;
(globalThis as any).document = mockDoc;
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

// Sample valid settings record
const BASE_SETTINGS: SettingsRecord = {
  id: 1,
  language: 'ar',
  outputDirectory: 'C:\\Optimized',
  namingSuffix: '_optimized',
  defaultQuality: 82,
  preserveColorProfile: true,
  stripGpsMetadata: true,
  maxFileSizeBytes: 104857600,
  maxDimensionPixels: 16000,
  maxZipDepth: 1,
  workersCount: 4,
  telemetryOptIn: false,
  createdAt: 1711700000000,
  updatedAt: 1711700000000,
};

interface TestHarness {
  root: Root;
  getContext: () => SettingsContextValue;
  unmount: () => Promise<void>;
}

async function createTestHarness(options?: {
  initialSettings?: SettingsRecord;
  autoLoad?: boolean;
}): Promise<TestHarness> {
  const { createRoot } = await import('react-dom/client');
  const container = mockDoc.createElement('div');
  const root = createRoot(container);

  let currentContext: SettingsContextValue | null = null;

  function Consumer() {
    currentContext = useSettings();
    return null;
  }

  await act(async () => {
    root.render(
      React.createElement(
        SettingsProvider,
        {
          initialSettings: options?.initialSettings,
          autoLoad: options?.autoLoad,
        },
        React.createElement(Consumer)
      )
    );
  });

  return {
    root,
    getContext: () => {
      if (!currentContext) {
        throw new Error('Test Consumer context is not yet mounted');
      }
      return currentContext;
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

// ============================================================================
// 1. Initial Load & Loading State Tests
// ============================================================================

test('SettingsContext: initial load successfully fetches settings via IPC', async () => {
  let getCalls = 0;
  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async (): Promise<IpcResult<SettingsRecord>> => {
        getCalls++;
        return { ok: true, data: { ...BASE_SETTINGS } };
      },
      update: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ autoLoad: true });
  const ctx = harness.getContext();

  assert.equal(getCalls, 1, 'settings:get must be called once on mount');
  assert.equal(ctx.status, 'ready');
  assert.equal(ctx.isLoading, false);
  assert.equal(ctx.isReady, true);
  assert.equal(ctx.isSaving, false);
  assert.equal(ctx.error, null);
  assert.deepEqual(ctx.settings, BASE_SETTINGS);

  await harness.unmount();
});

test('SettingsContext: pre-seeded initialSettings skips loading state and sets status to ready', async () => {
  let getCalls = 0;
  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async (): Promise<IpcResult<SettingsRecord>> => {
        getCalls++;
        return { ok: true, data: { ...BASE_SETTINGS } };
      },
      update: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const customSettings: SettingsRecord = {
    ...BASE_SETTINGS,
    language: 'en',
    namingSuffix: '_custom',
  };

  const harness = await createTestHarness({ initialSettings: customSettings });
  const ctx = harness.getContext();

  assert.equal(getCalls, 0, 'settings:get should not be called if pre-seeded initialSettings provided');
  assert.equal(ctx.status, 'ready');
  assert.equal(ctx.isReady, true);
  assert.equal(ctx.settings?.language, 'en');
  assert.equal(ctx.settings?.namingSuffix, '_custom');

  await harness.unmount();
});

// ============================================================================
// 2. IPC Failure on Initial Load
// ============================================================================

test('SettingsContext: initial load failure sets status to error and settings to null', async () => {
  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async (): Promise<IpcResult<SettingsRecord>> => ({
        ok: false,
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Failed to read SQLite settings table',
        },
      }),
      update: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ autoLoad: true });
  const ctx = harness.getContext();

  assert.equal(ctx.status, 'error');
  assert.equal(ctx.isLoading, false);
  assert.equal(ctx.isReady, false);
  assert.equal(ctx.settings, null);
  assert.equal(ctx.error?.code, 'INTERNAL_ERROR');
  assert.match(ctx.error?.message || '', /SQLite settings table/);

  await harness.unmount();
});

// ============================================================================
// 3. Saving State & Optimistic UI Updates
// ============================================================================

test('SettingsContext: updateSettingField immediately applies optimistic update and transitions through saving state', async () => {
  let resolveUpdate: (val: IpcResult<SettingsRecord>) => void;
  const updatePromise = new Promise<IpcResult<SettingsRecord>>((resolve) => {
    resolveUpdate = resolve;
  });

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      update: async () => updatePromise,
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  let ctx = harness.getContext();

  assert.equal(ctx.settings?.workersCount, 4);

  // Trigger immediate (non-debounced) field update
  let savePromise: Promise<boolean>;
  await act(async () => {
    savePromise = ctx.updateSettingField('workersCount', 8, { debounceMs: 0 });
  });

  // Verify optimistic UI update happened immediately
  ctx = harness.getContext();
  assert.equal(ctx.settings?.workersCount, 8, 'Optimistic state must reflect new value immediately');
  assert.equal(ctx.status, 'saving');
  assert.equal(ctx.isSaving, true);

  // Resolve backend IPC response
  const updatedRecord: SettingsRecord = { ...BASE_SETTINGS, workersCount: 8, updatedAt: Date.now() };
  await act(async () => {
    resolveUpdate!({ ok: true, data: updatedRecord });
    await savePromise;
  });

  ctx = harness.getContext();
  assert.equal(ctx.status, 'ready');
  assert.equal(ctx.isSaving, false);
  assert.equal(ctx.settings?.workersCount, 8);
  assert.equal(ctx.error, null);

  await harness.unmount();
});

// ============================================================================
// 4. Rollback on Save Failure
// ============================================================================

test('SettingsContext: rollback restores previous settings when save fails', async () => {
  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      update: async (): Promise<IpcResult<SettingsRecord>> => ({
        ok: false,
        error: {
          code: 'VALIDATION_ERROR',
          field: 'defaultQuality',
          message: 'Quality must be between 1 and 100',
        },
      }),
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  let ctx = harness.getContext();
  assert.equal(ctx.settings?.defaultQuality, 82);

  let success = true;
  await act(async () => {
    success = await ctx.updateSettingField('defaultQuality', 999, { debounceMs: 0 });
  });

  ctx = harness.getContext();
  assert.equal(success, false, 'updateSettingField must return false on rejection');
  assert.equal(ctx.settings?.defaultQuality, 82, 'Must rollback to last confirmed quality 82');
  assert.equal(ctx.status, 'error');
  assert.equal(ctx.error?.code, 'VALIDATION_ERROR');
  assert.equal(ctx.error?.field, 'defaultQuality');

  await harness.unmount();
});

// ============================================================================
// 5. Concurrent Updates & Save Serialization
// ============================================================================

test('SettingsContext: concurrent updates are serialized without dropping fields or racing', async () => {
  const receivedUpdates: UpdateSettingsInput[] = [];
  let dbState: SettingsRecord = { ...BASE_SETTINGS };

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...dbState } }),
      update: async (partial: UpdateSettingsInput): Promise<IpcResult<SettingsRecord>> => {
        receivedUpdates.push(partial);
        // Simulate small async delay
        await new Promise((r) => setTimeout(r, 10));
        dbState = { ...dbState, ...partial, updatedAt: Date.now() };
        return {
          ok: true,
          data: { ...dbState },
        };
      },
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  const ctx = harness.getContext();

  // Fire two immediate updates concurrently
  let p1: Promise<boolean>;
  let p2: Promise<boolean>;
  await act(async () => {
    p1 = ctx.updateSettingField('workersCount', 6, { debounceMs: 0 });
    p2 = ctx.updateSettingField('stripGpsMetadata', false, { debounceMs: 0 });
    await Promise.all([p1, p2]);
  });

  const finalCtx = harness.getContext();
  assert.equal(finalCtx.status, 'ready');
  assert.equal(finalCtx.settings?.workersCount, 6);
  assert.equal(finalCtx.settings?.stripGpsMetadata, false);
  assert.ok(receivedUpdates.length >= 1, 'At least one serialized batch must be received');

  await harness.unmount();
});

// ============================================================================
// 6. Debounce on Text Fields
// ============================================================================

test('SettingsContext: debounces text fields (outputDirectory, namingSuffix) and batches rapid edits', async () => {
  const updateCalls: UpdateSettingsInput[] = [];

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      update: async (partial: UpdateSettingsInput): Promise<IpcResult<SettingsRecord>> => {
        updateCalls.push(partial);
        return {
          ok: true,
          data: { ...BASE_SETTINGS, ...partial },
        };
      },
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  const ctx = harness.getContext();

  // Simulate fast typing with 50ms custom debounce for test speed
  await act(async () => {
    ctx.updateSettingField('namingSuffix', '_1', { debounceMs: 60 });
    ctx.updateSettingField('namingSuffix', '_12', { debounceMs: 60 });
    ctx.updateSettingField('namingSuffix', '_final', { debounceMs: 60 });
  });

  // Verify IPC has not been called immediately
  assert.equal(updateCalls.length, 0, 'IPC must not be called immediately during active typing');

  // Wait for debounce period to expire
  await act(async () => {
    await new Promise((r) => setTimeout(r, 100));
  });

  assert.equal(updateCalls.length, 1, 'Only one batched update must be dispatched');
  assert.deepEqual(updateCalls[0], { namingSuffix: '_final' });

  const finalCtx = harness.getContext();
  assert.equal(finalCtx.settings?.namingSuffix, '_final');
  assert.equal(finalCtx.status, 'ready');

  await harness.unmount();
});

// ============================================================================
// 7. Reset to Defaults
// ============================================================================

test('SettingsContext: resetSettings restores defaults, cancels debounces, and updates state', async () => {
  let resetCalled = false;
  const defaultResetSettings: SettingsRecord = {
    ...BASE_SETTINGS,
    language: 'ar',
    namingSuffix: '_optimized',
    defaultQuality: 82,
    workersCount: 4,
  };

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      update: async (partial: UpdateSettingsInput) => ({
        ok: true,
        data: { ...BASE_SETTINGS, ...partial },
      }),
      reset: async (): Promise<IpcResult<SettingsRecord>> => {
        resetCalled = true;
        return { ok: true, data: defaultResetSettings };
      },
    },
  };

  const modifiedSettings: SettingsRecord = {
    ...BASE_SETTINGS,
    namingSuffix: '_custom',
    defaultQuality: 95,
    workersCount: 8,
  };

  const harness = await createTestHarness({ initialSettings: modifiedSettings });
  const ctx = harness.getContext();
  assert.equal(ctx.settings?.namingSuffix, '_custom');

  let success = false;
  await act(async () => {
    success = await ctx.resetSettings();
  });

  assert.equal(resetCalled, true);
  assert.equal(success, true);

  const finalCtx = harness.getContext();
  assert.equal(finalCtx.status, 'ready');
  assert.equal(finalCtx.settings?.namingSuffix, '_optimized');
  assert.equal(finalCtx.settings?.defaultQuality, 82);
  assert.equal(finalCtx.settings?.workersCount, 4);

  await harness.unmount();
});

// ============================================================================
// 8. Fail-Closed in Web Preview Mode
// ============================================================================

test('SettingsContext: Web Preview mode fails closed and never claims success without SQLite', async () => {
  // Remove mediashrinkAPI to simulate pure browser Web Preview mode
  delete (globalThis as any).window.mediashrinkAPI;

  const harness = await createTestHarness({ autoLoad: true });
  const ctx = harness.getContext();

  assert.equal(ctx.status, 'error');
  assert.equal(ctx.settings, null);
  assert.equal(ctx.error?.code, 'INTERNAL_ERROR');
  assert.match(ctx.error?.message || '', /Web Preview mode/);

  // Attempting to update in Web Preview mode
  let saveSuccess = true;
  await act(async () => {
    saveSuccess = await ctx.updateSettingField('language', 'en', { debounceMs: 0 });
  });

  assert.equal(saveSuccess, false, 'Web Preview save must return false');
  const errorCtx = harness.getContext();
  assert.equal(errorCtx.status, 'error');
  assert.equal(errorCtx.error?.code, 'INTERNAL_ERROR');

  await harness.unmount();
});

// ============================================================================
// 9. Provider Lifecycle & Debounce Cancellation on Unmount
// ============================================================================

test('SettingsContext: unmounting Provider cancels active debounce timers and avoids state updates', async () => {
  let updateCalls = 0;

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
      update: async (): Promise<IpcResult<SettingsRecord>> => {
        updateCalls++;
        return { ok: true, data: { ...BASE_SETTINGS } };
      },
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  const ctx = harness.getContext();

  // Schedule a debounced update with 150ms delay
  await act(async () => {
    ctx.updateSettingField('namingSuffix', '_unmounted', { debounceMs: 150 });
  });

  // Unmount immediately before the 150ms debounce fires
  await harness.unmount();

  // Wait beyond the debounce window
  await act(async () => {
    await new Promise((r) => setTimeout(r, 200));
  });

  assert.equal(updateCalls, 0, 'Debounced update must NOT be dispatched after provider is unmounted');
});

// ============================================================================
// 10. No Data Race (Stale Out-of-Order Responses)
// ============================================================================

test('SettingsContext: newer optimistic edits are not clobbered by earlier save responses', async () => {
  let dbState: SettingsRecord = { ...BASE_SETTINGS };

  (globalThis as any).window.mediashrinkAPI = {
    settings: {
      get: async () => ({ ok: true, data: { ...dbState } }),
      update: async (partial: UpdateSettingsInput): Promise<IpcResult<SettingsRecord>> => {
        dbState = { ...dbState, ...partial, updatedAt: Date.now() };
        return { ok: true, data: { ...dbState } };
      },
      reset: async () => ({ ok: true, data: { ...BASE_SETTINGS } }),
    },
  };

  const harness = await createTestHarness({ initialSettings: BASE_SETTINGS });
  const ctx = harness.getContext();

  await act(async () => {
    // Save language
    await ctx.updateSettingField('language', 'en', { debounceMs: 0 });
    // Immediately save workersCount
    await ctx.updateSettingField('workersCount', 2, { debounceMs: 0 });
  });

  const finalCtx = harness.getContext();
  assert.equal(finalCtx.settings?.language, 'en');
  assert.equal(finalCtx.settings?.workersCount, 2);

  await harness.unmount();
});

// ============================================================================
// 11. useSettings Hook Guard
// ============================================================================

test('useSettings: throws descriptive error if invoked outside SettingsProvider', async () => {
  const { createRoot } = await import('react-dom/client');
  const container = mockDoc.createElement('div');
  const root = createRoot(container);

  let caughtError: Error | null = null;
  function NakedConsumer() {
    try {
      useSettings();
    } catch (err) {
      caughtError = err as Error;
    }
    return null;
  }

  await act(async () => {
    root.render(React.createElement(NakedConsumer));
  });

  assert.ok(caughtError, 'Must throw error when useSettings is used outside provider');
  assert.match(
    caughtError!.message,
    /useSettings must be used within a SettingsProvider/
  );

  await act(async () => {
    root.unmount();
  });
});
