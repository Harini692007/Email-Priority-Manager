const $ = (id) => document.getElementById(id);
const PRIORITIES = ['urgent', 'reply_today', 'later'];
const PRIORITY_NAMES = {
  urgent: 'Urgent',
  reply_today: 'Reply today',
  later: 'Read later'
};
const oauthRedirectUri = `${location.origin}/oauth2callback`;
const oauthSettingsLocation = location.hostname.endsWith('.onrender.com')
  ? 'your Render service environment'
  : 'the project .env file';
const OAUTH_ERRORS = {
  oauth_not_configured: `Gmail OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI in ${oauthSettingsLocation}. Set GOOGLE_REDIRECT_URI to ${oauthRedirectUri} and add that exact URI as an authorized redirect URI in Google Cloud Console.`,
  oauth_missing_secret: `The Google OAuth client secret is missing or still a placeholder. Set GOOGLE_CLIENT_SECRET in ${oauthSettingsLocation}. In Google Cloud Console, open APIs & Services → Credentials and add ${oauthRedirectUri} as an authorized redirect URI. If the app is in testing mode, add your Gmail address under Google Auth Platform → Audience → Test users. Keep the secret private.`,
  access_denied: 'Google blocked this account because MailSense is in testing mode. In Google Cloud Console, open Google Auth Platform → Audience → Test users, add this Google account, save, then try Connect Gmail again. Public access requires Google OAuth verification.',
  invalid_client: `Google rejected the OAuth client credentials. Verify GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in ${oauthSettingsLocation}.`,
  redirect_uri_mismatch: `Google's authorized redirect URI must exactly match GOOGLE_REDIRECT_URI. Set it to ${oauthRedirectUri} in ${oauthSettingsLocation}, then add the same URI in Google Cloud Console → APIs & Services → Credentials.`,
  invalid_state: 'Session expired. Click "Connect Gmail" again.',
  no_refresh_token: 'Remove MailSense at myaccount.google.com/permissions, then connect again.',
  invalid_grant: 'Gmail access expired. Click "Connect Gmail" again.'
};
let isGmailConnected = false;

function showNotice(message, isError = false) {
  const notice = $('notice');
  notice.textContent = message;
  notice.classList.toggle('error', isError);
  notice.hidden = !message;
}

function notificationsEnabled() {
  return localStorage.getItem('mailsense-notifications') === 'enabled';
}

function updateNotificationButton() {
  $('notifications').textContent = notificationsEnabled() ? 'Alerts on' : 'Enable alerts';
  $('notifications').setAttribute(
    'aria-pressed',
    notificationsEnabled() ? 'true' : 'false'
  );
}

function notifyNewMessages(result) {
  if (!('Notification' in window) || !notificationsEnabled() ||
      !result.newEmails || Notification.permission !== 'granted') return;

  const urgent = result.newUrgent
    ? ` ${result.newUrgent} marked urgent.`
    : '';
  const notification = new Notification('New mail in MailSense', {
    body: `${result.newEmails} new email${result.newEmails === 1 ? '' : 's'} synced.${urgent}`,
    tag: 'mailsense-new-mail'
  });
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const contentType = response.headers.get('content-type') || '';
  const body = contentType.includes('application/json')
    ? await response.json()
    : await response.text();

  if (response.status === 401) {
    location.href = '/login.html';
    throw new Error('Please sign in again.');
  }
  if (!response.ok) {
    const message = typeof body === 'string' ? body : body.error;
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return body;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date);
}

function setCount(priority, count) {
  $(`n-${priority}`).textContent = count;
  $(`total-${priority}`).textContent = count;
}

