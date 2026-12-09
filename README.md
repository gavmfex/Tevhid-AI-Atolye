# Tevhid AI Atölye

Oyun geliştirirken yapay zekâ sohbetlerini, planları, yapılacakları ve varlıkları kendi bilgisayarınızda yönetir.

## İndirme ve kurulum

[GitHub sürümlerinden](https://github.com/gavmfex/Tevhid-AI-Atolye/releases/latest) işletim sisteminize uygun dosyayı seçin.

- **Windows x64**. `Windows-x64-setup.exe` ile biten kurulum dosyasını çalıştırın. Mevcut kurulumun üzerine güncelleyebilirsiniz.
- **macOS**. Apple Silicon için `macOS-arm64.dmg`, Intel için `macOS-x64.dmg` dosyasını açıp uygulamayı Uygulamalar klasörüne taşıyın. İlk açılışta sağ tıklayıp **Aç** seçeneğini deneyin. Engellenirse açmayı denedikten sonra **Sistem Ayarları → Gizlilik ve Güvenlik → Yine de Aç** yolunu kullanın. [Apple açma adımları](https://support.apple.com/en-us/102445)

Kurulum dosyalarında yayıncı imzası ve macOS için Apple noter onayı bulunmuyor. Dosyanın SHA-256 değerini sürüm sayfasından doğrulayabilirsiniz.

İlk kurulum Belgeler klasöründe boş bir çalışma alanı oluşturur. Bağlantılar ekranından kendi hesabınızı bağlayabilir ve projelerinizi ekleyebilirsiniz. Güncellemeler mevcut çalışma alanını kullanır.

## Kaynaktan derleme ve geliştirme

Git, Node.js 22.20 veya daha yeni bir sürüm ve güncel kararlı Rust gerekir. Masaüstü paketleri için Windows x64'te MSVC C++ Build Tools ve WebView2, macOS'ta Xcode Command Line Tools kullanın. [Tauri sistem gereksinimleri](https://v2.tauri.app/start/prerequisites/)

```sh
git clone https://github.com/gavmfex/Tevhid-AI-Atolye.git
cd Tevhid-AI-Atolye
npm ci
npm --prefix desktop/service ci
npm run build
npm run desktop:service
```

Tarayıcıda servisin yazdırdığı yerel çalışma alanı adresini açın. Kaynakları değiştirdikten sonra arayüzü yeniden derlemek için `npm run build` kullanın. Testleri `npm test` ve `npm run test:template` ile çalıştırın.

Kurulum paketi oluşturmak için Windows x64'te `npm run desktop:build -- --bundles nsis`, macOS'ta `npm run desktop:build -- --bundles app,dmg` komutunu kendi işletim sisteminizde çalıştırın.

## Lisans

Tevhid AI Atölye [MIT lisansı](LICENSE) ile sunulur. Üçüncü taraf bileşenleri için [lisans bildirimlerine](THIRD_PARTY_NOTICES.md) bakın.
