# TON Marketplace + Admin (Cloudflared Tunnel)

Полностью статичный фронт + лёгкий Node-сервер. Всё хранится в JSON-файлах
в каталоге `data/`. Без БД, без билда. Раздаётся наружу через cloudflared
quick tunnel, скрипт `start.sh` поднимает всё одной командой и печатает
публичные ссылки.

## Что внутри

- `/`        — главная (как было: TON Connect + Google Auth + табы), к ней добавлены: USD-баланс, виброотклик, авто-уведомление админу о визите.
- `/shop`   — маркетплейс. Карточки товаров (картинка/описание/цена). Покупка через TON или с баланса. Депозиты — TON (от $15) или RUB/UAH (через админа).
- `/admin`  — админ-панель (логин/пароль из `config.json`): добавление товаров, управление балансами, заявки на пополнение, заказы.

## Конфиг — всё в `config.json`

```jsonc
{
  "server":     { "port": 8787, "host": "127.0.0.1" },
  "admin":      { "username": "admin", "password": "...", "sessionSecret": "..." },
  "telegram":   { "botToken": "...", "adminChatId": "...",
                  "notifyOnVisit": true, "notifyOnPurchase": true, "notifyOnDeposit": true },
  "payments":   { "minUsd": 15, "tonWallet": "UQ...",
                  "tonRateApi": "https://tonapi.io/v2/rates?tokens=ton&currencies=usd",
                  "rateInfoUrl": "https://www.coingecko.com/en/coins/toncoin",
                  "manualMethods": [ { "id": "rub_card", "label": "Рубли (карта РФ)", ... } ] },
  "warnings":   { "beforePayment": "..." }
}
```

- `telegram.botToken` + `adminChatId` — на каждый визит/покупку/депозит бот шлёт админу полное сообщение (страница, IP, UA, баланс, реферер, screen, tz, lang, platform).
- `payments.minUsd: 15` — минимальная сумма для оплаты TON. Ниже — только через баланс.
- `payments.tonRateApi` / `rateInfoUrl` — где брать курс / куда вести «смотреть курс».
- `payments.manualMethods` — рубли/гривны: пользователь оставляет заявку, админ зачисляет.

## Запуск

Зависимости на машине: `node`, `npm`, [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).

```bash
chmod +x start.sh
./start.sh
```

Скрипт:
1. ставит `npm install` при первом запуске,
2. поднимает Node-сервер на порту из конфига,
3. открывает quick-tunnel cloudflared,
4. печатает ссылки:
   - `https://<...>.trycloudflare.com/`        — главная
   - `https://<...>.trycloudflare.com/shop`    — маркетплейс
   - `https://<...>.trycloudflare.com/admin`   — админка

Ctrl+C — корректно гасит сервер и туннель.

## Виброотклик

- Android / большинство браузеров — `navigator.vibrate(...)`.
- iOS Safari — лёгкий тик через `AudioContext` (iOS не даёт прямой vibrate API).
- Telegram WebApp — нативный `HapticFeedback`.
- Привязывается автоматически ко всему с классом `.haptic`.

## Предупреждение перед оплатой

Модалка покупки и депозита показывает баннер: «Перед оплатой подготовьте:
название города/посёлка и почтовый индекс». Заявка не отправляется без этих
полей.

## Безопасность (важно)

- Перед публикацией поменяйте `admin.password` и `admin.sessionSecret`.
- TON-«оплата» подтверждается на стороне клиента. Сервер регистрирует заявку
  и шлёт её админу — админ должен сверить транзакцию в TON-обозревателе и
  пометить заказ выполненным. Это сделано намеренно: автосверку транзакций
  без бэкенд-секретов делать небезопасно.
- Cloudflare quick tunnel выдаёт случайный домен на каждый запуск. Для
  постоянного домена настройте именованный туннель cloudflared.

## Файлы

```
config.json
server.js
package.json
start.sh
data/                    # хранилище JSON + загруженные картинки
public/
  index.html             # главная (1в1 как была + баланс/виброотклик/пинг)
  shop.html / shop.js
  admin.html / admin.js
  styles.css
  common.js              # haptics + visit-ping + balance
  app.js                 # старая логика главной (TON Connect + Google)
  icon.svg
  tonconnect-manifest.json
```