function createEmailCard(email) {
  const card = document.createElement('article');
  card.className = `email-card ${email.priority_label}`;

  const top = document.createElement('div');
  top.className = 'email-card-top';
  const sender = document.createElement('span');
  sender.className = 'email-sender';
  sender.textContent = email.sender || 'Unknown sender';
  const date = document.createElement('time');
  date.className = 'email-date';
  date.dateTime = email.received_at || '';
  date.textContent = formatDate(email.received_at);
  top.append(sender, date);

  const subject = document.createElement('h4');
  subject.textContent = email.subject || '(no subject)';
  const snippet = document.createElement('p');
  snippet.className = 'email-snippet';
  snippet.textContent = email.snippet || 'No preview available.';

  const footer = document.createElement('div');
  footer.className = 'email-card-footer';
  const tag = document.createElement('span');
  tag.className = 'priority-tag';
  tag.textContent = PRIORITY_NAMES[email.priority_label] || 'Email';
  const done = document.createElement('button');
  done.className = 'done-button';
  done.type = 'button';
  done.textContent = 'Mark done';
  done.addEventListener('click', async () => {
    done.disabled = true;
    try {
      await requestJson(`/api/gmail/emails/${encodeURIComponent(email.id)}/done`, { method: 'POST' });
      showNotice('Email marked as done.');
      await loadInbox();
    } catch (error) {
      showNotice(error.message, true);
      done.disabled = false;
    }
  });
  footer.append(tag, done);
  card.append(top, subject, snippet, footer);
  return card;
}

function getFilters() {
  const params = new URLSearchParams();
  [['q', 'search'], ['priority', 'priority'], ['sender', 'sender-filter'], ['from', 'date-from'], ['to', 'date-to']]
    .forEach(([key, id]) => {
      const value = $(id).value.trim();
      if (value) params.set(key, value);
    });
  return params;
}

async function loadInbox() {
  try {
    const params = getFilters();
    const emails = await requestJson(`/api/gmail/emails?${params.toString()}`);
    const counts = { urgent: 0, reply_today: 0, later: 0 };
    PRIORITIES.forEach((priority) => {
      $(priority).replaceChildren();
    });

    emails.forEach((email) => {
      if (!PRIORITIES.includes(email.priority_label)) return;
      counts[email.priority_label] += 1;
      $(email.priority_label).appendChild(createEmailCard(email));
    });

    PRIORITIES.forEach((priority) => {
      setCount(priority, counts[priority]);
      if (!counts[priority]) {
        const empty = document.createElement('p');
        empty.className = 'empty-column';
        if (emails.length) empty.textContent = 'Nothing in this priority.';
        else if (!isGmailConnected) empty.textContent = 'Connect Gmail to get started.';
        else empty.textContent = params.size ? 'No matching emails.' : 'Nothing here right now.';
        $(priority).appendChild(empty);
      }
    });

    if (emails.length) $('updated-label').textContent = `${emails.length} email${emails.length === 1 ? '' : 's'} shown`;
    else if (!isGmailConnected) $('updated-label').textContent = 'Connect Gmail to get started';
    else $('updated-label').textContent = params.size ? 'No matching emails' : 'Your inbox is clear';
  } catch (error) {
    showNotice(error.message || 'Could not load your inbox.', true);
  }
}

async function loadAccounts() {
  const accounts = await requestJson('/api/gmail/accounts');
  const connected = accounts.length > 0;
  isGmailConnected = connected;
  $('account-status').textContent = connected
    ? `${accounts.length} connected`
    : 'Not connected';
  $('account-detail').textContent = connected
    ? accounts.map((account) => account.account_email).join(', ')
    : 'Connect to sync your inbox';
  $('sync').disabled = !connected;
  $('sync').title = connected ? 'Sync emails from Gmail' : 'Connect Gmail before syncing';
  $('connect').textContent = connected ? 'Add Gmail' : 'Connect Gmail';
}

