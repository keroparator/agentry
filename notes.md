# notes.md: Tasarım tartışmaları ve kararlar

## Hedef
Birden fazla agent ile çalışırken her birinin durumunu net gören, sekmeli bir masaüstü (GUI) uygulaması.

## Kararlar
| Tarih | Karar | Gerekçe |
|---|---|---|
| 2026-11-22 | ~~İlk sürüm TUI~~ → **İPTAL**, yerine GUI | Kerem fikrini değiştirdi |
| 2026-11-22 | ~~Stack: Rust + ratatui~~ → **İPTAL** (TUI ile birlikte düştü) | GUI'ye geçildi |
| 2026-11-22 | Uygulama **GUI** (masaüstü penceresi) | Kerem'in tercihi |
| 2026-11-22 | MVP kapsamı aşağıdaki 3 maddeyle sınırlı | Kerem'in tanımı; durum göstergesi, worktree vb. sonraya |
| 2026-11-22 | Her grup bir proje dizinine (cwd) bağlı; gruba açılan sekme o dizinde başlar | Agent'lar doğru projede açılsın |
| 2026-11-22 | Gruplar tek seviye (iç içe yok) | MVP'yi basit tutmak için |
| 2026-11-22 | Gruba ait olmayan serbest sekmeler olabilir | Ayak işleri için |
| 2026-11-22 | ~~Gruplar (ad + dizin) diske kaydedilir; çalışan sekmeler geri yüklenmez~~ → 2026-12-09'da değişti (aşağıda) | Session restore MVP dışıydı |
| 2026-11-22 | Kodu tamamen agent'lar yazar; Kerem kod yazmaz | Kerem'in beyanı |
| 2026-11-22 | Stack: **Tauri 2 + xterm.js** (Rust backend `portable-pty`, frontend Vite + TS, framework yok) | Kerem onayladı; hafif, terminal emülasyonu hazır |
| 2026-11-22 | Mimari: tek process; PTY katmanı (`pty.rs`) UI'dan ayrık | İleride arka planda yaşayan oturumlara geçiş kolay kalsın |
| 2026-11-22 | Gruplar `~/.config/agentry/groups.json` (JSON) içinde | TOML yerine JSON: frontend ile aynı format, ekstra bağımlılık yok |
| 2026-11-22 | Kısayollar: `Ctrl+Shift+T` yeni sekme, `Ctrl+Shift+W` kapat, `Ctrl+Tab` geçiş, `Ctrl+Shift+G` yeni grup, `Ctrl+Shift+C/V` kopyala/yapıştır | Hepsi Shift'li, agent'ların Ctrl kısayollarıyla çakışmasın |
| 2026-11-22 | Yeni sekme: `+` butonu / sağ tık → claude/codex/shell menüsü. Taşıma: sürükle-bırak + sağ tık | GUI avantajı |
| 2026-11-22 | Agent sekmesi `$SHELL -l -i -c "<agent>; exec $SHELL -l"` ile açılır; agent kapanınca sekme shell'e düşer, shell kapanınca sekme kapanır | Kullanıcının PATH'i yüklensin, agent çıktısı kaybolmasın |
| 2026-12-01 | Proje adı **agentry** (eski: agent-term); klasör, crate, identifier `app.agentry.desktop`, config `~/.config/agentry/` buna göre | Kerem global, içinde "agent" geçen bir isim istedi |
| 2026-12-02 | İlk sürüm (v1) kapsamı aşağıdaki "v1 planı" bölümündeki 7 maddedir | Kerem'in listesi |
| 2026-12-02 | v1'de tek koyu tema; birden çok tema sonraya | Kerem: önce sade |
| 2026-12-02 | Ortak hafıza Jarvis'e bağlanmaz; tek katmanlı tek ortak hafıza (global/proje ayrımı yok). Ajan hafızalı ya da hafızasız başlatılır | Kerem: Jarvis'i şimdilik karıştırma, iki katmana gerek yok |
| 2026-12-02 | Uzak sunucu v1'de ama ilk döngüde yapılmaz; ayrıca detaylı konuşulacak | Kerem |
| 2026-12-02 | Durum/bildirim/hafıza için kullanıcının global ajan ayarları değiştirilmez; her şey başlatma anında o oturuma verilir | Kullanıcının kendi config'ini bozmamak |
| 2026-12-02 | Sürümlere ad verilmez, yalnız numara kullanılır: **0.2.0**. 0.1.0 etiketi MVP'de (e665c2c). Önceden verilen ad kaldırıldı | Kerem: ad istemiyorum, sadece sürüm numarası |
| 2026-12-02 | 0.2 kurulu 0.1'in yanında ayrı çalışır: ayar klasörü `~/.config/agentry-0.2`, kimlik `app.agentry.v02`. İlk açılışta 0.1'in `groups.json` dosyası yalnız okunur. `~/.local/bin/agentry` ve masaüstü girdisi değişmez | Kerem: bilgisayardaki agentry'yi değiştirme |
| 2026-12-02 | Gemini sekmesi `agy` (Antigravity CLI 1.5.13) çalıştırır, `gemini` değil | `gemini` 0.67 kişisel hesapta giriş yapmıyor: "IneligibleTierError: This client is no longer supported... migrate to Antigravity" |
| 2026-12-02 | Sistem başlık çubuğu yok, üst çubukla bütünleşik | Kerem: GNOME barı kötü duruyor |
| 2026-12-09 | Açık sekmeler, düzen ve kapatılan sohbetler kaydedilir; yeniden açılınca her ajan **kendi sohbetine kimlikle devam eder** (işlem anlık görüntüsü/CRIU değil). Shell'ler son klasörde, eski ekranıyla açılır | Kerem: bilgisayarı kapatıp açınca kaldığım yerden devam edeyim. CRIU root ister, açık API bağlantıları yeniden başlatmada zaten ölür; sohbet geçmişi ajanların diskinde |
| 2026-12-02 | 0.1 kaldırıldı, yerine 0.2 kuruldu; yukarıdaki "0.2 kurulu 0.1'in yanında ayrı çalışır" kararının kurulum kısmı geçersiz. Ayar klasörü ve kimlik aynı kalır; 0.1'e dönüş için `v0.1.0` etiketi var | Kerem istedi |

