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
| 2026-11-22 | Gruplar (ad + dizin) diske kaydedilir; çalışan sekmeler geri yüklenmez | Session restore MVP dışı |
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
- 2026-12-02: v1 kapsamı ve planı yazıldı (aşağıda "v1 planı"). Sıradaki iş: madde 1, Gemini.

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
