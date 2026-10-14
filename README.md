# ZZKY — GitHub yayın paketi

Bu klasör ana sitenin GitHub deposudur. Düzenlenebilir içerik, tasarım, küçük yerel oyun yedeği ve otomatik yayın iş akışı içerir. Arşiv, eski tasarım, büyük yedekler ve kurulu geliştirme bağımlılıkları yoktur.

## İlk yayın

1. GitHub Desktop ile ana site için yeni bir depo oluştur. Bu klasörün **içindekileri**, gizli `.github`, `.gitignore` ve `.gitattributes` dahil, yeni deponun köküne kopyala. Bu klasörü ayrıca bir alt klasör olarak koyma. Varsayılan dal `main` olmalı.
2. Dosyaları kaydet (Commit), ardından Publish repository / Push origin ile GitHub'a gönder. ZIP dosyasını tek dosya olarak yükleme; içeriğini kullan.
3. GitHub'da depo → **Settings → Pages → Build and deployment → Source: GitHub Actions** seç.
4. **Actions → ZZKY site yayını → Run workflow** ile ilk yayını çalıştır. Bundan sonraki `main` gönderimleri otomatik yayın başlatır. Başarılı çalışmanın `github-pages` bağlantısı sitenin adresidir.

Portfolyo PDF'i yaklaşık 50 MB olduğu için ilk yüklemede GitHub Desktop veya Git kullan. Tarayıcının tek dosya yükleme sınırına takılabilir. Dosyayı bölmeye veya içeriğini değiştirmeye gerek yoktur.

GitHub Actions, siteyi `icerik/` klasöründen üretir ve yalnız oluşturduğu `site/` çıktısını yayımlar. Kaynak klasörleri, README ve hazırlama araçları web sitesi çıktısına konmaz. Kaynak deponun görünürlüğü ise GitHub'da seçtiğin depo görünürlüğüne bağlıdır. Ücretsiz hesapla standart Pages yayını için genel (public) depo kullanabilirsin.

## Fotoğraf veya yazı eklemek

- Heykel: `icerik/PORTFOLIO/Sculpture/Gorseller/`
- Desen: `icerik/PORTFOLIO/Pattern/Gorseller/`
- Dijital iş: `icerik/PORTFOLIO/digital/Gorseller/`
- Yeni yazı: `icerik/PORTFOLIO/Yazılar/`
- Diğer bölümler: `icerik/KLASORLER.txt` içindeki harita.

Örnek: `053 - Yeni eser.jpg` ve aynı adlı `053 - Yeni eser.txt`. TXT içine eser künyesini yaz. Fotoğrafın byte içeriği aynen korunur; ziyaretçiye gösterilecek optimize kopya yayın sırasında üretilir. Sıra dosya adındaki numaraya göre belirlenir. Aynı görselin birebir kopyası ikinci kez gösterilmeyebilir.

Yeni yazı için `Yeni yazı.txt` veya `Yeni yazı.docx` ekle. Metin dosyası yeni sayfaya dönüşür. Aynı adlı görsel ve metin varsa metin o görselin künyesi sayılır. Alt klasör açıp içine `Metin.txt` koyarak da alt sayfa ekleyebilirsin. Aynı adlı Word belgesi varsa TXT'den önce okunur.

**Son adım:** Dosyaları GitHub'a gönder (Commit + Push). GitHub Actions başarılı olunca yenilenen site görünür. Yalnız bilgisayara dosya koymak internet yayınını değiştirmez. GitHub'da dosyayı doğrudan doğru klasöre yükleyip `main` dalına kaydetmek de yayını başlatır.

Kapaklar ilgili sayfa klasöründeki `Kapak` görselleridir. Menü isimleri ve mevcut metinler korunur. Dosyayı silmeden yayından çıkarmak için `site-kaynaklari.json` içindeki `excluded_files` listesine `icerik/` ile başlayan göreli yolunu ekle.

## Gerçeklik Oyunu nasıl güncellenir?

Oyun ayrı depodadır: https://github.com/raukowen/Gerceklik-oyunu

Oyun yayını: https://raukowen.github.io/Gerceklik-oyunu/

14 Ekim 2026 kontrolünde oyunun Pages yayını kapalıydı. Teslimin `02-GERCEKLIK-OYUNU` klasörü, mevcut oyun deposuna aktarılacak kaynak ve yayın dosyalarını içerir. Bu ilk kurulum yapılmadan sitede yerel oyun açılır.

İlk oyun yayını başarıyla tamamlandıktan sonra ana site, oyun sayfası açılırken yayındaki `zzky-game-version.json` dosyasını kontrol eder ve güncel oyunu açar. Oyun deposuna yapılan yeni gönderimler kendi yayınını tamamladığında, ana sitedeki oyun sayfasını yeniden açmak/yenilemek yeterlidir. Ana siteyi ayrıca yeniden yayımlamak gerekmez. Sürüm adresi önbellekteki eski oyun yerine yeni sürümü seçer.

Yalnız oyun kodunun GitHub'da değişmesi yetmez; oyunun Pages yayınının da başarılı olması gerekir. Açık bir oyun oturumu çalışma kaybı olmaması için ortasında yenilenmez. Yayına erişilemiyorsa paketteki yerel kopya açılır; bu yedek kopya uzaktan kendiliğinden güncellenmez. Haritalar tarayıcı ve adrese bağlıdır; yerel/yayın sürümleri arasında JSON dışa/içe aktarımı kullan.

Oyun adresi değişirse `site-kaynaklari.json` içindeki `game.published_url` alanını güncelle. `published: false` ilk açılışta yerel yedeği seçer; doğrulanmış canlı yayın bulunduğunda site otomatik geçer. Bunu elle `true` yapman gerekmez.

## Yerel önizleme ve videolar

Bilgisayarda Python 3.10 veya yenisi gerekir. Python ortamına `python -m pip install -r requirements.txt` ile Pillow kurulabilir. Mac'te `Siteyi Izle.command`, Windows'ta `Siteyi Izle.bat` dosyasını aç. Bu araç siteyi hazırlar, yerel HTTP önizlemesini açar ve içerik kaydedildiğinde yeniler. Kapatmak için açık terminalde Ctrl+C kullan. GitHub üzerinde içerik düzenlerken bilgisayarına Python kurman gerekmez.

`Siteyi Hazirla` dosyaları yalnız çıktı üretir. Sonrasında `Siteyi Ac.html` ile dosyadan da açabilirsin; dosyadan açılan sürümün video kapakları YouTube'a gider. Küçük gömülü oynatıcılar yerel HTTP önizlemesinde ve GitHub Pages adresinde kullanılır.

YouTube 153 hatası, oynatıcının site adresini doğrulamak için gereken Referer bilgisini alamadığı durumda oluşur; `file://` açılışında bu bilgi gönderilemez. Bu nedenle dosyadan açılışta bozuk iframe yerine özgün YouTube bağlantısı kullanılır. Web yayınında gerçek sayfa kökeni ve `strict-origin-when-cross-origin` ilkesi kullanılır. Silinmiş, özel veya gömülmesine izin verilmeyen bir videonun erişimini site değiştiremez.

## Kaynaklar

- [YouTube hata kodları](https://developers.google.com/youtube/iframe_api_reference#onError)
- [YouTube gömülü oynatıcı kimliği](https://developers.google.com/youtube/terms/required-minimum-functionality#embedded-player-api-client-identity)
- [GitHub Pages otomatik iş akışı](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)