## MVP kapsamı (kesin)
1. **Agent başlatma:** Uygulamanın içinden Claude Code (`claude`) veya Codex (`codex`) başlatılabilir; düz shell de açılabilir.
2. **Sol tarafta dikey sekme barı:** Her terminal sekmesi solda bir satır olarak görünür. Sağda seçili sekmenin terminali açık durur.
3. **Gruplama (klasör mantığı):** Sekmeler gruplara konabilir. Gruplar klasör gibi açılıp kapanabilir (collapse/expand).

```
┌──────────────────┬──────────────────────────────────┐
│ ▼ evonest        │                                  │
│   ● claude       │                                  │
│   ● codex        │   (seçili sekmenin terminali)    │
│   ● shell        │                                  │
│ ▶ terra-gym (2)  │                                  │
│ ● scratch shell  │                                  │
└──────────────────┴──────────────────────────────────┘
```

## Durum
- 2026-11-22: İlk MVP yazıldı (sekme barı, gruplar, claude/codex/shell, sürükle-bırak, kısayollar). Kerem günlük kullanıyor.
- 2026-12-02: v1 kapsamı ve planı yazıldı (aşağıda "v1 planı").
- 2026-12-02: 0.2 ilk döngüsü yazıldı: madde 1–6 kodda (Gemini/agy, tek koyu tema, split, durum + bildirim, ortak hafıza, kullanım menüsü). Ayrıntı ve deneme sonuçları: "v1 uygulama notları". Kerem'in gerçek kullanımla denemesi bekleniyor. Uzak sunucu (madde 7) yok.
- 2026-12-02: Kapsamlı UI yenilemesi yapıldı (plan aşağıda, "UI yenileme planı"). Headless tarayıcıda 1440×900 ve 900×700 boyutlarında, taklit edilmiş Tauri API ile denendi. Gerçek pencerede Kerem'in denemesi bekleniyor. WebGL renderer WebKitGTK'da ilk kez kullanılıyor; görüntü bozulursa önce `WEBKIT_DISABLE_DMABUF_RENDERER=1` denenecek.
- 2026-12-02: Sistem (GNOME) başlık çubuğu kaldırıldı (`decorations: false`); üst çubuk başlık çubuğu oldu: boşluktan sürükleme, çift tıkla büyütme, küçült/kapat düğmeleri, en küçük pencere 760×400. Headless GNOME oturumunda sürükleme, boyutlandırma, çift tık, küçültme ve kapatma denendi. Köşeler düz, sistem gölgesi yok.
- 2026-12-02: 0.2 (commit b2b51f1) release derlenip `~/.local/bin/agentry` olarak kuruldu; 0.1 kapatıldı ve kaldırıldı. Süreç açılıyor, pencerenin `app_id` değeri `agentry` (masaüstü girdisiyle eşleşiyor). Masaüstü girdisi ve ikonlar aynı kaldı; kullanıcı verisine dokunulmadı.
- 2026-12-09: Oturum geri yükleme yazıldı (ayrıntı: "Oturum geri yükleme"). Headless mutter'da gerçek binary ile denendi: Claude `--resume`, agy `--conversation` ile açıldı, shell eski ekranıyla son klasöründe açıldı, ekranda olmayan sekme uyudu; uygulama öldürülünce session.json'daki sekmeler korundu. Kapatılan sohbet listesi ve Codex kimliği gerçek kullanımda denenmedi. Aynı gün GitHub'a gönderildi ve `~/.local/bin/agentry` olarak kuruldu (çalışan uygulama bozulmasın diye yeni dosya yazılıp adı değiştirildi; yeni sürüm bir sonraki açılışta devreye girer).

