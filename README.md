# Tunga AI — BİLSEM & Teknofest Proje Eşleştirme Platformu

Öğretmenler, idareciler ve danışmanlar için tasarlanmış; şifreli personel girişi, onaylanan takımlara özel yol haritası, doğrudan yapay zeka asistanı ve anonim bulut yedekleme destekli proje takımı eşleştirme uygulaması.

## Platformlara Göre Çalıştırma

### macOS
```bash
chmod +x start-mac.command
./start-mac.command
```
veya Finder'dan `start-mac.command` dosyasına çift tıklayın.

### Linux
```bash
chmod +x start-linux.sh
./start-linux.sh
```

### Windows
`start-windows.bat` dosyasına çift tıklayın veya komut isteminde çalıştırın.

Her üç başlatıcı da Node.js 20+ kuruluysa gerektiğinde `npm install` çalıştırır, uygulamayı derler, `http://localhost:3000` adresini tarayıcıda açar ve uygulama içi güncellemelerden sonra otomatik yeniden başlatır.

## İlk Giriş ve Yönetici Kurulumu

- Uygulama şifre korumalı personel girişiyle açılır.
- İlk çalıştırmada ortam değişkenleri (`ADMIN_USERNAME` ve `ADMIN_PASSWORD`) tanımlanmamışsa ekranda **İlk Yönetici Kurulumu** formu açılır ve kendi yönetici şifrenizi bir kez belirlemenizi ister.
- Yönetici hesabı `.env` üzerinden tanımlanmak istenirse `.env.example` dosyasını referans alarak `ADMIN_USERNAME` ve `ADMIN_PASSWORD` değerlerini sunucu ortamına ekleyebilirsiniz.
- Öğretmen ve personel (Client) hesapları giriş yaptıktan sonra yalnızca **Yönetici** tarafından **Yönetim Paneli** ekranından eklenir, düzenlenir, dosya bazlı yetkilendirilir (**Hepsine İzin Ver** dahil) ve anlık çevrimiçi durumu izlenir.

## Bağlantı Ayarları ve Otomatik Güncelleme

- **Bağlantı Ayarları** (yerel Strata / Tailscale MagicDNS bağlantısı, maskelemesiz yerel mod ve Git güncelleme ayarları) yalnızca **Yönetici** hesabına görünür; öğretmen hesaplarından gizlidir.
- Yerel veriler `./data/store.json` ve `.local-config.json` dosyalarında saklanır ve `.gitignore` içindedir.

## Gizlilik ve Bulut Yedekleme

- Yerel eşleştirme modunda maskelemesiz çalışma seçilse dahi, **Anonim Bulut Yedeği** (Firebase Firestore) içine yalnızca anonim `CAND_xxxx` kodları, takım skorları, roller ve yol haritaları aktarılır; gerçek öğrenci adı, e-posta, telefon veya okul bilgileri hiçbir zaman buluta gönderilmez.
- Onaylanan takımların yarışma/konferans yol haritası için yapılan internet araştırmalarında yalnızca genel yarışma adı ve kategori kullanılır; öğrenci verileri dışarıya gönderilmez.
