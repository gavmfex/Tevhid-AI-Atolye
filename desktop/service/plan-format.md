# Oyun planları (Plan Ağı)

Her oyunun planı burada durur. Atölyede sol çubuktaki **Plan Ağı** ekranı bu
klasörü üç sekmede gösterir: **Fikir** (oyunun fikri, konsept çizimlerinin Miro gibi
dizildiği pano, oyunda neler olacağı ve kurallar), **Yol** (oyunun durak durak yolu) ve
**Notlar** (yol boyunca düşülen notlar ve kararlar). Binalar, karakterler, avatarlar
ve ekranlar için detay sayfaları, stil dili, promptlar, skiller, seviyeler ve kazançlar
bu sekmelerden açılır. Sayfa değişiklikleri kendisi kaydeder; dosya elle ya da bir
ajanla değişince ekran yeniden yüklenir.

Planlar kişiseldir ve Git'e girmez. Bu dosyayı Atölye yazar
(`desktop/service/plan-format.md`); silinirse ya da biçim değişirse yeniden yazılır.

## Düzen

```
workspace/planlar/
  <plan-id>/
    plan.json        planın tamamı
    gorseller/       plana eklenen görseller (pano, kartlar, belgeler)
```

## plan.json

```jsonc
{
  "version": 1,
  "title": "Örnek Oyun",
  "emoji": "🏘️",
  "color": "#f5b54a",          // planın vurgu rengi
  "summary": "tek satır",       // isteğe bağlı
  "project": "<proje kartı id>", // isteğe bağlı
  "cover": "gorseller/kapak.png",
  "idea": {                      // isteğe bağlı, Fikir sekmesindeki dört alan
    "sentence": "oyun bir cümlede",
    "play": "nasıl oynanır",
    "look": "görsel dil",
    "scale": "ölçek: platform, kapsam, büyüklük"
  },
  "road": {                      // isteğe bağlı, Yol sekmesi; dizideki sıra yolun sırasıdır
    "current": "<şu an bulunulan durağın id'si>",
    "stops": [
      {
        "id": "kısa benzersiz id",
        "title": "Binalar",
        "done": false,
        "branch": [                  // isteğe bağlı, yan yollar
          { "id": "kısa benzersiz id", "title": "Mescit", "done": true }
        ]
      }
    ]
  },
  "notes": [                     // isteğe bağlı, Notlar sekmesi; en yenisi başta
    {
      "id": "kısa benzersiz id",
      "date": "2026-11-06T15:03:00.000Z", // ya da yalnızca 2026-11-06
      "kind": "not",                      // not | karar
      "text": "notun kendisi",
      "topic": "konu",                    // isteğe bağlı
      "card": "<bölüm id>/<kart id>"      // isteğe bağlı, notun bağlı olduğu kart
    }
  ],
  "sections": [ /* sırası ekrandaki sırasıdır */ ]
}
```

`idea` alanı yoksa Fikir sekmesi o alanı projenin tanıtımından (`proje.json`) doldurup
gösterir, kaydetmez; alan boş metinse (`""`) kullanıcı onu boşaltmış demektir, doldurulmaz.

Her bölümde `id`, `title`, `emoji`, `kind` bulunur; isteğe bağlı `color`,
`note` (başlık altı not) ve `hidden: true`. Türe göre:

- **board** (pano): `board.items` (`id`, `type`: `image` | `note` | `text` |
  `frame`, `x`, `y`, `w`, `h`, `z`, görsel için `src`, yazı için `text`, not
  rengi `color`, yazı boyu `size`, bir kartı açan `link`: `"<bölüm id>/<kart id>"`),
  `board.links` (oklar: `id`, `from`, `to`), `background` (`dots` | `grid` |
  `plain`), `snap`.
- **cards** (kartlar): `fields` (her kartta görünen alanlar: `id`, `label`),
  `levelColumns` (seviye tablosunun sütunları; bölümdeki bütün kartlarda ortak),
  `view` (`tiles` | `gallery`), `cards`: `id`, `title`, `emoji`, `image` (ana
  görsel), `model` (isteğe bağlı 3D model, plan klasörüne göre `.glb` yolu;
  kart sayfasında döndürülerek bakılır, üçgen, malzeme ve boyut kendiliğinden
  ölçülür), `line` (tek satır), `status` (`fikir` | `taslak` | `cizimde` |
  `onayli`), `text` (Markdown açıklama), `values` (alan id → değer), `gallery`
  (görsel yolları), `levels` (satırlar, her satır metin dizisi), `prompt`.
- **doc** (belge): `text` (Markdown; görseller `![](gorseller/x.png)`).
- **list** (liste): `entries` (`id`, `title`, `text`, `tag`), `copy: true`
  (kopyala düğmesi, promptlar ve skiller), `numbered: true` (kurallar).
- **table** (tablo): `columns` (sütun adları), `rows` (satırlar, metin dizileri).
  Sütunlarında Tarih, Konu ve Karar bulunan tablo karar kaydıdır: satırları Notlar
  sekmesinde "Karar" olarak salt okunur görünür, değiştirmek için tablonun kendisi açılır.

Görev kutuları (`- [ ]`, `- [~]`, `- [x]`) `### ` başlıkları altında duran ilk belge, projenin
genel bakış ekranlarında yol haritası olarak özetlenir. Yol sekmesi bu belgeyi değil `road`
alanını gösterir; biri ötekine kendiliğinden dönüşmez.

Ajanlar için: var olan içeriği koruyun, yalnızca istenen yeri değiştirin. Yeni
öğelere kısa, benzersiz bir `id` verin. Görselleri `gorseller/` klasörüne koyup
plana bu klasöre göre yolla yazın. JSON geçerli kalsın.
