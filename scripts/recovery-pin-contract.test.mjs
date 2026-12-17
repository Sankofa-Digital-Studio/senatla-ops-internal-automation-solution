import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../api/auth/recovery-pin.mjs';

test('retired PIN actions cannot check, set, or verify credentials', () => {
  for (const action of ['set-pin', 'check-availability', 'verify-pin']) {
    const res = {
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.payload = payload; },
    };
    handler({ method: 'POST', query: { action } }, res);
    assert.equal(res.statusCode, 410);
  }
});
