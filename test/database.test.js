const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailsense-test-'));
process.env.DB_PATH = path.join(tempDir, 'mailsense.sqlite');
const db = require('../db');

test('SQLite schema supports users, linked mailboxes and idempotent email records', (t) => {
  t.after(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const [userResult] = db.execute(
    'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
    ['Test User', 'test@example.com', 'hash']
  );
  const userId = userResult.insertId;
  const [accountResult] = db.execute(
    "INSERT INTO mail_accounts (user_id, provider, account_email, refresh_token) VALUES (?, 'gmail', ?, ?)",
    [userId, 'inbox@example.com', 'token']
  );

  db.execute(
    `INSERT INTO emails (user_id, mail_account_id, provider_msg_id, sender, subject, received_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, accountResult.insertId, 'message-1', 'sender@example.com', 'Hello', '2026-12-04T00:00:00.000Z']
  );
  const [emails] = db.execute('SELECT subject FROM emails WHERE user_id = ?', [userId]);

  assert.deepEqual(emails, [{ subject: 'Hello' }]);
  assert.throws(() => db.execute(
    'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
    ['Duplicate', 'TEST@example.com', 'hash']
  ));
});