## Oturum geri yükleme (9 Aralık 2026)
- Kayıt: `~/.config/agentry-0.2/session.json` (sekmeler, düzen, pane'ler, bölme oranı, son 30 kapatılan ajan sohbeti). Her değişiklikte ~0,8 sn gecikmeyle yazılır.
- Sohbet kimliği: Claude'a yeni sekmede `--session-id <uuid>` verilir; hook payload'undaki `session_id` izlenir (/clear sonrası değişir). Codex'te notify payload'undaki `thread-id`, yedek olarak `/proc` üzerinden açık `~/.codex/thread-writer-locks/<id>.lock`. Antigravity'de `/proc/<pid>/fd` içinde açık `~/.gemini/antigravity-cli/conversations/<id>.db` (ilk mesajdan sonra oluşur; 9 Aralık'ta doğrulandı).
- Devam: Claude `--resume <id>` (oturum dosyası `~/.claude/projects/*/<id>.jsonl` yoksa aynı id ile yeni başlar), Codex `codex resume <id>`, agy `--conversation <id>` (hafızalıysa ilk hafıza mesajı tekrar gönderilmez).
- Shell: 5 sn'de bir, çıktı değiştiyse ekran (`@xterm/addon-serialize`, son 1000 satır) ve `/proc/<pid>/cwd` kaydedilir.
- Açılışta yalnız ekranda (pane'de) olan sekmeler başlar; diğerleri ilk gösterildiklerinde başlar ("Açınca kaldığı yerden devam eder").
- Kapanış koruması: işlem kendiliğinden bitince kapanan sekme (bilgisayar kapanırken olan bu) 4 sn içinde kayda işlenmez; böylece kapanışta sekmeler kaybolmaz.
- Kapatılan sohbetler komut paletinde (Ctrl+Shift+P) "Kapatılan sohbeti aç: …" olarak çıkar.
- Sınır: kapanış anında yarıda kalan ajan turu kaybolur; ajan sohbetin kayıtlı kısmından devam eder.

## Açık sorular
### Diğer
- [x] **Proje adı**: agentry (1 Aralık 2026)

## GUI stack karşılaştırması (2026-11-22)
GUI'de VT emülasyonu sorunu büyük ölçüde kalkıyor: **xterm.js** (VS Code'un terminali) Claude Code ve Codex'i sorunsuz gösteriyor.

