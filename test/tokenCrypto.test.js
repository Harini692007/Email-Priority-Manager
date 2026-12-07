const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = 'test-secret-used-only-for-token-tests';
const { encryptToken, decryptToken } = require('../routes/tokenCrypto');

test('refresh tokens are encrypted and recoverable', () => {
  const token = 'refresh-token-value';
  const encrypted = encryptToken(token);

  assert.notEqual(encrypted, token);
  assert.equal(encrypted.includes(token), false);
  assert.equal(decryptToken(encrypted), token);
});

test('tampered refresh tokens fail instead of returning invalid credentials', () => {
  const encrypted = encryptToken('refresh-token-value');
  const parts = encrypted.split(':');
  parts[2] = `${parts[2][0] === 'A' ? 'B' : 'A'}${parts[2].slice(1)}`;

  assert.throws(() => decryptToken(parts.join(':')), {
    code: 'MAIL_TOKEN_INVALID'
  });
});
