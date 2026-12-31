/**
 * SPY Engine — TAKİP SİSTEMİ (saf, izomorfik — DOM/ağ yok).
 *
 * YAPI (kullanıcı, 2026-10-15 — gün içi işlem):
 *   • 15m = YÖN TEYİDİ: son kapanmış 15m mum VWAP ve EMA20'nin aynı tarafında mı (ikisinin üstü ▲ · altı ▼ · arası belirsiz).
 *   • 5m  = ANA ZAMAN VE TETİK: 5m kapanış VWAP ve EMA20'nin 15m yönündeki tarafında + hacim çubuğu ve/veya mum formasyonu aynı yönde.
 *   • Temel unsurlar: VWAP konumu · EMA20 konumu · hacim çubukları · mum formasyonları.
 *   • RVOL ve RSI(15m) yönü yalnız BELİRSİZLİKTE teyit (hacim/formasyon ikisi de yön vermediğinde ya da 15m karışıkken eğilim).
 *   • 30m / 1h / 4h yalnız BİLGİ — puana ve kararlara girmez.
 *   • Katı bariyer yok: düşük RVOL, testere, VWAP–POC arası, geniş stop yalnız "dikkat" notu olur, girişi engellemez.
 *   • Aynı yapı 09:50'den 15:00'e kadar her 5m kapanışında; 09:35–09:45 arası 15m mum yok → yalnız 5m okuma (işlem yok).
 *   • Her 5m okuması: yön · ne yap · 30 dk tahmini (hedef + iptal) · gerçekleşen. İşlemler ve uyarılar kayda girer
 *     (sunucu: trackerStore.ts — aynı fonksiyon; geriye dönük test: scripts/backtest_tracker.ts).
 *
 * Kurallar: yalnız KAPANMIŞ mumlar; gün her çağrıda baştan oynatılır (deterministik). Saat etiketi = mumun KAPANIŞ saati. ET.
 * RVOL = 5m hacim / son 20 seansın aynı saatteki MEDYAN hacmi.
 *
 * KALİBRASYON (2026-10-15, SPY 5m Yahoo, 45 seans 12 Ağu → 14 Eki, scripts/backtest_tracker.ts — canlıyla aynı fonksiyon):
 *   • TETİK (15m VWAP+EMA20 yönü · 5m kapanış VWAP+EMA20 o tarafta · hacim çubuğu ya da formasyon · taze hiza/geri çekilme),
 *     stop son 2 mumun ucu (≥ 0,3 puan), çıkış H1 = 1R'de tamamı, 15m yönü dönerse çık, zaman stopu YOK:
 *     155 işlem (3,4/gün) · %56 kazanç · +19,8R · yarılar +4,4R (%52) / +15,3R (%61).
 *   • v2.1 (14 Eki incelemesi — fiyat bütün gün EMA20 altında, EMA20'ye YAKLAŞIP düşüşe devam; tam değmediği için yeniden giriş yoktu):
 *     geri çekilme = mum EMA20/VWAP'a 0,25 ATR5 yaklaştı (değmesi şart değil) + 15m VWAP–EMA20 arasındayken 15m EMA20 yönünde
 *     hacim VE formasyon birlikte → 183 işlem (4,1/gün) %56 +23,2R, yarılar +10,1 / +13,0R (daha dengeli); 14 Eki 4 PUT +4R.
 *     EMA20 bozulana kadar taşıma ("trail") denendi: +20,7R ama %36 kazanç ve ilk yarı −4R (öğlen dönüşlerinde kârı geri veriyor) → seçilmedi;
 *     trend günleri 1R'de çıkıp her EMA20 yaklaşmasında yeniden girişle yakalanıyor.
 *   • v2.2 POZİSYON YÖNETİMİ (kullanıcı yöntemi, exitMode "half15"): 2 kontrat · 1R'de 1'i kapanır, stop girişe · kalan yarı her 15m
 *     kapanışında son 15m dip (CALL) / tepe (PUT) ∓ 0,25×ATR15'e taşınır (yalnız sıkılaşır), stop olana kadar; taşınırken yeni tetiklere girilir.
 *     190 işlem %54 +22,0R (yarılar −4,3 / +26,3R) — 1R'de tam çıkışla (+23,2R) toplamda eşit, ilk yarıda daha zayıf; tampon 0,1: +16,3R ·
 *     0,5: +20,8R · tampon yok: +14,2R · taşınırken yeni giriş YOKKEN: 156 işlem +13,1R. 14 Eki: 4 PUT +3,4R.
 *   • v2.3 POZİSYON BÜYÜKLÜĞÜ (kullanıcı: "kuvvetli momentum daha büyük pozisyon"): taban 2 kontrat, her işaret +1 (en çok 4) —
 *     hacim+formasyon birlikte · RVOL ≥ 1,5 · aynı yönde kârdaki taşınan pozisyon · 30 dk itki ≥ 2 ATR5 · gün içi yeni tepe/dip.
 *     2 kontrat birimiyle toplam: sabit 2 → +22,0R (−4,3 / +26,3) · öneriyle → +34,8R (−3,1 / +37,9); ≤3 kontrat +32,7R.
 *     Tek tek işaretlerin kenarı küçük/karışık (en tutarlısı 30 dk itki) — boyut bir öneridir, R hesabı kontrat başınadır.
 *   • v2.4 (kullanıcı kuralı): düşük hacimli sinyal (RVOL 5m < 0,7) → 1 kontrat; diğer kademeler aynı (2 taban, momentum işaretiyle 3–4).
 *     45 seans: RVOL < 0,7 olan 40 işlemin ortalaması ≈ 0R (−0,05 / −0,01R) — risk küçültmesi; kontrat ağırlıklı toplam 69,6 → 58,0
 *     (bu işlemlerin bir kısmı fiyat momentumu nedeniyle 3–4 kontrattı). Giriş/çıkış kuralları ve işlem listesi değişmedi.
 *   • v2.5 (16 Eki 09:45 CALL, 3 kontrat, stop): 15m kapanış VWAP+EMA20 üstünde ama 15m mumun kendisi kırmızıydı; açılışın doğal
 *     yüksek hacmi (RVOL 3,9) momentum sayıldı. Ölçüm (45 seans): zayıf 15m teyitli girişler (mum yöne ters renkte ya da aralığın ters
 *     yarısında kapanış) 57 işlem ≈ 0R. Kullanıcı kararı (v2.6): zayıf 15m teyidinde tetik mumunda GİRİLMEZ; bir sonraki 5m mum
 *     VWAP+EMA20'nin doğru tarafında ve tetik mumunun kapanışının ötesinde kapanırsa girilir, kapanmazsa tetik iptal (sonuç: bkz. v2.6 notu).
 *     v2.6 ölçüm (45 seans): işlem 188 → 166, kontrat başı +20,5R → +22,9R (yarılar −7,5/+28,1 → −2,0/+25,0), kazanç %53 → %55;
 *     teyitle giren 23 işlem %61 +6,3R. Teyit mumuna gövde şartı (≥%30–50) eklemek iyileştirmedi (+19,9…+23,4R, örnek az) → yalnız kapanış.
 *     16 Eki: 09:45 tetiği beklemeye alındı, 09:50 kapanışı 772,26 (> 772,20) teyit etti, 2 kontrat, 09:55 stop (−1R) — teyit zayıf bir mumdu.
 *     v2.7 (kullanıcı: "2 aynı yönde 5m kapanış olmadan tetikleme yapmasın"): zayıf 15m teyidinde tetikten sonra 2 adet aynı yönde
 *     5m kapanış (her biri öncekinin ötesinde + VWAP+EMA20 doğru tarafı) beklenir. 45 seans, 3 dönem: eski hemen-gir 188 işlem +20,5R
 *     (−8,1/22,0/6,6) · 1 teyit 166 +22,9R (−5,8/24,8/4,0) · 2 teyit 165 +21,8R (−2,2/21,9/2,1) SEÇİLDİ · her tetikte 1 teyit 115 +3,6R ·
 *     her tetikte 2 teyit 63 işlem %57 +12,5R (4,5/6,2/1,8 — en istikrarlı ama 1,4 işlem/gün). 16 Eki: 2 teyitte işlem yok (09:55 düştü).
 *     v2.8 (kullanıcı: "15m VWAP'ın net üstünde/altında kapanmazsa işlem arama"): 15m kapanış VWAP'tan ≥ 0,1 ATR15 uzak olmalı ve
 *     15m VWAP–EMA20 arasındayken giriş yok (mixedEntry kapalı). 45 seans: 165 → 159 işlem, +21,8R → +22,0R, %55, 3 dönem −1,7/19,8/3,9R.
 *     Eşik 0,15–0,3 ATR15 sonucu düşürdü (+20,9…+17,5R). Cuma günleri işlem uyarılarına "mübarek Cuma… gerekmedikçe işlem açma" notu.
 *     v2.9 (16 Eki 11:00 kaçan PUT): 15m kapanış VWAP'ın net altında ama 15m EMA20 üstündeydi → "VWAP–EMA20 arası" sayıldı, ekranda
 *     EMA20 tarafından gelen ters "eğilim ▲" yazıyordu. Eğilim artık 15m kapanışın NET VWAP tarafı (leadBy "vwap") — işlemler değişmedi.
 *     Bu bölgede girişi açan denemeler 45 seansta sonucu düşürdü: VWAP eğilimiyle giriş 179 işlem +8,5R · +RVOL≥1,5 167 +17,1R ·
 *     +güçlü 15m+RVOL≥1,5 166 +18,1R (kontrat-ağırlıklı 41,7 → 27,5) · 15m yön dönünce 3 mum taze 170 +14,9R. Hepsi KAPALI (varsayılan 0/false).
 *     Kullanıcı kuralı (seçildi): belirsiz 15m'de kırılım mumunda giriş YOK; sert hacimli (RVOL ≥ 1,5) 5m kırılım → sonraki 5m kapanış
 *     kırılım mumunun ortasının ötesinde, VWAP+EMA20 doğru tarafında, hacimli (RVOL ≥ 1) VE 15m yön teyidi gelmişse giriş. 45 seans:
 *     159 işlem +22,0R değişmedi (3 eşleşme zaten aynı mumda açılıyordu), 16 Eki 11:15 PUT eklendi; 3 mum bekleme 160 +21,0R (seçilmedi).
 *     v2.10 (16 Eki: 11:15 PUT'tan sonra VWAP+EMA20 altında süren düşüşte yeni giriş yok — "taze" yalnız hiza değişimi/geri çekilmeydi):
 *     5m kapanış son 4 mumun dibinin altında/tepesinin üstündeyse (trend devamı kırılımı) tetik taze sayılır. 45 seans: 159 → 202 işlem,
 *     +22,0R → +28,6R, kontrat-ağırlıklı 41,7 → 72,4, 3 dönem −4,9/30,6/3,0. 16 Eki: 11:15, 11:25, 12:00, 12:50 PUT.
 *     Seçilmeyen: taşınan stopu 5m kapanışta tetiklemek (18,4R — fitil stopu daha iyi), 2/3/5 mum pencere (26,7/27,6/24,4R).
 *     Giriş SL'i (kullanıcı: "dibinden/tepesinden tampon koyarak"): son 2 mumun dibi/tepesi + 0,1 ATR15 tampon → 174 işlem +25,3R,
 *     kontrat-ağırlıklı 70,6, 3 dönem −0,1/23,5/1,8 (tamponsuz +28,6R ama ilk dönem −4,9). Daha geniş: 2 mum+0,25 16,7R · 3 mum+0,1 11,2R ·
 *     4 mum+0,25 3,8R · 6 mum+0,25 −0,6R (seçilmedi).
 *     16 Eki 13:20 (kullanıcı: "5m mumlar yukarı yönlüydü"): önceki 5m mum ters yönde formasyon verdiyse kırılım taze sayılmaz →
 *     173 işlem +25,8R, kontrat-ağırlıklı 72,4 (önce 174 / +25,3R / 70,6). Kırılıma hacim şartı 17,2R, hacim+formasyon 20,7R (seçilmedi).
 *     v2.12 5m EMA20×VWAP kesişmesi (45 seans, 47 kesişme ≈ 1,1/gün): kesişme ANI yön vermiyor (30 dk %47, 60 dk %49 — gecikmeli), ama
 *     rejim kalıcı: ort. 30 mum sürüyor, %74'ü ≥ 1 saat (15m yönüyle aynıysa 34 mum, %83). Rejim yönündeki girişe +1 kontrat (öncelik):
 *     R aynı (+25,8), kontrat-ağırlıklı 72,4 → 75,9. Seçilmeyen: yalnız rejim yönünde giriş 127 işlem +12,2R · rejimde taşınan yarıyı
 *     EMA20 kapanışıyla taşımak 24,3R / +0,25 ATR5 23,7R / +0,5 ATR5 23,5R (15m izleyen stop daha iyi; runnerEma kapalı).
 *     v2.13 giriş mumu kapanış konumu (kullanıcı onayı): giriş mumu aralığının yön ucundaki %30'unda kapanmalı (PUT dibe, CALL tepeye
 *     yakın; kapanış yine 5m mum kapanışında). 45 seans: 173 işlem +25,8R → 151 işlem %58 +37,5R, 3 dönem 2,4/29,4/5,7, kontrat-ağırlıklı
 *     76 → 117. Trend günlerinde kapatmak (sonradan bilinse bile) daha kötü: 34,0R; anlık "açılıştan ≥0,3/0,5 ATR" istisnası 31,5/34,3R.
 *     %40: 36,3R · %20: 37,7R (134 işlem). 1m tetik filtreleri (22 seans) belirgin katkı vermedi.
 *     v2.14 DENENDİ, GERİ ALINDI (kullanıcı v2.13'ü seçti; istisnalar closePosBrkBypass/closePosBypassRvol ile KAPALI) ("net trend gününde işlemler açılsın, kuralı bozma"): kapanış konumu şartına iki istisna — (1) sert hacimli kırılım
 *     girişi, (2) giriş mumunda hacim yönde ve RVOL ≥ 2. 45 seans: 151 işlem +37,5R → 157 işlem %56 +32,5R, 3 dönem 3,0/26,9/2,7,
 *     kontrat-ağırlıklı 117 → 97,6 (hâlâ şartsız 173 / +25,8R / 75,9'dan iyi). 16 Eki: 11:15, 11:55, 12:05, 14:00 PUT'ların hepsi açılır.
 *     Yalnız kırılım istisnası 36,5R (12:05 açılmaz) · RVOL≥1,5 33,9R · RVOL≥3 32,5R.
 *     v2.15 giriş kuralları gözden geçirildi (kullanıcı eleştirileri, 45 seans, v2.13 = 151 işlem +37,5R):
 *     · Hacim çubuğu = mum yön renginde VE saat-normalize RVOL ≥ 1 (son 20 günün aynı 5 dk diliminin medyanı) — önceki "son 3 mum
 *       ortalaması" yerine: 147 işlem %59 +40,0R, 3 dönem 3,4/30,4/6,2 (üçü de iyileşti).
 *     · RSI/RVOL belirsizlik teyidi kaldırıldı (katkı −0,1R). EMA20 tarafı katkısız ama zararsız (−EMA20 +0,9R, 1. dönem kötüleşir) → kaldı.
 *       Hacim/formasyon şartı katkılı (−3,8R) → kaldı. Kapanış konumu en büyük katkı (çıkarılınca −11,7R).
 *     · Sert kırılım yolu kapatıldı: v2.13 kurallarıyla tek bir ayrı işlem üretmiyordu (açık/kapalı/3 mum bekleme aynı sonuç).
 *     · Denenip REDDEDİLEN: VWAP eğimi şartı (3/6/12 mum: 25,1/25,5/21,0R), kırılım-tazeliğine VWAP mesafe sınırı (≤1/1,5/2/3 ATR15:
 *       24,0/26,5/33,5/37,2R) — uzamış görünen kırılım girişleri veride kârlı.
 *     · Kontrat: momentum boyutu yerine SABİT DOLAR RİSKİ — kontrat = risk ÷ (stop × Δ0,45 × 100), düşük hacimde risk ×0,5.
 *       1 kontratın 1R riski işleme göre $16–185 (11 kat) değişiyor; momentum 4 kontrat girişleri 0,23R/işlem (2 kontrat 0,87R).
 *       $ bazında (Δ0,45): momentum boyutu getiri/ort.risk 23,8R, düşüş 10,7R · sabit risk 40,9R, 9,2R · sabit risk + düşük hacim ×0,5 44,4R, 8,7R.
 *     Denenip seçilmeyen: girişi 09:50'ye/10:00'a ertelemek (+20,5R → +6,4R / 0R — 09:45 girişleri 16 işlem %63 +13R, en iyi kısım),
 *     10:00 öncesi en çok 2 kontrat (56,4 → 46,2), açılışta RVOL işaretini saymamak (≈ aynı, 55,9).
 *   • Aynı tetik 30 dk zaman stopuyla: 191 işlem %41, −1,4R (kazananları erken kesiyordu) → kapatıldı.
 *     H1 1,5R: %47 +15,2R · "her hizalı mum" (taze değil): 257 işlem %52 +11,7R · stop VWAP/EMA ötesi: 117 işlem %57 +19,8R.
 *   • 15m teyidi yalnız VWAP: −8,5R; yalnız EMA20: +3,1R; ikisi birlikte en iyisi. RSI'yı ŞART yapmak işlem sayısını düşürüp kötüleştirdi
 *     → RSI/RVOL yalnız belirsizlikte (hacim ve formasyon yön vermediğinde) teyit.
 *   • 30 dk YÖN tahmini: 15m+5m hizalıyken sonraki 30 dk %47 (n=1874) — yönün devamı tek başına 30 dk'yı öngörmüyor;
 *     kenar tetik + stop/hedef yapısından geliyor (1R'ye stoptan önce ulaşma %52–56). Kullanıcının elle %70 gözlemi bu mekanik
 *     sürümde %56; fark büyük olasılıkla göz kararı süzgeçlerden (formasyon kalitesi, bağlam) — dürüstçe raporlandı.
 *   • v3.17 (2026-12-02, kullanıcı talebi — tüm motorlar; geriye dönük ölçüm İSTENMEDİ, kurallar doğrudan uygulandı):
 *     · VADE MERDİVENİ: 0DTE · 3 · 7 · 14 · 21 · 30DTE. 12:00 ET'ye kadar 0DTE işlemi açılmadıysa o gün yeni 0DTE girişi aranmaz;
 *       motor tetikleri kapanışa kadar (son giriş 15:00 kuralı aynı) dteAfterCutoff vadesiyle önerir (yalnız günlük vadeli motorlar).
 *     · SAHTE TETİK SÜZGEÇLERİ: yöne ters uzun fitilli (≥ %45 — red mumu) giriş mumunda tetik alınmaz (RED kaydı; SPY 45 seans
 *       15,9 → 18,3R). 15m EMA20 eğimi yöne tersse 15m teyidi zayıf sayılır → 2×5m kapanış teyidi beklenir.
 *       Hacim tabanı (RVOL < 0,5/0,6/0,7 → tetik yok) ölçüldü, SPY/IWM'de her eşikte kötüleştirdi → KAPALI (fakeRvolMin 0);
 *       düşük hacimli tetik yarım riskle alınmaya devam eder.
 *     · EMA8 × VWAP (T5_X8, yalnız 0DTE motorları): 5m EMA8 VWAP'ı 15m yönünde kesti (son 2 mum), 5m kapanış VWAP + EMA8 o tarafta,
 *       hacim yönde (RVOL ≥ 1), kapanış mumun yön ucundaki %40'ta → giriş (5m EMA20 tarafı şartı yok). Diğer kapılar aynı.
 *     · ERKEN UYARI: EMA8 ve EMA20 VWAP'a yaklaşırken (yakınlaşan fark) not, 15m yönünde kesişince HAZIRLAN uyarısı (sesli).
 *   • v3.18 (2026-12-02): yalnız sayfa — ÇOKLU EKRAN (bölüm/grafikleri ayrı pencerelerde ?panes=…). Motor kuralları v3.17 ile aynı.
 *   • v3.19 (2026-12-02): yalnız sayfa — "4H · HAFTALIK" sekmesi (htfTa.ts: kısa/orta/uzun vade, yapı, formasyonlar, setuplar,
 *     dönüş işaretleri, birleşik seviyeler). Tetik vermez; motor kuralları v3.17 ile aynı.
 *   • v3.20 (2026-12-03, kullanıcı talebi): KONTRAT PANELİ ODAKLI + OPSİYON TAKİBİ (optionTrack.ts) — tek "emir hazırlığı" kartı
 *     (erken uyarı her zaman görünür, HAZIRLAN sesi ses düğmesinden bağımsız), alış limiti tetikte + kovalama sınırı %10, TP +%20
 *     sesli KAPAT, kontrat 15m yön dönene kadar izlenir, Greeks TP tahmini, arşiv (shared_store {sembol}engine_optarchive).
 *     "Prim dibinde al" ölçüldü (1m, 17–21 seans): 0,25R geri çekilme limiti SPY +%582 → +%103 — kazananlar dolmuyor → alım tetikte.
 *     Motor giriş/çıkış kuralları v3.17 ile aynı.
 *   • v3.26 (2026-12-09, kullanıcı talebi): işlem başı risk $200 → $1000 (sayfadaki risk/tarih kutuları kaldırıldı; kontrat üst
 *     sınırı 20 → 100) · erken uyarı (HAZIRLAN) penceresi 60 → 180 sn · Önerilen İşlemler başarı kriteri opsiyon TP +%20 + zirve
 *     (R bilgi) · opsiyon takibi TP sonrası "TP ✓ TAŞINIYOR". Giriş/çıkış kuralları aynı.
 *   • v3.27 (2026-12-09, kullanıcı kararı): GECE GÖZLEMİ — SPY/QQQ/IWM'de 14:00/15:00/15:30/15:50 ET'de CALL + PUT 3DTE gerçek
 *     zincirden aynı anda kaydedilir, 5 dk yol, +%20 yarışı, ertesi gün sabit noktaları, straddle (overnight.ts · overnightStore.ts).
 *     Geçmiş yön testinde kapıyı geçen aday olmadığından yön önerisi yok ("TA görüşü"). Motor giriş/çıkış kuralları aynı.
 *   • v3.28 (2026-12-09, kullanıcı bildirimi "09:55 tetiği erken, bu bir geri çekilme değil"): Yahoo canlı 1m verisinde 09:45–09:50
 *     mumunun dibi ≈723,2 göründü (gerçek 725,37), ≥5 dk kaldı, sonra düzeltildi → 09:45 CALL sahte STOP (−1R) aldı ve 09:55'te
 *     zirveden (727,13) T5_PB "geri çekilme sonrası" etiketiyle yeniden girildi; temiz veriyle tek işlem (09:45 → 10:05 REV_2BAR).
 *     Sayfa 1m verisi artık clipIsolatedSpikes (core.ts) ile süzülür: komşu iki mumun doğrulamadığı ≥ 2,5× medyan aralık VE ≥ %0,2
 *     iğne komşu uca kırpılır (yalnız 09:31–15:59). Motor giriş/çıkış kuralları aynı.
 *   • v3.29 (2026-12-09, kullanıcı bildirimi "10:35 PUT çok geç, tereddütlü girdi"): 10:35 PUT düşüşün dibinde (VWAP'ın 1,68 ATR5
 *     altı), RVOL 0,52 ile, 15m yönü yalnız yeni açılan 15m mumunun ilk 5 dakikasıyla aşağı dönmüşken ve 30m hâlâ yukarıyken
 *     girdi; bir sonraki mumda 15m yine belirsizdi → −1R. YALNIZ SPY'da iki giriş süzgeci: (1) 30m EMA20 yönü işlem yönüne tersse
 *     giriş yok · (2) 15m yönü bu mumda döndüyse giriş mumu RVOL ≥ 0,7. 45 seans: 235 işlem 13,6R (yarılar 12,3/1,3) maxDD −11,1 →
 *     215 işlem 23,5R (14,8/8,7) maxDD −6,5; eşik 0,6–0,8 arası 21,6–23,5R. REDDEDİLEN: kovalama sınırı (VWAP'tan > 1–2 ATR5 uzakta
 *     giriş yok) 13,6 → −1,6…7,5R (erken trend girişlerini de kesiyor) · 15m dönüşü 1–2 mum tutsun 16,0/15,8R (2. yarı −2,0/+0,4).
 *   • v3.30 (2026-12-09, kullanıcı kararı): v3.29 kuralları opsiyon +%20 başarı ölçüsüyle yeniden ölçüldü (model prim, günün sabit IV'si,
 *     45 seans). Taze 15m dönüşü hacim kuralı (RVOL ≥ 0,7) KAPATILDI: kestiği 12 işlemin 8'i +%20'ye ulaşıyordu, bugün 10:50 CALL'u
 *     (TP alındı) kesti. YALNIZ 30m ters yön süzgeci açık (yalnız SPY): 236 → 222 işlem, TP %89 → %90 (200), ort. sonuç %8,5 → %9,5,
 *     toplam %2016 → %2105, R 13,6 → 20,3. Bugün: 10:35 PUT engellenir (30m ▲), 10:50 CALL alınır.
 *   • v3.31 (2026-12-09, kullanıcı kararı, 10 Ara'dan itibaren): KONTRAT EN ÇOK 10 — momentum/hacim puanı (sizeScore): RVOL +1/+2/+3,
 *     30 dk itki +1/+2, hacim+formasyon, yeni gün tepe/dip, 30m ve 1h aynı yön, kârdaki taşınan pozisyon +1 → 1–10 kontrat; testerede yarı.
 *     Eski sabit-risk hesabı (risk ÷ stop × Δ × 100) 42 kontrata çıkıyordu. Önceki günler ve arşiv değişmez (sizeScaleFrom tarih kapısı,
 *     TRACK_LOG_VERSION 3.30). Giriş/çıkış kuralları aynı: 45 seansta işlem listesi birebir aynı.
 *  v3.32 (2026-12-11, kullanıcı talebi): 12:00 SONRASI ZAYIF GİRİŞ YOK (pmWeakMode) — 1s trend işlem yönünde değil ya da fiyat açılıştan
 *     yönde < 3 ATR5 ilerlemiş. Yalnız 7 endeks/ETF motorunda, 2026-12-14'ten itibaren; ölçüm ve gerekçe engines.ts PM_WEAK.
 *     Geçmiş günler değişmez (tarih kapısı, ayar kayıt sürümüne girmez, TRACK_LOG_VERSION 3.30).
 *  v3.33 (2026-12-11, kullanıcı talebi — 11 Ara SPY: 10:15 PUT stopundan sonraki CALL hareketi kaçtı, 12:10 CALL tepeden alındı,
 *     piyasa sıkışıkken erken uyarı çaldı): (1) YALNIZ SPY/SPX, 14 Ara'dan: 30m ters yön süzgeci ters yöndeki son işlem STOP olunca
 *     kalkar (m30Release) · 12:00 sonrası giriş için 30m VE 1s yönü işlem yönünde (pmAlign) — ölçüm engines.ts V333.
 *     (2) TÜM motorlar, hemen: giriş bir kurala takılıyken kurulum HAZIR sayılmaz (emir paneli "emri hazırla" demez) ·
 *     EMA8/EMA20 × VWAP sesli erken uyarısı o yönde giriş kapalıyken ya da piyasa SIKIŞIK iken (son 6 mum ≤ 1,8 ATR5) verilmez.
 *     İşlem listesi (2) ile değişmez; yalnız uyarı/gösterim.
 *  v3.34 (2026-12-14, kullanıcı kuralı — 10:05 CALL: "EMA8/EMA20/VWAP yatay, formasyon yok, mum VWAP üstüne kapanmış, yön belirsizken
 *     işlem açma"): KARARSIZ TETİK (indecMode "crossOrFlat") — giriş mumunda hacim ve isimli formasyon desteği yok (yalnız genel güçlü mum)
 *     VE (önceki 5m kapanış VWAP+EMA20 hizasında değil YA DA EMA8/EMA20/VWAP son 3 mumda ≤ 0,3 ATR5 oynadı) → tetik alınmaz (RED). SPY/QQQ/IWM, 2026-12-15'ten; ölçüm engines.ts INDEC.
 *  v3.35 (2026-12-15, kullanıcı talebi — "12:00'den sonra açtığı işlemler sonuca gitmekte zorlanıyor, zoraki işlem açmasın"):
 *     12:00 SONRASI HACİM TEYİDİ HER GÜN (pmRvolStrict) — var olan RVOL ≥ 1,5 şartı net trend gününde uygulanmıyordu; istisna kalktı.
 *     Yalnız SPY, 2026-12-16'dan; ölçüm engines.ts PM_VOL.
 *  v3.36 (2026-12-16, kullanıcı talebi): SPY OPSİYON VERİSİ Tradier'dan (yedek Yahoo; diğer semboller Yahoo) — zincir, vade merdiveni, duvarlar, Call/Put akışı,
 *     3DTE adayları. IV canlı alış/satış ortasından hesaplanır. Kontrat paneli 10 sn'de bir yenilenir. Giriş/çıkış kuralları değişmez (TRACK_LOG_VERSION aynı).
 *  v3.37 (2026-12-16, kullanıcı talebi — "gap ana bariyer olmasın; trend tersine döndüyse ve güçlüyse seviye zaten süpürülmüştür"):
 *     GAP SÜPÜRME (gapSweepRelease) — gün içi fitil dünkü kapanışa değdiyse VE dönüş o an güçlüyse gap'e ters giriş serbest.
 *     Yalnız SPY, 2026-12-17'den; diğer bütün süzgeçler aynen geçerli. Ölçüm engines.ts GAP_SWEEP.
 *
 * v3.40 (2026-12-16, KULLANICI İSTEĞİ) — 5m TETİK KURALI DEĞİŞMEDİ; değişen yalnız kontratın alımı ve kaydı (optionTrack.ts):
 *     1m ALIM — 0DTE SPY/QQQ/IWM, 2026-12-17'den: tetik priminin %12 altına limit, 3 dk'da dolmazsa piyasadan.
 *     GERÇEK PRİM — SPY opsiyon takibi 2026-12-16'dan itibaren Tradier 1m işlemleriyle (optPremStore.ts); prim arşivi sayfası.
 *     +%30/+%40/+%50 değme anları kayda eklendi (bilgi; başarı ölçüsü TP +%20 kalır).
 * v3.41 (2026-12-16, KULLANICI KARARI) — CANLI POZİSYON TAKİBİ + ÇIKIŞ: 0DTE SPY/QQQ/IWM'de 2026-12-17'den. SPY: alıştan sonra 20 dakikada
 *     opsiyon +%20'ye değmediyse kapat. QQQ/IWM: sıkışmada ya da 20. dakikada 5m kapanış yönü desteklemiyorsa kapat, lehteyse en çok
 *     40. dakikaya uzat. Panel 5m/15m canlı ve kapanış durumunu gösterir (optionTrack.ts OPT_CUT_*, holdRead). Motorun dayanak tetik/stop/çıkış kuralları değişmedi.
 * v3.42 (2026-12-16, KULLANICI KURALI) — v3.41'in süre/sıkışma çıkışı yalnız YÖNLENDİRME: kayıtta tek kural +%20 kâr al.
 *     EMİR MASASI (OrderDesk.tsx · orderDesk*.ts) — panelden Tradier SANDBOX hesabına alış + kademeli kâr al / stop; yalnız admin, yalnız SPY.
 * v3.43 (2026-12-16) — alış formu her saatte görünür: öneri yokken örnek kontratla ve kapalı düğmeyle (v3.42'de 15:00 sonrası gizleniyordu).
 * v3.44 (2026-12-16, kullanıcı talebi) — EMİR OTOMASYONU: baştan ayarlanan limit · adet · kâr al · stop; açıkken motorun her tetiğini sunucu alır
 *     (orderDeskAuto.ts · liveTrack.ts sayfayla aynı girdi), pasifken takip manuel. Yalnız sandbox. Tetik/çıkış kuralları değişmedi.
 * v3.45 (2026-12-17, kullanıcı kararı) — otomasyon varsayılanı: adet = motorun tetikteki önerisi, stop yok (açık pozisyonda sonradan eklenir).
 * v3.46 (2026-12-17, kullanıcı kararı) — YALNIZ SPY, 17 Ara 12:00 ET'den: yeni tetik için önceki tetikten sonra kapanmış ve işlem yönünde bir 15m mum
 *     (engines.ts REENTRY, ölçümüyle).
 *     Emirlerim: konulan / oluşan sermaye, açık pozisyonda −%10/20/30 stop düğmeleri.
 * v3.47 (2026-12-17, kullanıcı kararı) — "ilk 1m mumda prim düşmüyorsa hemen al" KALDIRILDI, alış yalnız 3 dk kuralıyla. Ölçüm (18 seans, 194 işlem,
 *     model prim): işlem başı ort. −%0,9 (3 dk) → −%3,6 (1. dakika).
 * v3.48 (2026-12-17, kullanıcı talebi) — Kontrat takibi ve arşivi: her kontrat kendi sekmesinde 1 dk prim grafiğiyle (Takipte / Arşiv,
 *     17 Ara'dan itibaren gün seçimi). Karar kuralı değişmedi.
 * v3.49 (2026-12-18, tutarlılık denetimi) — sayfa gün içinde kapanınca açık kalan opsiyon kayıtları kilitlemede seans sonuna kadar
 *     tamamlanır (optArchiveStore.completeRec). Karar kuralı ve canlı akış değişmedi.
 * v3.50 (2026-12-18, veri/analiz tutarlılığı) — 4H·Haftalık: 60m mumlar :30 hizalı (açılış saati artık atılmıyor), günlük damga
 *     doğru gün, Yahoo'nun ek haftalık mumu haftasına katılır; yön sözü kapanmış mumdan + histerezis (htfTa.stableAt), oluşan mum
 *     ayrıca not edilir. Otomasyon: tetik fiyatı Tradier SPY'dan %0,25'ten fazla ayrıksa emir gitmez. Motor kararı değişmedi
 *     (saatlik hizalama motoru etkilemiyor: 10–17 Ara oynatması birebir aynı).
 * v3.51 (2026-12-18, kullanıcı kararı) — ERKEN KAPANIŞ GÜNÜ (NYSE 13:00; core.EARLY_CLOSE_DAYS: 27 Kas, 24 Ara 2026, 26 Kas 2027):
 *     seans 13:00'te biter (13:00–16:00 mumları artık seans içi sayılmaz); son giriş 12:00, zorunlu çıkış 12:45, opsiyon takibi 12:55,
 *     0DTE vadesi 13:00, emir masası alış 12:55'e kadar · gün sonu satışı 12:50, 3DTE aday penceresi 11:00–12:55. Normal gün aynı.
 *     Ölçüm (7 endeks, 17 Kas–17 Ara): 27 Kas'ta seans sonrası 13:00–16:00 mumlarından doğan işlemler kalktı, açık kalan kayıt yok;
 *     sonraki 2 seans göstergeleri seans dışı mumlardan arındı (30 Kas–1 Ara toplam −6,7R → −3,4R), 2 Ara'dan sonrası birebir aynı.
 * v3.52 (2026-12-18, kullanıcı kuralı) — ALIŞ DÜZENİ (0DTE SPY/QQQ/IWM, 21 Ara'dan; ayrıntı ve ölçüm optionTrack.ts): limit 3 dk'da
 *     dolmazsa 3. dakikanın kapanışında 1m/5m/15m kontrolü — geçerse piyasadan, geçmezse alınmaz (düşene giriş yok); emir masası
 *     otomasyonu da aynı · her kâr hedefinde yazar kasa sesi. Motorun 5m tetik kuralı değişmedi. Ölçüm: 194 işlem −%182 → +%332,
 *     şimdiki motorla 10–17 Ara 92 işlem +%421 → +%565. "+%30 olmadan yeni işlem yok" kapısı hazır ama KAPALI (10–17 Ara'da
 *     engellediği 12 işlemin 12'si +%20 almıştı) — kullanıcı kararı bekliyor.
 * v3.53 (2026-12-18, kullanıcı talebi) — ARŞİVDEN SİLİNEN İŞLEM CANLI TAKİPTE DE GÖRÜNMEZ: sayfa bugünün silinen işlemlerini
 *     (`hidden`) motora verir; motor kararları aynı (işlem içeride sürer, sonraki tetik kuralları değişmez), ama durum başlığı/metni,
 *     taşınan yarı listesi, açık pozisyon kartı, uyarılar/sesler, işlem listesi ve gün R'ı onu göstermez. Sunucu kayıtları değişmez.
 * v3.76 (2026-12-25, tutarlılık denetimi) — borsa tatilleri (core.MARKET_HOLIDAYS): tatilde sayfa son seansı gösterir, zamanlayıcılar
 *     çalışmaz; tahmin/plan sıradaki İŞLEM GÜNÜNÜ hedefler. Kaynak seansın son dakikalarını vermezse 4h pivot, günün tarzı ve açılış
 *     tahmini resmi kapanışı kullanır (24 Ara: 739,30 → 740,23). Verisi tam günlerde motor kararı birebir aynı.
 * v3.77 (2026-12-25) — biten dakika canlı akışın son fiyatıyla kapanır (liveTicks.overlayLiveTick): 24 Ara 09:45 CALL kesinleşmemiş
 *     kapanışla tetiklenmişti (17–24 Ara 24 tetiğin 1'i). Kural ve bekleme değişmedi.
 * v3.78 (2026-12-25, kullanıcı dersi) — BOGA Şef: güçlü direnç/desteğin önünde 2 dk kalan işlem +%5'te kapatılır (follow.ts zoneSec/zonePct).
 *     24 Ara 10:15 CALL 740 kaydı kullanıcı kararıyla +%5 kapanışa çevrildi (OptRec.fix; asıl sonuç −%92 kayıtta saklı).
 * v3.82 (2026-12-26, kullanıcı talebi) — HESAPLAR: Genel · Boga Simülasyon · Sandbox · Gerçek Hesap sekmeleri (AccountsHub.tsx, ledger.ts). Sandbox ve
 *     gerçek hesap ayrı masalar (orderDeskStore desks); gerçek hesapta sabit adet, tek düğme, alış-satış Şef'te. Tetik ve Şef kuralları değişmedi.
 * v3.83 (2026-12-26, kullanıcı talebi) — elle müdahale: CALL/PUT al, kontrat ekle, yarısını kapat, tümünü kapat (sandbox + gerçek hesap).
 * v3.84 (2026-12-27, kullanıcı talebi) — Boga simülasyonu Şef'in kaydından ayrıldı: sabit adet/motor adedi, kâr hedefi +%5…30, kâr koruma, elle al/ekle/yarısını kapat/tümünü kapat (simCfg.ts, followStore.ts).
 * v3.85 (2026-12-27, kullanıcı talebi) — simülasyonda kâr koruma basamakları tek tek seçilir.
 * v3.86 (2026-12-27) — düzeltme: Şef pas geçerken simülasyonun aldığı işlem deftere girmiyordu ("pas" işareti kopyaya geçiyordu).
 * v3.87 (2026-12-27, kullanıcı talebi) — gerçek hesapta kâr hedefi ve kâr koruma seçenekleri; günde 5 otomatik işlem sınırı kaldırıldı.
 * v3.88 (2026-12-27, kullanıcı kararı) — gerçek hesapta alış başına $5.000 ve 5 açık emir sınırları kaldırıldı.
 * v3.89 (2026-12-27, kullanıcı talebi) — aynı iki sınır Sandbox'tan da kaldırıldı.
 * v3.90 (2026-12-27, kullanıcı kararı) — Sandbox'ta işlem başına 20 kontrat sınırı kaldırıldı.
 * v3.91 (2026-12-28, kullanıcı kuralı) — YALNIZ SPY, 29 Ara'dan: gap kapısı 10:30'da kalkar; öncesinde dönüş alımı ve hacimli kırılım (VWAP kırılımı dahil)
 *     kapıya takılmaz · DÖNÜŞ ALIMI (T5_REV) 09:45–10:30: günün yeni ucundan dönen, hacimli (RVOL ≥ 1 ya da yuttuğu mumdan yüksek) yutan 5m mum +
 *     en çok 2 mum içinde VWAP/EMA8'i geçen 5m kapanış; 15m beklenmez · UZAK TETİK: 10:30'a kadar fiyat VWAP'tan ≥ 1 ATR5 uzak ve RVOL < 0,8 ise
 *     hemen girilmez, sonraki 5m kapanış yönü sürdürmeli (28 Ara 09:45 PUT) — ölçüm: engines.ts REV.
 * v3.92 (2026-12-28, kullanıcı kuralı) — BOGA Şef: tek kademeli kâr koruma, +%5'ten başlar (eski basamaklarla birleşti), trend yoksa 20 dk sınırı (follow.ts lock + protect); Sandbox ve Gerçek Hesap
 *     aynı satışı yapar (autoTrim / autoExit). Motorun giriş kuralları ve sistem kaydı değişmedi.
 * v3.98 (2026-12-29, kullanıcı kuralı) — YALNIZ SPY: 12:00 kuralında ölçü Şef'in alışıdır; Şef 12:00'ye kadar almadıysa motor da yeni işlem açmaz (29 Ara 14:30 PUT
 *     böyle açılmıştı). Motorun opsiyon kaydı, BOGA Şef, simülasyon, Sandbox ve Gerçek Hesap aynı kuralla yürür (follow.ts):
 *     esnek onay (engellemez, en çok 3 dk), 1 kontrat +%20, daha çoğu +%20…+%50 kademeli, kâr koruma, 15m yön dönünce hepsi kapanır. 12:00 sonrası hacim şartı (RVOL ≥ 1,5) aynen.
 * v4.10 (2026-12-30, kullanıcı kararı) — Şef hepsini yönetir: Boga simülasyonu ve (31 Ara'dan) motorun opsiyon kaydı Şef'in kaydının aynısıdır; Şef almadıysa kayıtta da
 *     alış yoktur. Sandbox (elle alış formu ve TETİKTE AL dahil) ve Opsiyon Şefi kaldırıldı. Tetik ve Şef kuralları, Gerçek Hesap değişmedi.
 */

