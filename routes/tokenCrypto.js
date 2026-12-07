const crypto = require('crypto');

const secret = process.env.JWT_SECRET || 'dev-only-secret-change-me';
const key = crypto.createHash('sha256').update(`mailsense-refresh-token:${secret}`).digest();

function encryptToken(token) {
  if (!token) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url')
  ].join(':');
}

function decryptToken(value) {
  if (!value) return null;
  const [version, encodedIv, encodedTag, encodedData] = value.split(':');
  if (version !== 'v1' || !encodedIv || !encodedTag || !encodedData) {
    throw tokenDecryptionError();
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(encodedIv, 'base64url'));
    decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encodedData, 'base64url')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    throw tokenDecryptionError();
  }
}

function tokenDecryptionError() {
  const error = new Error('Stored Gmail credentials cannot be decrypted. Reconnect Gmail.');
  error.code = 'MAIL_TOKEN_INVALID';
  return error;
}

module.exports = { encryptToken, decryptToken };
