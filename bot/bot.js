require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN не задан. Создайте файл .env на основе .env.example');
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });

// ─── FARE CALCULATION (same logic as frontend) ──────────────────────────────

const TAXI_SERVICES = [
  { id: 'yandex', name: 'Яндекс Go', emoji: '🟡', baseFare: 99, perKm: 12, perMin: 8, minFare: 199 },
  { id: 'uber', name: 'Uber', emoji: '⚫', baseFare: 89, perKm: 14, perMin: 7, minFare: 179 },
  { id: 'citymobil', name: 'Ситимобил', emoji: '🟢', baseFare: 79, perKm: 10, perMin: 6, minFare: 149 },
  { id: 'bolt', name: 'Bolt', emoji: '⚡', baseFare: 69, perKm: 11, perMin: 7, minFare: 159 },
];

const TARIFFS = [
  { id: 'economy', name: 'Эконом', multiplier: 1.0 },
  { id: 'comfort', name: 'Комфорт', multiplier: 1.4 },
  { id: 'business', name: 'Бизнес', multiplier: 2.2 },
  { id: 'premium', name: 'Премиум', multiplier: 3.0 },
];

function haversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateDuration(distanceKm) {
  const avgSpeed = distanceKm < 5 ? 20 : distanceKm < 15 ? 30 : 40;
  return Math.round((distanceKm / avgSpeed) * 60);
}

function getSurge() {
  const hour = new Date().getHours();
  if ((hour >= 7 && hour <= 9) || (hour >= 17 && hour <= 20)) return 1.3;
  if (hour >= 22 || hour <= 5) return 1.5;
  return 1.0;
}

function calculateFares(distanceKm, durationMin, tariff) {
  const surge = getSurge();
  return TAXI_SERVICES.map(s => {
    const raw = (s.baseFare + s.perKm * distanceKm + s.perMin * durationMin) * tariff.multiplier * surge;
    const fare = Math.max(s.minFare * tariff.multiplier, Math.round(raw / 10) * 10);
    return { ...s, fare, surge };
  }).sort((a, b) => a.fare - b.fare);
}

