const http = require('http');
const fs = require('fs');
const path = require('path');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const cron = require('node-cron');
const pino = require('pino');

const PORT = 3000;
const CONFIG_PATH = path.join(__dirname, 'config.json');
const AUTH_DIR = path.join(__dirname, 'auth_info');

let activeSock = null;
let cronTask = null;
let reconnectTimer = null;

let config = {
  phone: '',
  groupName: '3/3 2027',
  message: '+',
  time: '06:00',
  maxDelayMin: 4,
  timezone: 'Europe/Kyiv'
};

if (fs.existsSync(CONFIG_PATH)) {
  try {
    config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch (_) {}
}

let stateInfo = {
  status: 'Ожидание запуска',
  connected: false,
  pairingCode: '',
  groupFound: '',
  targetGroupJid: null,
  lastSent: ''
};

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function setupCron() {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
  }
  const [hourStr, minStr] = (config.time || '06:00').split(':');
  const hour = Math.max(0, Math.min(23, Number(hourStr) || 6));
  const min = Math.max(0, Math.min(59, Number(minStr) || 0));
  const expr = `${min} ${hour} * * *`;

  cronTask = cron.schedule(
    expr,
    () => {
      if (!activeSock || !stateInfo.targetGroupJid) {
        console.log('❌ Нет активного подключения или ID группы.');
        return;
      }
      const maxMin = Math.max(0, Number(config.maxDelayMin) || 0);
      const delayMs = maxMin > 0 ? Math.floor(Math.random() * maxMin * 60 * 1000) : 0;
      console.log(`⏰ Сработало расписание (${config.time}). Отправка через ${Math.round(delayMs / 1000)} сек...`);

      setTimeout(async () => {
        try {
          if (!activeSock) return;
          await activeSock.sendMessage(stateInfo.targetGroupJid, { text: config.message || '+' });
          stateInfo.lastSent = new Date().toLocaleString('ru-RU', { timeZone: config.timezone });
          console.log(`✅ Отправлено "${config.message}" в ${stateInfo.lastSent}`);
        } catch (err) {
          console.error('❌ Ошибка отправки:', err.message);
        }
      }, delayMs);
    },
    { timezone: config.timezone }
  );
}

async function startBot() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (activeSock) {
    try {
      activeSock.ev.removeAllListeners();
      activeSock.end();
    } catch (_) {}
    activeSock = null;
  }

  stateInfo.status = 'Подключение к WhatsApp...';
  stateInfo.connected = false;
  stateInfo.pairingCode = '';

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['Ubuntu', 'Chrome', '20.0.04'],
    printQRInTerminal: false,
    keepAliveIntervalMs: 25000
  });

  activeSock = sock;

  if (!sock.authState.creds.registered) {
    const cleanNumber = (config.phone || '').replace(/\D/g, '');
    if (!cleanNumber) {
      stateInfo.status = 'Введи номер телефона и нажми «Запустить»';
      return;
    }
    setTimeout(async () => {
      try {
        const code = await sock.requestPairingCode(cleanNumber);
        stateInfo.pairingCode = code;
        stateInfo.status = 'Введи код в WhatsApp -> Связанные устройства';
        console.log(`🔑 КОД ПРИВЯЗКИ: ${code}`);
      } catch (err) {
        stateInfo.status = `Ошибка кода: ${err.message}`;
      }
    }, 2500);
  }

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect } = update;

    if (connection === 'open') {
      stateInfo.connected = true;
      stateInfo.pairingCode = '';
      stateInfo.status = 'Подключено и работает';
      console.log('✅ Подключено к WhatsApp!');

      try {
        const groups = await sock.groupFetchAllParticipating();
        const list = Object.values(groups);
        const found = list.find((g) =>
          (g.subject || '').toLowerCase().includes((config.groupName || '').toLowerCase())
        );
        if (found) {
          stateInfo.targetGroupJid = found.id;
          stateInfo.groupFound = found.subject;
          console.log(`🎯 Группа найдена: ${found.subject}`);
        } else {
          stateInfo.targetGroupJid = null;
          stateInfo.groupFound = 'Не найдена';
        }
      } catch (err) {
        console.error('Ошибка поиска групп:', err.message);
      }

      setupCron();
    }

    if (connection === 'close') {
      stateInfo.connected = false;
      const code = lastDisconnect?.error?.output?.statusCode;
      const shouldReconnect = code !== DisconnectReason.loggedOut;
      stateInfo.status = shouldReconnect
        ? `Переподключение (код ${code || '...'})...`
        : 'Выход из аккаунта. Нажми «Сбросить сессию».';

      if (shouldReconnect) {
        reconnectTimer = setTimeout(startBot, 3000);
      }
    }
  });
}

