const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreEmail } = require('../routes/priority');

test('urgent keywords produce urgent priority', () => {
  assert.deepEqual(scoreEmail({ subject: 'Urgent: deadline today' }), {
    score: 60,
    label: 'urgent'
  });
});

test('reply language and user mention increase priority', () => {
  assert.deepEqual(scoreEmail({
    body: 'Please review this when you can, alex@example.com',
    userEmail: 'alex@example.com'
  }), {
    score: 30,
    label: 'urgent'
  });
});

test('VIP sender affects score and ordinary mail stays later', () => {
  assert.deepEqual(scoreEmail({
    sender: 'Team <manager@example.com>',
    vipSenders: ['manager@example.com']
  }), {
    score: 25,
    label: 'reply_today'
  });
  assert.deepEqual(scoreEmail({ subject: 'Weekly update' }), {
    score: 0,
    label: 'later'
  });
});
