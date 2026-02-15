require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const StaticMaps = require('staticmaps');
const fs = require('fs');
const os = require('os');

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
if (!TOKEN) {
  console.error('TELEGRAM_BOT_TOKEN не задан. Создайте файл .env на основе .env.example');
  process.exit(1);
}

const bot = new TelegramBot(TOKEN, { polling: true });

// ─── TAXI SERVICES (актуальные для РФ, 2024-2025) ────────────────────────────

const TAXI_SERVICES = [
  { id: 'yandex',    name: 'Яндекс Go',  emoji: '🟡', baseFare: 99,  perKm: 15, perMin: 9, minFare: 199 },
  { id: 'citymobil', name: 'Ситимобил',  emoji: '🟢', baseFare: 89,  perKm: 12, perMin: 7, minFare: 169 },
  { id: 'gett',      name: 'Gett',       emoji: '🟠', baseFare: 109, perKm: 14, perMin: 8, minFare: 219 },
  { id: 'maxim',     name: 'Максим',     emoji: '🔵', baseFare: 59,  perKm: 10, perMin: 6, minFare: 129 },
];

const TARIFFS = [
  { id: 'economy',  name: 'Эконом',  multiplier: 1.0 },
  { id: 'comfort',  name: 'Комфорт', multiplier: 1.4 },
  { id: 'business', name: 'Бизнес',  multiplier: 2.2 },
  { id: 'premium',  name: 'Премиум', multiplier: 3.0 },
];

// ─── OSRM ROUTING ────────────────────────────────────────────────────────────

async function getRoute(fromLat, fromLng, toLat, toLng) {
  const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
    return null;
  }
  const route = data.routes[0];
  return {
    distanceKm: Math.round(route.distance / 100) / 10,   // metres → km, 1 decimal
    durationMin: Math.round(route.duration / 60),          // seconds → minutes
    geometry: route.geometry,                               // GeoJSON LineString
  };
}

// ─── FARE CALCULATION ────────────────────────────────────────────────────────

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

// ─── STATIC MAP GENERATION ──────────────────────────────────────────────────

async function generateRouteMap(from, to, geometry) {
  const map = new StaticMaps({
    width: 800,
    height: 500,
    paddingX: 60,
    paddingY: 60,
    tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  });

  // Draw route line
  if (geometry && geometry.coordinates && geometry.coordinates.length > 0) {
    const coords = geometry.coordinates.map(([lng, lat]) => [lng, lat]);
    map.addLine({
      coords,
      color: '#e94560',
      width: 4,
    });
  }

  // Markers using built-in text markers
  map.addText({
    coord: [from.lng, from.lat],
    text: 'A',
    size: 18,
    color: '#FFFFFF',
    width: 1,
    fill: '#e94560',
    anchor: 'middle',
  });

  map.addText({
    coord: [to.lng, to.lat],
    text: 'B',
    size: 18,
    color: '#FFFFFF',
    width: 1,
    fill: '#00c853',
    anchor: 'middle',
  });

  await map.render();
  const tmpFile = `${os.tmpdir()}/taxi-route-${Date.now()}.png`;
  await map.image.save(tmpFile);
  return tmpFile;
}

// ─── GEOCODING (Nominatim) ──────────────────────────────────────────────────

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
    `📏 Расстояние рассчитывается по реальным дорогам \\(OSRM\\)\n` +
    `🗺 Карта маршрута отправляется вместе с ценами`,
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

async function calculateAndSend(chatId, state) {
  // Get real route from OSRM
  const route = await getRoute(state.from.lat, state.from.lng, state.to.lat, state.to.lng);

  if (!route) {
    return bot.sendMessage(chatId, '❌ Не удалось построить маршрут. Попробуйте другие адреса.');
  }

  const { distanceKm, durationMin, geometry } = route;
  const fares = calculateFares(distanceKm, durationMin, state.tariff);
  const surge = getSurge();

  // Generate and send route map
  try {
    const mapFile = await generateRouteMap(state.from, state.to, geometry);
    await bot.sendPhoto(chatId, mapFile, {
      caption: `📍 ${state.from.name} → ${state.to.name}\n📏 ${distanceKm} км по дорогам  •  ⏱ ~${durationMin} мин`,
    });
    // Clean up temp file
    fs.unlink(mapFile, () => {});
  } catch (err) {
    console.error('Map generation error:', err.message);
    // Continue without map — still send fares
  }

  // Build fare message
  let msg = `🚕 *Расчёт стоимости поездки*\n\n`;
  msg += `📍 Откуда: ${state.from.name}\n`;
  msg += `🏁 Куда: ${state.to.name}\n`;
  msg += `📏 Расстояние: ${distanceKm} км (по дорогам)\n`;
  msg += `⏱ Время: ~${durationMin} мин\n`;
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
console.log('Маршруты — OSRM (реальные дороги)');
console.log('Ожидание сообщений...');
