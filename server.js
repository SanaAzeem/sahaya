require('dotenv').config();
const express = require('express');

const app = express();
app.set('trust proxy', 1);   // Render sits behind a proxy, so req.ip is the real visitor
app.use(express.json({ limit: '10kb' }));
app.use(express.static('public'));

// ---------- Telegram setup (reads the secrets from the .env file) ----------
const TOKEN = process.env.TELEGRAM_TOKEN;
const CHAT_ID = process.env.CHAT_ID;
const CHAT_ID_2 = process.env.CHAT_ID_2 || '';   // optional: contact 2
const telegramReady = Boolean(
  TOKEN && CHAT_ID && !TOKEN.includes('paste_') && !CHAT_ID.includes('paste_')
);
const contact2 = CHAT_ID_2 && !CHAT_ID_2.includes('paste_') ? CHAT_ID_2 : CHAT_ID;
console.log(telegramReady ? 'Telegram: connected' : 'Telegram: TEST MODE (add real values to .env)');
console.log(contact2 !== CHAT_ID ? 'Contact 2: separate chat' : 'Contact 2: same chat as contact 1 (test setup)');

const ESCALATE_AFTER_MS = 2 * 60 * 1000;   // 2 minutes

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One helper that talks to any Telegram method
async function tg(method, body) {
  const r = await fetch('https://api.telegram.org/bot' + TOKEN + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await r.json();
  if (!data.ok) throw new Error(data.description || 'Telegram error');
  return data.result;
}

function nowIST() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
}

// ---------- event log (kept in memory while the server runs) ----------
const events = [];
const escalationTimers = new Map();   // event id -> timer (kept out of the event so JSON works)

function cancelEscalation(id) {
  const t = escalationTimers.get(id);
  if (t) clearTimeout(t);
  escalationTimers.delete(id);
}

async function escalate(event) {
  escalationTimers.delete(event.id);
  if (event.onTheWay || event.safe || event.escalated) return;
  event.escalated = nowIST();

  const text = [
    '🆘 SAHAYA ESCALATION (alert #' + event.id + ')',
    'Nobody has confirmed within 2 minutes.',
    'Original alert: ' + event.time,
    'Reason: ' + event.reason,
    'Last location: ' + (event.mapLink || 'not available'),
    '',
    'Please check on this person now.',
    'Helplines: 112 (emergency), 181 (women helpline)'
  ].join('\n');

  if (telegramReady) {
    try {
      await tg('sendMessage', {
        chat_id: contact2,
        text: text,
        reply_markup: {
          inline_keyboard: [[
            { text: "🏃 I'm on my way", callback_data: 'omw:' + event.id }
          ]]
        }
      });
      event.escalationStatus = 'sent';
    } catch (e) {
      event.escalationStatus = 'failed: ' + e.message;
      console.error('Escalation failed:', e.message);
    }
  }
  console.log('Alert #' + event.id + ' -> ESCALATED to contact 2');
}

async function handleAlert(info) {
  const when = nowIST();
  const hasLocation = typeof info.lat === 'number' && typeof info.lon === 'number';
  const mapLink = hasLocation ? 'https://maps.google.com/?q=' + info.lat + ',' + info.lon : null;

  const text = [
    '🚨 SAHAYA ALERT',
    'Reason: ' + (info.reason || 'Unknown'),
    'Time: ' + when,
    'Location: ' + (mapLink || 'not available'),
    'Live location updates will follow every 30 seconds.'
  ].join('\n');

  const event = {
    id: events.length + 1,
    time: when,
    reason: info.reason || 'Unknown',
    lat: hasLocation ? info.lat : null,
    lon: hasLocation ? info.lon : null,
    mapLink: mapLink,
    telegram: 'test mode (not sent)',
    liveMsgId: null,
    updates: 0,
    onTheWay: null,
    safe: null,
    escalated: null,
    escalationStatus: null
  };
  events.unshift(event);

  if (telegramReady) {
    try {
      await tg('sendMessage', {
        chat_id: CHAT_ID,
        text: text,
        reply_markup: {
          inline_keyboard: [[
            { text: "🏃 I'm on my way", callback_data: 'omw:' + event.id }
          ]]
        }
      });
      event.telegram = 'sent';
    } catch (e) {
      event.telegram = 'failed: ' + e.message;
      console.error('Telegram send failed:', e.message);
    }
  }

  // start the 2-minute escalation clock
  escalationTimers.set(event.id, setTimeout(() => escalate(event), ESCALATE_AFTER_MS));

  console.log('Alert #' + event.id + ' -> Telegram ' + event.telegram);
  return event;
}

// ---------- simple protection (so strangers cannot spam or read alerts) ----------
// Set ADMIN_KEY on Render. Then /events and /test-alert need ?key=YOUR_KEY.
// If ADMIN_KEY is not set, they stay open (handy on your own laptop).
const ADMIN_KEY = process.env.ADMIN_KEY || '';
function guard(req, res, next) {
  if (!ADMIN_KEY || req.query.key === ADMIN_KEY) return next();
  res.status(403).json({ ok: false, error: 'forbidden' });
}

