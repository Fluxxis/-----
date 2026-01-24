# TON + Google Auth Demo (static)

Это простой сайт:
- вкладки (2 меню пустые)
- вкладка «Профиль»: вход через Google (Firebase Auth)
- внизу: Connect Wallet (TON Connect UI)
- сверху: баланс TON по подключенному адресу

## ВАЖНО
1) Без твоего Firebase config Google вход НЕ заработает.
2) Баланс берётся через публичный tonapi.io. Если словишь CORS/лимиты — делай backend-прокси.

## Быстрый запуск локально
Открой index.html через локальный сервер (не двойным кликом), иначе некоторые браузеры режут модульные импорты.

Например:
- VS Code -> Live Server
или
- `python -m http.server 5173`

## Развёртывание на Vercel
Это статик. Закинь файлы как Static / Other.
После деплоя:
- В Firebase -> Authentication -> Settings -> Authorized domains добавь домен Vercel
- В app.js вставь FIREBASE_CONFIG
- В tonconnect-manifest.json поставь реальный url/name/iconUrl (и пути terms/privacy если нужно)

## Файлы
- index.html
- styles.css
- app.js
- tonconnect-manifest.json
- icon.svg
