# 🚕 Taxi Fare Checker

Приложение для водителей такси — мгновенная оценка стоимости поездки по всем сервисам.

**Демо:** [https://dmitriypavlov1609-code.github.io/taxi-fare-checker/](https://dmitriypavlov1609-code.github.io/taxi-fare-checker/)

## Как это работает

1. Водитель получает заказ (Точка А → Точка Б)
2. Маршрут вводится в приложение или отправляется Telegram-боту
3. Система рассчитывает стоимость по всем сервисам такси (Яндекс Go, Uber, Ситимобил, Bolt)
4. Водитель видит сравнение цен и выбирает лучший вариант

## Компоненты

### Web-приложение (`/frontend`)
- Интерактивная карта (Leaflet + OpenStreetMap)
- Геокодинг адресов (Nominatim)
- Расчёт стоимости по 4 тарифам (Эконом, Комфорт, Бизнес, Премиум)
- Сравнение цен по сервисам
- Учёт повышенного спроса по времени суток
- Симуляция входящих заказов
- Превью сообщения Telegram-бота

### Telegram Bot (`/bot`)
- Пошаговый ввод маршрута
- Быстрый расчёт: `Тверская 1 - Арбат 10`
- Команда `/quick Откуда - Куда`
- Поддержка геолокации
- Выбор тарифа
- Inline-кнопки для обновления

## Запуск

### Frontend
```bash
cd frontend
npm install
npm run dev
```

### Telegram Bot
```bash
cd bot
npm install
cp .env.example .env
# Вставьте токен бота от @BotFather в .env
npm start
```

## Получение токена бота

1. Откройте [@BotFather](https://t.me/BotFather) в Telegram
2. Отправьте `/newbot`
3. Укажите имя и username бота
4. Скопируйте токен в файл `bot/.env`

## Технологии

- **Frontend:** React, Vite, Tailwind CSS, Leaflet
- **Bot:** Node.js, node-telegram-bot-api
- **Геокодинг:** Nominatim (OpenStreetMap)
- **Деплой:** GitHub Pages