// at most `max` calls per `windowMs` from one visitor
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const now = Date.now();
    const list = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ ok: false, error: 'too many requests' });
    list.push(now);
    hits.set(req.ip, list);
    next();
  };
}
setInterval(() => hits.clear(), 10 * 60 * 1000);

const validLat = (v) => typeof v === 'number' && Math.abs(v) <= 90;
const validLon = (v) => typeof v === 'number' && Math.abs(v) <= 180;

// ---------- routes ----------
app.get('/health', (req, res) => res.json({ ok: true }));   // for keep-alive pings
app.post('/alert', limit(8, 60 * 1000), async (req, res) => {
  const b = req.body || {};
  const event = await handleAlert({
    reason: String(b.reason || '').slice(0, 200),
    lat: validLat(b.lat) ? b.lat : null,
    lon: validLon(b.lon) ? b.lon : null
  });
  res.json(event);
});

// Live location: the page calls this every 30 seconds after an alert
app.post('/location', async (req, res) => {
  const b = req.body || {};
  const event = events.find((e) => e.id === Number(b.id));
  if (!event || !validLat(b.lat) || !validLon(b.lon)) {
    return res.status(400).json({ ok: false });
  }
  event.lat = b.lat;
  event.lon = b.lon;
  event.mapLink = 'https://maps.google.com/?q=' + b.lat + ',' + b.lon;
  event.updates += 1;

  const text = '📍 Live location (alert #' + event.id + ')\nUpdated: ' + nowIST() + '\n' + event.mapLink;

  if (telegramReady) {
    try {
      if (event.liveMsgId) {
        // edit the same message so the chat is not flooded
        await tg('editMessageText', { chat_id: CHAT_ID, message_id: event.liveMsgId, text: text });
      } else {
        const m = await tg('sendMessage', { chat_id: CHAT_ID, text: text });
        event.liveMsgId = m.message_id;
      }
    } catch (e) {
      console.error('Live location send failed:', e.message);
    }
  }
  console.log('Alert #' + event.id + ' live location update ' + event.updates);
  res.json({ ok: true });
});

// The page calls this when tracking stops (user is safe, or time ran out)
app.post('/stop', async (req, res) => {
  const event = events.find((e) => e.id === Number((req.body || {}).id));
  if (event) {
    event.safe = nowIST();
    cancelEscalation(event.id);
    if (telegramReady) {
      try {
        await tg('sendMessage', {
          chat_id: CHAT_ID,
          text: 'ℹ️ Sahaya live location stopped for alert #' + event.id + '.'
        });
      } catch (e) {
        console.error('Stop message failed:', e.message);
      }
    }
  }
  res.json({ ok: true });
});

app.get('/test-alert', guard, limit(5, 60 * 1000), async (req, res) => {
  res.json(await handleAlert({ reason: 'Test alert from the browser' }));
});

app.get('/events', guard, (req, res) => {
  res.json(events);
});

// ---------- listen for the "I'm on my way" button ----------
async function handleButton(cq) {
  // only accept presses from our own chats
  if (!cq.message) return;
  const chatId = String(cq.message.chat.id);
  if (chatId !== String(CHAT_ID) && chatId !== String(contact2)) return;
  const data = String(cq.data || '');
  if (!data.startsWith('omw:')) return;

  const id = Number(data.slice(4));
  const event = events.find((e) => e.id === id);
  const name = (cq.from && cq.from.first_name) || 'A contact';

  try {
    await tg('answerCallbackQuery', {
      callback_query_id: cq.id,
      text: 'Thanks! Marked as on your way.'
    });
  } catch (e) { /* ignore */ }

  if (event) {
    event.onTheWay = nowIST() + ' by ' + name;
    cancelEscalation(id);   // someone responded, so no escalation needed
  }
  try {
    await tg('sendMessage', {
      chat_id: chatId,
      text: '✅ ' + name + ' is on the way (alert #' + id + ')'
    });
  } catch (e) {
    console.error('On-my-way reply failed:', e.message);
  }
  console.log('Alert #' + id + ' -> on my way by ' + name);
}

async function pollTelegram() {
  if (!telegramReady) return;
  let offset = 0;
  while (true) {
    try {
      const updates = await tg('getUpdates', {
        offset: offset,
        timeout: 25,
        allowed_updates: ['callback_query']
      });
      for (const u of updates) {
        offset = u.update_id + 1;
        if (u.callback_query) await handleButton(u.callback_query);
      }
    } catch (e) {
      console.error('Telegram polling problem:', e.message);
      await sleep(5000);
    }
  }
}

app.listen(process.env.PORT || 3000, () => {
  console.log('Sahaya running at http://localhost:3000');
  pollTelegram();
});