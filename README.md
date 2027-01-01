# Tunga AI — BİLSEM & Teknofest Proje Eşleştirme Platformu

KVKK uyumlu, yerel vektör motoru ve tek yönlü anonimleştirme (AR) ile çalışan BİLSEM / Teknofest / TÜBİTAK öğrenci proje takımı eşleştirme uygulaması.

## Mac'te Çalıştırma (3 Adım)

1. **Projeyi indirin ve başlatıcıya izin verin (yalnızca ilk kez):**
   ```bash
   chmod +x start-mac.command
   ```
   Ardından `start-mac.command` dosyasına çift tıklayın (veya terminalden `npm install && npm run build && NODE_ENV=production npm start` çalıştırın). Uygulama `http://localhost:3000` adresinde otomatik açılır.

2. **Tailscale üzerinden Strata bağlantısını kaydedin:**
   Sağ üstteki **Bağlantı Ayarları** penceresini açın, sunucunun Tailscale MagicDNS adresini (`https://sunucu.tailxxxx.ts.net/v1` veya `http://sunucu.tailxxxx.ts.net:8080/v1`) ve `sk-strata-...` anahtarınızı girip **Test Et & Modeli Bul** → **Bağlantıyı Kaydet** adımlarını tamamlayın. Ayarlar yalnızca bu Mac'te git dışındaki `.local-config.json` dosyasında tutulur; Strata etkinleştirildiğinde otomatik olarak buluta geri dönülmez.

3. **Gerçek CSV'yi yükleyip eşleştirin:**
   **Veri İçe Aktar & Kurallar** ekranından **Demo Öğrencilerini Temizle** düğmesine basın, Apple Numbers `.csv` veya `.xlsx` dosyanızı yükleyip sütunları eşleştirin ve **Eşleştirme Merkezi**'nden 1-thread sıralı eşleştirmeyi başlatın.

## Otomatik Güncelleme

`start-mac.command` her açılışta GitHub deposunda yeni sürüm olup olmadığını kontrol eder, yalnızca `package.json` değiştiyse `npm install` çalıştırır ve aksi halde saniyeler içinde güncelleyip başlar. Uygulama içinden **Bağlantı Ayarları → Güncelleme** sekmesiyle de tek tıkla **Şimdi Güncelle** yapabilirsiniz (yerel `data/store.json` ve `.local-config.json` dosyalarınız hiçbir zaman silinmez).

## Gizlilik Notları

- Tüm gerçek kimlikler, iletişim bilgileri ve takımlar yerel `./data/store.json` dosyasında tutulur.
- `data/` ve `.local-config.json` dosyaları `.gitignore` içindedir.
- Uzak Strata sunucusuna yalnızca rastgele `CAND_xxxx` kodları, temizlenmiş proje metinleri ve en ilgili 3–4 yönetmelik parçası gönderilir.