import { featOf, lessonHit, type Lesson, type TradeFeat } from "./learn";
import { atr as atrCalc, closeShiftOf, ema as emaCalc, nyClock, nyParts, r2, rsi as rsiCalc, rthCloseMinOf, type Bar } from "./core";
import { chiefNoonOf } from "./chiefNoon";
import { dayCtxOf, dayRoom, type DayCtx, type DayRoom } from "./dayStyle";
import type { RvolBase } from "./ladder";
import { barEnd, sessionAggregate } from "./setup15";
import { pivotFrames, pivotLevelsAt, type PivotFrames } from "./mtfPivots";
import { detectCandlePatterns } from "./candlePatterns";

/** Motor sürümü — değişince sunucu günlüğündeki geriye dönük kayıtlar yeniden üretilir */
export const TRACK_VERSION = "4.12";
/** Geçmiş günleri yeniden üretme sürümü (sunucu Takip günlüğü + ders deposu bunu karşılaştırır) — YALNIZ geçmiş günlerin sonucunu
 *  değiştiren kural değişikliğinde artırılır. v3.31 kontrat kuralı 2026-12-10'dan itibaren geçerli, geçmiş günleri değiştirmez
 *  (kullanıcı: "arşivi oluşanları değiştirme") → 3.30'da kalır; aksi halde 7–14 Eki yeniden oynatma günleri veri kaymasıyla değişirdi. */
export const TRACK_LOG_VERSION = "3.30";
/** Sürümün yayın tarihi (YYYY-AA-GG) — sayfanın en üstünde sürümle birlikte gösterilir.
 *  KULLANICI KURALI (2026-11-10): motorda her güncellemede TRACK_VERSION artırılır ve bu tarih yenilenir. */
export const TRACK_VERSION_DATE = "2026-12-31";

export const TRACK_CFG = {
  /** ilk 15m kapanışı (yön teyidi bundan sonra var) ve son giriş */
  firstEntry: 9 * 60 + 45,
  lastEntry: 15 * 60,
  /** hacim çubuğu: mum hacmi ≥ önceki N mumun ortalaması × k */
  volLookback: 3,
  volK: 1.0,
  /** mum formasyonu yoksa gövde/kapanış konumu yön mumu sayılır */
  candleBody: 50,
  candleClosePos: 65,
  /** belirsizlikte RVOL teyidi */
  rvolConfirm: 1.0,
  /** tetik tazeliği: "cross" = 5m VWAP+EMA20 hizası bu mumda oluştu ya da son 2 mumda EMA20/VWAP'a geri çekilme vardı · "any" = hizalı her mum */
  fresh: "cross" as "cross" | "any",
  /** stop: "bar" = son 2 mumun ucu · "line" = VWAP/EMA20'nin (hangisi uzaksa) ötesi */
  stopMode: "bar" as "bar" | "line",
  stopPad: 0.03,
  /** 2026-12-10: fiyat ölçeği (SPY = 1). Puan cinsinden sabit eşikler (hacim profili kovası, POC/VWAP bölgesi, sonraki seviye
   *  toleransı, tahmin isabet eşiği, PM-kapanış farkı) bununla çarpılır — SPX ≈ 10, GLD ≈ 0,5, DRAM ≈ 0,06, IBIT ≈ 0,04.
   *  stopPad / minStopPts sembol ayarında ayrıca ölçeklenir. Mevcut motorlar 1 (davranış aynı). */
  pxScale: 1,
  /** giriş stopu: son N 5m mumun dibi (CALL) / tepesi (PUT) */
  stopBars: 2,
  /** dip/tepeye eklenen tampon (ATR15 x) — 15m izleyen stoptaki tamponla aynı mantık · 0 = yalnız stopPad */
  stopBufAtr15: 0.1,
  /** çok dar stop tabanı: ATR5 × k ya da sabit puan (büyük olanı) */
  minStopAtr5: 0.5,
  minStopPts: 0.3,
  /** "half" = H1'de yarısı + kalan EMA20/15m dönüşüne kadar · "full" = H1'de tamamı */
  exitMode: "half15" as "half" | "full" | "trail" | "half15",
  /** "half15" (kullanıcı yöntemi): 2 kontrat · 1R'de yarısı kapanır, stop girişe · sonra her 15m kapanışında stop son 15m mumun
   *  dibi (PUT'ta tepesi) ∓ tampon'a taşınır (yalnız sıkılaşır) · kalan yarı stop olana kadar taşınır */
  trailBufAtr15: 0.4,
  /** taşınan yarının 15m izleyen stopu fitilde değil 5m KAPANIŞTA tetiklenir (girişteki başabaş stop fitilde kalır) */
  trailOnClose: false,
  /** 5m EMA20–VWAP rejimi (EMA20 VWAP'ın altında = aşağı trend) sürerken taşınan yarı 15m izleyen stopla değil,
   *  5m kapanış EMA20'nin ters tarafına (± runnerEmaBufAtr5 · ATR5) geçince kapanır; rejim bitince 15m izleyen stopa döner */
  runnerEma: false,
  runnerEmaBufAtr5: 0,
  /** giriş önceliği: "off" · "require" = yalnız rejim yönünde giriş · "size" = rejim yönündeki girişe +1 kontrat */
  regimeEntry: "off" as "off" | "require" | "size",
  /** giriş mumu kapanışı yön ucuna yakın olmalı: CALL closePos ≥ bu, PUT ≤ 100 − bu (0–100) · 0 = kapalı */
  entryClosePos: 70,
  /** kapanış konumu istisnası (KAPALI — kullanıcı v2.13'ü seçti): sert hacimli kırılım girişi (brk) şarttan muaf */
  closePosBrkBypass: false,
  /** kapanış konumu istisnası: giriş mumunda hacim yönde ve RVOL ≥ bu ise muaf (0 = kapalı) */
  closePosBypassRvol: 0,
  /** half15'te kalan yarı 15m yön teyidi dönünce de kapansın mı */
  runnerFlip: false,
  /** half15'te 1R sonrası risksiz kalan yarı taşınırken yeni tetiklere girilebilir */
  runnerParallel: true,
  /** sizeMode "momentum" HAZIR / KAPALI (50 seans: +7.354 $ → +5.213 $, maxDD −1.687 $) · pozisyon büyüklüğü önerisi: taban kontrat + her kuvvetli momentum işareti için +1 (en çok sizeMax) */
  sizeBase: 2,
  /** kontrat hesabı: "risk" = sabit dolar riski ÷ (stop puanı × Δ × 100) · "momentum" = taban + momentum işaretleri (eski) */
  sizeMode: "risk" as "risk" | "momentum",
  /** işlem başı dolar riski (sayfadan değiştirilebilir) */
  riskUsd: 1000,
  /** önerilen 0DTE kontratın yaklaşık deltası (strikeHint ≈0,45Δ) */
  optDelta: 0.45,
  /** düşük hacimli sinyalde risk çarpanı */
  sizeLowRvolMult: 0.5,
  /** risk modunda üst sınır (kontrat) */
  sizeRiskMax: 100,
  /** v3.31 (KULLANICI KARARI 2026-12-09, "kontrat miktarı en çok 10, momentuma / hacme göre; en güçlü trend/momentum 10'dan geriye"):
   *  bu tarihten (dahil) itibaren kontrat = momentum/hacim puanı (sizeScore), 1–sizeScaleMax. Önceki günler eski hesapla kalır
   *  (arşiv ve geçmiş kayıtlar değişmez). "" = kapalı. */
  sizeScaleFrom: "2026-12-10",
  sizeScaleMax: 10,
  sizeMax: 4,
  /** düşük hacimli sinyal (RVOL 5m, medyan tabanlı, bu değerin altında) → yalnız 1 kontrat (kullanıcı kuralı, 2026-10-15) */
  sizeLowRvol: 0.7,
  /** zayıf 15m teyidi (son 15m mum yöne ters renkte ya da aralığının ters yarısında kapandı): tetik mumunda girilmez,
   *  bir sonraki 5m mum VWAP+EMA20'nin doğru tarafında VE tetik mumunun kapanışının ötesinde kapanırsa girilir; kapanmazsa iptal */
  weak15Confirm: true,
  /** v3.15 (2026-11-17, 09:45 erken PUT): 15m mum gövdesi aralığın bu %'sinden küçükse (kararsız) zayıf teyit sayılır · 0 = kapalı */
  weak15BodyPct: 30,
  /** yalnız açılış 15m mumu (09:30–09:45) için mi. SPY 44 seans: 47,1R aynı (bu durum geçmişte yok); 17 Kas 09:45 PUT'unu
   *  (açılış 15m gövde %23, uzun üst fitil) 09:50'de iptal eder. QQQ −0,3R · IWM −2,1R → diğer motorlarda kapalı */
  weak15BodyOpenOnly: true,
  /** teyit için gereken aynı yönde 5m kapanış sayısı (her biri öncekinin ötesinde + VWAP+EMA20 doğru tarafında) */
  confirmBars: 2,
  /** true: teyit her tetikte aranır · false: yalnız zayıf 15m teyidinde */
  confirmAll: false,
  /** 15m yön teyidi için 15m kapanış VWAP'tan en az bu kadar ATR15 uzakta olmalı (net kapanış); 0 = kapalı */
  net15Atr: 0.1,
  /** teyit mumu gerçek yön mumu olmalı: gövde ≥ %confirmBody ve kapanış yön tarafında (aralığın ≥ %confirmClosePos'i); 0 = yalnız kapanış */
  confirmBody: 0,
  confirmClosePos: 0,
  sizeRvol: 1.5,
  sizeImpulse: 2,
  sizeFactors: ["both", "rvol", "runner", "impulse", "ext"] as string[],
  /** "trail": 1R gelince stop girişe çekilir; pozisyon 5m kapanış EMA20'nin ters tarafına geçene (ya da 15m yön dönene) kadar taşınır */
  /** geri çekilme yakınlığı: mum EMA20/VWAP'a bu kadar ATR5 yaklaştıysa (değmese de) geri çekilme sayılır */
  touchAtr: 0.25,
  /** 15m VWAP–EMA20 arasındayken: 15m EMA20 tarafı yönünde, 5m VWAP+EMA20 + hacim VE formasyon birlikte ise tetik */
  /** KAPALI (v2.8, kullanıcı: 15m net VWAP üstü/altı değilse işlem arama) — 15m VWAP–EMA20 arasında giriş yok */
  mixedEntry: false,
  /** 15m VWAP–EMA20 arasında eğilim/tetik yönü: "vwap" = 15m kapanışın NET VWAP tarafı (≥ net15Atr) · "ema" = 15m EMA20 tarafı (eski) */
  leadBy: "vwap" as "vwap" | "ema",
  /** VWAP–EMA20 arası (mixed) girişte asgari 5m RVOL (sert hacim) · 0 = yok */
  mixedMinRvol: 0,
  /** mixed girişte 15m mum güçlü olmalı (renk yönde + aralığın yön yarısında kapanış) */
  mixedStrong15: false,
  /** 15m belirsizken (VWAP net tarafı ≠ EMA20 tarafı) sert hacimli 5m kırılım: o mumda giriş YOK; sonraki destek hacimli 5m kapanış
   *  (VWAP+EMA20 doğru tarafı, kırılım mumunun ortasının ötesi) + 15m yön teyidi gelirse giriş. brkRvol = kırılım mumunun asgari RVOL'u (0 = kapalı) */
  brkRvol: 0,
  /** destek mumunun asgari RVOL'u */
  brkSupRvol: 1,
  /** kırılımdan sonra teyit için beklenen en çok 5m mum */
  brkBars: 1,
  /** 15m yön yeni belirlendiyse (son N 5m mum içinde) 5m hizası eskiden kalsa da tetik "taze" sayılır · 0 = kapalı */
  fresh15Bars: 0,
  /** trend devamı: 5m kapanış son N mumun dibinin altında / tepesinin üstündeyse (yeni kırılım) tetik taze sayılır · 0 = kapalı */
  freshBreakBars: 4,
  /** kırılım-tazeliği için teyit: "none" · "vol" = hacim çubuğu yönde · "both" = hacim VE formasyon · "volOr" = hacim ya da RVOL≥1,5 */
  freshBreakConfirm: "none" as "none" | "vol" | "both" | "volOr",
  /** kırılım-tazeliği: önceki 5m mum ters yönde formasyon verdiyse (dönüş işareti) kırılım taze sayılmaz */
  freshBreakPrevCandle: true,
  /** kırılım-tazeliği yalnız 5m kapanış VWAP'tan en çok bu × ATR15 uzaktaysa (uzamış harekete giriş koruması) · 0 = sınırsız */
  freshBreakMaxVwapAtr15: 0,
  /** hacim çubuğu tanımı: "prev3" = yön renginde + hacim ≥ önceki 3 mumun ortalaması · "rvol" = yön renginde + saat-normalize RVOL ≥ volRvolMin */
  volMode: "rvol" as "prev3" | "rvol",
  volRvolMin: 1,
  /** belirsizlik teyidi (RVOL ≥ 1 + 15m RSI yönde) açık mı */
  useTiebreak: false,
  /** 5m EMA20 tarafı şartı */
  needEma5: true,
  /** hacim/formasyon/belirsizlik teyidi şartı */
  needVC: true,
  /** VWAP eğimi: VWAP son N 5m mumda giriş yönünde ilerlemiş olmalı · 0 = kapalı */
  vwapSlopeBars: 0,
  h1R: 0.5,
  h2R: 2,
  /** 0 = kapalı (ölçüm: 30 dk zaman stopu kazanan işlemleri erken kesiyordu, +19,8R → −1,4R) */
  timeStopBars: 0,
  /** 15m yönü tersine dönerse kalan pozisyondan çık */
  exitOn15Flip: true,
  /** v3.13 (2026-11-17, kullanıcı: "5m ana zaman dilimi, 15m teyit; gecikme istemiyorum"): giriş yönü/teyidi için 15m
   *  kapanmasını bekleme — oluşan 15m mum (kapanmış 5m'lerden) VWAP+EMA20 tarafı. false = eski davranış (kapanmış 15m) */
  live15: true,
  /** 15m yön dönüşü çıkışı (exitOn15Flip/runnerFlip) da oluşan 15m'yi kullansın mı · false = kapanmış 15m (v3.11 ile aynı) */
  live15Exit: true,
  /** "dikkat" notları (engellemez) */
  warnRvol: 0.5,
  warnChop: 4,
  warnStopAtr15: 1.0,
  /** günde en fazla işlem (çok yüksek — fiilen sınırsız, yalnız aşırı tekrar koruması) */
  maxTrades: 8,
  trackEnd: 15 * 60,
  forceExit: 15 * 60 + 45,
  predBars: 6,
  /** v3.26 (2026-12-09, kullanıcı: "erken uyarı daha hassas, hazırlanmaya vaktimiz olsun"): 60 → 180 sn. Ölçüm (SPY+IWM 1m, 12 seans-gün,
   *  59 TETİK, mum başına ilk okumada bir kez çalar): 60 sn → yakalanan %63 · isabet %82 · ort. hazırlık 60 sn · 180 sn → %71 · %72 ·
   *  136 sn (boşa çalan 8 → 16; kart koşul bozulunca "geri çekildi" der). 240 sn ek kazanç vermedi (%73, isabet %70). */
  alertPrewarnSec: 180,
  eventDays: [] as string[],
  /** referans sembol (QQQ için SPY) kapanmış 15m yönü şartı: "off" · "same" = referans 15m aynı yönde · "notAgainst" = referans ters yönde değil.
   *  Referans yönü TrackInput.refSide15 ile verilir; verilmezse şart uygulanmaz */
  refAlign15: "off" as "off" | "same" | "notAgainst",
  /** 5m giriş süzgeçleri (0 = kapalı): stop mesafesi ≤ maxStopAtr5 × ATR5 · giriş mumu RVOL ≥ minEntryRvol · gün içi VWAP kesişmesi < maxCrosses */
  maxStopAtr5: 0,
  minEntryRvol: 0,
  maxCrosses: 0,
  /** v3.29 aday süzgeçler (0/false = kapalı): kovalama — giriş kapanışı VWAP'tan yön tarafında > maxEntryDevAtr5 × ATR5 ise giriş yok ·
   *  taze 15m dönüşü (bu mumda) RVOL < freshFlipRvolMin ise giriş yok · 30m EMA20 yönü tersse giriş yok · 15m dönüşü flipHoldBars mumdan yeniyse giriş yok */
  maxEntryDevAtr5: 0,
  /** v3.30 (kullanıcı kararı): taze dönüş hacim kuralı KAPALI — opsiyon +%20 ölçüsünde kestiği 12 işlemin 8'i TP'ye ulaşıyordu
   *  (9 Ara 10:50 CALL TP'yi kesti); yalnız 30m ters yön süzgeci açık (yalnız SPY): 45 seans 236 → 222 işlem, TP %89 → %90,
   *  ort. sonuç %8,5 → %9,5, toplam %2016 → %2105, R 13,6 → 20,3 (maxDD −11,1 → −9,2) */
  freshFlipRvolMin: 0,
  block30Against: true,
  /** v3.33 (ölçüm aşaması): 30m ters yön süzgecinin kalktığı durumlar · "oppStop" = bugün ters yöndeki son işlem STOP oldu (piyasa 30m yönünü
   *  çürüttü) · "trendDay" = bu yönde canlı trend günü · "both" = ikisinden biri · "off" = süzgeç hep geçerli */
  m30Release: "off" as "off" | "oppStop" | "trendDay" | "both",
  /** v3.33 (ölçüm aşaması): 12:00 sonrası yeni giriş için 30m VE 1s yönü işlem yönünde olmalı (yatay da yetmez) · pmWeakFrom tarihinden */
  pmAlign: false,
  /** m30Release ve pmAlign bu tarihten (dahil) itibaren uygulanır — bugünü ve arşivi geriye dönük değiştirmez · "" = her gün */
  v333From: "",
  flipHoldBars: 0,
  /** 12:00 sonrası: gün içi VWAP kesişimi bu sayıya ulaştıysa giriş yok (öğleden sonra testere) · 0 = kapalı. 45 seans: +29,3R → +37,7R, yarılar +24,1/+13,6 */
  pmMaxCrosses: 3,
  /** ters yön kilidi: STOP ile kapanan işlemden sonra bu kadar dakika ters yönde giriş yok (aynı yön serbest) · 0 = kapalı.
   *  13 Eki: 12:30 PUT stopu → 12:45 CALL −1R, 13:00 CALL stopu → 13:20 PUT −1R. 45 seans: 42,5R → 46,7R, maxDD −6,35R → −4,67R */
  oppAfterStopMin: 0,
  /** VWAP testeresi: son 1 saatte (12 × 5m) VWAP kesişmesi ≥ chopCross iken alınan girişte risk × chopSizeMult (daha az kontrat),
   *  hedef H1 = chopH1R × R (daha yakın) ve chopExit "full" ise H1'de tamamı kapanır (taşınan yarı yok) · chopCross 0 = kapalı */
  /*  45 seans: testere girişleri 13 işlem +1,1R (8 kazanç) → 1R'de tam çıkışla +2,6R; toplam 46,7R → 47,0R (yarım pozisyon ağırlıklı 45,7R).
   *  Hedefi 0,75R'ye çekmek −1,6R kaybettirdi — hedef 1R kaldı, yalnız taşınan yarı kaldırıldı. */
  chopCross: 0,
  chopSizeMult: 0.5,
  chopH1R: 1,
  chopExit: "full" as "half15" | "full",
  /** erken çıkış (1R gelmeden): pozisyon en az earlyExitArmR kadar kâr gördükten sonra art arda earlyExitBars adet ters renkli 5m mum
   *  kapanırsa tamamı kapanır · earlyExitBars 0 = kapalı. 19 Eki: CALL +0,89R gördü, 770'te kırmızı mumlarla 1R'ye 0,25 kala döndü.
   *  45 seans: toplam 47,0R → 43,0R (bedeli), maxDD −5,85R → −4,68R, en kötü gün −2,67R → −2,06R (kullanıcı kararı 2026-10-19) */
  /** v3.4: ilk hedef 0,5R olduğundan eşik hedefin altında olmalı; 0,75R'de kural hiç çalışmıyordu. 44 seans: +42,29R → +44,98R, maxDD −3,48R → −2,90R. 0,35R'de +38,39R */
  earlyExitArmR: 0.45,
  earlyExitBars: 2,
  /** ── v3.0 süzgeçleri (2026-10-20) — v3.1'de SPY için KAPALI: 50 seansta 5m teyit / %25 prim stopu / testere engeli / isimli formasyon
   *  şartı v2.18 çekirdeğinin kazancını eritiyordu (kod duruyor, değerler 0/false) ── */
  /** stop = yapısal stop (son 2 mumun ucu) ya da tahmini 0DTE priminin premStopPct'i — hangisi girişe yakınsa. Mum uzun olunca stop genişlemez.
   *  Tahmini prim ≈ premK × ATR5 × √(kapanışa kalan 5m mum sayısı); stop puanı = prim × premStopPct ÷ optDelta · 0 = kapalı */
  premStopPct: 0,
  premK: 0.35,
  /** testere: son chopBars 5m mumun VWAP'a mesafe medyanı ≤ chopDistAtr5 × ATR5 VE RVOL medyanı < chopRvolMax → yeni giriş yok (VWAP kesişme SAYISI aranmaz) */
  chopBlock: false,
  chopBars: 6,
  chopDistAtr5: 0.6,
  chopRvolMax: 1.0,
  /** hacim desteği = yön renginde RVOL ≥ volRvolMin · formasyon desteği = YALNIZ isimli formasyon (yutan, çekiç, yıldız…); genel "güçlü mum" sayılmaz */
  namedVC: false,
  /** tetik mumunun aralığı ≥ bu × ATR5 olmalı (30–40 sentlik gürültü mumuyla işlem önerilmez) · 0 = kapalı */
  minBarAtr5: 0,
  /** tetik mumunda yön tersi isimli formasyon (tuzak / sahte kırılım) varsa giriş yok */
  blockOpposeNamed: false,
  /** SIÇRAMA KIRILIMI (T5_BRK, kullanıcı kuralı 2026-10-20): sert ve hacimli 5m mum VWAP ile EMA20'yi (uzatılmış seri — grafikle aynı) keserse
   *  erken uyarı; SONRAKİ 5m mum aynı renkte ve sinyal kapanışının ötesinde kapanırsa 15m teyidi beklenmeden giriş. Stop sinyal mumunun dibi/tepesi.
   *  20 Eki 09:45: 764,50 → 766,12 (RVOL 1,5) VWAP + EMA20 üstü — 09:50 yeşil teyit → 772'ye giden trend */
  brkSpike: true,
  /** HAZIR / KAPALI (50 seans: +7.354 $ → +2.456 $, maxDD −2.400 $) — stop yalnız prim yüzdesinden (mum büyüklüğüne bakılmaz): stop puanı = tahmini prim × premStopPct ÷ optDelta (en az minStop) */
  stopPremOnly: false,
  /** 12:00 sonrası, net trend günü değilse tetik/giriş mumunda RVOL ≥ pmRvolMin · net trend günü = bugünkü 5m kapanışların ≥ trendDayShare'i işlem yönünde VWAP'ın doğru tarafında */
  pmRvolMin: 1.5,
  trendDayShare: 0.8,
  /** v3.35: true → pmRvolMin net trend gününde de aranır (istisna yok) · pmRvolStrictFrom: bu tarihten (dahil) itibaren */
  pmRvolStrict: false,
  pmRvolStrictFrom: "",
  /** 12:00 SONRASI ZAYIF GİRİŞ (v3.32, ölçüm aşaması): 1 saatlik trend işlem yönünde değil VEYA fiyat bugünkü açılıştan işlem yönünde
   *  pmWeakOpenAtr5 × ATR5'ten az ilerlemiş → "half" = kontrat yarıya (en az 1) · "block" = giriş yok · "off" = kapalı.
   *  pmWeakFrom: bu tarihten (dahil) itibaren uygulanır (arşivi değiştirmez) · pmWeakTrendExempt: net trend gününde uygulanmaz */
  pmWeakMode: "off" as "off" | "half" | "block",
  pmWeakOpenAtr5: 3,
  pmWeakFrom: "",
  pmWeakTrendExempt: false,
  brkBodyPct: 60,
  brkRangeAtr5: 1.0,
  brkRvolMin: 1.5,
  /** GAP YÖNÜ KAPISI (v3.6, 10 Kas): aşağı gap'li günde (|gap| ≥ 0,25 günlük ATR) CALL, yukarı gap'li günde PUT girişi yok — tüm kurulumlar.
   *  10 Kas: −4,67 gap, 10:05 T5_BRK CALL → −1R. 45 seans (aynı veri, motor baştan oynatıldı): kapısız 162 işlem +37,6R (yarılar 21,8/15,8,
   *  maxDD −3,10, en kötü gün −2,44) → yalnız gap kapısı 148 işlem +40,5R (22,0/18,5, en kötü −2,00, zararlı gün 17 → 15). */
  gapCounterBlock: true,
  /** GAP KAPANINCA KAPI KALKAR (v3.11, 2026-11-12 KULLANICI KARARI): bir 5m kapanış dünkü kapanışı gap'e ters yönde geçince (gap doldu) kapı o gün kalkar.
   *  Neden: 12 Kas SPY −5,81 gap, 10:55 kapanışı 760,78 ile gap doldu, 11:00 CALL tetiği kapıya takıldı.
   *  45 seans ölçümü (motor baştan oynatıldı; kullanıcıya gösterildi): SPY 45,7 → 44,5R (maxDD −2,00 → −2,71) · QQQ 20,0 → 17,5 · IWM 26,4 → 28,0 ·
   *  NVDA 8,5 → 6,8 · TSLA 17,0 → 14,5 · AMZN 20,6 → 22,2 — toplam ≈ −4,7R; fark 45 seansta istatistiksel olarak kesin değil. Kullanıcı yine de kaldırmayı seçti. */
  gapFillRelease: 1,
  /** bu dakikadan (ET, gün dakikası) sonra gap kapısı kalkar · 0 = hiç (bütün gün) */
  gapReleaseMin: 0,
  /** gap dolumu sayılması için dolduran 5m mumun RVOL'u en az bu (0 = şart yok) */
  gapFillRvol: 0,
  /** SERT KIRILIM TESTEREYİ KALDIRIR (v3.12, 2026-11-12 kullanıcı isteği): sert + hacimli mum (gövde ≥ brkBodyPct, aralık ≥ brkRangeAtr5 ATR5, RVOL ≥ brkRvolMin)
   *  VWAP ve EMA20 ötesinde kapanırsa, sonraki testereBrkBars mum boyunca o yönde testere engelleri/uyarıları (VWAP kesişim sayısı, düşük hacimli testere,
   *  küçük pozisyon) uygulanmaz. 1 = açık · 0 = kapalı */
  testereBrkExempt: 1,
  testereBrkBars: 3,
  /** TREND GÜNÜNDE KAPILAR ESNER (v3.16, 2026-11-19 KULLANICI KURALI — TÜM motorlar): "gap ve VWAP kesişim kuralları yatay/belirsiz piyasa tedbiri;
   *  trend gününde daha esnek olmalı." 19 Kas SPY +7,13 yukarı gap sonrası gün boyu düşüş: 10:30 PUT gap kapısına takıldı.
   *  Canlı trend günü (yön d) varken o yönde gap kapısı, VWAP kesişim sayısı (maxCrosses / pmMaxCrosses), düşük hacimli testere engeli,
   *  testere küçük pozisyonu ve 12:00 sonrası RVOL şartı uygulanmaz. Tanım: döngüdeki trendNow.
   *  44 seans (R · eski → ikisi esnek → yalnız gap → yalnız testere): SPY 48,9 → 45,9 → 47,8 → 47,9 · QQQ 19,4 → 25,8 → 19,9 → 30,1 ·
   *  IWM 45,9 → 37,6 → 41,0 → 47,4 · NVDA 13,6 → 18,5 → 11,1 → 23,1 · AAPL −7,0 → −5,6 → −6,8 → −9,3 · TSLA 10,3 → 7,3 → 9,3 → 8,3 ·
   *  AMZN 9,3 → 12,6 → 8,2 → 13,1 · toplam 140,4 → 142,1 → 130,5 → 160,6. KULLANICI KARARI: yalnız testere esnek ("chop") — gap kapısı trend gününde de geçerli. */
  trendDayRelax: true,
  /** trend günü için fiyatın günün karşı ucundan uzaklığı (× günlük ATR) */
  trendDayMoveAtrD: 0.4,
  /** VWAP bu kadar 5m mum önceye göre trend yönünde ilerlemiş olmalı (aynı zamanda en erken mum sayısı) */
  trendDaySlopeBars: 6,
  /** hangi kapılar esner: "all" · "gap" = yalnız gap kapısı · "chop" = yalnız VWAP kesişim/testere kuralları */
  trendDayGates: "chop" as "all" | "gap" | "chop",
  /** kapı yalnız |gap| ≥ bu × günlük ATR iken (gap tipi gösterimi 0,25'te kalır) */
  gapGateAtr: 0.25,
  /** GAP SÜPÜRME (v3.37): fiyat gün içinde dünkü kapanışa değmişse (fitil yeter, 5m kapanış şartı yok) VE gap'e ters dönüş o mumda güçlüyse
   *  kapı o mumda kalkar. Güçlü dönüş: 15m ve 5m yönü gap'e ters · fiyat gün açılışının ötesinde · VWAP son gapSweepSlopeBars mumda o yöne ilerlemiş.
   *  gapSweepFrom: bu tarihten (dahil) itibaren (arşivi değiştirmez) */
  gapSweepRelease: false,
  gapSweepSlopeBars: 6,
  gapSweepFrom: "",
  /** v3.91 (KULLANICI KURALI 2026-12-28): gapReleaseMin'den önce hacimli kırılım (yön renginde RVOL ≥ brkRvolMin; VWAP'ı kesen ya da son 3 mumun ucunu
   *  aşan 5m kapanış) gap kapısını o yönde açar; fiyat VWAP'ın o tarafında kaldıkça açık kalır · gapReleaseFrom: gapReleaseMin ve bu kural o günden itibaren */
  gapVolBreak: false,
  gapReleaseFrom: "",
  /** v3.91 DİPTEN / TEPEDEN DÖNÜŞ (T5_REV, KULLANICI KURALI 2026-12-28): revUntil'e (ET dk) kadar, son 2 mumda günün yeni ucu görülmüş, ters renkli mumu yutan
   *  dönüş mumu kapanmış ve uca kadar en az revMoveAtr5 × ATR5 gidilmişse 15m/gap beklenmeden giriş · stop ucun ötesi · revFrom'dan itibaren */
  revEntry: false,
  revUntil: 630,
  revMoveAtr5: 3,
  revFrom: "",
  /** v3.91 dönüş teyidi (kullanıcı: "tek başına yetmez, hacim ve VWAP/EMA yön teyidi de olmalı"): dönüş mumu RVOL ≥ revRvol ya da (revVolRel) yuttuğu mumdan
   *  yüksek RVOL · revConfirm: 5m kapanışın geçmesi gereken çizgi · revWaitBars: teyit için dönüş mumundan sonra beklenen 5m mum */
  revRvol: 1,
  revVolRel: true,
  revConfirm: "any" as "none" | "vwap" | "ema8" | "any" | "both",
  revWaitBars: 2,
  /** v3.91 VWAP'TAN UZAK TETİK (kullanıcı: "fiyat VWAP'tan uzaklaşınca sistem şüphelensin ve kontrol etsin"): kapanış VWAP'tan yönde ≥ farVwapAtr5 × ATR5
   *  uzakta ve RVOL < farRvol ise hemen girilmez; farBars adet aynı yönde 5m kapanış beklenir · 0 = kapalı */
  farVwapAtr5: 0,
  farRvol: 1,
  farBars: 1,
  /** kural bu dakikaya (ET) kadar geçerli · 0 = bütün gün */
  farUntil: 0,
  farFrom: "",
  /** YENİ İŞLEM İÇİN YENİ 15m KAPANIŞ (v3.46, kullanıcı kuralı): önceki tetikten sonra bir 15m mum kapanmadan yeni tetik alınmaz; sonra
   *  momentum aranır: "wait" = yalnız bekle · "color" = son 15m mum yönde · "beyond" = ve önceki 15m kapanışın ötesinde · "impulse" = 30 dk itki
   *  ≥ reentryImpulse ATR5 · "all" = beyond + impulse. reentrySide "same" = yalnız aynı yön. reentryFrom: "YYYY-AA-GGTSS:DD" (ET) ve sonrası */
  reentry15: "off" as "off" | "wait" | "color" | "beyond" | "impulse" | "all",
  reentrySide: "any" as "any" | "same",
  reentryImpulse: 1,
  reentryFrom: "",
  /** GÜNÜN TARZI + KALAN YOL (v3.67, dayStyle.ts): sakin günde beklenen yoldan kalan < stop mesafesi ise giriş yok · roomFrom'dan itibaren */
  roomRule: false,
  roomFrom: "",
  /** SIÇRAMA KIRILIMI EĞİLİM ŞARTI (v3.6): T5_BRK 15m beklemediği için seans öncesi eğilime (k0) ters yönde alınmaz (NÖTR serbest).
   *  Yalnız bu: +38,6R (22,3/16,3), maxDD −3,10 → −2,63. İkisi birlikte (canlı): 146 işlem +39,7R (22,0/17,7), maxDD −3,13, en kötü −2,00; 10 Kas −0,5R → +0,5R. */
  brkBiasAlign: true,
  /** 30 dk tahmini ve 30m bilgisi: kapalı (kullanıcı: "30 dk hiç bir şekilde bakma, yanıltıcı") */
  fc30: false,
  /** kontrat önerisi: vade etiketi ve strike adımı (SPY/QQQ/IWM her gün vadeli, 1 $ adım · hisselerde en yakın haftalık, 2,5 $ adım) */
  optLabel: "0DTE",
  strikeStep: 1,
  /** ── v3.17 (2026-12-02, kullanıcı talebi) ── */
  /** 0DTE öğlen kesimi (ET gün dakikası): bu saate kadar 0DTE işlemi açılmadıysa o gün yeni 0DTE girişi yok; sonraki tetikler
   *  dteAfterCutoff vadesiyle önerilir. Yalnız optLabel "0DTE" (günlük vadeli) motorlarda · 0 = kapalı */
  zeroDteCutoff: 12 * 60,
  dteAfterCutoff: 3,
  /** v3.95 (2026-12-29, KULLANICI KURALI: "12'ye kadar işlem açmadıysa ne şef açsın ne engine önersin; 0DTE için geçerli"): bu tarihten (dahil) itibaren
   *  kesime kadar 0DTE işlemi yoksa o gün HİÇ yeni giriş yok (dteAfterCutoff vadesiyle de önerilmez) · "" = kapalı. 3DTE Adayları kaydı ayrıdır (overnightStore) */
  noonStopFrom: "2026-12-29",
  /** v4.12 TEK 12:00 KURALI (KULLANICI KURALI 2026-12-31: "12'den sonra çok yüksek momentum, geri dönen trend hareketi gibi yüksek hacimli işlemler olmadıkça
   *  engine yeni işlem önermez, Şef de almaz"): 0DTE'de 12:00 sonrası tetik ancak RVOL ≥ pmStrongRvol VE (30 dk itki yönde ≥ pmStrongImpulse ATR5 ya da sert
   *  kırılım/dönüş mumu) ise alınır; o zaman sabah işlem açılmamış olması, 30m/1s yönü ve "zayıf giriş" süzgeci engellemez (dönüşte bunlar henüz ters olur).
   *  noonStopFrom'un yerine geçer · 0 = kapalı (yalnız SPY açık, engines.ts) · 3DTE Adayları kaydı ayrıdır */
  pmStrongRvol: 0,
  pmStrongImpulse: 2,
  pmStrongFrom: "",
  /** v3.98 (KULLANICI KURALI 2026-12-29): 12:00 kuralında motorun kendi işlemine değil BOGA Şef'in alışına bakılır (chiefNoon.ts; yalnız SPY) */
  noonByChief: false,
  /** sayfadaki kontrat tablosunun vade merdiveni (takvim günü) */
  dteLadder: [0, 3, 7, 14, 21, 30] as number[],
  /** hacimsiz sahte tetik: giriş mumunun RVOL'u bunun altındaysa (trend günü / sert kırılım hariç) tetik alınmaz · 0 = kapalı.
   *  KAPALI (2026-12-02 ölçüm, 45 seans, motor baştan oynatıldı): SPY 15,9R → 0,5: 13,9 · 0,6: 13,5 · 0,7: 12,2 (üç dönem de kötü) ·
   *  IWM 43,1 → 42,0 / 40,2 / 41,0 · NVDA 22,5 → 21,7 / 22,3. Düşük hacimli tetik zaten yarım riskle (sizeLowRvolMult) alınıyor. */
  fakeRvolMin: 0,
  /** red mumu: giriş mumunda yöne ters fitil aralığın ≥ bu %'si ise tetik alınmaz · 0 = kapalı.
   *  45 seans: SPY 15,9 → 18,3R (üç dönem de iyileşti) · QQQ 13,1 → 12,6 · IWM / NVDA değişmedi. */
  rejectWickPct: 45,
  /** KARARSIZ TETİK (v3.34, 2026-12-14 kullanıcı kuralı: "5m'de EMA8, EMA20 ve VWAP yatayken, mum formasyonu işlem göstermiyorken ve mum
   *  VWAP üstüne kapanıp yön belirsizken işlem açma"): giriş mumunu destekleyen ne hacim (RVOL ≥ volRvolMin yönde) ne isimli formasyon
   *  var — yalnız genel "güçlü mum" sayımı — VE seçilen belirsizlik koşulu varsa tetik alınmaz (RED). Bekleyen 2×5m teyitli tetik ve
   *  sert kırılım (T5_BRK) muaf. indecMode: "off" · "generic" = koşulsuz · "flat" = EMA8/EMA20/VWAP son indecFlatBars mumda
   *  ≤ indecFlatAtr5 × ATR5 oynadı (yatay) · "fresh15" = 15m yönü bu mumda belirlendi · "cross" = önceki 5m kapanış VWAP+EMA20
   *  hizasında değildi · "crossFlat" = cross VE flat · "crossOrFlat" = cross YA DA flat · "any" = flat/fresh15/cross'tan biri.
   *  indecFrom: bu tarihten (dahil) itibaren */
  indecMode: "off" as "off" | "generic" | "flat" | "fresh15" | "cross" | "crossFlat" | "crossOrFlat" | "any",
  indecFlatBars: 3,
  indecFlatAtr5: 0.5,
  indecFrom: "",
  /** 15m EMA20 eğimi yöne tersse 15m teyidi zayıf sayılır (confirmBars adet 5m kapanış teyidi beklenir) · 45 seansta işlem listesini değiştirmedi */
  weak15Slope: true,
  /** EMA8 × VWAP: x8 = erken uyarı (yaklaşma notu + 15m yönünde kesişimde HAZIRLAN) · x8Entry = kesişim girişi (T5_X8).
   *  Giriş yalnız günlük vadeli (0DTE) motorlarda: 45 seans SPY 15,9R (aynı, kesişim girişlerinin çoğu zaten normal tetikle açılıyor) ·
   *  NVDA 22,5 → 21,4R → haftalık vadeli hisselerde (engines.ts WEEKLY) giriş kapalı, uyarı açık. */
  x8: true,
  x8Entry: true,
  x8Period: 8,
  /** kesişme son kaç 5m mum içinde olmalı (bu mum dahil) */
  x8Bars: 2,
  /** giriş mumu kapanışı yön ucundaki (100 − x8ClosePos)%'te */
  x8ClosePos: 60,
  x8RvolMin: 1,
  /** EMA8 × VWAP girişi 15m VWAP–EMA20 arasındayken de (15m kapanış VWAP'ın NET o tarafında — lead15) aranır.
   *  KAPALI — 45 seans SPY +0,3R · QQQ −0,5R · NVDA −1,1R (15m tam teyidi şartı kalır). */
  x8Lead15: false,
  /** erken uyarı: EMA8 / EMA20 ile VWAP farkı ≤ bu × ATR5 ve daralıyorsa "kesişim yakın" */
  x8WarnAtr5: 0.15,
  x20WarnAtr5: 0.2,
  /** v3.33: EMA8/EMA20 × VWAP sesli erken uyarısı piyasa SIKIŞIK iken verilmez — son 6 mum aralığı ≤ bu × ATR5 (marketState SIKIŞIK eşiği 1,8) · 0 = kapalı */
  tightRangeAtr5: 1.8,
};
export type TrackCfg = typeof TRACK_CFG;

