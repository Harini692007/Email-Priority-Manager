const express = require('express');
const crypto = require('crypto');
const { google } = require('googleapis');
const db = require('../db');
const { scoreEmail } = require('./priority');
const { encryptToken, decryptToken } = require('./tokenCrypto');

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/userinfo.email'
];

const VALID_PRIORITIES = new Set(['urgent', 'reply_today', 'later']);

const newClient = () =>
  new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );

module.exports = function (requireAuth) {
  const router = express.Router();
  const asyncHandler = (handler) => (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

  router.get('/connect', requireAuth, (req, res) => {
    const isUnset = (value) =>
      !value || /^(your-|replace-this|placeholder)/i.test(value.trim());
    if (isUnset(process.env.GOOGLE_CLIENT_ID) || isUnset(process.env.GOOGLE_REDIRECT_URI)) {
      return res.redirect('/dashboard.html?error=oauth_not_configured');
    }
    if (isUnset(process.env.GOOGLE_CLIENT_SECRET)) {
      return res.redirect('/dashboard.html?error=oauth_missing_secret');
    }
    const state = crypto.randomBytes(16).toString('hex');
    res.cookie('oauth_state', state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 10 * 60 * 1000
    });
    const url = newClient().generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: SCOPES,
      state
    });
    res.redirect(url);
  });

  router.get('/callback', requireAuth, async (req, res) => {
    try {
      const { code, state, error } = req.query;

      if (error) return res.redirect('/dashboard.html?error=' + encodeURIComponent(error));
      if (!code || !state || state !== req.cookies.oauth_state) {
        return res.redirect('/dashboard.html?error=invalid_state');
      }
      res.clearCookie('oauth_state');

      const client = newClient();
      const { tokens } = await client.getToken(code);
      client.setCredentials(tokens);

      const info = await google.oauth2({ version: 'v2', auth: client }).userinfo.get();
      const accountEmail = info.data.email;

      if (!tokens.refresh_token) {
        const [existing] = await db.execute(
          'SELECT refresh_token FROM mail_accounts WHERE user_id = ? AND account_email = ?',
          [req.user.id, accountEmail]
        );
        if (!existing.length || !existing[0].refresh_token) {
          return res.redirect('/dashboard.html?error=no_refresh_token');
        }
      }

      await db.execute(
        `INSERT INTO mail_accounts (user_id, provider, account_email, refresh_token)
         VALUES (?, 'gmail', ?, ?)
         ON CONFLICT(user_id, provider, account_email)
         DO UPDATE SET refresh_token = COALESCE(excluded.refresh_token, mail_accounts.refresh_token)`,
        [req.user.id, accountEmail, encryptToken(tokens.refresh_token || null)]
      );
      res.redirect('/dashboard.html?connected=1');
    } catch (err) {
      console.error('OAuth callback error:', err.response?.data || err.message);
      const reason = err.response?.data?.error || 'oauth_failed';
      res.redirect('/dashboard.html?error=' + encodeURIComponent(reason));
    }
  });

  router.get('/accounts', requireAuth, asyncHandler(async (req, res) => {
    const [rows] = await db.execute(
      'SELECT id, provider, account_email, connected_at FROM mail_accounts WHERE user_id = ?',
      [req.user.id]
    );
    res.json(rows);
  }));

  router.post('/sync', requireAuth, async (req, res) => {
    try {
      const [accounts] = await db.execute(
        "SELECT * FROM mail_accounts WHERE user_id = ? AND provider = 'gmail'",
        [req.user.id]
      );
      if (!accounts.length) return res.status(400).json({ error: 'Connect a Gmail account first.' });
      const [vipRows] = await db.execute(
        'SELECT email FROM vip_senders WHERE user_id = ?',
        [req.user.id]
      );
      const vipSenders = vipRows.map((row) => row.email.toLowerCase());

      let saved = 0;
      let newEmails = 0;
      let newUrgent = 0;
      for (const acc of accounts) {
        if (!acc.refresh_token) continue;
        const client = newClient();
        client.setCredentials({ refresh_token: decryptToken(acc.refresh_token) });
        const gmail = google.gmail({ version: 'v1', auth: client });

        const list = await gmail.users.messages.list({ userId: 'me', labelIds: ['INBOX'], maxResults: 20 });
        const messages = list.data.messages || [];
        const messageIds = messages.map((message) => message.id);
        const existingIds = new Set();
        if (messageIds.length) {
          const placeholders = messageIds.map(() => '?').join(', ');
          const [existing] = await db.execute(
            `SELECT provider_msg_id FROM emails
             WHERE mail_account_id = ? AND provider_msg_id IN (${placeholders})`,
            [acc.id, ...messageIds]
          );
          existing.forEach((email) => existingIds.add(email.provider_msg_id));
        }

        for (const m of messages) {
          const msg = await gmail.users.messages.get({
            userId: 'me', id: m.id, format: 'full'
          });
          const headers = (msg.data.payload && msg.data.payload.headers) || [];
          const h = (n) => (headers.find((x) => x.name === n) || {}).value || '';
          const subject = h('Subject');
          const sender = h('From') || 'Unknown';
          const body = extractPlainText(msg.data.payload) || msg.data.snippet || '';
          const { score, label } = scoreEmail({
            subject,
            body,
            sender,
            userEmail: req.user.email,
            vipSenders
          });
          if (!existingIds.has(m.id)) {
            newEmails++;
            if (label === 'urgent') newUrgent++;
          }
          const isRead = (msg.data.labelIds || []).includes('UNREAD') ? 0 : 1;

          await db.execute(
            `INSERT INTO emails
               (user_id, mail_account_id, provider_msg_id, sender, subject, body, received_at, is_read, priority_score, priority_label)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(mail_account_id, provider_msg_id) DO UPDATE SET
               sender = excluded.sender,
               subject = excluded.subject,
               body = excluded.body,
               received_at = excluded.received_at,
               is_read = excluded.is_read,
               priority_score = excluded.priority_score,
               priority_label = excluded.priority_label`,
            [req.user.id, acc.id, m.id, sender, subject, body,
             new Date(Number(msg.data.internalDate) || Date.now()).toISOString(), isRead, score, label]
          );
          saved++;
        }
      }
      res.json({ ok: true, synced: saved, newEmails, newUrgent });
    } catch (err) {
      const detail = err.response?.data?.error || err.message;
      console.error('Sync error:', detail);
      if (err.code === 'MAIL_TOKEN_INVALID') {
        return res.status(401).json({ error: 'Gmail credentials could not be read. Click "Connect Gmail" again.' });
      }
      if (detail === 'invalid_grant') {
        return res.status(401).json({ error: 'Gmail access expired. Click "Connect Gmail" again.' });
      }
      res.status(500).json({ error: 'Could not fetch emails: ' + detail });
    }
  });

  router.get('/emails', requireAuth, asyncHandler(async (req, res) => {
    const { priority, sender, from, to, q } = req.query;
    if ([priority, sender, from, to, q].some((value) => value !== undefined && typeof value !== 'string')) {
      return res.status(400).json({ error: 'Use a single value for each filter.' });
    }
    if ([sender, q].some((value) => value && value.length > 200)) {
      return res.status(400).json({ error: 'Search filters must be 200 characters or fewer.' });
    }
    if (priority && !VALID_PRIORITIES.has(priority)) {
      return res.status(400).json({ error: 'Choose a valid priority.' });
    }
    if ((from && !isDate(from)) || (to && !isDate(to))) {
      return res.status(400).json({ error: 'Use dates in YYYY-MM-DD format.' });
    }

    const conditions = ['user_id = ?', 'is_done = 0'];
    const params = [req.user.id];
    if (priority) {
      conditions.push('priority_label = ?');
      params.push(priority);
    }
    if (sender) {
      conditions.push('sender LIKE ?');
      params.push(`%${sender}%`);
    }
    if (from) {
      conditions.push('received_at >= ?');
      params.push(`${from}T00:00:00.000Z`);
    }
    if (to) {
      conditions.push('received_at < ?');
      const end = new Date(`${to}T00:00:00.000Z`);
      end.setUTCDate(end.getUTCDate() + 1);
      params.push(end.toISOString());
    }
    if (q) {
      conditions.push('(subject LIKE ? OR body LIKE ? OR sender LIKE ?)');
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }

    const [rows] = await db.execute(
      `SELECT id, sender, subject, body AS snippet, received_at, is_read, priority_score, priority_label
       FROM emails WHERE ${conditions.join(' AND ')}
       ORDER BY priority_score DESC, received_at DESC LIMIT 100`,
      params
    );
    res.json(rows);
  }));

  router.post('/emails/:id/done', requireAuth, asyncHandler(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid email id.' });
    await db.execute(
      'UPDATE emails SET is_done = 1 WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    res.json({ ok: true });
  }));

  router.get('/vip-senders', requireAuth, asyncHandler(async (req, res) => {
    const [rows] = await db.execute(
      'SELECT id, email FROM vip_senders WHERE user_id = ? ORDER BY email',
      [req.user.id]
    );
    res.json(rows);
  }));

  router.post('/vip-senders', requireAuth, asyncHandler(async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Enter a valid sender email address.' });
    }
    await db.execute(
      'INSERT INTO vip_senders (user_id, email) VALUES (?, ?) ON CONFLICT(user_id, email) DO NOTHING',
      [req.user.id, email]
    );
    res.status(201).json({ ok: true });
  }));

  router.delete('/vip-senders/:id', requireAuth, asyncHandler(async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid sender id.' });
    await db.execute(
      'DELETE FROM vip_senders WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    res.json({ ok: true });
  }));

  return router;
};

function extractPlainText(payload) {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body && payload.body.data) {
    return Buffer.from(payload.body.data, 'base64url').toString('utf8');
  }
  for (const part of payload.parts || []) {
    const text = extractPlainText(part);
    if (text) return text;
  }
  return '';
}

function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}