async function loadVipSenders() {
  const senders = await requestJson('/api/gmail/vip-senders');
  const list = $('vip-list');
  list.replaceChildren();

  senders.forEach((sender) => {
    const item = document.createElement('div');
    item.className = 'vip-item';
    const label = document.createElement('span');
    label.textContent = sender.email;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Remove';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await requestJson(`/api/gmail/vip-senders/${encodeURIComponent(sender.id)}`, { method: 'DELETE' });
        await loadVipSenders();
        showNotice('VIP sender removed.');
      } catch (error) {
        showNotice(error.message || 'Could not remove VIP sender.', true);
        button.disabled = false;
      }
    });
    item.append(label, button);
    list.appendChild(item);
  });
}

async function initialize() {
  try {
    const user = await requestJson('/api/me');
    const name = user.name || 'there';
    $('greeting').textContent = `Welcome back, ${name}`;
    $('user-name').textContent = name;
    $('user-email').textContent = user.email || '';
    $('avatar').textContent = name.trim().charAt(0).toUpperCase() || 'M';
    await Promise.all([loadAccounts(), loadVipSenders()]);
    await loadInbox();
  } catch (error) {
    if (error.message !== 'Please sign in again.') {
      showNotice(error.message || 'Could not load your dashboard.', true);
    }
  }
}

$('connect').addEventListener('click', () => {
  location.href = '/api/gmail/connect';
});

$('notifications').addEventListener('click', async () => {
  if (!('Notification' in window)) {
    showNotice('This browser does not support desktop notifications.', true);
    return;
  }
  if (notificationsEnabled()) {
    localStorage.removeItem('mailsense-notifications');
    updateNotificationButton();
    showNotice('Browser alerts are off.');
    return;
  }
  try {
    const permission = Notification.permission === 'default'
      ? await Notification.requestPermission()
      : Notification.permission;
    if (permission !== 'granted') {
      showNotice('Allow notifications in your browser settings to turn on alerts.', true);
      return;
    }
    localStorage.setItem('mailsense-notifications', 'enabled');
    updateNotificationButton();
    showNotice('Browser alerts are on. New messages will be reported after inbox sync.');
  } catch (error) {
    showNotice(error.message || 'Could not enable browser alerts.', true);
  }
});

$('logout').addEventListener('click', async () => {
  try {
    await requestJson('/api/logout', { method: 'POST' });
    location.href = '/login.html';
  } catch (error) {
    showNotice(error.message || 'Could not sign out.', true);
  }
});

$('filters').addEventListener('submit', (event) => {
  event.preventDefault();
  loadInbox();
});

$('clear-filters').addEventListener('click', () => {
  $('filters').reset();
  loadInbox();
});

$('sync').addEventListener('click', async () => {
  $('sync').disabled = true;
  $('sync').textContent = 'Syncing…';
  showNotice('Syncing your Gmail inbox…');
  try {
    const result = await requestJson('/api/gmail/sync', { method: 'POST' });
    showNotice(`Synced ${result.synced} email${result.synced === 1 ? '' : 's'}.`);
    notifyNewMessages(result);
    $('updated-label').textContent = 'Synced just now';
    await loadInbox();
  } catch (error) {
    showNotice(error.message || 'Could not sync your inbox.', true);
  } finally {
    $('sync').innerHTML = '<span aria-hidden="true">↻</span> Sync inbox';
    $('sync').disabled = $('account-status').textContent === 'Not connected';
  }
});

$('vip-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('vip-form').querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await requestJson('/api/gmail/vip-senders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('vip-email').value })
    });
    $('vip-form').reset();
    await loadVipSenders();
    showNotice('VIP sender added.');
  } catch (error) {
    showNotice(error.message || 'Could not add VIP sender.', true);
  } finally {
    button.disabled = false;
  }
});

const query = new URLSearchParams(location.search);
updateNotificationButton();
if (query.has('connected')) showNotice('Gmail connected. Sync your inbox to load your emails.');
if (query.has('error')) {
  const code = query.get('error');
  showNotice(OAUTH_ERRORS[code] || `Could not connect Gmail: ${code}`, true);
}

initialize();