| | Tauri + xterm.js | Electron + xterm.js | Native Rust (egui/gpui + alacritty_terminal) |
|---|---|---|---|
| Backend | Rust, `portable-pty` | Node.js, `node-pty` | Rust |
| Arayüz | Web (HTML/CSS/TS) | Web (HTML/CSS/TS) | Rust kodu |
| Terminal emülasyonu | xterm.js (olgun) | xterm.js (olgun) | alacritty_terminal + render'ı elle yazmak |
| Uygulama boyutu / RAM | Küçük (sistem WebView'i: Linux'ta WebKitGTK) | Büyük (Chromium gömülü, ~150MB+) | En küçük, en hızlı |
| Riskler | WebKitGTK bazı sürümlerde render/IME tuhaflıkları | Ağırlık | Çok emek, görsel cila zor |
| Referans | — | VS Code, Hyper, Tabby | Zed (gpui), WezTerm |

Seçilen: **Tauri + xterm.js**. Hafif, terminal kısmı hazır, arayüzü web ile güzel yapmak kolay. WebKitGTK sorun çıkarırsa aynı frontend Electron'a taşınabilir.

## (Eski) TUI stack karşılaştırması (2026-11-22)
Projedeki asıl zorluk TUI çizmek değil, **TUI'nin içine terminal gömmek**. Üç katman var:
1. **PTY:** `claude`/`codex`/shell'i sahte bir terminalde çalıştırmak.
2. **VT emülasyonu:** Programın gönderdiği escape kodlarını parse edip sekmenin ekranını (hücre ızgarası, renk, imleç, scrollback) tutmak. **En kritik katman bu.**
3. **Render + input:** Bu ekranı sağ panele çizmek, basılan tuşları tekrar byte'a çevirip PTY'ye yollamak.

