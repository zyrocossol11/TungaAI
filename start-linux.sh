#!/usr/bin/env bash
set -e

cd "$(dirname "$0")"

echo "Tunga AI — BİLSEM & Teknofest Yerel Başlatıcı (Linux)"
echo "-----------------------------------------------------"

if ! command -v node >/dev/null 2>&1; then
  echo "Hata: Node.js bulunamadı. Lütfen Node.js 20+ kurun: https://nodejs.org"
  read -r -p "Kapatmak için Enter tuşuna basın..."
  exit 1
fi

calc_deps_hash() {
  if command -v sha256sum >/dev/null 2>&1; then
    { cat package.json 2>/dev/null; cat package-lock.json 2>/dev/null; } | sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    { cat package.json 2>/dev/null; cat package-lock.json 2>/dev/null; } | shasum -a 256 | awk '{print $1}'
  else
    echo "nohash"
  fi
}

AUTO_APPLY=1
if [ -f ".update-config.json" ] && grep -q '"autoApplyOnLaunch":[[:space:]]*false' .update-config.json; then
  AUTO_APPLY=0
fi

AUTO_CHECK=1
if [ -f ".update-config.json" ] && grep -q '"autoCheckOnLaunch":[[:space:]]*false' .update-config.json; then
  AUTO_CHECK=0
fi

# 1) Optional automatic git update check (never touches data/ or .local-config.json)
if [ "$AUTO_CHECK" -eq 1 ] && [ -d ".git" ] && command -v git >/dev/null 2>&1; then
  BRANCH="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  if git remote get-url origin >/dev/null 2>&1; then
    echo "0/3 Güncellemeler kontrol ediliyor..."
    if git fetch --quiet origin "$BRANCH" 2>/dev/null; then
      BEHIND="$(git rev-list --count "HEAD..origin/$BRANCH" 2>/dev/null || echo 0)"
      if [ "$BEHIND" -gt 0 ] && [ "$AUTO_APPLY" -eq 1 ]; then
        if [ -z "$(git status --porcelain --untracked-files=no 2>/dev/null)" ]; then
          echo "    $BEHIND yeni güncelleme bulundu, otomatik indiriliyor..."
          git pull --ff-only origin "$BRANCH" || echo "    Uyarı: Hızlı güncelleme uygulanamadı, mevcut sürümle devam ediliyor."
        else
          echo "    Yerel kod değişikliği var; otomatik güncelleme atlandı."
        fi
      elif [ "$BEHIND" -gt 0 ]; then
        echo "    $BEHIND yeni güncelleme mevcut (Yönetim Paneli → Bağlantı & Güncelleme bölümünden yükleyebilirsiniz)."
      fi
    fi
  fi
fi

# 2) Run npm install ONLY if node_modules is missing OR package.json/lock hash changed
CURRENT_HASH="$(calc_deps_hash)"
SAVED_HASH=""
if [ -f ".deps-hash" ]; then
  SAVED_HASH="$(cat .deps-hash)"
fi

if [ ! -d "node_modules" ] || [ "$CURRENT_HASH" != "$SAVED_HASH" ]; then
  echo "1/3 Paketler güncelleniyor (npm install)..."
  npm install --no-audit --no-fund
  echo "$CURRENT_HASH" > .deps-hash
else
  echo "1/3 Paketler güncel (npm install atlandı)."
fi

# 3) Build app
echo "2/3 Uygulama derleniyor (npm run build)..."
npm run build

echo "3/3 Yerel sunucu başlatılıyor: http://localhost:3000"
if command -v xdg-open >/dev/null 2>&1; then
  (sleep 2 && xdg-open "http://localhost:3000" >/dev/null 2>&1) &
fi

# Restart loop: exit code 75 means the in-app updater pulled & rebuilt a new version
while true; do
  set +e
  NODE_ENV=production npm start
  EXIT_CODE=$?
  set -e
  if [ "$EXIT_CODE" -eq 75 ]; then
    echo "-----------------------------------------------------"
    echo "Güncelleme uygulandı, Tunga AI yeniden başlatılıyor..."
    calc_deps_hash > .deps-hash
    continue
  fi
  exit "$EXIT_CODE"
done