/** SPY dışındaki motorlarda SPY'a özel kurallar kapalıdır; 12:00 sonrası kesişim filtresi tüm motorlarda açıktır */
export const NON_SPY_RULES: Partial<TrackCfg> = {
  oppAfterStopMin: 0, chopCross: 0, earlyExitBars: 0, pmMaxCrosses: 3,
  confirmAll: false, confirmBars: 2, weak15Confirm: true, confirmBody: 0, minEntryRvol: 0,
  premStopPct: 0, sizeRiskMax: 100, chopBlock: false, namedVC: false, minBarAtr5: 0, blockOpposeNamed: false, alertPrewarnSec: 180,
  trailBufAtr15: 0.25, brkSpike: false, stopPremOnly: false, pmRvolMin: 0, sizeMode: "risk",
  // v3.29 süzgeçleri yalnız SPY'da ölçüldü → diğer motorlarda kapalı
  freshFlipRvolMin: 0, block30Against: false,
  // v3.14 (2026-11-17 kullanıcı kararı "hepsinde aç"): canlı 15m teyidi TÜM motorlarda açık (5m ana zaman dilimi, gecikmesiz).
  // 44 seans ölçümü (bilgi): SPY 45,8 → 47,1R · IWM 31,0 → 45,3 · AAPL −3,7 → −2,8 · QQQ 18,1 → 13,4 · NVDA 6,4 → 5,2 ·
  // TSLA 15,8 → 12,3 (DD −2,5 → −4,8) · AMZN 18,0 → 7,9R. Geri almak için live15: false (motor bazında).
  live15: true, live15Exit: true,
  weak15BodyPct: 0,
  // v3.7 (kullanıcı kararı 2026-11-10): gap kapısı + sıçrama eğilim şartı TÜM motorlarda açık (TRACK_CFG'den miras).
  // 45 seans, motor ayarı → kapılar açık: QQQ 18,2 → 19,8R · IWM 29,3 → 29,9 · NVDA 5,1 → 9,9 · AAPL −2,1 → −0,4 · TSLA 10,1 → 15,0 · AMZN 17,9 → 19,5.
  // Dikkat: QQQ'da eğilim şartı tek başına 18,2 → 15,7R (gap kapısıyla birlikte net +1,6R); AAPL en kötü dönem −2,6 → −3,0.
};

// ── Tipler ───────────────────────────────────────────────────────────

export type D = 1 | -1 | 0;
export type Side = "CALL" | "PUT";
export type TrackPhase = "PRE" | "AÇILIŞ" | "TAKİP" | "IN_TRADE" | "MANAGE" | "KAPANIŞ"
  // v1 kayıtları (geçmiş görüntüleme)
  | "K1" | "K2" | "K3" | "K4" | "DONE" | "VETO";
export type SetupTag = "T5_TREND" | "T5_PB" | "T5_BRK" | "T5_X8" | "T5_REV"
  // v1 kayıtları
  | "K1_ORB5" | "K2_TREND_CLOSE" | "K2_TREND_PB" | "K3_BREAK" | "K3_FAKEOUT" | "K4_PB_VWAP" | "K4_PB_EMA" | "T_PB_VWAP" | "T_PB_EMA" | "T_BRK";
export type VetoCode = "LOW_RVOL" | "VWAP_CHOP" | "VWAP_POC_ZONE" | "STOP_TOO_WIDE" | "DAILY_LOSS" | "MAX_TRADES" | "EVENT_K1";
export type DayClass = "TREND_CANDLE" | "INDECISION" | "NORMAL";
export type ExitReason = "STOP" | "H1" | "TRAIL_15M" | "H1_BE" | "EMA_EXIT" | "H2" | "TIME" | "FORCE_1545" | "TREND_FLIP" | "REV_2BAR";
/** RED = oluşan tetik giriş kapısına takıldı (gerekçesiyle kayda geçer, ses çalmaz) ·
 *  DÜZELTME = canlı sayfa, kapanmış mum verisi düzelince daha önce duyurduğu TETİK/İPTAL/ÇIKIŞ'ın değiştiğini bildirir (yalnız istemci üretir) */
export type AlertLevel = "HAZIRLAN" | "TETİK" | "İPTAL" | "YÖNET" | "ÇIKIŞ" | "KADEME" | "RED" | "DÜZELTME";

export const TAG_TEXT: Record<SetupTag, string> = {
  T5_TREND: "5m tetik · 15m teyitli (yeni hiza)",
  T5_PB: "5m tetik · 15m teyitli (EMA20/VWAP geri çekilmesi sonrası)",
  T5_BRK: "sıçrama kırılımı · sert hacimli 5m mum VWAP+EMA20'yi kesti, sonraki 5m aynı yönde (15m beklenmez)",
  T5_X8: "EMA8 × VWAP kesişimi · 15m teyitli, hacimli 5m kapanış",
  T5_REV: "dipten/tepeden dönüş · günün yeni ucundan dönen hacimli yutan 5m mum + VWAP/EMA8 teyidi (15m beklenmez)",
  K1_ORB5: "OR5 kırılımı", K2_TREND_CLOSE: "09:45 trend mumu", K2_TREND_PB: "09:45 trend mumu · geri çekilme",
  K3_BREAK: "OR15 kırılımı", K3_FAKEOUT: "OR15 başarısız kırılım", K4_PB_VWAP: "VWAP geri çekilmesi", K4_PB_EMA: "EMA20 geri çekilmesi",
  T_PB_VWAP: "trend · VWAP geri çekilmesi", T_PB_EMA: "trend · EMA20 geri çekilmesi", T_BRK: "trend · 30 dk kırılım",
};

/** Engellemeyen "dikkat" notları */
export const VETO_TEXT: Record<VetoCode, string> = {
  LOW_RVOL: "hacim çok düşük (RVOL < 0,5) — hareket kolay geri dönebilir",
  VWAP_CHOP: "VWAP etrafında testere (çok kesişim)",
  VWAP_POC_ZONE: "fiyat VWAP ile POC arasında — sıkışma bölgesi",
  STOP_TOO_WIDE: "stop geniş (> 1 ATR15)",
  DAILY_LOSS: "günlük zarar büyüdü",
  MAX_TRADES: "günlük işlem sayısı yüksek",
  EVENT_K1: "veri günü",
};

export const PHASE_TEXT: Record<TrackPhase, string> = {
  PRE: "Seans öncesi · bilgi",
  AÇILIŞ: "Açılış · 15m mum bekleniyor (yalnız 5m)",
  TAKİP: "5m tetik · 15m yön teyidi",
  IN_TRADE: "Pozisyon açık",
  MANAGE: "Pozisyon yönetimi (yarısı alındı)",
  KAPANIŞ: "Kapanış — yeni giriş yok",
  K1: "Kademe 1", K2: "Kademe 2", K3: "Kademe 3", K4: "Kademe 4", DONE: "Açılış modülü bitti", VETO: "Veto",
};

export interface Breakdown {
  /** 15m yön teyidi (VWAP + EMA20 tarafı) ±2 */
  m15: number;
  /** 5m kapanış VWAP tarafı ±1 */
  vwap5: number;
  /** 5m kapanış EMA20 tarafı ±1 */
  ema5: number;
  /** hacim çubuğu (ortalamanın üstünde hacimli yön mumu) ±1 */
  volume: number;
  /** mum formasyonu ±1 */
  candle: number;
  /** belirsizlik teyidi: 15m RSI(14) yönü ±0,5 */
  rsi: number;
}
export const BREAKDOWN_LABEL: Record<keyof Breakdown, string> = {
  m15: "15m VWAP+EMA20", vwap5: "5m VWAP", ema5: "5m EMA20", volume: "hacim çubuğu", candle: "mum formasyonu", rsi: "RSI 15m (teyit)",
};
/** Yön puanının en büyük mutlak değeri */
export const SCORE_MAX = 6.5;

export interface CheckItem { key: string; ok: boolean; text: string; price?: boolean }

export interface TrackSetup {
  tag: SetupTag;
  side: Side;
  status: "WATCH" | "ARMED" | "OPEN" | "CLOSED";
  trigger: number | null;
  triggerText: string;
  stop: number | null;
  missing: string[];
}

export interface TrackTrade {
  /** T5_REV: 15m yönü girişten sonra bir kez lehte döndü */
  turned?: boolean;
  id: string;
  tag: SetupTag;
  reentry: boolean;
  side: Side;
  stage: TrackPhase;
  entryTime: number;
  entryClock: string;
  entry: number;
  stop: number;
  stop0: number;
  rPts: number;
  h1: number;
  h2: number;
  size: "half" | "full";
  confirm10: boolean | null;
  strike: string;
  exitTime: number | null;
  exitClock: string | null;
  exit: number | null;
  exitReason: ExitReason | null;
  resultR: number | null;
  mfeR: number;
  maeR: number;
  barsHeld: number;
  scoreEntry: number;
  rvolEntry: number | null;
  dayClass: DayClass | null;
  bias: Side | "NÖTR";
  gapType: "UP" | "DOWN" | "FLAT";
  eventDay: boolean;
  h1Hit: boolean;
  h1Clock: string | null;
  liveR: number | null;
  /** girişteki gerekçe (VWAP/EMA/hacim/formasyon/teyit) */
  why?: string;
  /** önerilen kontrat sayısı (taban 2; kuvvetli momentumda artar) ve nedenleri */
  contracts?: number;
  momWhy?: string[];
  /** girişteki momentum işaretleri (ölçüm için) */
  momF?: { both: boolean; rvol: boolean; runner: boolean; impulse: boolean; ext: boolean };
  /** VWAP testeresinde alındı: küçük pozisyon + yakın hedef */
  chop?: boolean;
  /** H1 hedefinin R katı (testerede chopH1R, normalde h1R) */
  h1RMult?: number;
  /** 1R öncesi art arda ters renkli 5m mum sayısı (erken çıkış) */
  againstBars?: number;
  /** v3.17: önerilen vade (takvim günü; 0 = 0DTE) — yalnız günlük vadeli motorlarda */
  dte?: number;
  /** v3.24: giriş anı özellikleri (öğrenme — learn.ts) */
  feat?: TradeFeat;
  /** v3.24 gözlem modu: girişte eşleşen öğrenilmiş ders (işlem yine alındı) */
  lessonWarn?: string;
}

export interface TrackAlert { t: number; clock: string; level: AlertLevel; tag: SetupTag | null; side: Side | null; text: string; key: string }

/** 30 dk tahmin kuralları (ölçüm: CALIB). Eski anahtarlar geçmiş kayıtlar için. */
export type FcRule = "ALIGNED" | "PB_RESUME" | "OPEN_MOM" | "CHOP_FADE" | "TREND_DAY" | "STRUCT";
/** hit = 30 dk sonra yön isabeti · tHit = 30 dk içinde hedef seviyeye iptalden ÖNCE değme oranı */
export const FC_RULES: Record<FcRule, { label: string; hit: number; tHit?: number; n: number; avg: number; text: string }> = {
  ALIGNED: { label: "15m + 5m aynı yönde", hit: 47, tHit: 53, n: 2046, avg: -0.02, text: "15m VWAP+EMA20 tarafı ve 5m VWAP+EMA20 tarafı aynı → o yönde devam" },
  PB_RESUME: { label: "15m yönü, 5m geri çekilme", hit: 47, tHit: 51, n: 90, avg: -0.04, text: "15m yön veriyor, 5m geçici olarak ters tarafta → 15m yönüne dönüş" },
  OPEN_MOM: { label: "açılış ivmesi", hit: 54, n: 437, avg: 0.1, text: "v1 kuralı" },
  CHOP_FADE: { label: "testere → VWAP", hit: 55, n: 449, avg: 0.16, text: "v1 kuralı" },
  TREND_DAY: { label: "trend günü", hit: 56, n: 192, avg: 0.09, text: "v1 kuralı" },
  STRUCT: { label: "15m yapı", hit: 53, n: 312, avg: 0.15, text: "v1 kuralı" },
};

export interface TrackForecast {
  dir: D;
  target: number | null;
  targetLabel: string;
  invalid: number | null;
  invalidLabel: string;
  rule: FcRule | null;
  text: string;
}

export interface TrackOutcome { move: number; hit: boolean | null; targetHit: boolean; invalidHit: boolean; done: boolean }

export interface Momentum { impulse: number; newExt: D; struct: D; run: number; score: number }

