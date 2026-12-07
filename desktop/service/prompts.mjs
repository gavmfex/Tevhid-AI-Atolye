import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { say } from './util.mjs';

// Ready-made prompts live in the repository as Markdown so the user and agents can edit
// them: "# Group", then "## Title" followed by the prompt text.
const header = '<!-- Hazır komutlar: Sohbetler penceresindeki ⚡ menüsünde görünür (Ctrl+Shift+K).\n     "# Hızlı" grubundakiler sohbette mesaj kutusunun üstünde düğme olarak hep görünür.\n     "# Grup" başlığı altında her "## Komut adı" ve altındaki metin bir komuttur. -->\n';
const starter = [
  // "Hızlı" prompts stay as one-click buttons above the visual chat's message box.
  { name: 'Hızlı', prompts: [
    { title: 'Devam et', text: 'Kaldığın yerden devam et.' },
    { title: 'Durum özeti', text: 'Durum özeti ver: neyle uğraştık, ne yapıldı, ne kaldı, dikkat edilecek ne var ve benden ne bekliyorsun. Kısa ve günlük dille yaz.' },
    { title: 'Plan çıkar', text: 'Bu işe başlamadan önce kısa bir plan çıkar: adımlar, hangi parçalara dokunulacağı ve bitince nasıl kontrol edileceği. Planı onaylamamı bekle.' },
    { title: 'Kontrol et', text: 'Bu sohbette yaptığın değişiklikleri hata açısından gözden geçir. Bulduklarını önem sırasıyla kısaca yaz; düzeltmeden önce bana sor.' },
    { title: 'Kaydet ve gönder', text: 'Commit et ve push et: yalnızca bu sohbette değiştirdiğin dosyaları ve satırları kaydet. Aynı klasörde çalışan başka ajanların yarım işine dokunma. Göndermeden önce gizli bilgi ve ilgisiz değişiklik olmadığını kontrol et; sonucu kısaca bildir.' },
    { title: 'Görev ekle', text: 'Bu sohbette sonraya kalan işi görev olarak ekle.' },
    { title: 'Derle ve yeniden başlat', text: 'Uygulamayı derle. Derleme temizse uygulamayı yeniden başlat ve açıldığını doğrula; hata varsa yeniden başlatma, hatayı kısaca göster.' },
  ] },
  { name: 'Unity', prompts: [
    { title: 'Konsol hatalarını düzelt', text: 'Unity konsolundaki hata ve uyarıları Unity MCP ile oku. Her hatanın nedenini bul, düzelt ve derlemenin temiz olduğunu doğrula. Sonunda neyi değiştirdiğini kısaca listele.' },
    { title: 'Testleri çalıştır', text: 'EditMode ve PlayMode testlerini çalıştır. Başarısız olanları nedenleriyle listele; düzeltmeye başlamadan önce bana sor.' },
  ] },
  { name: 'Android', prompts: [
    { title: 'APK derle ve emülatöre kur', text: "Projenin geliştirme APK'sını derle. Derleme bitince APK'yı çalışan emülatöre adb ile kur, uygulamayı başlat ve açılış ekranının görüntüsünü alıp kontrol et." },
    { title: "Logcat'te çökme ara", text: "adb logcat'te uygulamanın son çökme ve hata kayıtlarını bul (FATAL EXCEPTION, AndroidRuntime, Unity). Nedeni açıkla ve bir düzeltme öner." },
  ] },
  { name: 'İnceleme', prompts: [
    { title: 'Bu ekranı incele', text: 'Eklediğim ekran görüntüsünü incele. Hizalama, okunabilirlik, dokunma alanı boyutu ve çocuklara uygunluk açısından arayüz sorunlarını önem sırasıyla listele.' },
    { title: 'Kaydı incele', text: 'Eklediğim ekran kaydının kare sayfasına bak. Akışta takılan, yanlış görünen ya da beklenmedik bir şey varsa zaman sırasıyla anlat.' },
  ] },
  { name: 'Sanat', prompts: [
    { title: 'Aseprite: yürüme animasyonu', text: "Aseprite'ta seçtiğim karakter için 4 karelik bir yürüme döngüsü çiz (aynı palet, 32×32). Kareleri etiketle, sprite sayfası olarak dışa aktar ve Unity'ye aktarma adımlarını yaz." },
    { title: 'Blender modelini oyuna hazırla', text: "Blender'daki seçili modeli oyun için hazırla: ölçek ve yön, uygulanmış dönüşümler, makul poligon sayısı ve doğru materyaller. GLB olarak dışa aktar ve dosya yolunu yaz." },
  ] },
];