const HTML = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>WA AutoPlus</title>
<style>
  * { box-sizing: border-box; font-family: system-ui, -apple-system, sans-serif; }
  body { margin: 0; background: #07140d; color: #e8fff1; display: flex; justify-content: center; padding: 18px; }
  .card { width: 100%; max-width: 420px; background: #0d2217; border: 1.5px solid #22c55e; border-radius: 16px; padding: 20px; box-shadow: 0 10px 30px rgba(0,0,0,0.5); }
  h1 { margin: 0 0 14px; font-size: 20px; color: #4ade80; text-align: center; }
  .badge { padding: 10px; border-radius: 10px; background: #143624; border: 1px solid #22c55e55; font-size: 13px; margin-bottom: 14px; line-height: 1.4; }
  .code-box { display: none; text-align: center; background: #052e16; border: 2px dashed #4ade80; border-radius: 12px; padding: 14px; margin-bottom: 14px; }
  .code-val { font-size: 28px; font-weight: 800; letter-spacing: 3px; color: #86efac; margin: 6px 0; }
  label { display: block; font-size: 12px; color: #86efac; margin: 10px 0 4px; }
  input { width: 100%; padding: 10px 12px; border-radius: 10px; border: 1px solid #22c55e; background: #07140d; color: #fff; font-size: 15px; }
  .row { display: flex; gap: 10px; }
  .row > div { flex: 1; }
  button { width: 100%; margin-top: 12px; padding: 12px; border: none; border-radius: 10px; font-size: 15px; font-weight: 700; cursor: pointer; }
  .btn-main { background: #22c55e; color: #052e16; }
  .btn-test { background: #14532d; color: #bbf7d0; border: 1px solid #22c55e; font-size: 14px; padding: 10px; }
  .btn-copy { background: #16a34a; color: #fff; margin-top: 8px; padding: 8px; font-size: 13px; }
  .btn-danger { background: #7f1d1d; color: #fecaca; margin-top: 8px; font-size: 13px; padding: 9px; }
</style>
</head>
<body>
<div class="card">
  <h1>WA AutoPlus</h1>
  <div class="badge" id="statusBox">Загрузка...</div>

  <div class="code-box" id="codeBox">
    <div style="font-size:12px;color:#bbf7d0;">Введи в WhatsApp → Связанные устройства → По номеру:</div>
    <div class="code-val" id="codeVal">----</div>
    <button class="btn-copy" onclick="copyCode()">Скопировать код</button>
  </div>

  <label>Номер телефона (без +)</label>
  <input id="phone" placeholder="380961234567">

  <label>Название группы</label>
  <input id="groupName" placeholder="3/3 2027">

  <div class="row">
    <div>
      <label>Время (Киев)</label>
      <input id="time" type="time" value="06:00">
    </div>
    <div>
      <label>Разброс (мин)</label>
      <input id="maxDelayMin" type="number" min="0" max="30" value="4">
    </div>
  </div>

  <label>Текст сообщения</label>
  <input id="message" value="+">

  <button class="btn-main" onclick="saveAndStart()">Сохранить и запустить</button>
  <button class="btn-test" onclick="sendTest()">Отправить тестовый + сейчас</button>
  <button class="btn-danger" onclick="resetSession()">Сбросить сессию WhatsApp</button>
</div>

<script>
  let loaded = false;
  let currentGroup = '';

  async function refresh() {
    const r = await fetch('/api/status');
    const d = await r.json();
    currentGroup = d.state.groupFound || '';

    if (!loaded) {
      document.getElementById('phone').value = d.config.phone || '';
      document.getElementById('groupName').value = d.config.groupName || '3/3 2027';
      document.getElementById('time').value = d.config.time || '06:00';
      document.getElementById('maxDelayMin').value = d.config.maxDelayMin ?? 4;
      document.getElementById('message').value = d.config.message || '+';
      loaded = true;
    }
    const lines = [
      '<b>Статус:</b> ' + d.state.status,
      d.state.groupFound ? '<b>Группа:</b> ' + d.state.groupFound : '',
      d.state.lastSent ? '<b>Последний +:</b> ' + d.state.lastSent : ''
    ].filter(Boolean);
    document.getElementById('statusBox').innerHTML = lines.join('<br>');

    const cb = document.getElementById('codeBox');
    if (d.state.pairingCode) {
      cb.style.display = 'block';
      document.getElementById('codeVal').textContent = d.state.pairingCode;
    } else {
      cb.style.display = 'none';
    }
  }

  async function saveAndStart() {
    await fetch('/api/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: document.getElementById('phone').value.trim(),
        groupName: document.getElementById('groupName').value.trim(),
        time: document.getElementById('time').value.trim(),
        maxDelayMin: Number(document.getElementById('maxDelayMin').value) || 0,
        message: document.getElementById('message').value.trim() || '+'
      })
    });
    refresh();
  }

  async function sendTest() {
    const target = currentGroup || document.getElementById('groupName').value.trim();
    const msg = document.getElementById('message').value.trim() || '+';
    if (!confirm('Отправить "' + msg + '" прямо сейчас в группу "' + target + '"?')) return;

    const r = await fetch('/api/test', { method: 'POST' });
    const d = await r.json();
    alert(d.ok ? '✅ Отправлено!' : '❌ Ошибка: ' + d.error);
    refresh();
  }

  async function resetSession() {
    if (!confirm('Удалить текущую привязку WhatsApp?')) return;
    await fetch('/api/reset', { method: 'POST' });
    refresh();
  }

  function copyCode() {
    const val = document.getElementById('codeVal').textContent;
    navigator.clipboard.writeText(val);
    alert('Код скопирован: ' + val);
  }

  refresh();
  setInterval(refresh, 2500);
</script>
</body>
</html>`;

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(HTML);
  }
  if (req.method === 'GET' && req.url === '/api/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ config, state: stateInfo }));
  }
  if (req.method === 'POST' && req.url === '/api/start') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        config = { ...config, ...JSON.parse(body) };
        saveConfig();
        startBot();
      } catch (_) {}
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    return;
  }
  if (req.method === 'POST' && req.url === '/api/test') {
    if (!activeSock || !stateInfo.connected) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'WhatsApp ещё не подключён' }));
    }
    if (!stateInfo.targetGroupJid) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'Группа не найдена. Нажми «Сохранить и запустить»' }));
    }
    activeSock
      .sendMessage(stateInfo.targetGroupJid, { text: config.message || '+' })
      .then(() => {
        stateInfo.lastSent = new Date().toLocaleString('ru-RU', { timeZone: config.timezone });
        console.log(`🧪 Тест отправлен: "${config.message || '+'}" в ${stateInfo.groupFound}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      })
      .catch((err) => {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      });
    return;
  }
  if (req.method === 'POST' && req.url === '/api/reset') {
    if (fs.existsSync(AUTH_DIR)) fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    stateInfo = {
      status: 'Сессия сброшена',
      connected: false,
      pairingCode: '',
      groupFound: '',
      targetGroupJid: null,
      lastSent: ''
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true }));
  }
  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🌐 Менюшка открыта: http://localhost:${PORT}\n`);
  if (fs.existsSync(AUTH_DIR)) {
    startBot();
  }
});
  