export interface TrackStep {
  t: number;
  clock: string;
  min: number;
  pre: boolean;
  is15: boolean;
  phase: TrackPhase;
  stageLabel: string;
  price: number;
  open: number;
  high: number;
  low: number;
  vwap: number | null;
  poc: number | null;
  ema5: number | null;
  ema15: number | null;
  rvol5: number | null;
  rvol15: number | null;
  atr5: number | null;
  devAtr: number | null;
  crosses: number;
  body: number;
  closePos: number;
  score: number;
  breakdown: Breakdown;
  threshold: number;
  dir: D;
  strength: "ÇOK GÜÇLÜ" | "GÜÇLÜ" | "ORTA" | "ZAYIF";
  trend: string;
  mom: Momentum;
  /** 15m teyit + bilgi amaçlı 30m/1h/4h (fiyat EMA20 tarafı + eğim) */
  htf: { m15: D; m30: D; h1: D; h4: D };
  /** 15m ve 5m tarafları (VWAP+EMA20 birlikte) */
  side15: D;
  side5: D;
  /** formasyon adı (varsa) */
  pattern: string | null;
  rsi15: number | null;
  headline: string;
  action: string;
  tone: "bull" | "bear" | "neutral" | "warn";
  checklist: CheckItem[];
  /** v1 uyumu: artık her zaman null (bariyer yok) */
  veto: VetoCode | null;
  /** engellemeyen dikkat notları */
  warns: VetoCode[];
  setup: TrackSetup | null;
  pos: { tag: SetupTag; side: Side; entry: number; stop: number; h1: number; h2: number; liveR: number; h1Hit: boolean; contracts?: number; h1RMult?: number } | null;
  /** İlk hedeften sonra taşınan yarılar (stop girişte / 15m izleyen stop) */
  runners: { side: Side; entryClock: string; entry: number; stop: number; liveR: number; contracts?: number }[];
  fc: TrackForecast;
  out: TrackOutcome | null;
  /** bu kapanışta oluşan sıçrama kırılımı erken uyarısı */
  earlyWarn: string | null;
  /** sert kırılım aktif (yön): son testereBrkBars mumda sert + hacimli mum VWAP/EMA20 ötesinde kapandı ve fiyat hâlâ o tarafta — testere uyarısı kalkar */
  brk: D;
  /** v3.17: 5m EMA8 · EMA8/EMA20 × VWAP erken uyarı metni · yeni giriş için önerilen vade (0 = 0DTE açık) */
  ema8?: number | null;
  earlyX?: string | null;
  dteNow?: number | null;
  c5: string;
  c15: string | null;
  events: string[];
}

export interface TrackK0 {
  bias: Side | "NÖTR";
  score: number;
  parts: { h4: number; h1: number; pmVsClose: number; pmBreak: number };
  pmHigh: number | null;
  pmLow: number | null;
  pmLast: number | null;
}

export interface TrackRead {
  date: string;
  prevClose: number | null;
  atrDaily: number | null;
  k0: TrackK0;
  gap: { pts: number | null; type: "UP" | "DOWN" | "FLAT" };
  eventDay: boolean;
  or5: { high: number; low: number } | null;
  or15: { high: number; low: number; mid: number; widthPct: number | null; squeeze: boolean; orbDisabled: boolean } | null;
  dayClass: DayClass | null;
  dirEstablished: D;
  confirm10: boolean | null;
  steps: TrackStep[];
  current: TrackStep | null;
  trades: TrackTrade[];
  alerts: TrackAlert[];
  realizedR: number;
  pred: { n: number; hit: number; tHit: number };
  nextCheck: string | null;
  armed: { tag: SetupTag; side: Side; trigger: number; stop: number | null } | null;
  /** v3.17: 0DTE yeni giriş hâlâ açık mı (12:00 kesimi) */
  zeroDteOpen?: boolean;
  /** v3.95: 12:00'ye kadar işlem açılmadı → bugün yeni giriş yok */
  noonStop?: boolean;
  /** v3.67: günün tarzı ve kalan yol (son kapanmış mumda, fiyatın açılışa göre gittiği yönde) — kural kapalıysa / veri yoksa null */
  /** v3.16 canlı trend gününün şu anki yönü (0 = yok) */
  trendDay?: D;
  dayRoom?: (DayRoom & { side: Side; style: "HAREKETLİ" | "SAKİN" | "TREND" }) | null;
}

export interface TrackInput {
  /** v3.67: günün donmuş verisi; verilmezse süreç içi kayıt (dayStyleStore) okunur */
  dayCtx?: DayCtx | null;
  /** v3.98: Şef 12:00'ye kadar alış yaptı mı; verilmezse süreç içi kayıt (chiefNoon.ts) okunur */
  chiefNoon?: boolean | null;
  date: string;
  m5: Bar[];
  nowSec: number;
  h1?: Bar[] | null;
  fine?: Bar[] | null;
  prevClose?: number | null;
  rvol?: RvolBase | null;
  /** v1 uyumu — artık kullanılmaz (opsiyon akışı puana girmez) */
  optSide?: D | null;
  eventDay?: boolean;
  /** işlem başı dolar riski (yoksa TRACK_CFG.riskUsd) */
  riskUsd?: number | null;
  cfg?: TrackCfg;
  /** referans sembolün (örn. SPY) kapanmış 15m yönü, 5m mum açılış zamanına göre (cfg.refAlign15 ile kullanılır) */
  refSide15?: Map<number, D> | null;
  /** v3.24: öğrenilmiş dersler (learnStore) — ders yalnız kendi since anından sonraki girişlere bakar */
  lessons?: Lesson[] | null;
  /** v3.24 (kullanıcı kararı 2026-12-08: GÖZLEM MODU): "warn" = eşleşen tetik yine alınır, TETİK kaydına ders uyarısı eklenir ·
   *  "block" = eşleşen tetik alınmaz (RED). İleriye dönük ölçümde (25 motor, 36 seans) engelleme kazancı artırmadı — varsayılan "warn". */
  learnMode?: "warn" | "block";
  /** 2026-12-18 (kullanıcı talebi): kullanıcının arşivden sildiği bugünkü işlemler (işlem id). Motor kararları AYNI kalır (işlem içeride
   *  sürer, sonraki tetik kuralları değişmez); yalnız durum metinlerinde, uyarılarda, işlem listesinde ve gün R'ında görünmez. */
  hidden?: ReadonlySet<string> | null;
}

// ── Yardımcılar ──────────────────────────────────────────────────────

const OPEN_MIN = 9 * 60 + 30;
const f2 = (n: number) => n.toFixed(2);
const sgnR = (n: number) => `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(2)}`;
const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const dOfSide = (s: Side): 1 | -1 => (s === "CALL" ? 1 : -1);
const arrow = (d: number) => (d > 0 ? "▲" : d < 0 ? "▼" : "◆");
const isRth = (t: number) => { const p = nyParts(t); return p.minutes >= OPEN_MIN && p.minutes < rthCloseMinOf(p.ymd); };
const sideOf = (c: number, vwap: number | null, ema: number | null): D =>
  vwap == null || ema == null ? 0 : c > vwap && c > ema ? 1 : c < vwap && c < ema ? -1 : 0;

function mapOf(bars: Bar[], vals: (number | null)[]): Map<number, number> {
  const m = new Map<number, number>();
  bars.forEach((b, i) => { if (vals[i] != null) m.set(b.time, vals[i] as number); });
  return m;
}

