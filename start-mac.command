#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "Tunga AI — BİLSEM & Teknofest Yerel Başlatıcı"
echo "----------------------------------------------"

if ! command -v node >/dev/null 2>&1; then
  echo "Hata: Node.js bulunamadı. Lütfen Node.js 20+ kurun: https://nodejs.org"
  read -r -p "Kapatmak için Enter tuşuna basın..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "1/3 Bağımlılıklar yükleniyor (npm install)..."
  npm install
else
  echo "1/3 Bağımlılıklar hazır."
fi

echo "2/3 Uygulama derleniyor (npm run build)..."
npm run build

echo "3/3 Yerel sunucu başlatılıyor: http://localhost:3000"
(sleep 2 && open "http://localhost:3000") &

NODE_ENV=production npm start
