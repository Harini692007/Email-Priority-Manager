const URGENT_WORDS = ['urgent', 'asap', 'deadline', 'immediately', 'important', 'action required'];
const REPLY_WORDS = ['please review', 'can you', 'could you', 'reminder', 'follow up', 'meeting'];

function scoreEmail({ subject = '', body = '', sender = '', userEmail = '', vipSenders = [] } = {}) {
  const text = `${subject} ${body}`.toLowerCase();
  const senderAddress = (sender.match(/<([^>]+)>/) || [null, sender])[1].trim().toLowerCase();
  let score = 0;

  URGENT_WORDS.forEach((word) => { if (text.includes(word)) score += 30; });
  REPLY_WORDS.forEach((word) => { if (text.includes(word)) score += 15; });
  if (vipSenders.includes(senderAddress)) score += 25;
  if (userEmail && text.includes(userEmail.toLowerCase())) score += 15;

  return {
    score,
    label: score >= 30 ? 'urgent' : score >= 15 ? 'reply_today' : 'later'
  };
}

module.exports = { scoreEmail };
