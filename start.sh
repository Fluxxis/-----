#!/usr/bin/env bash
# start.sh
# 1) Запускает Node-сервер (маркетплейс + админка)
# 2) Поднимает cloudflared tunnel (quick tunnel) и парсит публичный URL
# 3) Печатает прямые ссылки на магазин и админ-панель
#
# Требования:
#   - node, npm                 (https://nodejs.org)
#   - cloudflared               (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
#
# Конфиг — в config.json (порт, бот-токен, админ креденшелы и т.д.).

set -euo pipefail

cd "$(dirname "$0")"

CONFIG="${CONFIG:-./config.json}"
LOG_DIR="./data/logs"
mkdir -p "$LOG_DIR"

# Парсим порт из конфига (без зависимостей: используем node)
PORT="$(node -e "process.stdout.write(String(require('${CONFIG}').server.port||8787))")"
HOST="$(node -e "process.stdout.write(String(require('${CONFIG}').server.host||'127.0.0.1'))")"
CF_BIN="$(node -e "process.stdout.write(String(require('${CONFIG}').cloudflared?.binary||'cloudflared'))")"

echo "==> Конфиг: $CONFIG"
echo "==> Локальный сервер будет: http://${HOST}:${PORT}"

# Установка зависимостей при первом запуске
if [ ! -d node_modules ]; then
  echo "==> npm install"
  npm install --omit=dev --no-audit --no-fund
fi

# Проверка cloudflared
if ! command -v "$CF_BIN" >/dev/null 2>&1; then
  echo "ОШИБКА: cloudflared не найден. Установите: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  exit 1
fi

# Чистим старые pid'ы
SERVER_PID=""
TUNNEL_PID=""
cleanup() {
  echo
  echo "==> Останавливаю..."
  [ -n "$TUNNEL_PID" ] && kill "$TUNNEL_PID" 2>/dev/null || true
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# 1) Сервер
SERVER_LOG="$LOG_DIR/server.log"
: > "$SERVER_LOG"
node server.js >> "$SERVER_LOG" 2>&1 &
SERVER_PID=$!
echo "==> Node PID: $SERVER_PID  (логи: $SERVER_LOG)"

# Ждём порт
for i in $(seq 1 30); do
  if (echo > "/dev/tcp/127.0.0.1/${PORT}") 2>/dev/null; then break; fi
  sleep 0.3
done

# 2) Cloudflared quick tunnel
TUNNEL_LOG="$LOG_DIR/cloudflared.log"
: > "$TUNNEL_LOG"
"$CF_BIN" tunnel --no-autoupdate --url "http://${HOST}:${PORT}" \
  >> "$TUNNEL_LOG" 2>&1 &
TUNNEL_PID=$!
echo "==> cloudflared PID: $TUNNEL_PID  (логи: $TUNNEL_LOG)"

# 3) Парсим публичный URL
PUBLIC_URL=""
for i in $(seq 1 60); do
  if [ -s "$TUNNEL_LOG" ]; then
    PUBLIC_URL="$(grep -Eo 'https://[a-zA-Z0-9.-]+\.trycloudflare\.com' "$TUNNEL_LOG" | head -n1 || true)"
    if [ -n "$PUBLIC_URL" ]; then break; fi
  fi
  sleep 0.5
done

echo
echo "================================================================"
if [ -n "$PUBLIC_URL" ]; then
  echo "  Публичный URL:  $PUBLIC_URL"
  echo "  ── Главная:     $PUBLIC_URL/"
  echo "  ── Маркетплейс: $PUBLIC_URL/shop"
  echo "  ── Админка:     $PUBLIC_URL/admin"
else
  echo "  Не удалось распарсить публичный URL. Смотрите $TUNNEL_LOG"
  echo "  Локально:       http://${HOST}:${PORT}"
fi
echo "================================================================"
echo "  Логи:"
echo "    server     : $SERVER_LOG"
echo "    cloudflared: $TUNNEL_LOG"
echo "  Ctrl+C — остановить."
echo "================================================================"

# Поток логов в консоль
tail -F "$SERVER_LOG" "$TUNNEL_LOG"
