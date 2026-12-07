# Tevhid AI Stüdyo

Oyun geliştirirken yapay zekâ sohbetlerini, planları, yapılacakları ve varlıkları kendi bilgisayarınızda yönetir.

## İndirme ve kurulum

[GitHub sürümlerinden](https://github.com/gavmfex/Tevhid-AI-Studyo/releases/latest) işletim sisteminize uygun dosyayı seçin.

- **Windows x64**. `Windows-x64-setup.exe` ile biten kurulum dosyasını çalıştırın. Mevcut kurulumun üzerine güncelleyebilirsiniz.
- **macOS**. Apple Silicon için `macOS-arm64.dmg`, Intel için `macOS-x64.dmg` dosyasını açıp uygulamayı Uygulamalar klasörüne taşıyın. İlk açılışta sağ tıklayıp **Aç** seçeneğini deneyin. Engellenirse açmayı denedikten sonra **Sistem Ayarları → Gizlilik ve Güvenlik → Yine de Aç** yolunu kullanın. [Apple açma adımları](https://support.apple.com/en-us/102445)

Kurulum dosyalarında yayıncı imzası ve macOS için Apple noter onayı bulunmuyor. Dosyanın SHA-256 değerini sürüm sayfasından doğrulayabilirsiniz.

İlk kurulum Belgeler klasöründe boş bir çalışma alanı oluşturur. Bağlantılar ekranından kendi hesabınızı bağlayabilir ve projelerinizi ekleyebilirsiniz. Güncellemeler mevcut çalışma alanını kullanır.

## Kaynaktan derleme

Node.js 22, Git ve Rust gerekir. Windows'ta MSVC ve WebView2, macOS'ta Xcode Command Line Tools gerekir. Uygun işletim sisteminde `npm ci` ve `npm run desktop:build` komutlarını çalıştırın.
