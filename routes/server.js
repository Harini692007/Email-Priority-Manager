const express = require('express');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');

const PORT = process.env.PORT || 3000;
const DEFAULT_JWT_SECRET = 'dev-only-secret-change-me';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
if (process.env.NODE_ENV === 'production' &&
    (JWT_SECRET === DEFAULT_JWT_SECRET || JWT_SECRET.length < 32)) {
  throw new Error('Production requires a JWT_SECRET with at least 32 characters.');
}
const db = require('../db');

['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI'].forEach((k) => {
  if (!process.env[k]) console.warn(`⚠ Missing ${k} in .env – Gmail connect will not work.`);
});

const app = express();
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; " +
    "form-action 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'"
  );
  next();
});
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  if (!req.body) req.body = {};
  next();
});
app.use(cookieParser());
app.use('/api/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many sign-in attempts. Try again in 15 minutes.' }
}));
app.use('/api/register', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many account creation attempts. Try again in 15 minutes.' }
}));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cookieOpts = {
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 7 * 24 * 60 * 60 * 1000
};

function issueSession(res, userId) {
  const token = jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('token', token, cookieOpts);
}

async function requireAuth(req, res, next) {
  const reject = () => {
    if (req.path.startsWith('/connect') || req.path.startsWith('/callback') || req.path.endsWith('.html')) {
      return res.redirect('/login.html');
    }
    return res.status(401).json({ error: 'Please sign in to continue.' });
  };

  let claims;
  try {
    claims = jwt.verify(req.cookies.token, JWT_SECRET);
  } catch {
    return reject();
  }

  try {
    const [rows] = await db.execute('SELECT id, name, email FROM users WHERE id = ?', [claims.id]);
    if (!rows.length) return reject();
    req.user = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

app.get('/dashboard.html', requireAuth, (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'dashboard.html'));
});
app.get('/deshboard.html', requireAuth, (req, res) => {
  res.redirect('/dashboard.html');
});
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));
app.use(express.static(path.join(__dirname, '..', 'public')));

app.post('/api/register', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (name.length < 2) return res.status(400).json({ error: 'Enter your full name.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

    const [exists] = await db.execute('SELECT 1 FROM users WHERE email = ?', [email]);
    if (exists.length)
      return res.status(409).json({ error: 'An account with this email already exists. Try signing in.' });

    const hash = await bcrypt.hash(password, 12);
    const [result] = await db.execute(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email, hash]
    );
    issueSession(res, result.insertId);
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error. Try again.' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const [rows] = await db.execute('SELECT * FROM users WHERE email = ?', [email]);
    const user = rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash)))
      return res.status(401).json({ error: 'Email or password is incorrect.' });

    issueSession(res, user.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error. Try again.' });
  }
});

app.get('/api/me', requireAuth, (req, res) => res.json(req.user));

app.post('/api/logout', (req, res) => {
  res.clearCookie('token', cookieOpts);
  res.json({ ok: true });
});

app.use('/api/gmail', require('./gmail')(requireAuth));
app.get('/oauth2callback', (req, res) => {
  const query = req.originalUrl.includes('?')
    ? req.originalUrl.slice(req.originalUrl.indexOf('?'))
    : '';
  res.redirect(307, `/api/gmail/callback${query}`);
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found.' });
  }
  res.status(404).sendFile(path.join(__dirname, '..', 'public', '404.html'));
});

app.use((err, req, res, next) => {
  console.error('Request error:', err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: 'Server error. Try again.' });
});

app.listen(PORT, () => console.log(`MailSense running at http://localhost:${PORT}`));