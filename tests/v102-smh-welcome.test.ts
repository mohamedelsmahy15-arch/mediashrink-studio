import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_INVOKE_CHANNELS,
  IPC_CHANNELS,
  SMH_ALLOWED_EXTERNAL_URLS,
  isAllowedExternalUrl,
} from '../shared/contracts';

test('v1.0.2: SHELL_OPEN_EXTERNAL is whitelisted in ALLOWED_INVOKE_CHANNELS', () => {
  assert.equal(ALLOWED_INVOKE_CHANNELS.has(IPC_CHANNELS.SHELL_OPEN_EXTERNAL), true);
});

test('v1.0.2: isAllowedExternalUrl permits only official SMH channels', () => {
  assert.equal(SMH_ALLOWED_EXTERNAL_URLS.size, 3);
  for (const url of SMH_ALLOWED_EXTERNAL_URLS) {
    assert.equal(isAllowedExternalUrl(url), true);
  }
  assert.equal(isAllowedExternalUrl('https://wa.me/201024235205'), true);
  assert.equal(isAllowedExternalUrl('https://wa.me/201211178381'), false);
  assert.equal(isAllowedExternalUrl('https://evil.example.com'), false);
  assert.equal(isAllowedExternalUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedExternalUrl('file:///C:/Windows/win.ini'), false);
  assert.equal(isAllowedExternalUrl('https://wa.me/999999999'), false);
  assert.equal(isAllowedExternalUrl(null), false);
});