async function geocode(query) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1&countrycodes=ru&accept-language=ru`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.length === 0) return null;
  return {
    lat: parseFloat(data[0].lat),
    lng: parseFloat(data[0].lon),
    name: data[0].display_name.split(',').slice(0, 2).join(',').trim(),
  };
}

// ─── USER STATE ─────────────────────────────────────────────────────────────

const userState = {};

function getState(chatId) {
  if (!userState[chatId]) {
    userState[chatId] = { step: 'idle', from: null, to: null, tariff: TARIFFS[0] };
  }
  return userState[chatId];
}

// ─── BOT COMMANDS ───────────────────────────────────────────────────────────

bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  userState[chatId] = { step: 'idle', from: null, to: null, tariff: TARIFFS[0] };
  bot.sendMessage(chatId,
    `🚕 *Taxi Fare Checker Bot*\n\n` +
    `Я помогу оценить стоимость поездки по разным сервисам такси\\.\n\n` +
    `*Команды:*\n` +
    `/fare \\- Рассчитать стоимость поездки\n` +
    `/quick Откуда \\- Куда \\- Быстрый расчёт\n` +
    `/tariff \\- Выбрать тариф\n` +
    `/help \\- Помощь\n\n` +
    `Или просто отправьте два адреса через дефис:\n` +
    `_Красная площадь \\- Шереметьево_`,
    { parse_mode: 'MarkdownV2' }
  );
});

bot.onText(/\/help/, (msg) => {
  bot.sendMessage(msg.chat.id,
    `📖 *Как пользоваться:*\n\n` +
    `1\\. Отправьте /fare и следуйте инструкциям\n` +
    `2\\. Или отправьте маршрут одним сообщением:\n` +
    `   _Тверская 1 \\- Арбат 10_\n\n` +
    `3\\. Отправьте геолокацию как точку А или Б\n\n` +
    `*Тарифы:* /tariff\n` +
    `Эконом • Комфорт • Бизнес • Премиум\n\n` +
    `⚡ Учитывается повышенный спрос по времени суток`,
    { parse_mode: 'MarkdownV2' }
  );
});

bot.onText(/\/tariff/, (msg) => {
  const chatId = msg.chat.id;
  const state = getState(chatId);
  const keyboard = TARIFFS.map(t => [{
    text: `${t.id === state.tariff.id ? '✅ ' : ''}${t.name} (x${t.multiplier})`,
    callback_data: `tariff_${t.id}`,
  }]);
  bot.sendMessage(chatId, '🚗 Выберите тариф:', {
    reply_markup: { inline_keyboard: keyboard },
  });
});

bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;
  if (data.startsWith('tariff_')) {
    const tariffId = data.replace('tariff_', '');
    const tariff = TARIFFS.find(t => t.id === tariffId);
    if (tariff) {
      getState(chatId).tariff = tariff;
      bot.answerCallbackQuery(query.id, { text: `Тариф: ${tariff.name}` });
      bot.editMessageText(`✅ Тариф установлен: *${tariff.name}* (x${tariff.multiplier})`, {
        chat_id: chatId,
        message_id: query.message.message_id,
        parse_mode: 'Markdown',
      });
    }
  }
});

bot.onText(/\/fare/, (msg) => {
  const chatId = msg.chat.id;
  const state = getState(chatId);
  state.step = 'awaiting_from';
  state.from = null;
  state.to = null;
  bot.sendMessage(chatId,
    '📍 *Шаг 1/2:* Откуда?\n\nВведите адрес точки А или отправьте геолокацию:',
    { parse_mode: 'Markdown' }
  );
});

// Quick fare: /quick Откуда - Куда
bot.onText(/\/quick (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const parts = match[1].split(/\s*[-–—]\s*/);
  if (parts.length < 2) {
    return bot.sendMessage(chatId, '❌ Формат: /quick Адрес 1 - Адрес 2');
  }
  await processRoute(chatId, parts[0].trim(), parts[1].trim());
});

// ─── MESSAGE HANDLER ────────────────────────────────────────────────────────

bot.on('message', async (msg) => {
  const chatId = msg.chat.id;
  const state = getState(chatId);
  const text = msg.text;

  // Skip commands
  if (text && text.startsWith('/')) return;

  // Handle location messages
  if (msg.location) {
    const loc = { lat: msg.location.latitude, lng: msg.location.longitude, name: `📍 ${msg.location.latitude.toFixed(4)}, ${msg.location.longitude.toFixed(4)}` };
    if (state.step === 'awaiting_from') {
      state.from = loc;
      state.step = 'awaiting_to';
      return bot.sendMessage(chatId, `✅ Точка А: ${loc.name}\n\n🏁 *Шаг 2/2:* Куда?\nВведите адрес точки Б:`, { parse_mode: 'Markdown' });
    }
    if (state.step === 'awaiting_to') {
      state.to = loc;
      state.step = 'idle';
      return calculateAndSend(chatId, state);
    }
    return;
  }

  if (!text) return;

  // Check for "А - Б" pattern in a single message
  const routeMatch = text.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (routeMatch && state.step === 'idle') {
    return processRoute(chatId, routeMatch[1].trim(), routeMatch[2].trim());
  }

  // Step-by-step input
  if (state.step === 'awaiting_from') {
    bot.sendMessage(chatId, '🔍 Ищу адрес...');
    const loc = await geocode(text);
    if (!loc) return bot.sendMessage(chatId, '❌ Адрес не найден. Попробуйте ещё раз:');
    state.from = loc;
    state.step = 'awaiting_to';
    return bot.sendMessage(chatId, `✅ Точка А: *${loc.name}*\n\n🏁 *Шаг 2/2:* Куда?\nВведите адрес точки Б:`, { parse_mode: 'Markdown' });
  }

  if (state.step === 'awaiting_to') {
    bot.sendMessage(chatId, '🔍 Ищу адрес...');
    const loc = await geocode(text);
    if (!loc) return bot.sendMessage(chatId, '❌ Адрес не найден. Попробуйте ещё раз:');
    state.to = loc;
    state.step = 'idle';
    return calculateAndSend(chatId, state);
  }
});

// ─── CORE FUNCTIONS ─────────────────────────────────────────────────────────

async function processRoute(chatId, fromText, toText) {
  const state = getState(chatId);
  bot.sendMessage(chatId, '🔍 Ищу маршрут...');

  const [from, to] = await Promise.all([geocode(fromText), geocode(toText)]);
  if (!from) return bot.sendMessage(chatId, `❌ Не удалось найти: "${fromText}"`);
  if (!to) return bot.sendMessage(chatId, `❌ Не удалось найти: "${toText}"`);

  state.from = from;
  state.to = to;
  return calculateAndSend(chatId, state);
}

function calculateAndSend(chatId, state) {
  const dist = haversineDistance(state.from.lat, state.from.lng, state.to.lat, state.to.lng);
  const roadDist = Math.round(dist * 1.3 * 10) / 10;
  const duration = estimateDuration(roadDist);
  const fares = calculateFares(roadDist, duration, state.tariff);
  const surge = getSurge();

  let msg = `🚕 *Расчёт стоимости поездки*\n\n`;
  msg += `📍 Откуда: ${state.from.name}\n`;
  msg += `🏁 Куда: ${state.to.name}\n`;
  msg += `📏 Расстояние: ${roadDist} км\n`;
  msg += `⏱ Время: ~${duration} мин\n`;
  msg += `🚗 Тариф: ${state.tariff.name}\n`;
  if (surge > 1) msg += `⚡ Повышенный спрос: x${surge}\n`;
  msg += `\n💰 *Цены:*\n`;

  fares.forEach((f, i) => {
    const marker = i === 0 ? '✅' : '  ';
    const label = i === 0 ? ' ← лучшая цена' : '';
    msg += `${marker} ${f.emoji} ${f.name}: *${f.fare} ₽*${label}\n`;
  });

  if (fares.length >= 2) {
    const saving = fares[fares.length - 1].fare - fares[0].fare;
    msg += `\n💡 Экономия до ${saving} ₽ с ${fares[0].name}`;
  }

  msg += `\n\n🕐 ${new Date().toLocaleTimeString('ru-RU')}`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '🔄 Обновить цены', callback_data: 'refresh' }],
      [{ text: '📍 Новый маршрут', callback_data: 'new_route' }],
    ],
  };

  bot.sendMessage(chatId, msg, { parse_mode: 'Markdown', reply_markup: keyboard });
}

bot.on('callback_query', (query) => {
  const chatId = query.message.chat.id;
  if (query.data === 'refresh') {
    const state = getState(chatId);
    if (state.from && state.to) {
      bot.answerCallbackQuery(query.id, { text: '🔄 Обновляю...' });
      calculateAndSend(chatId, state);
    }
  }
  if (query.data === 'new_route') {
    const state = getState(chatId);
    state.step = 'awaiting_from';
    state.from = null;
    state.to = null;
    bot.answerCallbackQuery(query.id);
    bot.sendMessage(chatId, '📍 Введите адрес точки А:');
  }
});

console.log('🚕 Taxi Fare Checker Bot запущен!');
console.log('Ожидание сообщений...');
