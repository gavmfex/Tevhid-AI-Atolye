# Tevhid AI Atölye

Yapay zekâ ajanlarıyla (Claude Code, Codex) yürüttüğünüz her türlü projenin (yazılım, web sitesi, yazı, araştırma, tasarım, oyun) sohbetlerini, planlarını, yapılacaklarını ve varlıklarını kendi bilgisayarınızda yönetir. Oyun projeleri için Unity, Blender ve Android emülatörü bağlantıları da vardır.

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

## English

Tevhid AI Atölye is a desktop workshop for building games with AI agents. It keeps your Claude Code and Codex chats, plans, to-do lists, mockups, prototypes and assets together on your own computer.

- **Download**: pick the file for your system from the [latest release](https://github.com/gavmfex/Tevhid-AI-Atolye/releases/latest) (`Windows-x64-setup.exe`, or `macOS-arm64.dmg` / `macOS-x64.dmg`). The installers are not code-signed or notarised; check the SHA-256 on the release page.
- **First run**: an empty workspace is created in your Documents folder. Sign in to Claude Code and/or Codex with your own accounts on the Connections screen, then add your project folders.
- **Updates**: the app checks the public GitHub releases by itself; no GitHub sign-in is needed.
- **From source**: see the build steps above (Node.js 22.20+, current stable Rust). Run the tests with `npm test`.

Changes are listed in [CHANGELOG.md](CHANGELOG.md). Licensed under [MIT](LICENSE).

## Lisans

Tevhid AI Atölye [MIT lisansı](LICENSE) ile sunulur. Üçüncü taraf bileşenleri için [lisans bildirimlerine](THIRD_PARTY_NOTICES.md) bakın.