| | Rust + ratatui | Go + Bubble Tea |
|---|---|---|
| TUI çizimi | ratatui (immediate mode, widget'lar), crossterm | Bubble Tea (Elm mimarisi), Lip Gloss, Bubbles |
| PTY | `portable-pty` (WezTerm'den, olgun) | `creack/pty` (olgun) |
| VT emülasyonu | `vt100`, `alacritty_terminal`; `tui-term` ile hazır ratatui widget'ı var | `vt10x` (eski, eksik), Charm'ın `x/vt` paketi (yeni, deneysel) |
| Referans proje | Zellij (Rust multiplexer), Codex CLI (ratatui ile yazılmış) | Gömülü terminal yapan olgun Go projesi az |
| Öğrenme | Zor (ownership, borrow checker, async) | Kolay, hızlı ilerlenir |
| Derleme | Yavaş | Çok hızlı |
| Performans | Çok iyi | Yeterli; ama View() her karede string üretir, çok sekmede yorulabilir |

**Ortak noktalar:** Tek binary, Linux'ta sorunsuz, sidebar/liste/klavye işleri ikisinde de kolay, PTY tarafı ikisinde de çözülmüş.

**Sonuç:** Fark VT emülasyonunda. Claude Code ve Codex tam ekran, renkli, scrollback kullanan TUI'ler; eksik bir emülatörde bozuk görünürler. Rust'ta bu katman hazır, Go'da ya deneysel kütüphaneye güvenilecek ya da büyük kısmı elle yazılacak.

## v1 planı (2 Aralık 2026)
Uygulama sırası: 1 → 7. Her madde ayrı commit/PR; bir madde bitip Kerem denemeden sonrakine geçilmesi şart değil ama sıra korunur.

### 1. Gemini CLI
- Yeni sekme menüsüne `gemini` eklenir (claude/codex ile aynı `$SHELL -l -i -c "gemini; exec $SHELL -l"` kalıbı). Kerem'de `gemini` 0.67.0 kurulu (`~/.local/bin/gemini`).
- Bitti ölçütü: menüden Gemini açılıyor, çıkınca sekme shell'e düşüyor.

### 2. Görünüm: tek koyu tema
- Tüm renkler `styles.css` içinde `:root` CSS değişkenlerinde (token) toplanır; xterm.js teması da aynı token'lardan üretilir. Böylece ileride tema eklemek yalnız yeni bir token seti olur.
- Sol bar, sekme satırı, grup başlığı, seçili/hover durumları, boşluklar ve tipografi elden geçirilir. Ajan türüne göre küçük renk/ikon (claude/codex/gemini/shell).
- Kapsam dışı: tema seçici, açık tema.

### 3. Split screen (en fazla 4 terminal)
- Düzenler: tek, iki dikey, iki yatay, 2×2. Her pane'de bir sekme gösterilir; odaktaki pane çerçeveyle belli olur.
- Sol bardan sekmeye tıklamak onu odaktaki pane'e koyar; sürükle-bırakla belirli pane'e bırakılabilir.
- Pane boyutları sürüklenebilir ayraçlarla değişir; her değişimde `fit` + PTY resize.
- Kısayollar Shift'li olmalı (mevcut kural): örn. `Ctrl+Shift+\` böl, `Ctrl+Shift+Ok` pane'ler arası geçiş. Kesin tuşlar uygulamada seçilir, notes'a yazılır.

### 4. Ajan durum işareti + masaüstü bildirimleri
Durumlar: `çalışıyor`, `girdi bekliyor` (soru/onay), `bitti` (tur tamamlandı), `kapandı`. Sol barda her sekmede işaret; arka plandaki sekme `girdi bekliyor` veya `bitti`ye geçince masaüstü bildirimi (Tauri notification plugin). Odaktaki/görünen sekme için bildirim yok; bildirime tıklayınca o sekme açılır.

Mekanizma (araştırma: aşağıda):
- Agentry her PTY'ye `AGENTRY_TAB_ID` ve `AGENTRY_SOCK` (Unix socket yolu) ortam değişkeni verir. Uygulama bu socket'i dinler.
- Hook komutu: aynı binary'nin alt komutu `agentry hook <olay>` (ayrı script yok). Stdin'deki hook JSON'unu ve ortamdaki tab kimliğini socket'e yollar, hemen çıkar, hata verse bile ajanı asla bloklamaz.
- Claude Code: `claude --settings <geçici json>` ile yalnız o oturuma hook eklenir: `UserPromptSubmit`/`PreToolUse` → çalışıyor, `Notification` (izin/girdi) → girdi bekliyor, `Stop` → bitti.
- Codex (0.169): Claude benzeri `hooks.json` sistemi var (Kerem'de `stop`, `user_prompt_submit` vb. kullanılıyor) ve `notify` ayarı var. Oturuma özel ekleme yolu (`-c` override veya `CODEX_HOME` olmadan) uygulamada doğrulanacak; onay isteği için hangi olayın tetiklendiği denenmedi.
- Gemini CLI: Claude uyumlu hook sistemi var (`gemini hooks migrate` Claude hook'larını taşıyor). Oturuma özel verme yolu (proje `.gemini/settings.json` yazmadan) doğrulanacak.
- Yedek yol (hook çalışmazsa, shell sekmeleri için de): PTY çıktısında BEL / OSC 9 / OSC 777 bildirim dizileri yakalanır; çıktı N saniye durunca "boşta" sayılır. Bu yalnız yedek, ana yol hook.

### 5. Ortak hafıza (tek hafıza, aç/kapa)
- Jarvis'teki düzenin sade hâli: tek bir ortak hafıza klasörü. Varsayılan yer `~/.local/share/agentry/memory/`, ayarlardan değiştirilebilir. İçinde giriş dosyası `MEMORY.md` (kısa dizin) ve gerektikçe konu dosyaları (Markdown).
- İki katman (global/proje) yok. Bütün ajanlar aynı hafızayı paylaşır.
- Yeni sekme açarken seçim: **hafızalı** (varsayılan) ya da **hafızasız**. Sekmede küçük bir işaret hangisi olduğunu gösterir.
- Hafızalı başlatmada ajana harness'ın kendi yoluyla kısa talimat verilir: başta `MEMORY.md`'yi oku, ilgili konu dosyasını aç; kalıcı karar/öğrenimi kısa madde olarak hafızaya yaz, dizini güncel tut, sıradan sohbeti yazma. Kullanıcının `CLAUDE.md`/`AGENTS.md`/`GEMINI.md` dosyaları değiştirilmez.
- Claude: `--append-system-prompt`. Codex ve Gemini için oturuma özel talimat yolu uygulamada doğrulanacak (denenmedi).
- Jarvis bağlantısı yok (Kerem kararı).

### 6. Kullanım (usage) menüsü
Bir buton/menü: Claude, Codex, Gemini için kalan limit yüzdesi ve sıfırlanma zamanı. 5 dakikada bir + elle yenileme. Hiçbiri resmi API değil; biri bozulursa yalnız o satır "alınamadı" der, uygulama etkilenmez.
- **Claude:** `GET https://api.anthropic.com/api/oauth/usage`, `Authorization: Bearer <token>`, `anthropic-beta: oauth-2025-04-20`. Token `~/.claude/.credentials.json` (Kerem'de var). Yanıt `five_hour` / `seven_day` → `utilization` (0–100) + `resets_at`. Belgelenmemiş uç nokta.
- **Codex:** Tercih `codex app-server` JSON-RPC `account/rateLimits/read` (CodexBar böyle yapıyor; denenmedi). Yedek: en yeni `~/.codex/sessions/**/rollout-*.jsonl` içindeki son `rate_limits` alanı (Kerem'in dosyalarında doğrulandı: `primary.used_percent`, `window_minutes`, `resets_at`, `plan_type`). Not: son oturumlarda bu alan her dosyada yok, en son içeren dosyaya bakılmalı.
- **Gemini:** Cloud Code `v1internal:retrieveUserQuota` (özel uç nokta, `~/.gemini/oauth_creds.json` ile; `remainingFraction`). En riskli olan; çalışmazsa "desteklenmiyor" gösterilir.
- Güvenlik: token'lar yalnız bellekte, yalnız Rust tarafında kullanılır; frontend'e, loga, diske yazılmaz. Token yenileme (refresh) Agentry yapmaz; süresi dolmuşsa "ajanı bir kez aç" der.

### 7. Uzak sunucu (ilk döngüde yok)
Kerem'in yönü: SSH ile uzak sekme (`ssh host -t "cd dizin; <ajan>"`), erişim için Tailscale benzeri VPN/tünel. Ayrıntı ve hook'ların uzakta çalışması ayrı konuşulacak.

### Araştırma kaynakları (2 Aralık 2026)
- CodexBar (macOS menü çubuğu; Claude/Codex/Gemini limitleri): https://github.com/steipete/CodexBar — `docs/claude.md`, `docs/codex.md`, `docs/providers.md`. Sıra: OAuth API → CLI → web çerezi.
- Claude OAuth usage kullanan Rust örnekleri: `cship` (`src/usage_limits.rs`), `claude-usage`, `burnrate` (docs.rs). Kurumsal planlarda veri dönmüyor (anthropics/claude-code#34348).
- Codex oturum dosyalarından okuyan: https://github.com/svenedik/cli-usage-bar
- Gemini: `gemini-cli-usage` (PyPI), resmi kota komutu yok (google-gemini/gemini-cli#19067 civarı tartışma).

## v1 uygulama notları (2 Aralık 2026)
Geliştirme: `npx tauri dev` ya da `npx tauri build --debug --no-bundle` ve sonra `src-tauri/target/debug/agentry`. Kurulum (2 Aralık 2026'da yapıldı): `npx tauri build --no-bundle`, sonra `src-tauri/target/release/agentry` → `~/.local/bin/agentry`.

**Doğrulananlar:**
- Claude hook'ları: `claude --settings <runtime>/claude-settings-<pid>.json`, gerçek `claude -p` ile denendi. `prompt` ve `stop` olayları `agentry hook` üzerinden socket'e ulaştı. Socket ve ayar dosyası `$XDG_RUNTIME_DIR/agentry-0.2/` altında duruyor.
- Claude kullanımı: `api/oauth/usage` çalışıyor (`five_hour`, `seven_day`).
- Codex kullanımı: `codex app-server` + `account/rateLimits/read` çalışıyor. Kerem'in Codex planı `free`, pencere 30 gün. Rollout dosyalarındaki `rate_limits` alanı eski (son kayıt Eylül 2026), bu yüzden kullanılmıyor.
- Codex'te `-c notify=[...]` ve `-c developer_instructions=...` ayrıştırmada hata vermiyor. Gerçek bir turda tetiklenip tetiklenmediği denenmedi, çünkü `codex exec` varsayılan modeli free planda reddetti.
- Arayüz Playwright ile, taklit edilmiş Tauri API'si üzerinde denendi: 4 pane, üçlü düzen, OSC 9 ile "girdi bekliyor" işareti, kullanım menüsü.

**Olmayanlar ve sınırlar:**
- Gemini CLI'nin sistem ayar yolu (`GEMINI_CLI_SYSTEM_SETTINGS_PATH`) root'a ait bir klasör istiyor, bu yüzden oturuma özel hook verilemiyor. `agy --settings` `hooks` anahtarını kabul etmiyor. agy hook'ları yalnız `~/.gemini/config/hooks.json`, proje `.agents/hooks.json` ya da eklentiden geliyor; ikisi de kullanıcının dosyası. Bu yüzden agy'nin durumu yedek yoldan izleniyor: Enter "çalışıyor", 5 sn çıktı gelmezse "bitti", BEL "girdi bekliyor". Codex için de aynı yedek yol çalışıyor, `notify` ve OSC 9 ise onu düzeltiyor.
- agy'de sistem talimatı seçeneği yok. Hafızalı agy sekmesi `--prompt-interactive` ile kısa bir ilk istem gönderir ("MEMORY.md'yi oku, bir satır özetle, bekle"). Bu bir tur harcar.
- Gemini kullanım satırı "desteklenmiyor" gösteriyor; agy kotasını okumanın yolu bilinmiyor.
- Linux'ta bildirime tıklayınca pencere öne gelir ve sekme açılır (`notify-rust` `wait_for_action`). Bu yalnız taklitli ortamda denendi, gerçek masaüstünde denenmedi.

**Kısayollar (hepsi Shift'li):** `Ctrl+Shift+\` böl (tek → iki → üç → 2×2), `Ctrl+Shift+X` odaktaki pane'i kapat, `Ctrl+Shift+Ok` pane'ler arası geçiş, `Ctrl+Shift+U` kullanım, yeni sekme menüsünde `M` hafıza aç/kapa. Düzen düğmeleri sol barın altında. Sekmeyi pane'e sürüklemek onu oraya koyar.

**Durum renkleri:** yeşil ve yanıp sönen "çalışıyor", sarı "girdi bekliyor", mavi "bitti, bakılmadı", gri "boşta". Bildirim yalnız sekme ekranda değilse ya da pencere odakta değilse gelir.

## UI yenileme planı (2 Aralık 2026)
Kerem kapsamlı bir UI güncellemesi istedi. Üç araştırma yapıldı: çok ajanlı uygulamalar (Claude Code agent view, cmux, Warp, Conductor, Nimbalyst, VS Code Agents, Cursor 3, Zed), modern terminaller (Ghostty, Warp, WezTerm, Zellij, Zed) ve mevcut arayüzün denetimi. Alınan yön aşağıda.

**İlke:** Sol bar bir ajan panosu olur. Kimin beni beklediği tek bakışta görünmeli. Doygun renk yalnız durum işaretinde, dikkat halkasında ve kullanım ölçeğinde kullanılır; geri kalan her şey nötr grafit.

**Durum dili.** Her durumun hem rengi hem şekli var. Yalnız "çalışıyor" hareket eder.
- çalışıyor: mavi #7aa2f7, dönen halka
- girdi bekliyor: amber #e0af68, dolu "!"
- bitti (bakılmadı): yeşil #9ece6a, onay işareti
- boşta: içi boş gri halka
- "Girdi bekliyor" ile "bitti" ayrı tutulur. Sekmeye bakmak "bitti"yi temizler, "bekliyor"u temizlemez.
- Odak rengi yeşil değil, nötr açık çerçeve.
- Marka renkleri durum renkleriyle çakışmaz: Claude turuncu, Codex açık gri, Gemini mor, Shell gri.

**Sol bar:**
- En üstte "Seni bekleyenler" bölümü. Bekleyen ve bitmiş sekmeler grupların dışına çekilir, burada da görünür.
- Grup başlığında durum sayaçları.
- Satırlar iki satırlı: başlık ve rozet; altında durum metni ya da son mesaj ve geçen süre.
- Sabit sütun düzeni.
- `Ctrl+Shift+B` ile ince bir ikon şeridine daralır.

**Üst çubuk:**
- Dikkat sayaçları: tıklayınca sıradaki bekleyene gider (`Ctrl+Shift+A`).
- SVG ikonlu düzen seçici.
- Her zaman görünen küçük kullanım ölçeği (ayrıntı için açılır pencere).
- Yeni sekmelerin hafıza varsayılanı için bir anahtar.
- Komut paleti (`Ctrl+Shift+P`) ve kısayol listesi (`Ctrl+Shift+/`, `?`).

**Pane'ler:**
- Başlık tek pane'de de görünür: durum, rozet, başlık, grup ve klasör, hafıza işareti.
- Başlıktaki eylemler: böl, büyüt (`Ctrl+Shift+Enter`), sekmeyi kapat, pane'i kapat.
- Odakta olmayan pane'ler hafifçe karartılır (Ghostty usulü, %25 katman).
- Bekleyen pane'in çevresinde amber halka.
- Boş pane'de "yeni sekme" düğmeleri.

**Komut paleti:** Bulanık arama yapar. Hem eylemleri hem sekmeleri (sekmeye geçmek için) listeler, kısayollar sağda gösterilir.

**Yeni sekme menüsü:**
- Başlıkta hedef grup ("Yeni sekme → agentry"), satırlarda tür rozetleri.
- Hafıza bu açılış için bir anahtar; varsayılanı üst çubuktan kalıcı olarak ayarlanır. Shell'de hafıza yok.

**Tipografi ve terminal:**
- Inter ve JetBrains Mono uygulamaya gömülü (yerel, ağsız). Arayüz ölçeği 11/12/13 px.
- Terminal Tokyo Night ANSI paletini kullanır, `lineHeight` 1.15.
- WebGL renderer kullanılır; context kaybolursa DOM renderer'a dönülür.
- Fontlar yüklenmeden terminal açılmaz.

**Pencere başlığı:** "2 bekliyor · agentry" gibi sayaç taşır.

**Düzeltilecek hatalar (denetim):**
- Çift tıkla yeniden adlandırma çalışmıyor; sol bar satırları artık yerinde güncellenecek.
- Durum değişince açık yeniden adlandırma kutusu kayboluyor.
- Son sekme kapanınca düzen tek pane'e dönmüyor.
- Pane × düğmesinin anlamı belirsiz.
- Gruba taşımak yalnız etiketi değiştiriyor, klasörü değil; menü bunu açıkça söyleyecek.
- Küçük metinlerde kontrast düşük.

**Kapsam dışı (sonra):** kendi pencere başlığı (GNOME'da yerel başlık kalır), kanban görünümü, sekme kalıcılığı, git dalı ve port bilgisi.

## MVP sonrası (park edildi)
- Agent başına otomatik git worktree
- Layout kaydetme/yükleme, broadcast, birden çok tema
- Server/client mimari (detach/attach)

## Tartışma notları
### 2026-11-22
- Fikir: Kendi terminalini geliştirmek; amaç çoklu agent ile daha düzenli çalışmak.
- Alternatif olarak WezTerm ve zellij üzerine eklenti yazmak konuşuldu; kendi aracını yazma yönünde ilerleniyor.
- TUI ile başlanmasına karar verildi.
- Kerem MVP'yi daralttı: claude/codex başlatma + solda dikey sekme barı + klasör gibi gruplama.
  Durum göstergesi ve worktree gibi fikirler MVP sonrasına park edildi.
- Grup kararları verildi: cwd'ye bağlı, tek seviye, serbest sekme var, gruplar kaydedilir.
- Stack kararı ertelendi; Kerem detaylı karşılaştırma istedi (yukarıda).
- Kerem kod yazmayacağını, kodu agent'ın yazacağını söyledi. Bu yüzden Rust + ratatui seçildi; mimari önerisi de varsayılan olarak alındı.
- Kerem TUI'den vazgeçip GUI'ye geçti. TUI kararı ve Rust+ratatui stack kararı iptal; MVP kapsamı ve grup kararları geçerli.
- GUI stack olarak Tauri + xterm.js onaylandı, ilk MVP yazıldı.