const slug = text => text.toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const clean = (value, limit) => String(value || '').replace(/\r/g, '').trim().slice(0, limit);

export function parsePrompts(text) {
  const groups = [];
  let group = null, prompt = null;
  for (const line of text.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const groupMatch = /^#\s+(.+?)\s*$/.exec(line), promptMatch = /^##\s+(.+?)\s*$/.exec(line);
    if (groupMatch) { group = { name: groupMatch[1], prompts: [] }; groups.push(group); prompt = null; }
    else if (promptMatch) {
      if (!group) { group = { name: 'Genel', prompts: [] }; groups.push(group); }
      prompt = { title: promptMatch[1], lines: [] }; group.prompts.push(prompt);
    } else if (prompt) prompt.lines.push(line);
  }
  return groups.map(item => ({
    name: item.name,
    prompts: item.prompts.map(entry => ({ id: `${slug(item.name)}/${slug(entry.title)}`, title: entry.title, text: entry.lines.join('\n').trim() })).filter(entry => entry.text),
  })).filter(item => item.prompts.length);
}

export function formatPrompts(groups) {
  return header + groups.map(group => `\n# ${group.name}\n` + group.prompts.map(prompt => `\n## ${prompt.title}\n\n${prompt.text}\n`).join('')).join('');
}

export class Prompts {
  constructor(repo) { this.file = path.join(repo, 'context', 'hazir-komutlar.md'); this.writes = Promise.resolve(); }
  async list() {
    let text = await readFile(this.file, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (text === null) {
      // First use: give the user a starting set they can edit or delete.
      text = formatPrompts(starter);
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, text, { flag: 'wx' }).catch(() => {});
    }
    return { file: this.file, groups: parsePrompts(text) };
  }
  change(update) {
    const operation = this.writes.catch(() => {}).then(async () => {
      const { groups } = await this.list();
      const result = update(groups);
      await writeFile(this.file, formatPrompts(groups.filter(group => group.prompts.length)));
      return result;
    });
    this.writes = operation;
    return operation;
  }
  add({ group, title, text }) {
    const name = clean(group, 40) || 'Genel', heading = clean(title, 80).replace(/\n+/g, ' '), body = clean(text, 8000);
    if (!heading || !body) throw new Error(say('Give the prompt a name and text.', 'Komuta bir ad ve metin verin.'));
    if (/^#/m.test(body)) throw new Error(say('Prompt text cannot contain lines that start with #.', 'Komut metninde # ile başlayan satır olamaz.'));
    return this.change(groups => {
      let target = groups.find(item => item.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'));
      if (!target) { target = { name, prompts: [] }; groups.push(target); }
      const id = `${slug(target.name)}/${slug(heading)}`;
      const existing = target.prompts.find(item => item.id === id);
      if (existing) existing.text = body; else target.prompts.push({ id, title: heading, text: body });
      return { id, title: heading, text: body };
    });
  }
  remove(id) {
    return this.change(groups => {
      const before = groups.reduce((count, group) => count + group.prompts.length, 0);
      for (const group of groups) group.prompts = group.prompts.filter(item => item.id !== id);
      if (groups.reduce((count, group) => count + group.prompts.length, 0) === before) throw new Error(say('Prompt was not found.', 'Komut bulunamadı.'));
      return { removed: id };
    });
  }
}