function closedIdx(bars: Bar[], minutes: number, t: number): number {
  let lo = 0, hi = bars.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (barEnd(bars[mid].time, minutes) <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

interface Tf { bars: Bar[]; ema: (number | null)[]; minutes: number }
function tfOf(bars: Bar[], minutes: number): Tf {
  return { bars, ema: emaCalc(bars.map((b) => b.close), 20), minutes };
}
/** bilgi amaçlı: fiyat EMA20'nin o tarafında ve EMA20 eğimi aynı yönde → ±1 */
function emaDir(tf: Tf, t: number, price: number): { d: D; e: number | null } {
  const i = closedIdx(tf.bars, tf.minutes, t);
  if (i < 1) return { d: 0, e: null };
  const e = tf.ema[i], ep = tf.ema[i - 1];
  if (e == null || ep == null) return { d: 0, e: e ?? null };
  const d: D = price > e && e >= ep ? 1 : price < e && e <= ep ? -1 : 0;
  return { d, e };
}

function candleOf(b: Bar) {
  const rng = b.high - b.low;
  const body = rng > 0 ? (Math.abs(b.close - b.open) / rng) * 100 : 0;
  const closePos = rng > 0 ? ((b.close - b.low) / rng) * 100 : 50;
  const upper = b.high - Math.max(b.open, b.close);
  const lower = Math.min(b.open, b.close) - b.low;
  return { rng, body, closePos, upper, lower };
}

function candleText(b: Bar, vwap: number | null, ema: number | null, rv: number | null, tf: string, pat: string | null): string {
  const c = candleOf(b);
  const kind = c.body < 15 ? "kararsız (doji)" : b.close > b.open ? (c.body >= 60 ? "güçlü alış mumu" : "alış mumu") : (c.body >= 60 ? "güçlü satış mumu" : "satış mumu");
  const pos = c.closePos >= 70 ? "kapanış tepede" : c.closePos <= 30 ? "kapanış dipte" : "kapanış ortada";
  const wick = c.upper > c.rng * 0.45 ? " · uzun üst fitil (yukarıda satıcı)" : c.lower > c.rng * 0.45 ? " · uzun alt fitil (aşağıda alıcı)" : "";
  const vw = vwap == null ? "" : b.close > vwap ? " · VWAP üstü" : " · VWAP altı";
  const em = ema == null ? "" : b.close > ema ? " · EMA20 üstü" : " · EMA20 altı";
  return `${tf}: ${kind}${pat ? ` (${pat})` : ""} · gövde %${Math.round(c.body)} · ${pos}${wick}${rv != null ? ` · RVOL ${rv.toFixed(2)}` : ""}${vw}${em}`;
}

export class Profile {
  private bins = new Map<number, number>();
  constructor(private step = 0.05) {}
  add(b: Bar) {
    const v = b.volume || 0;
    if (v <= 0) return;
    const lo = Math.round(b.low / this.step), hi = Math.round(b.high / this.step);
    const n = Math.max(1, hi - lo + 1);
    for (let k = lo; k <= hi; k++) this.bins.set(k, (this.bins.get(k) ?? 0) + v / n);
  }
  poc(): number | null {
    let best = -1, bk = 0;
    for (const [k, v] of this.bins) if (v > best) { best = v; bk = k; }
    return best < 0 ? null : r2(bk * this.step);
  }
}

function slotAvg(base: RvolBase | null | undefined, min: number): number | null {
  if (!base) return null;
  const k = Math.round((min - OPEN_MIN) / 5);
  const v = base.med?.[k] || base.slot[k];
  return v && v > 0 ? v : null;
}

/** İlk hedefte kapatılacak kontrat (yarısı; 3 kontratta 2) */
/**
 * v3.51 (2026-12-18, kullanıcı kararı): erken kapanış günü (13:00 ET) seans sonuna bağlı saatler kapanışla birlikte 3 saat öne alınır:
 * son giriş 15:00 → 12:00, takip sonu 15:00 → 12:00, zorunlu çıkış 15:45 → 12:45 (3DTE aday penceresinin uzattığı son giriş 15:55 → 12:55).
 * Saatten bağımsız kurallar (0DTE 12:00 kesimi, 12:00 sonrası süzgeçler) aynı kalır. Normal günde cfg aynen döner.
 */
export function halfDayCfg(C: TrackCfg, date: string): TrackCfg {
  const sh = closeShiftOf(date);
  if (!sh) return C;
  return { ...C, lastEntry: C.lastEntry - sh, trackEnd: C.trackEnd - sh, forceExit: C.forceExit - sh };
}

export function halfOf(contracts: number | null | undefined): number {
  return Math.max(1, Math.round((contracts ?? 2) / 2));
}

/** R katı ekran metni: 0.5 → "0,5R" */
export const fmtR = (r: number): string => `${String(r).replace(".", ",")}R`;

/** İlk hedefteki kapatma talimatı */
export function halfExitText(contracts: number | null | undefined): string {
  return contracts === 1
    ? "tek kontratı kapat"
    : `yarısını kapat (${halfOf(contracts)} / ${contracts ?? 2} kontrat)`;
}

function strikeHint(side: Side, price: number, C: TrackCfg = TRACK_CFG, dte?: number | null): string {
  const k = Math.round(price / C.strikeStep) * C.strikeStep;
  const lbl = C.optLabel === "0DTE" && dte != null ? `${dte}DTE` : C.optLabel;
  return `${lbl} ${side === "CALL" ? "C" : "P"} ${C.strikeStep < 1 || k % 1 ? k.toFixed(1) : k} (≈0,45Δ)`;
}

/** v3.17 vade etiketi: günlük vadeli motorda "0DTE"/"3DTE", diğerlerinde motorun etiketi (haftalık) */
export function dteLabel(dte: number | null | undefined, C: TrackCfg = TRACK_CFG): string {
  return C.optLabel === "0DTE" && dte != null ? `${dte}DTE` : C.optLabel;
}

// ── Ana oynatma ──────────────────────────────────────────────────────

/**
 * v3.31 momentum/hacim puanı → kontrat (1–10). Puanlar (en çok 10):
 *  hacim RVOL (5m, saat-normalize): ≥ sizeRvol (1,5) +3 · ≥ 1,0 +2 · ≥ sizeLowRvol (0,7) +1
 *  30 dk itki (ATR5, işlem yönünde): ≥ sizeImpulse (2) +2 · ≥ 1 +1
 *  hacim + formasyon aynı yönde +1 · gün içi yeni tepe/dip +1 · 30m yönü aynı +1 · 1h yönü aynı +1 · aynı yönde kârdaki taşınan pozisyon +1
 *  VWAP testeresinde kontrat × chopSizeMult. En az 1.
 */
export function sizeScore(C: TrackCfg, f: { rvol: number | null; impulse: number; both: boolean; ext: boolean; m30: boolean; h1: boolean; runner: boolean; chop?: boolean; extLabel: string }): { n: number; why: string } {
  const rv = f.rvol ?? 0;
  const rvP = rv >= C.sizeRvol ? 3 : rv >= 1 ? 2 : rv >= C.sizeLowRvol ? 1 : 0;
  const imP = f.impulse >= C.sizeImpulse ? 2 : f.impulse >= 1 ? 1 : 0;
  const parts: [string, number][] = [
    [`RVOL ${f.rvol != null ? f.rvol.toFixed(2) : "—"}`, rvP],
    [`30 dk itki ${f.impulse.toFixed(1)} ATR`, imP],
    ["hacim + formasyon", f.both ? 1 : 0],
    [f.extLabel, f.ext ? 1 : 0],
    ["30m aynı yön", f.m30 ? 1 : 0],
    ["1h aynı yön", f.h1 ? 1 : 0],
    ["kârdaki taşınan pozisyon", f.runner ? 1 : 0],
  ];
  const pts = parts.reduce((a, x) => a + x[1], 0);
  let n = Math.max(1, Math.min(C.sizeScaleMax, pts));
  if (f.chop) n = Math.max(1, Math.floor(n * C.chopSizeMult));
  const got = parts.filter((x) => x[1] > 0).map((x) => `${x[0]} +${x[1]}`).join(", ") || "işaret yok";
  return { n, why: `momentum/hacim puanı ${pts}/${C.sizeScaleMax}: ${got}${f.chop ? ` · VWAP testeresi ×${C.chopSizeMult}` : ""} → ${n} kontrat` };
}

export function trackerRead(inp: TrackInput): TrackRead {
  const { date, nowSec } = inp;
  const C = halfDayCfg(inp.cfg ?? TRACK_CFG, date);
  /** o günün seans sonu (ET dakika): normal 16:00, erken kapanış günü 13:00 */
  const closeMin = rthCloseMinOf(date);

  const all5 = inp.m5.filter((b) => b.time + 300 <= nowSec);
  const rth5 = all5.filter((b) => isRth(b.time));
  const ema5Map = mapOf(rth5, emaCalc(rth5.map((b) => b.close), 20));
  /** v3.17: 5m EMA8 (aynı RTH serisi) — EMA8 × VWAP */
  const ema8Map = mapOf(rth5, emaCalc(rth5.map((b) => b.close), C.x8Period || 8));
  /** grafikteki EMA20 (04:00'tan itibaren uzatılmış seri) — yalnız sıçrama kırılımı için */
  const emaExtMap = mapOf(all5, emaCalc(all5.map((b) => b.close), 20));
  const atr5Map = mapOf(rth5, atrCalc(rth5, 14));
  const tf15 = tfOf(sessionAggregate(rth5, 15), 15);
  const atr15Arr = atrCalc(tf15.bars, 14);
  const rsi15Arr = rsiCalc(tf15.bars.map((b) => b.close), 14);
  const tf30 = tfOf(sessionAggregate(rth5, 30), 30);
  const frames: PivotFrames = pivotFrames(rth5, inp.h1 ?? null, { date, prevClose: inp.prevClose ?? null });
  const tf60 = tfOf(frames.h1, 60);
  const tf240 = tfOf(frames.h4, 240);

  // günlük ATR (bilgi)
  const daily = new Map<string, { h: number; l: number; c: number }>();
  for (const b of frames.h1) {
    const ymd = nyParts(b.time).ymd;
    if (ymd >= date) continue;
    const d = daily.get(ymd);
    if (!d) daily.set(ymd, { h: b.high, l: b.low, c: b.close });
    else { d.h = Math.max(d.h, b.high); d.l = Math.min(d.l, b.low); d.c = b.close; }
  }
  const days = [...daily.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
  let atrDaily: number | null = null;
  if (days.length >= 5) {
    const tr = days.slice(1).map((d, i) => Math.max(d.h - d.l, Math.abs(d.h - days[i].c), Math.abs(d.l - days[i].c)));
    const last = tr.slice(-14);
    atrDaily = last.reduce((a, x) => a + x, 0) / last.length;
  }

  const prevRth = rth5.filter((b) => nyParts(b.time).ymd < date);
  const pd = prevRth.length ? nyParts(prevRth[prevRth.length - 1].time).ymd : null;
  const pdBars = pd ? prevRth.filter((b) => nyParts(b.time).ymd === pd) : [];
  const prevClose = inp.prevClose ?? (pdBars.length ? pdBars[pdBars.length - 1].close : null);
  const pdh = pdBars.length ? Math.max(...pdBars.map((b) => b.high)) : null;
  const pdl = pdBars.length ? Math.min(...pdBars.map((b) => b.low)) : null;

  const todayAll = all5.filter((b) => nyParts(b.time).ymd === date);
  const pmBars = todayAll.filter((b) => { const m = nyParts(b.time).minutes; return m >= 4 * 60 && m < OPEN_MIN; });
  const today = todayAll.filter((b) => isRth(b.time));
  const eventDay = inp.eventDay ?? C.eventDays.includes(date);
  /** Cuma: işlem uyarılarına not (kullanıcı isteği) */
  const fridayNote = new Date(`${date}T12:00:00Z`).getUTCDay() === 5 ? " 🕌 Bugün mübarek Cuma günü… Gerekmedikçe işlem açma." : "";

  const steps: TrackStep[] = [];
  const alerts: TrackAlert[] = [];
  /** kullanıcının sildiği işlem mi (yalnız gösterim) */
  const hid = (t: { id: string } | null | undefined): boolean => !!t && !!inp.hidden?.has(t.id);
  const pushAlert = (t: number, level: AlertLevel, tag: SetupTag | null, side: Side | null, text: string, tid?: string) => {
    if (tid && inp.hidden?.has(tid)) return;
    const key = `${date}|${level}|${tag ?? ""}|${side ?? ""}|${t}`;
    if (!alerts.some((a) => a.key === key)) alerts.push({ t, clock: nyClock(t + 300), level, tag, side, text, key });
  };

  // ── Seans öncesi (bilgi) ──
  const pmHigh = pmBars.length ? Math.max(...pmBars.map((b) => b.high)) : null;
  const pmLow = pmBars.length ? Math.min(...pmBars.map((b) => b.low)) : null;
  const k0At = (price: number, t: number, pmB: Bar[]): TrackK0 => {
    const h4 = emaDir(tf240, t, price).d;
    const h1 = emaDir(tf60, t, price).d;
    const pmVsClose = prevClose == null ? 0 : price > prevClose + 0.05 * C.pxScale ? 1 : price < prevClose - 0.05 * C.pxScale ? -1 : 0;
    const early = pmB.filter((b) => nyParts(b.time).minutes < 9 * 60);
    const eh = early.length ? Math.max(...early.map((b) => b.high)) : null;
    const el = early.length ? Math.min(...early.map((b) => b.low)) : null;
    const pmBreak = eh != null && el != null && nyParts(t).minutes >= 9 * 60 ? (price > eh ? 1 : price < el ? -1 : 0) : 0;
    // eğilim yalnız seans öncesi fiyat davranışından; 1h/4h bilgi
    const score = pmVsClose + pmBreak;
    return {
      bias: score >= 2 ? "CALL" : score <= -2 ? "PUT" : score > 0 ? "CALL" : score < 0 ? "PUT" : "NÖTR",
      score, parts: { h4, h1, pmVsClose, pmBreak },
      pmHigh: pmB.length ? Math.max(...pmB.map((b) => b.high)) : null,
      pmLow: pmB.length ? Math.min(...pmB.map((b) => b.low)) : null,
      pmLast: pmB.length ? pmB[pmB.length - 1].close : null,
    };
  };
  const zeroBd: Breakdown = { m15: 0, vwap5: 0, ema5: 0, volume: 0, candle: 0, rsi: 0 };
  for (const b of pmBars) {
    const m = nyParts(b.time).minutes;
    if (m < 9 * 60) continue;
    const upto = pmBars.filter((x) => x.time <= b.time);
    const k = k0At(b.close, b.time + 300, upto);
    const gapPts = prevClose != null ? r2(b.close - prevClose) : null;
    const gType = gapPts == null || atrDaily == null ? "FLAT" : Math.abs(gapPts) < 0.25 * atrDaily ? "FLAT" : gapPts > 0 ? "UP" : "DOWN";
    const d: D = k.score > 0 ? 1 : k.score < 0 ? -1 : 0;
    const cd = candleOf(b);
    steps.push({
      t: b.time, clock: nyClock(b.time + 300), min: m + 5, pre: true, is15: false, phase: "PRE", stageLabel: PHASE_TEXT.PRE,
      price: b.close, open: b.open, high: b.high, low: b.low, vwap: null, poc: null, ema5: null, ema15: null, rvol5: null, rvol15: null, atr5: null, devAtr: null, crosses: 0,
      body: cd.body, closePos: cd.closePos, score: k.score, breakdown: zeroBd, threshold: 2, dir: d,
      strength: Math.abs(k.score) >= 2 ? "ORTA" : "ZAYIF",
      trend: d > 0 ? "SEANS ÖNCESİ YUKARI" : d < 0 ? "SEANS ÖNCESİ AŞAĞI" : "SEANS ÖNCESİ NÖTR",
      mom: { impulse: 0, newExt: 0, struct: 0, run: 0, score: 0 },
      htf: { m15: 0, m30: emaDir(tf30, b.time + 300, b.close).d, h1: k.parts.h1 as D, h4: k.parts.h4 as D },
      side15: 0, side5: 0, pattern: null, rsi15: null,
      headline: `${arrow(d)} Seans öncesi ${d > 0 ? "yukarı" : d < 0 ? "aşağı" : "nötr"}`,
      action: `Bilgi — işlem yok. Gap ${gapPts != null ? sgnR(gapPts) : "—"} (${gType === "UP" ? "yukarı" : gType === "DOWN" ? "aşağı" : "yatay"} açılış).${k.pmHigh != null && k.pmLow != null ? ` PM aralığı ${f2(k.pmLow)}–${f2(k.pmHigh)}.` : ""} İlk 15m teyidi 09:45'te.`,
      tone: d > 0 ? "bull" : d < 0 ? "bear" : "neutral",
      checklist: [
        { key: "pm", ok: k.parts.pmVsClose !== 0, text: `PM fiyatı dünkü kapanışın ${k.parts.pmVsClose > 0 ? "üstünde" : k.parts.pmVsClose < 0 ? "altında" : "üzerinde"}` },
        { key: "pmb", ok: k.parts.pmBreak !== 0, text: `PM aralık kırılımı ${k.parts.pmBreak > 0 ? "yukarı" : k.parts.pmBreak < 0 ? "aşağı" : "yok"}` },
      ],
      veto: null, warns: [], setup: null, pos: null, runners: [],
      fc: { dir: 0, target: null, targetLabel: "", invalid: null, invalidLabel: "", rule: null, text: "" },
      out: null, earlyWarn: null, brk: 0, c5: candleText(b, null, null, null, "5m (PM)", null), c15: null, events: [],
    });
  }
  const k0 = k0At(pmBars.length ? pmBars[pmBars.length - 1].close : prevClose ?? 0, (today[0]?.time ?? nowSec), pmBars);
  const gapPts = prevClose == null ? null : today.length ? r2(today[0].open - prevClose) : k0.pmLast != null ? r2(k0.pmLast - prevClose) : null;
  const gapType: "UP" | "DOWN" | "FLAT" = gapPts == null || atrDaily == null ? "FLAT" : Math.abs(gapPts) < 0.25 * atrDaily ? "FLAT" : gapPts > 0 ? "UP" : "DOWN";
  /** gap yönü kapısı (cfg.gapCounterBlock): gap yönüne ters giriş engeli — engelliyse gerekçe metni */
  let gapFilled = false;
  /** v3.67: günün donmuş verisi — yoksa kural uygulanmaz */
  const dayX = C.roomRule && (!C.roomFrom || date >= C.roomFrom) ? inp.dayCtx ?? dayCtxOf(date) : null;
  /** ilk 15 dk hacmi ÷ aynı dakikaların normali */
  const openRvol = ((): number | null => {
    const base = [0, 5, 10].map((k) => slotAvg(inp.rvol, OPEN_MIN + k));
    if (today.length < 3 || base.some((x) => x == null)) return null;
    return today.slice(0, 3).reduce((a, x) => a + (x.volume || 0), 0) / base.reduce<number>((a, x) => a + (x as number), 0);
  })();
  let roomLast: TrackRead["dayRoom"] = null;
  /** v3.37: dünkü kapanış gün içinde süpürüldü mü · bu mumda kapı süpürme + güçlü dönüşle açık mı */
  const sweepOn = C.gapSweepRelease && (!C.gapSweepFrom || date >= C.gapSweepFrom);
  let gapSwept = false;
  let gapSweepOpen = false;
  /** v3.91: hacimli kırılımın gap kapısını açtığı yön (0 = yok) */
  const gapNew = !C.gapReleaseFrom || date >= C.gapReleaseFrom;
  let gapVolD: D = 0;
  let revArm: RevArm | null = null;
  /** önceki 5m mumun RVOL'ü */
  let rvolPrev: number | null = null;
  let rvolCur: number | null = null;
  const farOn = C.farVwapAtr5 > 0 && (!C.farFrom || date >= C.farFrom);
  const revOn = C.revEntry && (!C.revFrom || date >= C.revFrom);
  let curMin = 0;
  /** bu mumda canlı trend günü yönü (v3.16 · döngüde güncellenir) — trend yönündeki giriş gap kapısına takılmaz */
  let trendDir: D = 0;
  const gapGateWhy = (d: D): string | false =>
    C.gapCounterBlock && d !== 0 && gapType !== "FLAT" && (gapType === "UP" ? d < 0 : d > 0) && !(C.trendDayRelax && C.trendDayGates !== "chop" && trendDir === d)
      && !gapSweepOpen && gapVolD !== d && !(C.gapFillRelease && gapFilled) && !(C.gapReleaseMin && gapNew && curMin >= C.gapReleaseMin)
      && (gapPts == null || atrDaily == null || Math.abs(gapPts) >= C.gapGateAtr * atrDaily)
      ? `gap yönüne ters (${gapType === "UP" ? "yukarı" : "aşağı"} gap ${gapPts != null ? (gapPts > 0 ? "+" : "") + gapPts.toFixed(2) : ""}${gapFilled && prevClose != null ? ` · gap doldu (5m kapanış ${gapType === "DOWN" ? "≥" : "≤"} dünkü kapanış ${prevClose.toFixed(2)}) ama kapı gün boyu geçerli` : ""})${sweepOn && prevClose != null ? (gapSwept ? " · seviye süpürüldü, güçlü dönüş bekleniyor" : ` · ${prevClose.toFixed(2)} süpürülür ve dönüş güçlenirse açılır`) : ""}`
      : false;

  // ── RTH ──
  const fine = (inp.fine ?? []).filter((b) => nyParts(b.time).ymd === date && isRth(b.time)).sort((a, b) => a.time - b.time);
  const prof = new Profile(0.05 * C.pxScale);
  let fineIdx = 0;
  let pv = 0, vv = 0;
  const vwaps: number[] = [];
  const vwapAtEnd = new Map<number, number>();
  let crossPrev = 0;
  const crossIdx: number[] = [];
  let crosses = 0;
  let or5: TrackRead["or5"] = null;
  let or15: TrackRead["or15"] = null;
  let dayClass: DayClass | null = null;
  const trades: TrackTrade[] = [];
  let pos: TrackTrade | null = null;
  /** öğrenme: "block" modunda etkin ders tetiği keser; "warn" (varsayılan, gözlem modu) yalnız uyarır */
  const learnBlock = inp.learnMode === "block";
  const lessonTxt = (l: Lesson) => `öğrenilmiş ders (gözlem): ${l.text} — ${l.stats.n} işlem · %${l.stats.winPct} kazanç · ort. ${String(l.stats.avgR).replace(".", ",")}R`;
  /** öğrenme: günün önceki işleminin sonucu (yoksa undefined = günün ilk işlemi) */
  const prevROf = (): number | null | undefined => (trades.length ? trades[trades.length - 1].resultR ?? trades[trades.length - 1].liveR : undefined);
  /** zayıf 15m teyidinde bekleyen tetik (bir 5m kapanış teyidi aranıyor) */
  type PendingWeak = { side: D; close: number; clock: string; tag: SetupTag; what: string; left: number; n: number; far?: boolean };
  /** v3.91 teyit bekleyen dönüş: uç, dönüş mumu, hacmi (rv) ve yuttuğu mumun hacmi (rp) */
  type RevArm = { d: 1 | -1; ext: number; clock: string; left: number; rv: number; rp: number | null };
  let pendingWeak: PendingWeak | null = null;
  const runners: TrackTrade[] = [];
  let armedNext: TrackRead["armed"] = null;
  let prevArmed: { tag: SetupTag; side: Side } | null = null;
  let runSide = 0, runLen = 0;
  let prevSide15: D = 0;
  let side15Since = -99;
  /** sıçrama kırılımı: teyit bekleyen sinyal */
  let spike: { side: D; close: number; stop: number; clock: string } | null = null;
  /** son sert kırılım (testere muafiyeti) */
  let lastBrk: { d: D; i: number } | null = null;
  /** önceki 5m mumun formasyon yönü */
  let candlePrev: D = 0;
  /** 15m belirsizken oluşan sert hacimli 5m kırılım (destek mumu + 15m teyidi bekleniyor) */
  type Brk = { side: D; clock: string; close: number; mid: number; left: number };
  let brk: Brk | null = null;
  const realized = () => trades.reduce((a, x) => a + (x.resultR ?? 0), 0);
  /** v3.17: 0DTE öğlen kesimi notu bir kez yazılır · son mumdaki 0DTE durumu */
  let zeroCutNoted = false;
  let zeroOpenLast = true;
  let noonStopLast = false;
  const chiefBuy = C.noonByChief && !!C.noonStopFrom && date >= C.noonStopFrom ? inp.chiefNoon ?? chiefNoonOf(date) : null;

  for (let i = 0; i < today.length; i++) {
    const b = today[i];
    const T = b.time + 300;
    const m = nyParts(b.time).minutes + 5;
    const c = b.close;
    const ev: string[] = [];
    curMin = m;

    const vol = b.volume || 0;
    pv += ((b.high + b.low + b.close) / 3) * vol;
    vv += vol;
    const vwap = vv > 0 ? pv / vv : null;
    vwaps.push(vwap ?? c);
    if (vwap != null) vwapAtEnd.set(T, vwap);
    if (fine.length) { while (fineIdx < fine.length && fine[fineIdx].time < T) prof.add(fine[fineIdx++]); }
    else prof.add(b);
    const poc = prof.poc();
    if (vwap != null) {
      const s = Math.sign(c - vwap);
      if (s && crossPrev && s !== crossPrev) { crosses++; crossIdx.push(i); }
      if (s) crossPrev = s;
    }

    const ema5 = ema5Map.get(b.time) ?? null;
    const ema8 = ema8Map.get(b.time) ?? null;
    const atr5 = atr5Map.get(b.time) ?? null;
    // ── v3.17 VADE: 12:00'ye kadar 0DTE işlemi açılmadıysa yeni 0DTE girişi yok; tetikler dteAfterCutoff vadesiyle sürer ──
    const daily0 = C.optLabel === "0DTE" && C.zeroDteCutoff > 0;
    const had0 = chiefBuy ?? trades.some((t) => t.dte === 0);
    // v4.12: 12:00 sonrası yalnız çok güçlü tetik (noonStop yerine geçer)
    const pmStrong = daily0 && C.pmStrongRvol > 0 && date >= C.pmStrongFrom, pmMin = pmStrong ? C.pmStrongRvol : C.pmRvolMin;
    const zeroOpen = !daily0 || pmStrong || m <= C.zeroDteCutoff || had0;
    const dteNow: number | null = C.optLabel === "0DTE" ? (zeroOpen ? 0 : C.dteAfterCutoff) : null;
    zeroOpenLast = zeroOpen;
    // v3.95: kesime kadar işlem yoksa günün son girişi 12:00 kapanışıdır; işlem açıldıysa son giriş saati değişmez
    const noonRule = daily0 && !pmStrong && !!C.noonStopFrom && date >= C.noonStopFrom && !had0;
    const lastEntry = noonRule ? Math.min(C.lastEntry, C.zeroDteCutoff) : C.lastEntry;
    const noonStop = noonRule && !zeroOpen;
    const noonWhy = `${hm(C.zeroDteCutoff)}'ye kadar işlem açılmadı, bugün yeni işlem yok`;
    noonStopLast = noonStop;
    if (noonStop && !zeroCutNoted) {
      zeroCutNoted = true;
      ev.push(noonWhy);
      pushAlert(b.time, "KADEME", null, null, noonWhy);
    }
    if (daily0 && !zeroOpen && !zeroCutNoted) {
      zeroCutNoted = true;
      ev.push(`${hm(C.zeroDteCutoff)}'ye kadar 0DTE işlemi olmadı — bugün yeni 0DTE girişi aranmıyor; tetikler kapanışa kadar ${C.dteAfterCutoff}DTE ve üstü vadeyle önerilir`);
      pushAlert(b.time, "KADEME", null, null, `0DTE kapandı · ${hm(C.zeroDteCutoff)}'ye kadar 0DTE işlemi olmadı — yeni girişler ${C.dteAfterCutoff}DTE+ vadeyle`);
    }
    const i15 = closedIdx(tf15.bars, 15, T);
    const b15c = i15 >= 0 ? tf15.bars[i15] : null;
    const is15 = (m - OPEN_MIN) % 15 === 0;
    // v3.13 CANLI 15m TEYİDİ (5m ana zaman dilimi): 15m kovası kapanmadan, bu kovadaki KAPANMIŞ 5m mumlardan oluşan 15m mum
    // (açılış = kovanın ilk 5m açılışı, kapanış = bu 5m kapanışı) ve son kapanmış 15m EMA20'nin bu kapanışla ilerletilmiş değeri
    // kullanılır. 15m kapanışında (is15) kapanmış mumla birebir aynıdır; arada 15m'nin kapanmasını BEKLEMEZ (gecikme yok).
    const live15 = C.live15 && !is15 && m > OPEN_MIN;
    const bStart15 = OPEN_MIN + Math.floor((m - 5 - OPEN_MIN) / 15) * 15;
    const part15 = live15 ? today.slice(0, i + 1).filter((x) => nyParts(x.time).minutes >= bStart15) : [];
    const b15: Bar | null = live15 && part15.length
      ? { time: part15[0].time, open: part15[0].open, high: Math.max(...part15.map((x) => x.high)), low: Math.min(...part15.map((x) => x.low)), close: c, volume: part15.reduce((a, x) => a + (x.volume || 0), 0) }
      : b15c;
    const today15 = !!b15 && nyParts(b15.time).ymd === date;
    const ema15c = i15 >= 0 ? tf15.ema[i15] : null;
    const ema15 = live15 && ema15c != null ? ema15c + (2 / 21) * (c - ema15c) : ema15c;
    /** v3.17: 15m EMA20 eğimi için önceki değer (canlıda son kapanmış 15m EMA20, kapanışta bir önceki 15m) */
    const ema15Prev = live15 ? ema15c : i15 > 0 ? tf15.ema[i15 - 1] ?? null : null;
    const atr15 = i15 >= 0 ? atr15Arr[i15] ?? null : null;
    const rsi15 = i15 >= 0 ? rsi15Arr[i15] ?? null : null;
    const rsi15p = i15 > 0 ? rsi15Arr[i15 - 1] ?? null : null;
    const vwap15 = today15 && b15 ? (live15 ? vwap : vwapAtEnd.get(barEnd(b15.time, 15)) ?? null) : null;

    const sa = slotAvg(inp.rvol, m - 5);
    const rvol5 = sa ? vol / sa : null;
    if (!gapFilled && prevClose != null && ((gapType === "DOWN" && c >= prevClose) || (gapType === "UP" && c <= prevClose)) && (!C.gapFillRvol || (rvol5 ?? 0) >= C.gapFillRvol)) gapFilled = true;
    let rvol15: number | null = null;
    if (is15 && i >= 2 && inp.rvol) {
      const s3 = [0, 1, 2].map((k) => slotAvg(inp.rvol, m - 5 - k * 5) ?? 0).reduce((a, x) => a + x, 0);
      const v3 = today.slice(i - 2, i + 1).reduce((a, x) => a + (x.volume || 0), 0);
      rvol15 = s3 > 0 ? v3 / s3 : null;
    }
    const cd = candleOf(b);

    if (i === 0) { or5 = { high: b.high, low: b.low }; ev.push(`OR5 ${f2(b.low)}–${f2(b.high)}`); }
    if (i === 2) {
      const hi = Math.max(...today.slice(0, 3).map((x) => x.high)), lo = Math.min(...today.slice(0, 3).map((x) => x.low));
      const widthPct = atrDaily ? (hi - lo) / atrDaily : null;
      or15 = { high: hi, low: lo, mid: r2((hi + lo) / 2), widthPct, squeeze: widthPct != null && widthPct < 0.15, orbDisabled: false };
      const q = candleOf({ time: today[0].time, open: today[0].open, high: hi, low: lo, close: c, volume: 0 });
      dayClass = q.body >= 60 && (q.closePos >= 70 || q.closePos <= 30) ? "TREND_CANDLE" : q.body < 15 || q.upper + q.lower > Math.abs(c - today[0].open) ? "INDECISION" : "NORMAL";
      ev.push(`OR15 ${f2(lo)}–${f2(hi)} · ilk 15m mum ${dayClass === "TREND_CANDLE" ? "trend mumu" : dayClass === "INDECISION" ? "kararsız" : "normal"}`);
    }

    // ── 15m yön teyidi + 5m konum ──
    const rawSide15: D = today15 && b15 ? sideOf(b15.close, vwap15, ema15) : 0;
    // net kapanış: 15m kapanış VWAP'ın hemen yanında ise yön sayılmaz (belirsiz — yön her an dönebilir)
    const net15 = !rawSide15 || C.net15Atr <= 0 || (b15 != null && vwap15 != null && atr15 != null && Math.abs(b15.close - vwap15) >= C.net15Atr * atr15);
    const side15: D = net15 ? rawSide15 : 0;
    /** kapanmış 15m yönü (live15Exit kapalıyken 15m yön dönüşü çıkışları bunu kullanır) */
    const side15c: D = !live15 ? side15 : (() => {
      const tc = !!b15c && nyParts(b15c.time).ymd === date;
      const vw = tc && b15c ? vwapAtEnd.get(barEnd(b15c.time, 15)) ?? null : null;
      const raw: D = tc && b15c ? sideOf(b15c.close, vw, ema15c) : 0;
      const net = !raw || C.net15Atr <= 0 || (b15c != null && vw != null && atr15 != null && Math.abs(b15c.close - vw) >= C.net15Atr * atr15);
      return net ? raw : 0;
    })();
    const side15x: D = C.live15Exit ? side15 : side15c;
    // 15m VWAP–EMA20 arasında eğilim: kapanış VWAP'ın net altında/üstündeyse o taraf (16 Eki 11:00: VWAP'ın net altı, EMA20 üstü → PUT eğilimi)
    const lead15: D = !today15 || !b15 ? 0
      : C.leadBy === "vwap"
        ? vwap15 != null && atr15 != null && Math.abs(b15.close - vwap15) >= Math.max(C.net15Atr, 0) * atr15 ? (b15.close > vwap15 ? 1 : b15.close < vwap15 ? -1 : 0) : 0
        : ema15 != null ? (b15.close > ema15 ? 1 : b15.close < ema15 ? -1 : 0) : 0;
    const side5: D = sideOf(c, vwap, ema5);
    const vSide: D = vwap == null ? 0 : c > vwap ? 1 : c < vwap ? -1 : 0;
    // v3.37 gap süpürme: fitille dünkü kapanışa değildi + dönüş bu mumda güçlü → gap'e ters yönde kapı açık
    if (sweepOn && gapType !== "FLAT" && prevClose != null) {
      const gd: D = gapType === "UP" ? -1 : 1;
      if (gd < 0 ? b.low <= prevClose : b.high >= prevClose) gapSwept = true;
      const vBack = i >= C.gapSweepSlopeBars ? vwaps[i - C.gapSweepSlopeBars] : null;
      const strongTurn = side15 === gd && side5 === gd && gd * (c - today[0].open) > 0 && vwap != null && vBack != null && gd * (vwap - vBack) > 0;
      const open = gapSwept && strongTurn;
      if (open && !gapSweepOpen && !gapFilled) ev.push(`gap kapısı ${gd < 0 ? "PUT" : "CALL"} yönünde açık — dünkü kapanış ${f2(prevClose)} süpürüldü ve dönüş güçlü (15m + 5m ${arrow(gd)} · VWAP ${arrow(gd)})`);
      gapSweepOpen = open;
    }
    const eSide: D = ema5 == null ? 0 : c > ema5 ? 1 : c < ema5 ? -1 : 0;
    // hacim çubuğu: ortalamanın üstünde hacimli yön mumu
    const k0i = rth5.findIndex((x) => x.time === b.time);
    const prevV = k0i >= C.volLookback ? rth5.slice(k0i - C.volLookback, k0i).map((x) => x.volume || 0) : [];
    const avgV = prevV.length ? prevV.reduce((a, x) => a + x, 0) / prevV.length : null;
    const barDir: D = c > b.open ? 1 : c < b.open ? -1 : 0;
    const volUp = C.volMode === "rvol" ? rvol5 != null && rvol5 >= C.volRvolMin : avgV != null && vol >= avgV * C.volK;
    const volD: D = volUp ? barDir : 0;
    rvolPrev = rvolCur;
    rvolCur = rvol5;
    // v3.91: hacimli kırılım (VWAP'ı kesen ya da son 3 mumun ucunu aşan) gap kapısını o yönde açar
    if (C.gapVolBreak && gapNew && vwap != null) {
      if (gapVolD && gapVolD * (c - vwap) <= 0) gapVolD = 0;
      if (barDir && i > 0 && (rvol5 ?? 0) >= C.brkRvolMin && barDir * (c - vwap) > 0) {
        const l3 = today.slice(Math.max(0, i - 3), i);
        const over = barDir > 0 ? c > Math.max(...l3.map((x) => x.high)) : c < Math.min(...l3.map((x) => x.low));
        if (over || barDir * (b.open - vwap) <= 0 || barDir * (today[i - 1].close - vwaps[i - 1]) <= 0) gapVolD = barDir;
      }
    }
    // mum formasyonu
    let pattern: string | null = null;
    let candleD: D = 0;
    /** yalnız isimli formasyon yönü (genel "güçlü alış/satış mumu" sayılmaz) */
    let namedD: D = 0;
    const hits = detectCandlePatterns(today, i, 10).filter((h) => h.key !== "doji" && h.key !== "insideBar");
    if (hits.length) {
      const best = hits.reduce((a, h) => (h.strength > a.strength ? h : a));
      pattern = best.label;
      candleD = best.direction === "LONG" ? 1 : -1;
      namedD = candleD;
    } else if (cd.body >= C.candleBody && (cd.closePos >= C.candleClosePos || cd.closePos <= 100 - C.candleClosePos)) {
      candleD = cd.closePos >= C.candleClosePos && barDir > 0 ? 1 : cd.closePos <= 100 - C.candleClosePos && barDir < 0 ? -1 : 0;
      if (candleD) pattern = candleD > 0 ? "güçlü alış mumu" : "güçlü satış mumu";
    }
    const prevCandleD: D = candlePrev;
    candlePrev = candleD;
    const rsiD: D = rsi15 == null ? 0 : rsi15 > 50 && (rsi15p == null || rsi15 >= rsi15p) ? 1 : rsi15 < 50 && (rsi15p == null || rsi15 <= rsi15p) ? -1 : 0;

    const breakdown: Breakdown = { m15: 2 * side15, vwap5: vSide, ema5: eSide, volume: volD, candle: candleD, rsi: 0.5 * rsiD };
    const score = r2(Object.values(breakdown).reduce((a, x) => a + x, 0));
    const absS = Math.abs(score);

    // bilgi: momentum + üst zaman dilimleri
    const back = today[Math.max(0, i - 6)];
    const impulse = atr5 ? r2((c - (i >= 6 ? back.close : today[0].open)) / atr5) : 0;
    const dayHiPrev = i > 2 ? Math.max(...today.slice(0, i - 2).map((x) => x.high)) : b.high;
    const dayLoPrev = i > 2 ? Math.min(...today.slice(0, i - 2).map((x) => x.low)) : b.low;
    const rec = today.slice(Math.max(0, i - 2), i + 1);
    const newExt: D = i >= 3 && Math.min(...rec.map((x) => x.low)) < dayLoPrev ? -1 : i >= 3 && Math.max(...rec.map((x) => x.high)) > dayHiPrev ? 1 : 0;
    if (eSide) { if (eSide === runSide) runLen++; else { runSide = eSide; runLen = 1; } }
    const mom: Momentum = { impulse, newExt, struct: 0, run: runSide * runLen, score: (impulse >= 1.5 ? 1 : impulse <= -1.5 ? -1 : 0) + newExt };
    const h4 = emaDir(tf240, T, c), h1 = emaDir(tf60, T, c), m30 = emaDir(tf30, T, c);
    // ── v3.16 CANLI TREND GÜNÜ (kullanıcı kuralı 2026-11-19): gap kapısı ve VWAP kesişim/testere kuralları yatay–belirsiz gün tedbiridir;
    // trend gününde o yönde uygulanmaz.
    //   Başlar (yön d): 5m kapanış VWAP'ın d tarafında · gün açılışının d tarafında · günün karşı ucundan (CALL'da gün dibi, PUT'ta gün tepesi)
    //   ≥ trendDayMoveAtrD × günlük ATR uzaklaşmış · VWAP son trendDaySlopeBars mumda d yönünde ilerlemiş.
    //   Sürer: VWAP hâlâ d yönünde eğimli VE fiyat açılışın d tarafında (VWAP'a geri çekilme / kısa kesişme trendi bitirmez).
    //   (EMA20 şartı yok: sert dönüşte 5m EMA20 VWAP'ın gerisinde kalıyor — 19 Kas QQQ 11:10)
    const trendNow: D = ((): D => {
      if (!C.trendDayRelax || vwap == null || !atrDaily || i < C.trendDaySlopeBars) return 0;
      const slope = vwap - vwaps[i - C.trendDaySlopeBars];
      const o = today[0].open;
      if (trendDir) return trendDir * slope > 0 && trendDir * (c - o) > 0 ? trendDir : 0;
      const td: D = c > vwap ? 1 : c < vwap ? -1 : 0;
      if (!td || td * (c - o) <= 0 || td * slope <= 0) return 0;
      let hi = -Infinity, lo = Infinity;
      for (let q = 0; q <= i; q++) { if (today[q].high > hi) hi = today[q].high; if (today[q].low < lo) lo = today[q].low; }
      return (td > 0 ? c - lo : hi - c) >= C.trendDayMoveAtrD * atrDaily ? td : 0;
    })();
    /** bu yönde trend günü var mı (gap/testere kapıları bu yönde esner) */
    const trendDay = (d: D): boolean => d !== 0 && trendNow === d && C.trendDayGates !== "gap";
    if (trendNow !== trendDir) ev.push(trendNow
      ? `trend günü ${arrow(trendNow)} — ${trendNow > 0 ? "CALL" : "PUT"} yönünde ${C.trendDayGates === "gap" ? "gap kapısı" : C.trendDayGates === "chop" ? "VWAP kesişim/testere kuralları" : "gap kapısı ve VWAP kesişim/testere kuralları"} esnek`
      : `trend günü ${arrow(trendDir)} sona erdi (VWAP eğimi döndü ya da fiyat açılışın ötesine geçti) — kurallar yeniden tam geçerli`);
    trendDir = trendNow;

    // ── yön durumu ──
    const phaseBase: TrackPhase = m < C.firstEntry ? "AÇILIŞ" : m <= C.trackEnd ? "TAKİP" : "KAPANIŞ";
    let dir: D;
    let trend: string;
    if (side15) {
      dir = side15;
      const w = side15 > 0 ? "YUKARI" : "AŞAĞI";
      if (prevSide15 && prevSide15 === -side15) trend = `15m YÖN DÖNDÜ ${arrow(side15)}`;
      else if (side5 === side15) trend = `15m ${w} · 5m teyitli`;
      else if (side5 === -side15) trend = `15m ${w} · 5m geri çekiliyor`;
      else trend = `15m ${w} · 5m VWAP/EMA20 arasında`;
    } else {
      // 15m belirsiz (VWAP ile EMA20 arasında / henüz 15m yok): eğilim 5m + belirsizlik teyitleriyle
      // 15m VWAP–EMA20 arasında: eğilim = 15m EMA20 tarafı (tetik de bu yönde aranır); 5m puanı buna güçlü ters ise eğilim yok
      const l15: D = lead15;
      const lean: D = l15 ? (l15 * score > -2 ? l15 : 0) : absS >= 2 ? (Math.sign(score) as D) : 0;
      dir = lean;
      trend = phaseBase === "AÇILIŞ" ? `AÇILIŞ · 5m ${side5 > 0 ? "VWAP+EMA20 üstü" : side5 < 0 ? "VWAP+EMA20 altı" : "karışık"} (15m teyidi 09:45)` : rawSide15 && !net15 ? `15m NET DEĞİL (kapanış VWAP'a çok yakın)${lean ? ` · eğilim ${arrow(lean)}` : ""}` : `15m BELİRSİZ (VWAP–EMA20 arası)${lean ? ` · eğilim ${arrow(lean)}` : ""}`;
    }
    if (side15 && prevSide15 !== side15 && today15) side15Since = i;
    if (side15 && prevSide15 !== side15) {
      ev.push(`15m yön ${prevSide15 ? "değişti" : "belirlendi"}: ${side15 > 0 ? "▲ VWAP+EMA20 üstü" : "▼ VWAP+EMA20 altı"}`);
      if (phaseBase !== "KAPANIŞ") pushAlert(b.time, "KADEME", null, side15 > 0 ? "CALL" : "PUT", `15m yön ${side15 > 0 ? "▲ YUKARI" : "▼ AŞAĞI"} (VWAP ${vwap15 != null ? f2(vwap15) : "—"} · EMA20 ${ema15 != null ? f2(ema15) : "—"})`);
    } else if (!side15 && prevSide15 && today15) ev.push("15m kapanış VWAP–EMA20 arasına girdi — yön belirsizleşti");
    const strength: TrackStep["strength"] = absS >= 6 ? "ÇOK GÜÇLÜ" : absS >= 4.5 ? "GÜÇLÜ" : absS >= 3 ? "ORTA" : "ZAYIF";

    // seviyeler
    const dayHi = Math.max(...today.slice(0, i + 1).map((x) => x.high));
    const dayLo = Math.min(...today.slice(0, i + 1).map((x) => x.low));
    const lvls: { price: number; label: string }[] = [
      ...(vwap != null ? [{ price: vwap, label: "VWAP" }] : []),
      ...(or15 ? [{ price: or15.high, label: "OR15 tepe" }, { price: or15.low, label: "OR15 dip" }] : or5 ? [{ price: or5.high, label: "OR5 tepe" }, { price: or5.low, label: "OR5 dip" }] : []),
      ...(pdh != null ? [{ price: pdh, label: "dünkü tepe" }] : []), ...(pdl != null ? [{ price: pdl, label: "dünkü dip" }] : []),
      ...(prevClose != null ? [{ price: prevClose, label: "dünkü kapanış" }] : []),
      ...(pmHigh != null ? [{ price: pmHigh, label: "PM tepe" }] : []), ...(pmLow != null ? [{ price: pmLow, label: "PM dip" }] : []),
      ...(poc != null ? [{ price: poc, label: "POC" }] : []),
      { price: dayHi, label: "gün tepesi" }, { price: dayLo, label: "gün dibi" },
      ...pivotLevelsAt(frames, today.slice(0, i + 1), T).map((l) => ({ price: l.price, label: `pivot ${l.label}` })),
    ];
    // v3.67: sakin günde kovalama yok — beklenen yoldan kalan, stop mesafesinden azsa giriş alınmaz (o yönde trend günü varsa serbest)
    const roomOf = (dd: 1 | -1): DayRoom | null => (dayX ? dayRoom(dayX, dd, dd > 0 ? c - dayLo : dayHi - c, openRvol) : null);
    const roomWhy = (dd: D, risk: number): string => {
      const q = dd ? roomOf(dd as 1 | -1) : null;
      if (!q || q.active || trendNow === dd || q.left >= risk) return "";
      const f1 = (v: number) => Math.max(0, v).toFixed(1).replace(".", ",");
      return `sakin gün (${q.votes}/4 işaret), hareketin çoğu bitti: kalan yol ${f1(q.left)} puan < stop riski ${f1(risk)} — geri çekilme bekleniyor`;
    };
    if (dayX) {
      const vd: 1 | -1 = c >= today[0].open ? 1 : -1, q = roomOf(vd) as DayRoom;
      roomLast = { ...q, side: vd > 0 ? "CALL" : "PUT", style: trendNow === vd ? "TREND" : q.active ? "HAREKETLİ" : "SAKİN" };
    }
    const a15 = atr15 ?? (atr5 ? atr5 * 1.7 : 1);
    const nextLevel = (d: 1 | -1, from: number, minDist: number) =>
      lvls.filter((l) => d * (l.price - from) >= minDist).sort((x, y) => d * (x.price - y.price))[0] ?? null;

    // ── pozisyon yönetimi ──
    let entered: TrackTrade | null = null;
    let exited: TrackTrade | null = null;
    /** tek kontratın ilk hedefte kapanması aynı mumdaki yeni girişi engellemez */
    let entryLockFree = false;
    const manage = (p: TrackTrade): boolean => {
      let out = false;
      const d = dOfSide(p.side);
      // T5_REV 15m yönü dönmeden girer: ters 15m çıkışı ancak yön bir kez lehte döndükten sonra sayılır
      if (p.tag === "T5_REV" && side15x === d) p.turned = true;
      const flip = side15x === -d && (p.tag !== "T5_REV" || !!p.turned);
      p.barsHeld++;
      p.mfeR = Math.max(p.mfeR, r2((d > 0 ? b.high - p.entry : p.entry - b.low) / p.rPts));
      p.maeR = Math.max(p.maeR, r2((d > 0 ? p.entry - b.low : b.high - p.entry) / p.rPts));
      const h1R = r2((d * (p.h1 - p.entry)) / p.rPts);
      const firstPart = halfOf(p.contracts) / (p.contracts ?? 2);
      const close = (px: number, why: ExitReason) => {
        const rest = r2((d * (px - p.entry)) / p.rPts);
        p.exit = r2(px); p.exitTime = b.time; p.exitClock = nyClock(T); p.exitReason = why;
        p.resultR = r2(p.h1Hit && (C.exitMode === "half" || C.exitMode === "half15") ? firstPart * h1R + (1 - firstPart) * rest : rest);
        p.liveR = null;
        exited = p;
        out = true;
      };
      const regimeOn = ema5 != null && vwap != null && d * (ema5 - vwap) > 0;
      if (C.exitMode === "half15" && p.h1Hit && C.runnerEma && regimeOn) {
        // EMA20–VWAP rejimi sürüyor: düzeltmeler EMA20'de karşılanır — çıkış yalnız 5m kapanış EMA20'nin ters tarafında (ya da başabaş stop)
        const lim = (ema5 as number) + d * (atr5 ?? 0) * C.runnerEmaBufAtr5;
        if (p.stop === p.entry && (d > 0 ? b.low <= p.stop : b.high >= p.stop)) close(p.stop, "H1_BE");
        else if (d * (c - lim) < 0) close(c, "EMA_EXIT");
        else if (is15 && b15 && today15) {
          const buf = (atr15 ?? (atr5 ? atr5 * 1.7 : 0.3)) * C.trailBufAtr15;
          const ns = r2(d > 0 ? b15.low - buf : b15.high + buf);
          // 15m izi kayıt olarak güncellenir (rejim biterse devreye girer)
          if (d * (ns - p.stop) > 0 && d * (c - ns) > 0) p.stop = ns;
        }
      } else if (C.exitMode === "half15" && p.h1Hit) {
        // kalan yarı: stop (giriş ya da son 15m dip/tepe izi) olana kadar taşı
        if (C.trailOnClose && p.stop !== p.entry ? d * (c - p.stop) <= 0 : d > 0 ? b.low <= p.stop : b.high >= p.stop) close(C.trailOnClose && p.stop !== p.entry ? c : p.stop, p.stop === p.entry ? "H1_BE" : "TRAIL_15M");
        else if (C.runnerFlip && flip) close(c, "TREND_FLIP");
        else if (is15 && b15 && today15) {
          const buf = (atr15 ?? (atr5 ? atr5 * 1.7 : 0.3)) * C.trailBufAtr15;
          const ns = r2(d > 0 ? b15.low - buf : b15.high + buf);
          if (d * (ns - p.stop) > 0 && d * (c - ns) > 0) {
            p.stop = ns;
            pushAlert(b.time, "YÖNET", p.tag, p.side, `15m kapanış: stopu ${f2(ns)}'e taşı (15m ${d > 0 ? "dibi" : "tepesi"} ${f2(d > 0 ? b15.low : b15.high)} ∓ tampon)`, p.id);
            ev.push(`stop 15m ${d > 0 ? "dibinin" : "tepesinin"} ötesine taşındı → ${f2(ns)}`);
          }
        }
      } else if (C.exitMode === "trail" && p.h1Hit) {
        if (d > 0 ? b.low <= p.stop : b.high >= p.stop) close(p.stop, "H1_BE");
        else if (C.exitOn15Flip && flip) close(c, "TREND_FLIP");
        else if (ema5 != null && d * (c - ema5) < 0) close(c, "EMA_EXIT");
      } else if (!p.h1Hit) {
        p.againstBars = d * (c - b.open) < 0 ? (p.againstBars ?? 0) + 1 : 0;
        const revExit = C.earlyExitBars > 0 && p.mfeR >= C.earlyExitArmR && p.againstBars >= C.earlyExitBars;
        if (d > 0 ? b.low <= p.stop : b.high >= p.stop) close(p.stop, "STOP");
        else if (revExit) close(c, "REV_2BAR");
        else if ((C.exitMode === "full" || (p.chop && C.chopExit === "full") || (C.exitMode === "half15" && p.contracts === 1)) && (d > 0 ? b.high >= p.h1 : b.low <= p.h1)) { p.h1Hit = true; p.h1Clock = nyClock(T); close(p.h1, "H1"); entryLockFree = C.exitMode === "half15" && p.contracts === 1; }
        else if (C.exitMode === "trail" && (d > 0 ? b.high >= p.h1 : b.low <= p.h1)) {
          // taşıma: 1R'de stop girişe; hedef yok — trend 5m EMA20 bozulana kadar
          p.h1Hit = true; p.h1Clock = nyClock(T); p.stop = p.entry;
          pushAlert(b.time, "YÖNET", p.tag, p.side, `+1R ${f2(p.h1)} geldi: stopu girişe (${f2(p.entry)}) çek · trend sürüyor, 5m EMA20 ${d > 0 ? "altına" : "üstüne"} kapanışa kadar taşı`, p.id);
          ev.push(`+1R — stop girişe, taşınıyor`);
          if (ema5 != null && d * (c - ema5) < 0) close(c, "EMA_EXIT");
        }
        else if (d > 0 ? b.high >= p.h1 : b.low <= p.h1) {
          p.h1Hit = true; p.h1Clock = nyClock(T); p.stop = p.entry;
          pushAlert(b.time, "YÖNET", p.tag, p.side, C.exitMode === "half15" ? `${fmtR(p.h1RMult ?? C.h1R)} ${f2(p.h1)} geldi: ${halfExitText(p.contracts)}, stopu girişe (${f2(p.entry)}) çek · kalanı her 15m kapanışında 15m ${d > 0 ? "dibi" : "tepesi"} ∓ tampona taşı` : `H1 ${f2(p.h1)} geldi: yarısını kapat, stopu girişe (${f2(p.entry)}) çek · kalan 5m EMA20 kırılınca ya da 15m yön dönünce`, p.id);
          ev.push(`H1 ${f2(p.h1)} — yarısı alındı, stop girişe`);
        } else if (C.exitOn15Flip && flip) close(c, "TREND_FLIP");
        else if (C.timeStopBars > 0 && p.barsHeld >= C.timeStopBars && d * (c - p.entry) < 0) close(c, "TIME");
      } else {
        if (d > 0 ? b.low <= p.entry : b.high >= p.entry) close(p.entry, "H1_BE");
        else if (d > 0 ? b.high >= p.h2 : b.low <= p.h2) close(p.h2, "H2");
        else if (C.exitOn15Flip && flip) close(c, "TREND_FLIP");
        else if (ema5 != null && d * (c - ema5) < 0) close(c, "EMA_EXIT");
      }
      if (!out && m >= C.forceExit) close(c, "FORCE_1545");
      if (out) {
        const x: TrackTrade = p;
        pushAlert(b.time, "ÇIKIŞ", x.tag, x.side, `ÇIKIŞ ${x.side} · ${x.exitReason} ${f2(x.exit as number)} · sonuç ${sgnR(x.resultR as number)}R`, x.id);
        ev.push(`ÇIKIŞ ${x.exitReason} ${f2(x.exit as number)} → ${sgnR(x.resultR as number)}R`);
      } else {
        const rest = r2((d * (c - p.entry)) / p.rPts);
        p.liveR = r2(p.h1Hit && (C.exitMode === "half" || C.exitMode === "half15") ? firstPart * h1R + (1 - firstPart) * rest : rest);
      }
      return out;
    };
    // kalan yarılar (half15: 1R'den sonra stop girişte, 15m izleyen stop) — yeni girişleri engellemez
    for (const rn of [...runners]) if (manage(rn)) runners.splice(runners.indexOf(rn), 1);
    if (pos) {
      const p: TrackTrade = pos;
      if (manage(p)) pos = null;
      else if (C.exitMode === "half15" && C.runnerParallel && p.h1Hit) { runners.push(p); pos = null; }
    }

    /** bu kapanışta oluşan sıçrama sinyali (ekran metni) */
    let spikeNote = "";
    /** giriş engeli varsa ekrandaki gerekçe; tetik oluşmuşsa triggered true */
    let blockNote: { side: Side; why: string; triggered: boolean } | null = null;
    // ── sert kırılım takibi (testere muafiyeti) ──
    if (C.testereBrkExempt) {
      const eXb = emaExtMap.get(b.time) ?? null;
      const rb = b.high - b.low;
      const db: D = c > b.open ? 1 : c < b.open ? -1 : 0;
      if (db && vwap != null && eXb != null && atr5 && rb > 0 && (Math.abs(c - b.open) / rb) * 100 >= C.brkBodyPct && rb >= C.brkRangeAtr5 * atr5
        && (rvol5 ?? 0) >= C.brkRvolMin && db * (c - vwap) > 0 && db * (c - eXb) > 0) lastBrk = { d: db, i };
    }
    /** sert kırılım aktif mi (d = 0 → hangi yönde olursa; aksi yalnız o yönde) — fiyat hâlâ VWAP'ın kırılım tarafında olmalı */
    const brkActive = (d: D): D => (C.testereBrkExempt && lastBrk && i - lastBrk.i <= C.testereBrkBars && (d === 0 || lastBrk.d === d) && vwap != null && lastBrk.d * (c - vwap) > 0 ? lastBrk.d : 0);
    // v3.46: önceki tetikten sonra kapanan 15m mum ve momentum (te = giriş kapanışı)
    const reWait = (dd: D, te: number): string => {
      const lt = trades.at(-1);
      if (C.reentry15 === "off" || !lt || (C.reentrySide === "same" && dOfSide(lt.side) !== dd) || (C.reentryFrom && `${date}T${nyClock(te)}` < C.reentryFrom)) return "";
      return te - (te % 900) <= lt.entryTime + 300 ? `${hid(lt) ? "son tetikten" : `${lt.entryClock} tetiğinden`} sonra yeni 15m kapanışı bekleniyor (${nyClock(te - (te % 900) + 900)})` : "";
    };
    const reWhy = (dd: D): string => {
      const w = reWait(dd, T), lt = trades.at(-1);
      if (w || C.reentry15 === "off" || C.reentry15 === "wait" || !lt || (C.reentrySide === "same" && dOfSide(lt.side) !== dd) || (C.reentryFrom && `${date}T${nyClock(T)}` < C.reentryFrom)) return w;
      const X = T - (T % 900), of = (a: number) => today.filter((x) => x.time >= a && x.time < a + 900), q = of(X - 900), p0 = of(X - 1800).at(-1);
      const cl = q.at(-1)?.close ?? c, miss: string[] = [];
      if (C.reentry15 !== "impulse" && dd * (cl - (q[0]?.open ?? cl)) <= 0) miss.push(`${nyClock(X)} 15m mumu ${dd > 0 ? "yeşil" : "kırmızı"} kapanmadı`);
      if ((C.reentry15 === "beyond" || C.reentry15 === "all") && p0 && dd * (cl - p0.close) <= 0) miss.push(`15m kapanış öncekinin ${dd > 0 ? "üstünde" : "altında"} değil`);
      if ((C.reentry15 === "impulse" || C.reentry15 === "all") && dd * impulse < C.reentryImpulse) miss.push(`30 dk itki zayıf (${(dd * impulse).toFixed(1).replace(".", ",")} < ${String(C.reentryImpulse).replace(".", ",")} ATR5)`);
      return miss.length ? `yeni işlem için momentum yok: ${miss.join(", ")}` : "";
    };
    /** v4.12: 12:00 sonrası izin verilen çok güçlü hareket */
    const pmBig = (dd: D): boolean => pmStrong && m > C.zeroDteCutoff && (rvol5 ?? 0) >= C.pmStrongRvol && (dd * impulse >= C.pmStrongImpulse || brkActive(dd) === dd);
    // ── sıçrama kırılımı (T5_BRK): 15m teyidi beklenmez ──
    if (C.brkSpike) {
      const eX = emaExtMap.get(b.time) ?? null;
      // teyit: sinyalden sonraki ilk 5m kapanış
      if (spike) {
        const sp = spike;
        spike = null;
        const sd = sp.side;
        const okC0 = !pos && sd * (c - b.open) > 0 && sd * (c - sp.close) > 0 && vwap != null && eX != null && sd * (c - vwap) > 0 && sd * (c - eX) > 0
          && trades.length < C.maxTrades && m <= lastEntry;
        // v3.24 öğrenme: etkin dersle eşleşen sıçrama kırılımı alınmaz
        const featBrk = featOf({ side: sd > 0 ? "CALL" : "PUT", tag: "T5_BRK", entryMin: m + 5, bias: k0.bias, gapType, rvol: rvol5, crosses, prevR: prevROf(), h1: h1.d });
        const lessonBrkHit = okC0 ? lessonHit(inp.lessons, featBrk, b.time) : null;
        const lessonBrk = learnBlock ? lessonBrkHit : null;
        const reBrk = okC0 ? reWhy(sd) || roomWhy(sd, Math.abs(c - sp.stop)) : "";
        const okC = okC0 && !lessonBrk && !reBrk;
        if (reBrk) {
          const sk: Side = sd > 0 ? "CALL" : "PUT";
          ev.push(`${sk} sıçrama kırılımı teyit edildi ama alınmadı — ${reBrk}`);
          pushAlert(b.time, "RED", "T5_BRK", sk, `RED · ${nyClock(T)} ${sk} sıçrama kırılımı alınmadı — ${reBrk}`);
        }
        if (lessonBrk) {
          const sk: Side = sd > 0 ? "CALL" : "PUT";
          ev.push(`${sk} sıçrama kırılımı teyit edildi ama alınmadı — öğrenilmiş ders: ${lessonBrk.text}`);
          pushAlert(b.time, "RED", "T5_BRK", sk, `RED · ${nyClock(T)} ${sk} sıçrama kırılımı alınmadı — öğrenilmiş ders: ${lessonBrk.text} (${lessonBrk.stats.n} işlem · %${lessonBrk.stats.winPct} kazanç)`);
        }
        if (okC) {
          const s: Side = sd > 0 ? "CALL" : "PUT";
          const minStop = Math.max(atr5 ? C.minStopAtr5 * atr5 : 0.1, C.minStopPts);
          let stop = sp.stop;
          let premTxt = "";
          if (C.premStopPct > 0 && C.stopPremOnly && atr5) {
            const premEst = C.premK * atr5 * Math.sqrt(Math.max(1, (closeMin - m) / 5));
            stop = c - sd * Math.max(minStop, (C.premStopPct * premEst) / C.optDelta);
            premTxt = `stop: tahmini prim $${premEst.toFixed(2)} × %${Math.round(C.premStopPct * 100)}`;
          }
          if (sd * (c - stop) < minStop) stop = c - sd * minStop;
          stop = r2(stop);
          const rPts = r2(Math.abs(c - stop));
          const riskUsd = inp.riskUsd && inp.riskUsd > 0 ? inp.riskUsd : C.riskUsd;
          const perC = rPts * C.optDelta * 100;
          const momPts = [(rvol5 ?? 0) >= C.sizeRvol, atr5 != null && sd * impulse >= C.sizeImpulse, newExt === sd, runners.some((x) => dOfSide(x.side) === sd && (x.liveR ?? 0) > 0)];
          const scaleB = C.sizeScaleFrom && date >= C.sizeScaleFrom
            ? sizeScore(C, { rvol: rvol5, impulse: sd * impulse, both: volD === sd && candleD === sd, ext: newExt === sd, m30: m30.d === sd, h1: h1.d === sd, runner: !!momPts[3], extLabel: `gün içi yeni ${sd > 0 ? "tepe" : "dip"}` })
            : null;
          const contracts = scaleB ? scaleB.n : C.sizeMode === "momentum"
            ? Math.min(C.sizeMax, C.sizeBase + momPts.filter(Boolean).length)
            : Math.max(1, Math.min(C.sizeRiskMax, Math.floor(riskUsd / Math.max(perC, 1))));
          const tp1 = r2(c + sd * C.h1R * rPts);
          const h2 = r2(c + sd * C.h2R * rPts);
          const why = `${sp.clock} sert hacimli mum VWAP+EMA20'yi kesti + ${nyClock(T)} aynı yönde 5m kapanış (15m beklenmedi)`;
          const momWhy = scaleB ? [scaleB.why, ...(premTxt ? [premTxt] : [])] : C.sizeMode === "momentum"
            ? [`momentum: taban ${C.sizeBase} + ${[momPts[0] && `RVOL ${(rvol5 ?? 0).toFixed(1)}`, momPts[1] && "30 dk itki", momPts[2] && `yeni gün ${sd > 0 ? "tepesi" : "dibi"}`, momPts[3] && "kârdaki taşınan pozisyon"].filter(Boolean).join(", ") || "ek işaret yok"} → ${contracts} kontrat`, ...(premTxt ? [premTxt] : [])]
            : [`risk $${Math.round(riskUsd)} ÷ (stop ${f2(rPts)} × Δ${C.optDelta} × 100 = $${Math.round(perC)}) → ${contracts} kontrat`];
          const tr: TrackTrade = {
            id: `${date}-${nyClock(T).replace(":", "")}-T5_BRK`, tag: "T5_BRK", reentry: trades.length > 0, side: s, stage: "TAKİP",
            entryTime: b.time, entryClock: nyClock(T), entry: r2(c), stop, stop0: stop, rPts, h1: tp1, h2, size: "full", confirm10: null, contracts, momWhy,
            strike: strikeHint(s, c, C, dteNow), dte: dteNow ?? undefined, exitTime: null, exitClock: null, exit: null, exitReason: null, resultR: null, mfeR: 0, maeR: 0,
            chop: false, h1RMult: C.h1R, barsHeld: 0, scoreEntry: score, rvolEntry: rvol5 != null ? r2(rvol5) : null, dayClass, bias: k0.bias, gapType, eventDay, h1Hit: false, h1Clock: null, liveR: 0, why,
            feat: featBrk, ...(lessonBrkHit ? { lessonWarn: lessonTxt(lessonBrkHit) } : {}),
          };
          trades.push(tr);
          pos = tr;
          entered = tr;
          pushAlert(b.time, "TETİK", "T5_BRK", s, `TETİK · ${nyClock(T)} · ${s} ${contracts} kontrat · giriş ${f2(c)} · stop ${f2(stop)} · ${fmtR(C.h1R)} ${f2(tp1)} · ${why} · ${momWhy.join(" · ")}${lessonBrkHit ? ` · ⚠ ${lessonTxt(lessonBrkHit)}` : ""}${fridayNote}`, tr.id);
          ev.push(`GİRİŞ ${s} ${f2(c)} · stop ${f2(stop)} · ilk hedef ${f2(tp1)} — sıçrama kırılımı teyit edildi`);
        } else if (!pos && !reBrk) {
          ev.push(`${sp.clock} sıçrama kırılımı teyit edilmedi (${nyClock(T)} kapanışı ${f2(c)})`);
          pushAlert(b.time, "İPTAL", "T5_BRK", sd > 0 ? "CALL" : "PUT", `İPTAL · ${sp.clock} sıçrama kırılımı: sonraki 5m aynı yönde kapanmadı (${f2(c)})`);
        }
      }
      // sinyal: sert + hacimli mum VWAP ve EMA20'yi (uzatılmış) kesti
      const rngS = b.high - b.low;
      const dS: D = c > b.open ? 1 : c < b.open ? -1 : 0;
      if ((!pos || dOfSide((pos as TrackTrade).side) !== dS) && !entered && dS && vwap != null && eX != null && atr5 && rngS > 0 && m >= OPEN_MIN + 10 && m + 5 <= lastEntry) {
        const prev = i > 0 ? today[i - 1] : null;
        const prevVw = i > 0 ? vwaps[i - 1] : null;
        const prevE = prev ? emaExtMap.get(prev.time) ?? null : null;
        const beyondNow = dS * (c - vwap) > 0 && dS * (c - eX) > 0;
        const wasNot = dS * (b.open - vwap) <= 0 || dS * (b.open - eX) <= 0
          || (!!prev && prevVw != null && prevE != null && (dS * (prev.close - prevVw) <= 0 || dS * (prev.close - prevE) <= 0));
        const strong = (Math.abs(c - b.open) / rngS) * 100 >= C.brkBodyPct && rngS >= C.brkRangeAtr5 * atr5;
        const heavy = (rvol5 ?? 0) >= C.brkRvolMin;
        const spikeBlock = beyondNow && wasNot && strong && heavy ? (gapGateWhy(dS) || (pmStrong && m + 5 > C.zeroDteCutoff && (rvol5 ?? 0) < C.pmStrongRvol && `12:00 sonrası RVOL ${(rvol5 ?? 0).toFixed(2)} < ${C.pmStrongRvol}`) || reWait(dS, T + 300) || (C.brkBiasAlign && k0.bias !== "NÖTR" && k0.bias !== (dS > 0 ? "CALL" : "PUT") && `seans öncesi eğilim ${k0.bias}`)) : false;
        if (spikeBlock) {
          const sk: Side = dS > 0 ? "CALL" : "PUT";
          ev.push(`${sk} sıçrama kırılımı görüldü ama alınmadı — ${spikeBlock}`);
          pushAlert(b.time, "RED", "T5_BRK", sk, `RED · ${nyClock(T)} ${sk} sıçrama kırılımı alınmadı — ${spikeBlock}`);
        } else if (beyondNow && wasNot && strong && heavy) {
          spike = { side: dS, close: r2(c), stop: r2(dS > 0 ? b.low - C.stopPad : b.high + C.stopPad), clock: nyClock(T) };
          const sk: Side = dS > 0 ? "CALL" : "PUT";
          ev.push(`ERKEN UYARI: sert hacimli ${dS > 0 ? "yeşil" : "kırmızı"} mum VWAP ${f2(vwap)} + EMA20 ${f2(eX)} ${dS > 0 ? "üstüne" : "altına"} kapandı (RVOL ${(rvol5 as number).toFixed(2)}) — sonraki 5m aynı yönde ${f2(c)} ${dS > 0 ? "üstünde" : "altında"} kapanırsa ${sk}`);
          spikeNote = ` ⚡ Sıçrama kırılımı: ${hm(m + 5)} mumu ${dS > 0 ? "yeşil ve " + f2(c) + " üstünde" : "kırmızı ve " + f2(c) + " altında"} kapanırsa ${sk} girişi · stop ${f2(spike.stop)}.`;
          pushAlert(b.time, "HAZIRLAN", "T5_BRK", sk, `ERKEN UYARI · ${sk} sıçrama kırılımı: sert hacimli 5m mum VWAP + EMA20'yi kesti (${f2(c)}, RVOL ${(rvol5 as number).toFixed(2)}) — ${hm(m + 5)} mumu ${dS > 0 ? "yeşil ve " + f2(c) + " üstünde" : "kırmızı ve " + f2(c) + " altında"} kapanırsa giriş · stop ${f2(spike.stop)}${fridayNote}`);
        }
      }
    }

    // ── v3.91 DİPTEN / TEPEDEN DÖNÜŞ (T5_REV): 15m, gap ve "yeni 15m" şartı aranmaz ──
    if (revOn && !entered && i >= 2 && atr5 && m >= C.firstEntry && m <= C.revUntil && m + 5 <= lastEntry && trades.length < C.maxTrades) {
      const p1 = today[i - 1], pre = today.slice(0, i - 1), rvPrev = rvolPrev;
      for (const sd of [1, -1] as const) {
        const nm = sd > 0 ? "CALL" : "PUT", ex2 = sd > 0 ? Math.min(p1.low, b.low) : Math.max(p1.high, b.high);
        const old = sd > 0 ? Math.min(...pre.map((x) => x.low)) : Math.max(...pre.map((x) => x.high));
        const far = sd > 0 ? Math.max(...pre.map((x) => x.high)) : Math.min(...pre.map((x) => x.low));
        // 1) kurulum: son 2 mumda günün yeni ucu + ters renkli mumu yutan dönüş mumu + öncesinde yeterli hareket + hacim
        if (sd * (old - ex2) >= 0 && sd * (c - b.open) > 0 && sd * (p1.close - p1.open) < 0 && sd * (c - p1.open) > 0 && sd * (far - ex2) >= C.revMoveAtr5 * atr5) {
          const rv = rvol5 ?? 0, volOk = C.revRvol <= 0 || rv >= C.revRvol || (C.revVolRel && rvPrev != null && rv > rvPrev);
          if (volOk) revArm = { d: sd, ext: ex2, clock: nyClock(T), left: C.revWaitBars, rv, rp: rvPrev };
          else ev.push(`${nm} dönüş mumu hacimsiz (RVOL ${rv.toFixed(2)}, yuttuğu mum ${rvPrev?.toFixed(2) ?? "—"}) — sayılmadı`);
        }
        const A = revArm as RevArm | null;
        if (!A || A.d !== sd) continue;
        const ext = sd > 0 ? Math.min(A.ext, b.low) : Math.max(A.ext, b.high);
        // 2) teyit: 5m kapanış VWAP'ın ya da EMA8'in dönüş tarafında (dönüş mumunda ya da sonraki revWaitBars mumda)
        const overV = vwap != null && sd * (c - vwap) > 0, overE = ema8 != null && sd * (c - ema8) > 0;
        const line = C.revConfirm === "none" ? true : C.revConfirm === "vwap" ? overV : C.revConfirm === "ema8" ? overE : C.revConfirm === "both" ? overV && overE : overV || overE;
        if (sd * (c - A.ext) <= 0) { revArm = null; ev.push(`${nm} dönüşü bozuldu — uç ${f2(A.ext)} kırıldı`); continue; }
        if (!line || sd * (c - b.open) <= 0) {
          if (A.left-- <= 0) { revArm = null; ev.push(`${A.clock} ${nm} dönüşü teyit edilmedi (VWAP / EMA8 geçilmedi)`); }
          else ev.push(`${A.clock} ${nm} dönüş mumu hacimli — VWAP ${vwap != null ? f2(vwap) : "—"} ya da EMA8 ${ema8 != null ? f2(ema8) : "—"} ${sd > 0 ? "üstünde" : "altında"} 5m kapanış bekleniyor`);
          continue;
        }
        const P0 = pos as TrackTrade | null;
        if (P0 && dOfSide(P0.side) === sd) continue;
        revArm = null;
        const s: Side = sd > 0 ? "CALL" : "PUT";
        const minStop = Math.max(C.minStopAtr5 * atr5, C.minStopPts);
        let stop = ext - sd * C.stopPad;
        if (sd * (c - stop) < minStop) stop = c - sd * minStop;
        stop = r2(stop);
        const rPts = r2(Math.abs(c - stop));
        const sc = sizeScore(C, { rvol: rvol5, impulse: sd * impulse, both: volD === sd && candleD === sd, ext: newExt === sd, m30: m30.d === sd, h1: h1.d === sd, runner: false, extLabel: `gün içi yeni ${sd > 0 ? "tepe" : "dip"}` });
        const tp1 = r2(c + sd * C.h1R * rPts);
        const why = `günün ${sd > 0 ? "dibinden" : "tepesinden"} dönüş: ${f2(ext)} sonrası yutan ${sd > 0 ? "yeşil" : "kırmızı"} mum (${A.clock}) hacimli (RVOL ${A.rv.toFixed(2)}${A.rp != null ? `, yuttuğu mum ${A.rp.toFixed(2)}` : ""}), 5m kapanış ${[overV && "VWAP", overE && "EMA8"].filter(Boolean).join(" ve ")} ${sd > 0 ? "üstünde" : "altında"} (15m beklenmedi)`;
        const feat = featOf({ side: s, tag: "T5_REV", entryMin: m + 5, bias: k0.bias, gapType, rvol: rvol5, crosses, prevR: prevROf(), h1: h1.d });
        const lesson = lessonHit(inp.lessons, feat, b.time);
        // ters yöndeki açık işlem kendi stop/çıkış kurallarıyla sürer
        if (P0) runners.push(P0);
        const tr: TrackTrade = {
          id: `${date}-${nyClock(T).replace(":", "")}-T5_REV`, tag: "T5_REV", reentry: trades.length > 0, side: s, stage: "TAKİP",
          entryTime: b.time, entryClock: nyClock(T), entry: r2(c), stop, stop0: stop, rPts, h1: tp1, h2: r2(c + sd * C.h2R * rPts), size: "full", confirm10: null, contracts: sc.n, momWhy: [sc.why],
          strike: strikeHint(s, c, C, dteNow), dte: dteNow ?? undefined, exitTime: null, exitClock: null, exit: null, exitReason: null, resultR: null, mfeR: 0, maeR: 0,
          chop: false, h1RMult: C.h1R, barsHeld: 0, scoreEntry: score, rvolEntry: rvol5 != null ? r2(rvol5) : null, dayClass, bias: k0.bias, gapType, eventDay, h1Hit: false, h1Clock: null, liveR: 0, why,
          feat, ...(lesson ? { lessonWarn: lessonTxt(lesson) } : {}),
        };
        trades.push(tr);
        pos = tr;
        entered = tr;
        pendingWeak = null;
        pushAlert(b.time, "TETİK", "T5_REV", s, `TETİK · ${nyClock(T)} · ${s} ${sc.n} kontrat · giriş ${f2(c)} · stop ${f2(stop)} · ${fmtR(C.h1R)} ${f2(tp1)} · ${why} · ${sc.why}${lesson ? ` · ⚠ ${lessonTxt(lesson)}` : ""}${fridayNote}`, tr.id);
        ev.push(`GİRİŞ ${s} ${f2(c)} · stop ${f2(stop)} · ilk hedef ${f2(tp1)} — ${why}`);
        break;
      }
    }

    // ── 5m tetik (15m yönünde) ──
    const warns: VetoCode[] = [];
    if (rvol5 != null && rvol5 < C.warnRvol) warns.push("LOW_RVOL");
    if (crossIdx.filter((k) => k > i - 12).length >= C.warnChop) warns.push("VWAP_CHOP");
    if (vwap != null && poc != null && Math.abs(vwap - poc) >= 0.05 * C.pxScale && c > Math.min(vwap, poc) && c < Math.max(vwap, poc)) warns.push("VWAP_POC_ZONE");
    if (eventDay) warns.push("EVENT_K1");

    // tetik yönü = 15m yönü; 15m VWAP–EMA20 arasındaysa (mixedEntry) 15m EMA20 tarafı — o zaman hacim VE formasyon birlikte aranır
    const lean15: D = lead15;
    const mixed = !side15 && C.mixedEntry && !!lean15 && (C.mixedMinRvol <= 0 || (rvol5 ?? 0) >= C.mixedMinRvol)
      && (!C.mixedStrong15 || (!!b15 && lean15 * (b15.close - b15.open) > 0 && b15.high > b15.low && (lean15 > 0 ? b15.close - b15.low : b15.high - b15.close) / (b15.high - b15.low) >= 0.5));
    /** v3.17: 15m VWAP–EMA20 arasında yalnız EMA8 × VWAP girişi için yön (cfg.x8Lead15) — diğer tetikler bu bölgede kapalı kalır */
    const x8LeadD: D = !side15 && !mixed && C.x8 && C.x8Lead15 ? lean15 : 0;
    const d: D = side15 || (mixed ? lean15 : 0) || x8LeadD;
    // sert hacimli kırılım takibi (16 Eki 11:10: 15m VWAP'ın net altı/EMA20 üstü, sert hacimli kırmızı 5m → 11:15 destek mumu + 15m ▼)
    let brkOk: Brk | null = null;
    if (brk) {
      const k: Brk = brk;
      brk = null;
      const hold = vSide === k.side && eSide === k.side && k.side * (c - k.mid) > 0;
      const sup = (rvol5 ?? 0) >= C.brkSupRvol;
      if (!pos && hold && sup && side15 === k.side) brkOk = k;
      else if (!pos && hold && k.left > 1) brk = { ...k, left: k.left - 1 };
      else if (!pos) {
        const why = !hold ? `kapanış ${f2(c)} kırılımı tutmadı` : !sup ? `destek mumu hacimsiz (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"} < ${C.brkSupRvol})` : "15m yön teyidi gelmedi";
        ev.push(`${k.clock} sert hacimli kırılım teyit edilmedi — ${why}`);
        pushAlert(b.time, "İPTAL", "T5_TREND", k.side > 0 ? "CALL" : "PUT", `İPTAL · ${k.clock} kırılımı: ${why}`);
      }
    }
    if (C.brkRvol > 0 && !pos && !brkOk && !side15 && lead15 && phaseBase === "TAKİP" && m >= C.firstEntry && m + 5 <= lastEntry && trades.length < C.maxTrades
      && vSide === lead15 && eSide === lead15 && volD === lead15 && (rvol5 ?? 0) >= C.brkRvol && lead15 * (c - b.open) > 0) {
      brk = { side: lead15, clock: nyClock(T), close: r2(c), mid: r2((b.open + c) / 2), left: C.brkBars };
      const sk: Side = lead15 > 0 ? "CALL" : "PUT";
      ev.push(`sert hacimli ${lead15 > 0 ? "yukarı" : "aşağı"} kırılım (RVOL ${(rvol5 as number).toFixed(2)}) — 15m belirsiz, bu mumda giriş yok; destek hacimli 5m kapanış + 15m ${arrow(lead15)} teyidi bekleniyor`);
      pushAlert(b.time, "KADEME", "T5_TREND", sk, `${sk} hazırlığı · sert hacimli kırılım ${f2(c)} — ${hm(m + 5)} kapanışı ${f2((b.open + c) / 2)} ${lead15 > 0 ? "üstünde" : "altında"}, hacimli ve 15m ${arrow(lead15)} teyitli olursa giriş${fridayNote}`);
    }
    let checklist: CheckItem[] = [];
    let setup: TrackSetup | null = null;
    armedNext = null;
    if (d && phaseBase === "TAKİP" && m >= C.firstEntry) {
      const s: Side = d > 0 ? "CALL" : "PUT";
      const prevB = i > 0 ? today[i - 1] : null;
      const prevSide5 = prevB ? sideOf(prevB.close, vwaps[i - 1] ?? null, ema5Map.get(prevB.time) ?? null) : 0;
      // geri çekilme: son 2 mumda EMA20 ya da VWAP'a dokunuş
      const near = (atr5 ?? 0) * C.touchAtr;
      const touched = today.slice(Math.max(0, i - 2), i + 1).some((x, k) => {
        const idx = Math.max(0, i - 2) + k;
        const e = ema5Map.get(x.time), vw = vwaps[idx];
        const hit = (lv: number) => (d > 0 ? x.low <= lv + near && x.high >= lv - near : x.high >= lv - near && x.low <= lv + near);
        return (e != null && hit(e)) || (vw != null && hit(vw));
      });
      const priorN = C.freshBreakBars > 0 && i >= C.freshBreakBars ? today.slice(i - C.freshBreakBars, i) : [];
      const brkConf = C.freshBreakConfirm === "none" ? true : C.freshBreakConfirm === "vol" ? volD === d : C.freshBreakConfirm === "both" ? volD === d && candleD === d : volD === d || (rvol5 ?? 0) >= 1.5;
      const brkCtx = (!C.freshBreakPrevCandle || prevCandleD !== -d);
      const brkNear = C.freshBreakMaxVwapAtr15 <= 0 || (vwap != null && atr15 != null && Math.abs(c - vwap) <= C.freshBreakMaxVwapAtr15 * atr15);
      const brokeOut = brkConf && brkCtx && brkNear && priorN.length > 0 && (d > 0 ? c > Math.max(...priorN.map((x) => x.high)) : c < Math.min(...priorN.map((x) => x.low)));
      const fresh = C.fresh === "any" || prevSide5 !== d || touched || brokeOut || (C.fresh15Bars > 0 && side15 === d && i - side15Since < C.fresh15Bars);
      const vcCandle: D = C.namedVC ? namedD : candleD;
      const confirmVC = mixed ? volD === d && vcCandle === d : volD === d || vcCandle === d;
      // gürültü mumu: aralık < minBarAtr5 × ATR5 → sinyal değil
      const barRangeOk = C.minBarAtr5 <= 0 || !atr5 || b.high - b.low >= C.minBarAtr5 * atr5;
      // sahte kırılım / ters isimli formasyon
      const opposeNamed = C.blockOpposeNamed && namedD === -d;
      // testere: fiyat VWAP etrafında VE hacim düşük (son chopBars mum, medyan)
      const chopNow = (() => {
        if (!C.chopBlock || !atr5 || !inp.rvol || i < C.chopBars - 1 || brkActive(d) || trendDay(d)) return false;
        const ds: number[] = [], rs: number[] = [];
        for (let q = i - C.chopBars + 1; q <= i; q++) {
          const bq = today[q];
          const sq = slotAvg(inp.rvol, nyParts(bq.time).minutes);
          if (!sq) return false;
          ds.push(Math.abs(bq.close - (vwaps[q] ?? bq.close)));
          rs.push((bq.volume || 0) / sq);
        }
        const med = (xs: number[]) => { const y = [...xs].sort((u, v) => u - v); const n = y.length; return n % 2 ? y[(n - 1) / 2] : (y[n / 2 - 1] + y[n / 2]) / 2; };
        return med(ds) <= C.chopDistAtr5 * atr5 && med(rs) < C.chopRvolMax;
      })();
      // belirsizlikte (hacim ve formasyon yön vermiyorsa): RVOL ≥ 1 VE RSI 15m yönü
      const tiebreak = C.useTiebreak && !mixed && !confirmVC && volD !== -d && candleD !== -d && (rvol5 ?? 0) >= C.rvolConfirm && rsiD === d;
      // v3.17 SAHTE TETİK: hacimsiz giriş mumu (trend günü / sert kırılım hariç) ya da yöne ters uzun fitil (red mumu)
      const wickPct = cd.rng > 0 ? ((d > 0 ? cd.upper : cd.lower) / cd.rng) * 100 : 0;
      const lowVolFake = C.fakeRvolMin > 0 && rvol5 != null && r2(rvol5) < C.fakeRvolMin && !trendDay(d) && !brkActive(d);
      const wickFake = C.rejectWickPct > 0 && wickPct >= C.rejectWickPct;
      const fakeWhy = [
        lowVolFake && `hacimsiz tetik (RVOL ${(rvol5 as number).toFixed(2)} < ${C.fakeRvolMin}) — sahte hareket riski`,
        wickFake && `red mumu: ${d > 0 ? "üst" : "alt"} fitil aralığın %${Math.round(wickPct)}'i (${d > 0 ? "yukarıda satıcı" : "aşağıda alıcı"})`,
      ].filter(Boolean) as string[];
      // v3.17 EMA8 × VWAP: EMA8 VWAP'ı 15m yönünde kesti (son x8Bars mum) + 5m kapanış VWAP ve EMA8 o tarafta + hacim yönde + kapanış yön ucunda
      const x8Cross = C.x8 && ema8 != null && vwap != null && d * (ema8 - vwap) > 0 && (() => {
        for (let q = Math.max(1, i - C.x8Bars + 1); q <= i; q++) {
          const e1 = ema8Map.get(today[q].time), e0 = ema8Map.get(today[q - 1].time);
          if (e1 == null || e0 == null) continue;
          if (d * (e1 - vwaps[q]) > 0 && d * (e0 - vwaps[q - 1]) <= 0) return true;
        }
        return false;
      })();
      const x8Hit = C.x8Entry && x8Cross && vSide === d && ema8 != null && d * (c - ema8) > 0 && volD === d && (rvol5 ?? 0) >= C.x8RvolMin
        && (d > 0 ? cd.closePos >= C.x8ClosePos : cd.closePos <= 100 - C.x8ClosePos) && namedD !== -d && barRangeOk && !chopNow;
      checklist = [
        { key: "m15", ok: true, text: live15 ? `oluşan 15m (5m kapanışıyla, 15m kapanışı beklenmez) VWAP ${vwap15 != null ? f2(vwap15) : "—"} ve 15m EMA20 ${ema15 != null ? f2(ema15) : "—"} ${d > 0 ? "üstünde" : "altında"}` : mixed ? `15m VWAP–EMA20 arasında, EMA20 ${ema15 != null ? f2(ema15) : "—"} ${d > 0 ? "üstünde" : "altında"} → hacim VE formasyon birlikte aranır` : `15m kapanış VWAP ${vwap15 != null ? f2(vwap15) : "—"} ve EMA20 ${ema15 != null ? f2(ema15) : "—"} ${d > 0 ? "üstünde" : "altında"}` },
        { key: "vwap5", ok: vSide === d, price: true, text: `5m kapanış VWAP ${vwap != null ? f2(vwap) : "—"} ${d > 0 ? "üstünde" : "altında"}` },
        { key: "ema5", ok: eSide === d, price: true, text: `5m kapanış EMA20 ${ema5 != null ? f2(ema5) : "—"} ${d > 0 ? "üstünde" : "altında"}` },
        { key: "volume", ok: volD === d, text: `${C.volMode === "rvol" ? `hacim: ${d > 0 ? "yeşil" : "kırmızı"} mum + RVOL ≥ ${C.volRvolMin} (saat-normalize, şu an ${rvol5 != null ? rvol5.toFixed(2) : "—"})` : `hacim çubuğu ${d > 0 ? "alış" : "satış"} yönünde (≥ son ${C.volLookback} mum ort.)`}${mixed ? "" : " · formasyonla biri yeter"}` },
        { key: "candle", ok: vcCandle === d, text: `${C.namedVC ? "isimli mum formasyonu" : "mum formasyonu"} ${d > 0 ? "yukarı" : "aşağı"}${pattern && vcCandle === d ? ` — ${pattern}` : ""}${mixed ? "" : " · hacimle biri yeter"}` },
        ...(C.minBarAtr5 > 0 ? [{ key: "range", ok: barRangeOk, text: `mum aralığı ≥ ${C.minBarAtr5} ATR5 (şu an ${atr5 ? ((b.high - b.low) / atr5).toFixed(2) : "—"})` }] : []),
        ...(opposeNamed ? [{ key: "trap", ok: false, text: `tetik mumunda yön tersi formasyon (${pattern ?? "tuzak"}) — sahte kırılım riski` }] : []),
        ...(chopNow ? [{ key: "chop", ok: false, text: `testere: fiyat VWAP etrafında, hacim düşük (son ${C.chopBars} mum) — işlem yok` }] : []),
        ...(confirmVC || !C.useTiebreak ? [] : [{ key: "tiebreak", ok: tiebreak, text: `belirsizlik teyidi: RVOL ≥ ${C.rvolConfirm} (${rvol5 != null ? rvol5.toFixed(2) : "—"}) + RSI 15m ${d > 0 ? "yukarı" : "aşağı"} (${rsi15 != null ? rsi15.toFixed(0) : "—"})` }]),
        ...(C.entryClosePos > 0 ? [{ key: "closepos", price: true, ok: d > 0 ? cd.closePos >= C.entryClosePos : cd.closePos <= 100 - C.entryClosePos, text: `kapanış mumun ${d > 0 ? "tepesine" : "dibine"} yakın (aralığın yön ucundaki %${100 - C.entryClosePos}'i · şu an %${Math.round(d > 0 ? 100 - cd.closePos : cd.closePos)})` }] : []),
        { key: "fresh", ok: fresh, text: "taze tetik: 5m hizası bu mumda oluştu ya da EMA20/VWAP'a geri çekilme sonrası" },
        ...(C.fakeRvolMin > 0 ? [{ key: "fakevol", ok: !lowVolFake, text: `hacim tabanı: giriş mumu RVOL ≥ ${C.fakeRvolMin} (hacimsiz tetik sahte sayılır · şu an ${rvol5 != null ? rvol5.toFixed(2) : "—"})` }] : []),
        ...(C.rejectWickPct > 0 ? [{ key: "wick", ok: !wickFake, text: `red mumu yok: ${d > 0 ? "üst" : "alt"} fitil < aralığın %${C.rejectWickPct}'i (şu an %${Math.round(wickPct)})` }] : []),
        ...(C.x8 && x8Cross ? [{ key: "x8", ok: x8Hit, text: `EMA8 × VWAP ${arrow(d)} kesişimi: 5m kapanış VWAP + EMA8 ${ema8 != null ? f2(ema8) : "—"} ${d > 0 ? "üstünde" : "altında"} + hacim (RVOL ≥ ${C.x8RvolMin}) + kapanış ${d > 0 ? "tepeye" : "dibe"} yakın` }] : []),
      ];
      const regimeD: D = ema5 != null && vwap != null ? (ema5 > vwap ? 1 : ema5 < vwap ? -1 : 0) : 0;
      const slopeOk = C.vwapSlopeBars <= 0 || (i >= C.vwapSlopeBars && vwap != null && vwaps[i - C.vwapSlopeBars] != null && d * (vwap - (vwaps[i - C.vwapSlopeBars] as number)) > 0);
      const allOk = !x8LeadD && vSide === d && (!C.needEma5 || eSide === d) && (!C.needVC || confirmVC || tiebreak) && fresh && slopeOk && (C.regimeEntry !== "require" || regimeD === d) && barRangeOk && !opposeNamed && !chopNow;
      const x8Only = x8Hit && !allOk;
      const trigOk = allOk || x8Hit;
      const tag: SetupTag = x8Only ? "T5_X8" : touched && prevSide5 === d ? "T5_PB" : "T5_TREND";
      // zayıf 15m teyidi: 15m kapanış VWAP/EMA20'nin doğru tarafında ama mumun kendisi yöne ters (16 Eki 09:45: kırmızı 15m mumla CALL)
      const weak15 = C.weak15Confirm && today15 && !!b15 && (() => {
        const rng = b15.high - b15.low;
        const colorAgainst = d * (b15.close - b15.open) < 0;
        const halfAgainst = rng > 0 && (d > 0 ? (b15.close - b15.low) / rng : (b15.high - b15.close) / rng) < 0.5;
        // v3.15: kararsız 15m mum (gövde aralığın < weak15BodyPct %'i) da zayıf teyittir — 2×5m teyidi beklenir
        const indecisive = C.weak15BodyPct > 0 && rng > 0 && (Math.abs(b15.close - b15.open) / rng) * 100 < C.weak15BodyPct
          && (!C.weak15BodyOpenOnly || nyParts(b15.time).minutes === OPEN_MIN);
        // v3.17: 15m EMA20 yöne ters eğimli (fiyat EMA20'nin doğru tarafında ama 15m trend henüz dönmedi) → zayıf teyit
        const slopeAgainst = C.weak15Slope && ema15 != null && ema15Prev != null && d * (ema15 - ema15Prev) < 0;
        return colorAgainst || halfAgainst || indecisive || slopeAgainst;
      })();
      const weakWhat = b15 && weak15 ? (() => {
        const rng15 = Math.max(1e-9, b15.high - b15.low);
        const body15 = (Math.abs(b15.close - b15.open) / rng15) * 100;
        if (d * (b15.close - b15.open) < 0) return `15m mum ${d > 0 ? "kırmızı" : "yeşil"} kapandı`;
        if ((d > 0 ? b15.close - b15.low : b15.high - b15.close) < 0.5 * rng15) return "15m mum aralığının ters yarısında kapandı";
        if (C.weak15BodyPct > 0 && body15 < C.weak15BodyPct && (!C.weak15BodyOpenOnly || nyParts(b15.time).minutes === OPEN_MIN)) return `15m mum kararsız (gövde %${Math.round(body15)}) kapandı`;
        return `15m EMA20 eğimi ${d > 0 ? "aşağı" : "yukarı"} (yöne ters)`;
      })() : "";
      // bekleyen zayıf-teyit tetiği: bu 5m kapanış onaylıyor mu?
      let confirmed: { tag: SetupTag; clock: string; what: string; n: number; far?: boolean } | null = null;
      if (pendingWeak) {
        const pw: PendingWeak = pendingWeak;
        pendingWeak = null;
        const dirBar = d * (c - b.open) > 0 && cd.body >= C.confirmBody && (d > 0 ? cd.closePos : 100 - cd.closePos) >= C.confirmClosePos;
        const ok = !pos && pw.side === d && vSide === d && eSide === d && d * (c - pw.close) > 0 && (C.confirmBody === 0 || dirBar);
        if (ok && pw.left <= 1) confirmed = { tag: pw.tag, clock: pw.clock, what: pw.what, n: pw.n, far: pw.far };
        else if (ok) {
          pendingWeak = { ...pw, close: r2(c), left: pw.left - 1 };
          ev.push(`${pw.clock} tetiği: 5m kapanış teyidi ${pw.n - pw.left + 1}/${pw.n} — bir kapanış daha bekleniyor`);
        } else if (!pos) {
          ev.push(`${pw.clock} tetiğinin 5m kapanış teyidi gelmedi — iptal`);
          pushAlert(b.time, "İPTAL", pw.tag, d > 0 ? "CALL" : "PUT", `İPTAL · ${pw.clock} tetiği teyit edilmedi (${pw.n - pw.left + 1}. teyit kapanışı ${f2(c)} onaylamadı)`);
        }
      }
      // v3.34 KARARSIZ TETİK: hacim ve isimli formasyon desteği yok (yalnız genel güçlü mum) + yatay çizgiler / taze 15m / VWAP'tan yeni çıkış
      if (C.indecMode !== "off" && (!C.indecFrom || date >= C.indecFrom) && !confirmed && !(brkOk && brkOk.side === d) && volD !== d && namedD !== d && atr5) {
        const q0 = Math.max(0, i - C.indecFlatBars);
        const mv = (mp: Map<number, number>) => { const e1 = mp.get(today[i].time), e0 = mp.get(today[q0].time); return e1 != null && e0 != null ? Math.abs(e1 - e0) : Infinity; };
        const flatMax = i >= C.indecFlatBars ? Math.max(mv(ema8Map), mv(ema5Map), Math.abs((vwaps[i] ?? 0) - (vwaps[q0] ?? Infinity))) / atr5 : Infinity;
        const isFlat = flatMax <= C.indecFlatAtr5;
        const isFresh15 = side15Since === i;
        const isCross = prevSide5 !== d;
        const hit = C.indecMode === "generic" || (C.indecMode === "flat" && isFlat) || (C.indecMode === "fresh15" && isFresh15) || (C.indecMode === "cross" && isCross) || (C.indecMode === "crossFlat" && isCross && isFlat) || (C.indecMode === "crossOrFlat" && (isCross || isFlat))
          || (C.indecMode === "any" && (isFlat || isFresh15 || isCross));
        if (hit) fakeWhy.push(`kararsız tetik: hacim (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"}) ve isimli formasyon desteği yok${[isFlat && `EMA8/EMA20/VWAP yatay (${C.indecFlatBars} mumda ≤ ${flatMax.toFixed(2).replace(".", ",")} ATR5)`, isFresh15 && (C.indecMode === "fresh15" || C.indecMode === "any") && "15m yönü bu mumda belirlendi", isCross && "5m kapanış VWAP+EMA20 hizasına yeni geçti"].filter(Boolean).map((x) => ` · ${x}`).join("")} — yön belirsiz`);
      }
      // v3.35 12:00 SONRASI HACİM TEYİDİ: net trend günü istisnası yok (trend günü değilse eski kapı aşağıda aynen çalışır). fakeWhy'a yazılır,
      // "giriş kapalı" sayılmaz: hacim mumdan muma değişir, trend gününde HAZIR / ön uyarı sürer; giriş yalnız hacimli kapanışta açılır.
      const pmVolNeed = C.pmRvolStrict && C.pmRvolMin > 0 && m > 12 * 60 && (!C.pmRvolStrictFrom || date >= C.pmRvolStrictFrom);
      const pmVolWhy = pmVolNeed && (rvol5 ?? 0) < pmMin
        ? `12:00 sonrası hacim teyidi yok (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"} < ${pmMin})` : "";
      if (pmVolNeed) checklist.push({ key: "pmvol", ok: !pmVolWhy, text: `12:00 sonrası hacim teyidi: 5m RVOL ≥ ${pmMin} (şu an ${rvol5 != null ? rvol5.toFixed(2) : "—"})` });
      // stop
      const two = today.slice(Math.max(0, i - C.stopBars + 1), i + 1);
      let stop = C.stopMode === "bar"
        ? (d > 0 ? Math.min(...two.map((x) => x.low)) : Math.max(...two.map((x) => x.high))) - d * (C.stopPad + (C.stopBufAtr15 > 0 ? (atr15 ?? (atr5 ? atr5 * 1.7 : 0.3)) * C.stopBufAtr15 : 0))
        : (d > 0 ? Math.min(vwap ?? c, ema5 ?? c) : Math.max(vwap ?? c, ema5 ?? c)) - d * C.stopPad;
      const minStop = Math.max(atr5 ? C.minStopAtr5 * atr5 : 0.1, C.minStopPts);
      if (d * (c - stop) < minStop) stop = c - d * minStop;
      // %25 prim sınırı: mum uzunsa yapısal stop genişler → tahmini primin %25'iyle kısıtlanır
      let premInfo = "";
      if (C.premStopPct > 0 && atr5) {
        const barsLeft = Math.max(1, (closeMin - m) / 5);
        const premEst = C.premK * atr5 * Math.sqrt(barsLeft);
        const capPts = Math.max(minStop, (C.premStopPct * premEst) / C.optDelta);
        if (C.stopPremOnly) {
          stop = c - d * capPts;
          premInfo = `stop: tahmini prim $${premEst.toFixed(2)} × %${Math.round(C.premStopPct * 100)} ≈ ${capPts.toFixed(2)} SPY puanı`;
        } else if (d * (c - stop) > capPts) {
          stop = c - d * capPts;
          premInfo = `stop: tahmini prim $${premEst.toFixed(2)} × %${Math.round(C.premStopPct * 100)} ≈ ${capPts.toFixed(2)} puan (yapısal stop daha genişti)`;
        }
      }
      stop = r2(stop);
      // zayıf 15m teyidinde tetik mumunda girme: bir sonraki 5m kapanış teyidini bekle
      // v3.91: VWAP'tan uzak ve hacimsiz tetik şüphelidir — sonraki 5m kapanış yönü sürdürmeli
      const farAtr = vwap != null && atr5 ? (d * (c - vwap)) / atr5 : 0;
      const farDoubt = farOn && !(C.farUntil && m > C.farUntil) && farAtr >= C.farVwapAtr5 && (rvol5 ?? 0) < C.farRvol;
      const farWhat = `fiyat VWAP'tan uzak (${farAtr.toFixed(1).replace(".", ",")} ATR5) ve hacimsiz (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"})`;
      const needConfirm = weak15 || C.confirmAll || farDoubt;
      const needN = weak15 || C.confirmAll ? C.confirmBars : C.farBars;
      const gapWhy = gapGateWhy(d);
      if (!pos && !confirmed && !pendingWeak && trigOk && needConfirm && !gapWhy && !fakeWhy.length && trades.length < C.maxTrades && (!exited || entryLockFree) && m + 5 <= lastEntry) {
        pendingWeak = { side: d, close: r2(c), clock: nyClock(T), tag, what: weak15 ? weakWhat : farDoubt ? farWhat : "teyit kuralı", left: needN, n: needN, ...(farDoubt && !weak15 ? { far: true } : {}) };
        ev.push(`${s} tetiği oluştu${weak15 ? ` ama 15m teyit zayıf (${weakWhat})` : farDoubt ? ` ama ${farWhat}` : ""} — ${needN} adet aynı yönde 5m kapanış bekleniyor (her biri öncekinin ${d > 0 ? "üstünde" : "altında"} ve VWAP+EMA20 ${d > 0 ? "üstünde" : "altında"}); ilki ${hm(m + 5)} kapanışı ${f2(c)} ${d > 0 ? "üstünde" : "altında"}`);
        pushAlert(b.time, "KADEME", tag, s, `${s} tetiği${weak15 ? " · 15m teyit zayıf" : farDoubt ? ` · ${farWhat}` : ""} — ${needN} aynı yönde 5m kapanış (ilk 3 dk yönde) gelirse giriş (ilki ${hm(m + 5)}: ${f2(c)} ${d > 0 ? "üstünde" : "altında"})${fridayNote}`);
      }
      if (pmVolWhy) fakeWhy.push(pmVolWhy); // zayıf 15m'de 2×5m teyit beklemesi başlayabilir; hacim, girişin açılacağı mumda aranır
      const brkHit = !!brkOk && brkOk.side === d;
      const closeOk = !!confirmed || x8Only || C.entryClosePos <= 0 || (C.closePosBrkBypass && brkHit) || (C.closePosBypassRvol > 0 && volD === d && (rvol5 ?? 0) >= C.closePosBypassRvol) || (d > 0 ? cd.closePos >= C.entryClosePos : cd.closePos <= 100 - C.entryClosePos);
      const refD = inp.refSide15?.get(b.time) ?? 0;
      // v3.24 öğrenme: giriş anı özellikleri + etkin ders kontrolü
      const featNow = featOf({ side: s, tag: confirmed ? confirmed.tag : tag, entryMin: m + 5, bias: k0.bias, gapType, rvol: rvol5, crosses, prevR: prevROf(), h1: h1.d });
      const lessonHitNow = lessonHit(inp.lessons, featNow, b.time);
      const lessonNow = learnBlock ? lessonHitNow : null;
      // v3.32: 12:00 sonrası zayıf giriş (1s trend yönünde değil / açılıştan yönde az ilerleme)
      const pmOpenMove = atr5 && today.length ? d * (c - today[0].open) / atr5 : null;
      const pmWeakWhy = !pmBig(d) && C.pmWeakMode !== "off" && m > 12 * 60 && (!C.pmWeakFrom || date >= C.pmWeakFrom) && !(C.pmWeakTrendExempt && trendDay(d))
        ? [h1.d !== d && `1s trend ${h1.d ? "ters" : "yatay"}`, pmOpenMove != null && pmOpenMove < C.pmWeakOpenAtr5 && `açılıştan yönde ${pmOpenMove.toFixed(1).replace(".", ",")} ATR5 (< ${C.pmWeakOpenAtr5})`].filter(Boolean).join(" · ")
        : "";
      // v3.33: 30m ters yön süzgeci — ters yöndeki son işlem stop olduysa ya da bu yönde trend günü varsa kalkar (m30Release)
      const m30Released = (dd: D): boolean => {
        if (C.m30Release === "off" || (C.v333From && date < C.v333From)) return false;
        const last = trades.length ? trades[trades.length - 1] : null;
        const opp = !!last && last.exitReason === "STOP" && dOfSide(last.side) === -dd;
        return C.m30Release === "oppStop" ? opp : C.m30Release === "trendDay" ? trendDay(dd) : opp || trendDay(dd);
      };
      // sembol başına ek giriş süzgeçleri — engellenen tetik olay olarak yazılır
      const blockWhy = [
        noonStop && noonWhy,
        pmStrong && m > C.zeroDteCutoff && !pmBig(d) && `12:00 sonrası yalnız çok güçlü hareket alınır (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"}, gereken ${C.pmStrongRvol} · 30 dk itki ${(d * impulse).toFixed(1)}, gereken ${C.pmStrongImpulse} ATR5 ya da sert kırılım)`,
        gapWhy,
        reWhy(d),
        roomWhy(d, Math.abs(c - stop)),
        C.pmWeakMode === "block" && pmWeakWhy && `12:00 sonrası zayıf giriş (${pmWeakWhy})`,
        lessonNow && `öğrenilmiş ders: ${lessonNow.text} (${lessonNow.stats.n} işlem · %${lessonNow.stats.winPct} kazanç · ort. ${String(lessonNow.stats.avgR).replace(".", ",")}R)`,
        C.refAlign15 !== "off" && inp.refSide15 && !(C.refAlign15 === "same" ? refD === d : refD !== -d) && `referans 15m yönü ${refD > 0 ? "▲" : refD < 0 ? "▼" : "belirsiz"}`,
        C.maxStopAtr5 > 0 && atr5 && Math.abs(c - stop) > C.maxStopAtr5 * atr5 && `stop ${f2(Math.abs(c - stop))} > ${C.maxStopAtr5} ATR5`,
        C.maxEntryDevAtr5 > 0 && vwap != null && atr5 && d * (c - vwap) > C.maxEntryDevAtr5 * atr5 && `kovalama: kapanış VWAP'tan ${(d * (c - vwap) / atr5).toFixed(2)} ATR5 uzakta (> ${C.maxEntryDevAtr5})`,
        C.freshFlipRvolMin > 0 && side15Since === i && (rvol5 ?? 0) < C.freshFlipRvolMin && `taze 15m dönüşü hacimsiz (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"} < ${C.freshFlipRvolMin})`,
        C.block30Against && !pmBig(d) && m30.d === -d && !m30Released(d) && `30m yönü ters (${arrow(-d as D)})`,
        C.pmAlign && !pmBig(d) && m > 12 * 60 && (!C.v333From || date >= C.v333From) && (m30.d !== d || h1.d !== d)
          && `12:00 sonrası 30m/1s yönü ${d > 0 ? "yukarı" : "aşağı"} değil (30m ${arrow(m30.d)} · 1s ${arrow(h1.d)})`,
        C.flipHoldBars > 0 && i - side15Since < C.flipHoldBars && `15m dönüşü yeni (${i - side15Since + 1}. mum) — tutması bekleniyor`,
        C.minEntryRvol > 0 && (rvol5 ?? 0) < C.minEntryRvol && `hacim zayıf (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"} < ${C.minEntryRvol})`,
        C.pmRvolMin > 0 && m > 12 * 60 && (rvol5 ?? 0) < C.pmRvolMin && !trendDay(d) && (() => {
          let on = 0;
          for (let q = 0; q <= i; q++) if (d * (today[q].close - (vwaps[q] ?? today[q].close)) > 0) on++;
          return on / (i + 1) < C.trendDayShare;
        })() && `12:00 sonrası, net trend günü değil — hacim yetersiz (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"} < ${C.pmRvolMin})`,
        !brkActive(d) && !trendDay(d) && C.maxCrosses > 0 && crosses >= C.maxCrosses && `testere gün (VWAP ${crosses} kez kesildi)`,
        !brkActive(d) && !trendDay(d) && C.pmMaxCrosses > 0 && m > 12 * 60 && crosses >= C.pmMaxCrosses && `12:00 sonrası testere gün (VWAP ${crosses} kez kesildi)`,
        (() => {
          if (C.oppAfterStopMin <= 0) return false;
          const ls = [...trades].reverse().find((t) => t.exitReason === "STOP" && t.exitTime != null);
          if (!ls || dOfSide(ls.side) !== -d || (b.time - (ls.exitTime as number)) / 60 > C.oppAfterStopMin) return false;
          return `${ls.exitClock} ${ls.side} stopundan sonra ${C.oppAfterStopMin} dk ters yön kilidi`;
        })(),
      ].filter(Boolean) as string[];
      const refOk = blockWhy.length === 0;
      const triggerBlocked = !refOk && !pos && closeOk && !!(confirmed || brkHit || (trigOk && !needConfirm)) && trades.length < C.maxTrades && (!exited || entryLockFree);
      // v3.17: kapıdan geçen ama sahte görünen (hacimsiz / red mumu) tetik — girilmez, RED kaydı
      const fakeBlocked = refOk && fakeWhy.length > 0 && !pos && closeOk && !!(confirmed || brkHit || trigOk) && trades.length < C.maxTrades && (!exited || entryLockFree);
      if (fakeBlocked) {
        ev.push(`${s} tetiği elendi — ${fakeWhy.join(" · ")}`);
        pushAlert(b.time, "RED", confirmed ? confirmed.tag : tag, s, `RED · ${nyClock(T)} ${s} tetiği elendi — ${fakeWhy.join(" · ")}`);
      }
      if (triggerBlocked) {
        ev.push(`${s} tetiği alınmadı — ${blockWhy.join(" · ")}`);
        pushAlert(b.time, "RED", confirmed ? confirmed.tag : tag, s, `RED · ${nyClock(T)} ${s} tetiği alınmadı — ${blockWhy.join(" · ")}`);
      }
      if (!refOk && !pos) blockNote = { side: s, why: blockWhy.join(" · "), triggered: triggerBlocked };
      if (!pos && refOk && !fakeWhy.length && closeOk && (confirmed || brkHit || (trigOk && !needConfirm)) && trades.length < C.maxTrades && (!exited || entryLockFree)) {
        const rPts = r2(Math.abs(c - stop));
        if (rPts > C.warnStopAtr15 * a15) warns.push("STOP_TOO_WIDE");
        const chopN = crossIdx.filter((k) => k > i - 12).length;
        const chop = C.chopCross > 0 && chopN >= C.chopCross && !brkActive(d) && !trendDay(d);
        const h1Mult = chop ? C.chopH1R : C.h1R;
        const tp1 = r2(c + d * h1Mult * rPts);
        const h2R = r2(c + d * C.h2R * rPts);
        const nl = nextLevel(d, tp1, 0.05 * C.pxScale);
        const h2 = nl && d * (nl.price - h2R) < 0 ? r2(nl.price) : h2R;
        // kuvvetli momentum → daha büyük pozisyon önerisi (piyasa gerçeği: trend sürerken her geri çekilmede ekle)
        const momF = {
          both: volD === d && candleD === d,
          rvol: (rvol5 ?? 0) >= C.sizeRvol,
          runner: runners.some((x) => dOfSide(x.side) === d && (x.liveR ?? 0) > 0),
          impulse: atr5 != null && d * impulse >= C.sizeImpulse,
          ext: newExt === d,
        };
        const momWhy = [momF.both && "hacim + formasyon birlikte", momF.rvol && `RVOL ${rvol5 != null ? rvol5.toFixed(1) : ""}`, momF.runner && "aynı yönde kârdaki taşınan pozisyon", momF.impulse && "30 dk itki güçlü", momF.ext && `gün içi yeni ${d > 0 ? "tepe" : "dip"}`, C.regimeEntry === "size" && regimeD === d && `5m EMA20 VWAP'ın ${d > 0 ? "üstünde" : "altında"} (trend rejimi)`].filter(Boolean) as string[];
        const pts = C.sizeFactors.reduce((a, k) => a + (momF[k as keyof typeof momF] ? 1 : 0), 0) + (C.regimeEntry === "size" && regimeD === d ? 1 : 0);
        // düşük hacim → 1 kontrat; normal hacimde taban 2, her momentum işareti +1 (en çok 4)
        const lowVol = rvol5 != null && r2(rvol5) < C.sizeLowRvol; // gösterilen (2 basamak) değerle karşılaştır
        let contracts: number;
        if (C.sizeScaleFrom && date >= C.sizeScaleFrom) {
          const sc = sizeScore(C, { rvol: rvol5, impulse: d * impulse, both: momF.both, ext: momF.ext, m30: m30.d === d, h1: h1.d === d, runner: momF.runner, chop, extLabel: `gün içi yeni ${d > 0 ? "tepe" : "dip"}` });
          contracts = sc.n;
          momWhy.splice(0, momWhy.length, sc.why);
        } else if (C.sizeMode === "risk") {
          // sabit dolar riski: kontrat = risk ÷ (stop mesafesi × Δ × 100); düşük hacimde risk yarıya iner
          const riskUsd = inp.riskUsd && inp.riskUsd > 0 ? inp.riskUsd : C.riskUsd;
          const perC = rPts * C.optDelta * 100;
          const rk = riskUsd * (lowVol ? C.sizeLowRvolMult : 1) * (chop ? C.chopSizeMult : 1);
          contracts = Math.max(1, Math.min(C.sizeRiskMax, Math.floor(rk / Math.max(perC, 1))));
          momWhy.splice(0, momWhy.length,
            `risk $${Math.round(rk)}${lowVol ? ` (düşük hacim RVOL ${(rvol5 as number).toFixed(2)} → ×${C.sizeLowRvolMult})` : ""}${chop ? ` (VWAP testeresi: son 1 saatte ${chopN} kesişme → ×${C.chopSizeMult})` : ""} ÷ (stop ${f2(rPts)} × Δ${C.optDelta} × 100 = $${Math.round(perC)}) → ${contracts} kontrat`);
        } else {
          contracts = lowVol ? 1 : Math.min(C.sizeMax, C.sizeBase + pts);
          if (chop && !lowVol) contracts = Math.max(1, Math.floor(contracts * C.chopSizeMult));
          if (lowVol) momWhy.splice(0, momWhy.length, `düşük hacim (RVOL ${(rvol5 as number).toFixed(2)} < ${C.sizeLowRvol}) → 1 kontrat`);
        }
        if (chop) momWhy.push(`VWAP testeresi → hedef ${h1Mult}R${C.chopExit === "full" ? ", hedefte tamamı kapanır" : ""}`);
        if (C.pmWeakMode === "half" && pmWeakWhy) {
          const before = contracts;
          contracts = Math.max(1, Math.floor(contracts / 2));
          momWhy.push(`12:00 sonrası zayıf giriş (${pmWeakWhy}) → kontrat ${before} → ${contracts}`);
        }
        if (premInfo) momWhy.push(premInfo);
        const why = brkHit && brkOk
          ? `${brkOk.clock} sert hacimli kırılım + destek hacimli 5m kapanış + 15m ${arrow(d)} teyidi · VWAP · EMA20`
          : confirmed
          ? `${confirmed.clock} tetiği + ${confirmed.n} aynı yönde 5m kapanış teyidi${confirmed.what === "teyit kuralı" ? "" : confirmed.far ? ` (${confirmed.what})` : ` (15m zayıftı: ${confirmed.what})`} · VWAP · EMA20`
          : x8Only
          ? `EMA8 × VWAP ${arrow(d)} kesişimi · 15m teyitli · VWAP · EMA8 · hacim (RVOL ${rvol5 != null ? rvol5.toFixed(2) : "—"})${candleD === d ? ` · ${pattern ?? "formasyon"}` : ""}`
          : [vSide === d && "VWAP", eSide === d && "EMA20", volD === d && "hacim", candleD === d && (pattern ?? "formasyon"), tiebreak && "RVOL+RSI teyidi", x8Hit && "EMA8×VWAP"].filter(Boolean).join(" · ");
        const tagE: SetupTag = confirmed ? confirmed.tag : tag;
        const tr: TrackTrade = {
          id: `${date}-${nyClock(T).replace(":", "")}-${tagE}`, tag: tagE, reentry: trades.length > 0, side: s, stage: "TAKİP",
          entryTime: b.time, entryClock: nyClock(T), entry: r2(c), stop, stop0: stop, rPts, h1: tp1, h2, size: warns.length ? "half" : "full", confirm10: null, contracts, momWhy, momF,
          strike: strikeHint(s, c, C, dteNow), dte: dteNow ?? undefined, exitTime: null, exitClock: null, exit: null, exitReason: null, resultR: null, mfeR: 0, maeR: 0,
          chop, h1RMult: h1Mult, barsHeld: 0, scoreEntry: score, rvolEntry: rvol5 != null ? r2(rvol5) : null, dayClass, bias: k0.bias, gapType, eventDay, h1Hit: false, h1Clock: null, liveR: 0, why,
          feat: featNow, ...(lessonHitNow ? { lessonWarn: lessonTxt(lessonHitNow) } : {}),
        };
        trades.push(tr);
        pos = tr;
        entered = tr;
        pushAlert(b.time, "TETİK", tagE, s, `TETİK · ${nyClock(T)} · ${s} ${contracts} kontrat · giriş ${f2(c)} · stop ${f2(stop)} · ${h1Mult}R ${f2(tp1)}${chop && C.chopExit === "full" ? " (testere: hedefte tamamı)" : ""} · ${why}${momWhy.length ? ` · ${C.sizeMode === "risk" ? "boyut: " : contracts === 1 ? "" : "momentum: "}${momWhy.join(", ")}` : ""}${lessonHitNow ? ` · ⚠ ${lessonTxt(lessonHitNow)}` : ""}${fridayNote}`, tr.id);
        ev.push(`GİRİŞ ${s} ${f2(c)} · stop ${f2(stop)} · ilk hedef ${f2(tp1)} — ${why}`);
      }
      if (pos) {
        const p = pos as TrackTrade;
        setup = { tag: p.tag, side: p.side, status: "OPEN", trigger: null, triggerText: "", stop: p.stop, missing: [] };
        checklist = entered ? checklist : [];
      } else if (pendingWeak) {
        const pw: PendingWeak = pendingWeak;
        checklist = [...checklist, { key: "confirm5", ok: false, price: true, text: `${pw.what === "teyit kuralı" ? "5m kapanış teyidi bekleniyor" : pw.far ? pw.what : `15m teyit zayıf (${pw.what})`} — aynı yönde 5m kapanış ${pw.n - pw.left + 1}/${pw.n}: sonraki kapanış ${f2(pw.close)} ${d > 0 ? "üstünde" : "altında"} olmalı` }];
        // v3.33: giriş bir kurala takılıysa (blockNote) HAZIR gösterilmez — emir paneli/ön uyarı "emri hazırla" demesin
        setup = { tag: pw.tag, side: s, status: blockNote || (noonRule && m + 5 > lastEntry) ? "WATCH" : "ARMED", trigger: pw.close, triggerText: `5m kapanış ${f2(pw.close)} ${d > 0 ? "üstünde" : "altında"} (VWAP+EMA20 ${d > 0 ? "üstünde" : "altında"}) — ${pw.far ? "uzak tetik" : "zayıf 15m"} teyidinin ${pw.n - pw.left + 1}/${pw.n}. 5m onayı`, stop, missing: [`aynı yönde 5m kapanış ${pw.n - pw.left + 1}/${pw.n} (${pw.what})`] };
        if (!blockNote && (!noonRule || m + 5 <= lastEntry)) armedNext = { tag: pw.tag, side: s, trigger: pw.close, stop };
      } else {
        const missing = checklist.filter((x) => !x.ok && x.key !== "fresh" && x.key !== "tiebreak" && x.key !== "fakevol" && x.key !== "wick" && x.key !== "x8" && x.key !== "pmvol" && !(confirmVC && (x.key === "volume" || x.key === "candle")) && !(x.key === "volume" && candleD === d) && !(x.key === "candle" && volD === d));
        const missingText = missing.filter((x) => mixed || x.key !== "candle").map((x) => (!mixed && x.key === "volume" ? "hacim ya da mum formasyonu" : x.text));
        if (blockNote) missingText.unshift(`giriş kapalı: ${blockWhy.join(" · ")}`);
        const line = d > 0 ? Math.max(vwap ?? -Infinity, ema5 ?? -Infinity) : Math.min(vwap ?? Infinity, ema5 ?? Infinity);
        // gap kapısı bütün gün geçerli: o yönde HAZIR/ön uyarı gösterilmez
        // v3.33: giriş kapalıyken (30m ters, 12:00 sonrası zayıf giriş vb.) HAZIR yok — 11 Ara 12:36 "GİRİŞ KAPALI" iken "HAZIR CALL — emri hazırla" çıkıyordu
        const armed = !gapWhy && !blockNote && m + 5 <= lastEntry && missing.length >= 1 && missing.every((x) => x.price) && Number.isFinite(line);
        setup = {
          tag: "T5_TREND", side: s, status: armed ? "ARMED" : "WATCH", trigger: Number.isFinite(line) ? r2(line) : null,
          triggerText: `5m kapanış ${Number.isFinite(line) ? f2(line) : "—"} (VWAP+EMA20) ${d > 0 ? "üstünde" : "altında"} + ${pmVolNeed ? `hacim (12:00 sonrası RVOL ≥ ${pmMin})` : "hacim çubuğu ya da formasyon"}`,
          stop, missing: missingText,
        };
        if (armed) armedNext = { tag: "T5_TREND", side: s, trigger: r2(line), stop };
      }
      if (blockNote) checklist = [...checklist, { key: "block", ok: false, text: `giriş kapalı: ${blockWhy.join(" · ")}` }];
    }
    if (brk && !pos && !setup && (!noonRule || m + 5 <= lastEntry)) {
      const k: Brk = brk;
      const sk: Side = k.side > 0 ? "CALL" : "PUT";
      checklist = [{ key: "brk", ok: false, price: true, text: `${k.clock} sert hacimli kırılım — sonraki 5m kapanış ${f2(k.mid)} ${k.side > 0 ? "üstünde" : "altında"} + hacimli (RVOL ≥ ${C.brkSupRvol}) + 15m ${arrow(k.side)} teyidi` }];
      setup = { tag: "T5_TREND", side: sk, status: "ARMED", trigger: k.mid, triggerText: `5m kapanış ${f2(k.mid)} ${k.side > 0 ? "üstünde" : "altında"} (hacimli) + 15m ${arrow(k.side)} teyidi — sert hacimli kırılımın onayı`, stop: null, missing: [`destek hacimli 5m kapanış + 15m ${arrow(k.side)} teyidi`] };
      armedNext = { tag: "T5_TREND", side: sk, trigger: k.mid, stop: null };
    }
    if (prevArmed && !entered && (!setup || setup.status !== "ARMED" || setup.side !== prevArmed.side)) {
      pushAlert(b.time, "İPTAL", prevArmed.tag, prevArmed.side, `İPTAL · ${prevArmed.side} hazırlığı kapanışta tutmadı`);
    }
    prevArmed = setup?.status === "ARMED" ? { tag: setup.tag, side: setup.side } : null;

    // ── v3.17 ERKEN UYARI: EMA8 / EMA20 × VWAP — yaklaşma notu; 15m yönünde kesişimde HAZIRLAN (sesli) ──
    let earlyX: string | null = null;
    // v3.33: SIKIŞIK = son 6 kapanmış 5m mumun toplam aralığı ≤ tightRangeAtr5 × ATR5 (Piyasa Durumu'ndaki SIKIŞIK ile aynı ölçü)
    const last6 = today.slice(Math.max(0, i - 5), i + 1);
    const tight6 = atr5 && last6.length === 6 ? (Math.max(...last6.map((x) => x.high)) - Math.min(...last6.map((x) => x.low))) / atr5 : Infinity;
    const tightNow = C.tightRangeAtr5 > 0 && tight6 <= C.tightRangeAtr5;
    if (vwap != null && atr5 && i > 0 && phaseBase === "TAKİP" && m >= C.firstEntry && m + 5 <= lastEntry) {
      const tgt: D = side15 || lead15;
      const vPrev = vwaps[i - 1];
      const P0 = pos as TrackTrade | null;
      const E0 = entered as TrackTrade | null;
      const notes: string[] = [];
      const lines: [string, number | null, number | null, number, SetupTag][] = [
        ["EMA8", C.x8 ? ema8 : null, C.x8 ? ema8Map.get(today[i - 1].time) ?? null : null, C.x8WarnAtr5, "T5_X8"],
        ["EMA20", ema5, ema5Map.get(today[i - 1].time) ?? null, C.x20WarnAtr5, "T5_TREND"],
      ];
      for (const [nm, e1, e0, k, tg] of lines) {
        if (e1 == null || e0 == null || k <= 0) continue;
        const g1 = e1 - vwap, g0 = e0 - vPrev;
        const crossD: D = g1 > 0 && g0 <= 0 ? 1 : g1 < 0 && g0 >= 0 ? -1 : 0;
        if (crossD) {
          const sk: Side = crossD > 0 ? "CALL" : "PUT";
          const gw = gapGateWhy(crossD);
          const txt = `${nm} × VWAP ${arrow(crossD)} kesişti (${nm} ${f2(e1)} · VWAP ${f2(vwap)})`;
          ev.push(txt);
          const inSame = (P0 && dOfSide(P0.side) === crossD) || (E0 && dOfSide(E0.side) === crossD);
          // v3.33 (kullanıcı: "piyasa sıkışıkken erken uyarı çalıştı"): o yönde giriş kapalıysa ya da piyasa SIKIŞIK ise sesli uyarı yok, yalnız not
          const closedWhy = blockNote && (blockNote as { side: Side }).side === sk ? `giriş kapalı: ${(blockNote as { why: string }).why}` : "";
          const quietWhy = closedWhy || (tightNow ? `piyasa sıkışık (son 6 mum ${tight6.toFixed(1).replace(".", ",")} ATR5 ≤ ${C.tightRangeAtr5}) — uyarı yok` : "");
          if (tgt === crossD && !gw && !inSame && quietWhy) notes.push(`${txt} — ${quietWhy}`);
          else if (tgt === crossD && !gw && !inSame) {
            const how = nm === "EMA8"
              ? `${sk}: 5m kapanış VWAP + EMA8 ${crossD > 0 ? "üstünde" : "altında"} + hacim (RVOL ≥ ${C.x8RvolMin}) + kapanış ${crossD > 0 ? "tepeye" : "dibe"} yakın → giriş`
              : `${sk} rejimi (ölçüm: kesişme sonrası rejim ort. 30 mum, %74'ü ≥ 1 saat) — 5m VWAP+EMA20 ${crossD > 0 ? "üstü" : "altı"} kapanış + hacim/formasyon tetiği`;
            pushAlert(b.time, "HAZIRLAN", tg, sk, `ERKEN UYARI · ${txt} · 15m ${arrow(tgt)} yönünde — ${how}${fridayNote}`);
            notes.push(`${txt} — 15m yönünde: ${how}`);
          } else notes.push(`${txt}${tgt !== crossD ? ` — 15m ${tgt > 0 ? "yukarı" : tgt < 0 ? "aşağı" : "belirsiz"}, teyitsiz` : ""}${gw ? ` — ${gw}` : ""}`);
        } else if (tgt && Math.abs(g1) <= k * atr5 && Math.abs(g1) < Math.abs(g0) && Math.sign(g1) === -tgt) {
          notes.push(`${nm} VWAP'a yaklaşıyor (fark ${f2(Math.abs(g1))} ≈ ${(Math.abs(g1) / atr5).toFixed(2)} ATR5, daralıyor) — 15m ${arrow(tgt)} yönünde kesişim yakın`);
        }
      }
      earlyX = notes.length ? notes.join(" · ") : null;
    }

    // ── 30 dk tahmini (aynı yapı: 15m yönü; 5m hizalıysa devam, geri çekiliyorsa 15m yönüne dönüş) ──
    let fdir: D = 0;
    let rule: FcRule | null = null;
    if (side15 && side5 === side15) { fdir = side15; rule = "ALIGNED"; }
    else if (side15 && side5 === -side15) { fdir = side15; rule = "PB_RESUME"; }
    let fc: TrackForecast;
    if (!C.fc30) { fdir = 0; rule = null; }
    if (fdir && rule) {
      const tgt = nextLevel(fdir as 1 | -1, c, 0.25 * a15);
      const target = tgt && Math.abs(tgt.price - c) <= 2.5 * a15 ? tgt : { price: r2(c + fdir * a15), label: "1 ATR15 hareket" };
      // iptal = 15m teyidinin bozulacağı çizgi (VWAP / EMA20'nin uzak olanı)
      const invP = fdir > 0 ? Math.min(vwap ?? c, ema15 ?? c, ema5 ?? c) : Math.max(vwap ?? c, ema15 ?? c, ema5 ?? c);
      const inv = fdir * (c - invP) > 0.05 * C.pxScale ? { price: invP, label: "VWAP/EMA20" } : { price: r2(c - fdir * 0.6 * a15), label: "0,6 ATR15 ters" };
      const rs = FC_RULES[rule];
      fc = {
        dir: fdir, target: r2(target.price), targetLabel: target.label, invalid: r2(inv.price), invalidLabel: inv.label, rule,
        text: `30 dk: ${fdir > 0 ? "▲ yukarı" : "▼ aşağı"} (${rs.label}) → hedef ${f2(target.price)} (${target.label}) · iptal: ${f2(inv.price)} (${inv.label}) ${fdir > 0 ? "altı" : "üstü"} kapanış${rs.n ? ` · ölçüm %${rs.hit}` : ""}`,
      };
    } else {
      const up = nextLevel(1, c, 0.1), dn = nextLevel(-1, c, 0.1);
      fc = {
        dir: 0, target: null, targetLabel: "", invalid: null, invalidLabel: "", rule: null,
        text: `30 dk: ${side15 ? `15m ${side15 > 0 ? "yukarı" : "aşağı"} ama 5m VWAP–EMA20 arasında — net tahmin yok` : "15m yön vermiyor"}${up ? ` · ${f2(up.price)} (${up.label}) üstü ▲` : ""}${dn ? ` · ${f2(dn.price)} (${dn.label}) altı ▼` : ""}`,
      };
    }
    if (!C.fc30) fc = { dir: 0, target: null, targetLabel: "", invalid: null, invalidLabel: "", rule: null, text: "" };

    // ── metinler ──
    // kullanıcının sildiği işlem metinlerde görünmez (kararlar yukarıda değişmeden verildi)
    if (hid(entered)) entered = null;
    if (hid(exited)) exited = null;
    const P = hid(pos) ? null : (pos as TrackTrade | null);
    const runShown = runners.filter((x) => !hid(x));
    let headline = `${arrow(dir)} ${dir > 0 ? "YUKARI" : dir < 0 ? "AŞAĞI" : "BELİRSİZ"}${dir ? ` · ${side15 ? strength : "ZAYIF EĞİLİM"}` : ""}`;
    let action: string;
    let tone: TrackStep["tone"] = dir > 0 ? "bull" : dir < 0 ? "bear" : "neutral";
    const warnTxt = warns.length ? ` Dikkat: ${warns.map((w) => VETO_TEXT[w]).join("; ")}.` : "";
    if (entered) {
      const e: TrackTrade = entered;
      headline = `${e.side === "CALL" ? "🟢 ▲ CALL GİR" : "🔴 ▼ PUT GİR"} · ${e.contracts ?? 2} kontrat`;
      action = `${e.contracts ?? 2} KONTRAT${e.contracts === 1 ? ` (${(e.momWhy ?? []).join(", ")})` : (e.momWhy ?? []).length ? ` (${C.sizeMode === "momentum" ? "kuvvetli momentum: " : ""}${(e.momWhy ?? []).join(", ")})` : " (taban)"} · ${e.tag === "T5_BRK" ? "sıçrama kırılımı" : e.tag === "T5_REV" ? "dönüş alımı" : e.tag === "T5_X8" ? "EMA8 × VWAP kesişimi + 15m teyit" : "5m tetik + 15m teyit"} (${e.why}) · giriş ${f2(e.entry)} · stop ${f2(e.stop)} · ilk hedef ${f2(e.h1)} · ${e.strike}.${warnTxt}${fridayNote}`;
      tone = e.side === "CALL" ? "bull" : "bear";
    } else if (exited) {
      const x: TrackTrade = exited;
      headline = `◼ ${x.side} KAPAT · ${sgnR(x.resultR as number)}R`;
      action = `${x.exitReason === "TRAIL_15M" ? "Taşınan yarı 15m izleyen stopta kapandı — trend dinlendi" : x.exitReason === "H1" ? `Hedef (${fmtR(x.h1RMult ?? C.h1R)}) geldi — tamamı kapandı${x.chop ? " (VWAP testeresi: taşınan yarı yok)" : ""}` : x.exitReason === "STOP" ? "Stop oldu" : x.exitReason === "H2" ? "H2 hedefi geldi" : x.exitReason === "EMA_EXIT" ? "5m kapanış EMA20'nin ters tarafında — hareket bitti" : x.exitReason === "TREND_FLIP" ? "15m yön teyidi tersine döndü" : x.exitReason === "H1_BE" ? "Kalan yarı girişte (stop başabaş) kapandı" : x.exitReason === "REV_2BAR" ? `+${fmtR(C.earlyExitArmR)} gördükten sonra ${C.earlyExitBars} ters 5m mum — ${fmtR(x.h1RMult ?? C.h1R)} beklenmeden kapandı` : x.exitReason === "TIME" ? "30 dk'da H1 gelmedi, fiyat aleyhte" : `${hm(C.forceExit)} zorunlu kapanış`} (${f2(x.exit as number)}). ${side15 ? `15m yön ${side15 > 0 ? "yukarı" : "aşağı"}.` : "15m belirsiz."}`;
      tone = "warn";
    } else if (P) {
      const pd = dOfSide(P.side);
      headline = `${P.side === "CALL" ? "▲ CALL" : "▼ PUT"} AÇIK · ${P.liveR != null ? sgnR(P.liveR) : "0"}R`;
      action = P.h1Hit
        ? `Yarısı alındı, stop girişte (${f2(P.entry)}). Kalanı TUT — 5m EMA20 ${ema5 != null ? f2(ema5) : "—"} ${pd > 0 ? "altına" : "üstüne"} kapanış, 15m yön dönüşü ya da H2 ${f2(P.h2)}'de kapat.`
        : `TUT — stop ${f2(P.stop)} · hedef ${f2(P.h1)} (${fmtR(P.h1RMult ?? C.h1R)})${C.exitMode === "full" || (P.chop && C.chopExit === "full") || P.contracts === 1 ? `'de tamamını kapat${P.chop ? " (VWAP testeresi — küçük pozisyon, taşıma yok)" : ""}` : C.exitMode === "half15" ? `'de ${halfExitText(P.contracts)}, stopu girişe çek; kalanı her 15m kapanışında 15m dip/tepe ∓ tampona taşı` : "'de yarısını al"}. 15m yön dönerse çık.${side5 === -pd ? " ⚠ 5m VWAP/EMA20'nin ters tarafına geçti — stopu sıkılaştır." : ""}`;
      tone = side5 === -pd ? "warn" : P.side === "CALL" ? "bull" : "bear";
    } else if (noonStop) {
      action = `${noonWhy}.`;
    } else if (blockNote) {
      const bn = blockNote as { side: Side; why: string; triggered: boolean };
      action = `${bn.side} ${bn.triggered ? "tetiği oluştu ama alınmadı" : "girişi şu an kapalı"} — ${bn.why}.${warnTxt}`;
    } else if (setup?.status === "ARMED" && setup.trigger != null) {
      headline = `⚡ ${setup.side} HAZIR`;
      action = `${hm(m + 5)} kapanışı ${setup.triggerText} → GİR · stop ${setup.stop != null ? f2(setup.stop) : "—"}.${warnTxt}${fridayNote}`;
      tone = "warn";
    } else if (phaseBase === "AÇILIŞ") {
      action = `Açılış — 15m yön teyidi 09:45'te. 5m ${side5 > 0 ? "VWAP+EMA20 üstünde (CALL tarafı)" : side5 < 0 ? "VWAP+EMA20 altında (PUT tarafı)" : "VWAP ile EMA20 arasında"}; işlem 09:45 15m kapanışından sonra.`;
    } else if (phaseBase === "KAPANIŞ") {
      action = `Kapanış saatleri — yeni giriş yok. 15m ${side15 > 0 ? "yukarı" : side15 < 0 ? "aşağı" : "belirsiz"}.`;
    } else if (side15) {
      const line = side15 > 0 ? Math.max(vwap ?? -Infinity, ema5 ?? -Infinity) : Math.min(vwap ?? Infinity, ema5 ?? Infinity);
      const lt = Number.isFinite(line) ? f2(line) : "—";
      action = side5 === side15
        ? `${side15 > 0 ? "CALL" : "PUT"} tarafı — ${side15 > 0 ? "PUT" : "CALL"} arama. Tetik için hacimli yön mumu ya da formasyon bekle (5m ${side15 > 0 ? "üstünde" : "altında"} ${lt}).${warnTxt}`
        : `15m ${side15 > 0 ? "yukarı" : "aşağı"}, 5m geri çekiliyor — ${side15 > 0 ? "PUT" : "CALL"} arama. 5m kapanış ${lt} ${side15 > 0 ? "üstüne" : "altına"} dönünce ${side15 > 0 ? "CALL" : "PUT"} tetiği.`;
    } else {
      const top = Math.max(vwap ?? -Infinity, ema15 ?? -Infinity), bot = Math.min(vwap ?? Infinity, ema15 ?? Infinity);
      action = rawSide15 && !net15 && vwap15 != null
        ? `BEKLE — 15m kapanış VWAP'ın (${f2(vwap15)}) net ${rawSide15 > 0 ? "üstünde" : "altında"} değil (en az ${C.net15Atr} ATR15 ≈ ${atr15 != null ? f2(C.net15Atr * atr15) : "—"} uzak olmalı) — yön her an dönebilir, işlem aranmıyor.`
        : `BEKLE — 15m VWAP ile EMA20 arasında (${Number.isFinite(bot) ? f2(bot) : "—"}–${Number.isFinite(top) ? f2(top) : "—"}). 15m kapanış ${Number.isFinite(top) ? f2(top) : "—"} üstü ▲ CALL, ${Number.isFinite(bot) ? f2(bot) : "—"} altı ▼ PUT yönünü açar.${dir ? ` Şimdilik eğilim ${dir > 0 ? "yukarı" : "aşağı"} (15m EMA20 tarafı) — ${dir > 0 ? "CALL" : "PUT"} için 5m VWAP+EMA20 ${dir > 0 ? "üstünde" : "altında"} kapanış + hacim VE formasyon birlikte gerekir.` : " 5m ile 15m çelişiyor — bekle."}`;
    }

    if (spikeNote && !entered && !exited) action += spikeNote;
    if (runShown.length) {
      const rt = runShown.map((x) => `${x.side} ${x.entryClock} girişi ${f2(x.entry)} → stop ${f2(x.stop)} (${sgnR(x.liveR ?? 0)}R)`).join(" · ");
      action += ` Taşınan yarı: ${rt} — her 15m kapanışında stop 15m ${runShown[0].side === "CALL" ? "dibinin altına" : "tepesinin üstüne"} çekilir.`;
      if (!P && !entered && !exited && setup?.status !== "ARMED") {
        headline = `${runShown[0].side === "CALL" ? "▲ CALL" : "▼ PUT"} TAŞINIYOR · stop ${f2(runShown[runShown.length - 1].stop)}`;
        tone = runShown[0].side === "CALL" ? "bull" : "bear";
      }
    }
    const shownPhase: TrackPhase = P && !entered ? (P?.h1Hit ? "MANAGE" : "IN_TRADE") : phaseBase;
    let c15: string | null = null;
    if (is15 && i >= 2) {
      const g = today.slice(i - 2, i + 1);
      const bb: Bar = { time: g[0].time, open: g[0].open, high: Math.max(...g.map((x) => x.high)), low: Math.min(...g.map((x) => x.low)), close: c, volume: g.reduce((a, x) => a + (x.volume || 0), 0) };
      c15 = candleText(bb, vwap, ema15, rvol15, "15m", null) + ` · RSI ${rsi15 != null ? rsi15.toFixed(0) : "—"}`;
    }

    steps.push({
      t: b.time, clock: nyClock(T), min: m, pre: false, is15, phase: shownPhase, stageLabel: PHASE_TEXT[shownPhase],
      price: c, open: b.open, high: b.high, low: b.low, vwap: vwap != null ? r2(vwap) : null, poc, ema5: ema5 != null ? r2(ema5) : null, ema15: ema15 != null ? r2(ema15) : null,
      rvol5: rvol5 != null ? r2(rvol5) : null, rvol15: rvol15 != null ? r2(rvol15) : null, atr5: atr5 != null ? r2(atr5) : null,
      devAtr: atr5 && vwap != null ? r2((c - vwap) / atr5) : null, crosses, body: Math.round(cd.body), closePos: Math.round(cd.closePos),
      score, breakdown, threshold: 4.5, dir, strength, trend, mom,
      htf: { m15: side15, m30: m30.d, h1: h1.d, h4: h4.d }, side15, side5, pattern, rsi15: rsi15 != null ? r2(rsi15) : null,
      headline, action, tone, checklist, veto: null, warns, setup: hid(pos) && setup?.status === "OPEN" ? null : setup,
      pos: P && !exited ? { tag: P.tag, side: P.side, entry: P.entry, stop: P.stop, h1: P.h1, h2: P.h2, liveR: P.liveR ?? 0, h1Hit: P.h1Hit, contracts: P.contracts, h1RMult: P.h1RMult } : null,
      runners: runShown.map((x) => ({ side: x.side, entryClock: x.entryClock, entry: x.entry, stop: x.stop, liveR: x.liveR ?? 0, contracts: x.contracts })),
      fc, out: null, earlyWarn: spikeNote.trim() || null, brk: brkActive(0), ema8: ema8 != null ? r2(ema8) : null, earlyX, dteNow, c5: candleText(b, vwap, ema5, rvol5, "5m", pattern), c15, events: ev,
    });
    if (today15) prevSide15 = side15;
  }

  // ── tahmin sonuçları ──
  const rthSteps = steps.filter((s) => !s.pre);
  rthSteps.forEach((s, k) => {
    const fut = today.slice(k + 1, k + 1 + C.predBars);
    if (!fut.length) return;
    const done = fut.length >= C.predBars;
    const move = r2(fut[fut.length - 1].close - s.price);
    let tHit = false, iHit = false;
    if (s.fc.dir && s.fc.target != null && s.fc.invalid != null) {
      for (const x of fut) {
        if (s.fc.dir > 0 ? x.close <= s.fc.invalid : x.close >= s.fc.invalid) { iHit = true; break; }
        if (s.fc.dir > 0 ? x.high >= s.fc.target : x.low <= s.fc.target) { tHit = true; break; }
      }
    }
    s.out = { move, hit: s.fc.dir ? Math.sign(move) === s.fc.dir && Math.abs(move) >= 0.05 * C.pxScale : null, targetHit: tHit, invalidHit: iHit, done };
  });
  const scored = rthSteps.filter((s) => s.fc.dir && s.out?.done && s.min <= C.trackEnd);
  const pred = { n: scored.length, hit: scored.filter((s) => s.out?.hit).length, tHit: scored.filter((s) => s.out?.targetHit).length };

  const current = steps.length ? steps[steps.length - 1] : null;
  const lastMin = current ? current.min : null;
  const nextCheck = lastMin == null ? hm(OPEN_MIN + 5) : lastMin < closeMin ? hm(lastMin + 5) : null;
  const lastSide = [...rthSteps].reverse().find((s) => s.side15)?.side15 ?? 0;
  return {
    date, prevClose, atrDaily: atrDaily != null ? r2(atrDaily) : null, k0, gap: { pts: gapPts, type: gapType }, eventDay,
    or5, or15, dayClass, dirEstablished: lastSide, confirm10: null, steps, current, trades: inp.hidden?.size ? trades.filter((t) => !hid(t)) : trades, alerts,
    realizedR: r2(inp.hidden?.size ? trades.filter((t) => !hid(t)).reduce((a, x) => a + (x.resultR ?? 0), 0) : realized()), pred, nextCheck, armed: armedNext, zeroDteOpen: zeroOpenLast, trendDay: trendDir, noonStop: noonStopLast, dayRoom: roomLast,
  };
}

/** Canlı ön uyarı (HAZIRLAN): kapanışa ≤ 60 sn kala oluşan mum, hazır kurulumun tetik fiyatını geçmişse */
/** Referans sembolün (QQQ için SPY) kapanmış 15m yönü, 5m mum zamanına göre — kendi TRACK_CFG kurallarıyla (yalnız 5m veriden) */
export function refSide15Of(m5: Bar[], date: string, nowSec: number): Map<number, D> {
  const r = trackerRead({ date, m5, nowSec });
  return new Map(r.steps.filter((s) => !s.pre).map((s) => [s.t, s.side15]));
}

/**
 * Erken uyarı (ön okuma): kapanışa ≤ alertPrewarnSec kala OLUŞAN 5m mum şu anki haliyle kapanmış sayılıp motor yeniden okunur —
 * bu mumda giriş çıkıyorsa "böyle kapanırsa TETİK" HAZIRLAN uyarısı verilir. trackPrewarn yalnız fiyat şartı eksik hazırlıkları
 * kapsar; hacim/formasyon/kapanış konumu ancak kapanışta belli olduğundan girişlerin çoğu ön uyarısız geliyordu (SPY 5 günde 4/17).
 * Anahtar trackPrewarn ile aynı biçimde — aynı mum için iki kez çalmaz.
 */
export function trackPrewarnLive(inp: TrackInput, forming: Bar | null, nowSec: number, onTrade?: (t: TrackTrade) => void): TrackAlert | null {
  const C = inp.cfg ?? TRACK_CFG;
  if (!forming) return null;
  const left = forming.time + 300 - nowSec;
  if (left > C.alertPrewarnSec || left < 0) return null;
  // oluşan mumun hacmi geçen süreye göre yıllandırılır (3. dakikada %60 → /0,6) — yoksa RVOL zemini hep tutmazdı
  const frac = Math.min(1, Math.max(0.2, (300 - left) / 300));
  const m5 = inp.m5.filter((b) => b.time < forming.time).concat({ ...forming, volume: (forming.volume || 0) / frac });
  const r = trackerRead({ ...inp, m5, nowSec: forming.time + 300 });
  const t = r.trades.find((x) => x.entryTime === forming.time);
  if (!t) return null;
  onTrade?.(t);
  const clock = nyClock(forming.time + 300);
  return {
    t: forming.time, clock, level: "HAZIRLAN", tag: t.tag, side: t.side,
    text: `HAZIRLAN · ${clock} · ${t.side} · 5m şu anki haliyle kapanırsa TETİK — giriş ≈${t.entry.toFixed(2)} · stop ${t.stop0.toFixed(2)} · ${left} sn kaldı`,
    key: `${r.date}|HAZIRLAN|${t.tag}|${t.side}|${forming.time}`,
  };
}

export function trackPrewarn(r: TrackRead | null, forming: Bar | null, nowSec: number, cfg: TrackCfg = TRACK_CFG): TrackAlert | null {
  if (!r?.armed || !forming) return null;
  const left = forming.time + 300 - nowSec;
  if (left > cfg.alertPrewarnSec || left < 0) return null;
  const d = r.armed.side === "CALL" ? 1 : -1;
  if (d * (forming.close - r.armed.trigger) <= 0) return null;
  const clock = nyClock(forming.time + 300);
  return {
    t: forming.time, clock, level: "HAZIRLAN", tag: r.armed.tag, side: r.armed.side,
    text: `HAZIRLAN · ${clock} · ${r.armed.side} · 5m ${r.armed.trigger.toFixed(2)} ${d > 0 ? "üstünde" : "altında"} kapanırsa tetik · stop ${r.armed.stop != null ? r.armed.stop.toFixed(2) : "—"} · ${left} sn kaldı`,
    key: `${r.date}|HAZIRLAN|${r.armed.tag}|${r.armed.side}|${forming.time}`,
  };
}

// ── Özet istatistikler ──

export interface TagStat { tag: SetupTag; n: number; win: number; avgR: number; medR: number; pf: number | null; avgMfe: number; avgMae: number; maxConsecLoss: number; totalR: number; status: "LIVE_OK" | "OBSERVE" }

export function summarizeTrades(trades: TrackTrade[]): TagStat[] {
  const by = new Map<SetupTag, TrackTrade[]>();
  for (const t of trades) if (t.resultR != null) (by.get(t.tag) ?? by.set(t.tag, []).get(t.tag)!).push(t);
  const out: TagStat[] = [];
  for (const [tag, xs] of by) {
    const rs = xs.map((x) => x.resultR as number);
    const sorted = [...rs].sort((a, b) => a - b);
    const gains = rs.filter((x) => x > 0).reduce((a, x) => a + x, 0);
    const losses = -rs.filter((x) => x < 0).reduce((a, x) => a + x, 0);
    let streak = 0, maxStreak = 0;
    for (const r of rs) { if (r < 0) { streak++; maxStreak = Math.max(maxStreak, streak); } else streak = 0; }
    const avgR = rs.reduce((a, x) => a + x, 0) / rs.length;
    out.push({
      tag, n: rs.length, win: Math.round((100 * rs.filter((x) => x > 0).length) / rs.length), avgR: r2(avgR), medR: r2(sorted[Math.floor(sorted.length / 2)]),
      pf: losses > 0 ? r2(gains / losses) : null, avgMfe: r2(xs.reduce((a, x) => a + x.mfeR, 0) / xs.length), avgMae: r2(xs.reduce((a, x) => a + x.maeR, 0) / xs.length),
      maxConsecLoss: maxStreak, totalR: r2(rs.reduce((a, x) => a + x, 0)), status: rs.length >= 100 && avgR >= 0.2 ? "LIVE_OK" : "OBSERVE",
    });
  }
  return out.sort((a, b) => a.tag.localeCompare(b.tag));
}
