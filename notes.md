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
- 2026-11-22: İlk MVP yazıldı (sekme barı, gruplar, claude/codex/shell, sürükle-bırak, kısayollar). Derleniyor ve açılıyor; Kerem'in elle denemesi bekleniyor.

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

## MVP sonrası (park edildi)
- Agent durum göstergesi (🟢 çalışıyor / 🟡 onay bekliyor / ✅ bitti), Claude Code hook'ları ile
- Agent başına otomatik git worktree
- Split pane'ler
- Layout kaydetme/yükleme, broadcast, masaüstü bildirimleri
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
