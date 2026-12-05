#!/data/data/com.termux/files/usr/bin/bash
set -e

pkg update -y && pkg install -y nodejs curl
mkdir -p ~/wa-bot && cd ~/wa-bot

curl -sL "https://raw.githubusercontent.com/haker6h6-source/WhatsApp-autoplus/main/server.js" -o server.js

if [ ! -f package.json ]; then
  npm init -y
fi

npm install @whiskeysockets/baileys node-cron pino
termux-wake-lock

echo ""
echo "=========================================="
echo "✅ Установка завершена!"
echo "🌐 Открой в браузере: http://localhost:3000"
echo "=========================================="
echo ""

node server.js
