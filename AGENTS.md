# AGENTS.md: agentry

> Bu repoda çalışan agent'lar (Claude Code, Codex vb.) için talimatlar.
> Proje adı: "agentry" (1 Aralık 2026; eski adı agent-term).

## Proje nedir
Birden fazla AI agent'ı (ve normal shell'leri) tek yerde, düzenli ve anlaşılır biçimde
çalıştırmak için geliştirilen bir **masaüstü (GUI) terminal uygulaması**. Hangi agent'ın ne durumda
olduğunu (çalışıyor / onay bekliyor / bitti) bir bakışta göstermesi amaçlanıyor.

## Çalışma kuralları
- Kararlar `notes.md` içinde tutulur. Bir karar verilmeden ona dayanan kod yazma.
  Belirsiz bir şey varsa önce `notes.md` dosyasındaki "Açık sorular" bölümüne ekle.
- Yeni bir karar verildiğinde `notes.md` dosyasındaki "Kararlar" bölümüne tarih ve gerekçeyle yaz.
- İletişim dili Türkçe. Kod, identifier ve commit mesajları İngilizce.

## Stack
- Tauri 2. Backend Rust (`src-tauri/`): `pty.rs` PTY oturumları (`portable-pty`) ve ajan komutları, `store.rs` grup/ayar ve oturum (`session.json`) kaydı, `hooks.rs` durum hook'ları (Unix socket + `agentry hook <olay>` alt komutu), `memory.rs` ortak hafıza, `notify.rs` masaüstü bildirimi, `usage.rs` kullanım limitleri, `paths.rs` klasörler.
- Frontend (`src/`): Vite + TypeScript, framework yok; terminal `@xterm/xterm` + `@xterm/addon-fit`.
- PTY çıktısı frontend'e Tauri `Channel` üzerinden base64 olarak akar.

Kod bütünüyle agent'lar tarafından yazılır; Kerem kod yazmaz. Açıklamalar ve kararlar kod okumadan anlaşılacak şekilde yazılmalı.

## Şu anki hedef: v1 (0.2.0)
0.2, 2 Aralık 2026'da 0.1'in yerine kuruldu: `~/.local/bin/agentry` (`npx tauri build --no-bundle` çıktısı), masaüstü girdisi `agentry.desktop`. Ayar klasörü `~/.config/agentry-0.2`, kimlik `app.agentry.v02`. `~/.config/agentry` (0.1'in grupları, ilk açılışta yalnız okunur) silinmez. Kurulu sürüm Kerem istemeden yenilenmez. Uygulama durumu ve sınırlar: `notes.md` → "v1 uygulama notları".
Plan ve sıra `notes.md` → "v1 planı" bölümünde. Sırayla ilerle; bir maddeyi bitirince `notes.md` "Durum" bölümüne tarihle yaz.
- v1: Gemini → tek koyu tema → split (≤4) → durum işareti + bildirim → ortak hafıza (tek hafıza; sekme hafızalı/hafızasız açılır) → usage menüsü. Uzak sunucu ilk döngüde yok.
- Kullanıcının global ajan ayarlarını (`~/.claude`, `~/.codex`, `~/.gemini`, proje `CLAUDE.md`/`AGENTS.md`) Agentry değiştirmez; hook/hafıza başlatma anında o oturuma verilir.
- Kimlik bilgisi (OAuth token vb.) yalnız Rust tarafında, yalnız bellekte; frontend'e, loga, diske yazılmaz.
- "Denenmedi" diye işaretli planlarda önce küçük bir denemeyle doğrula, sonucu `notes.md`'ye yaz, sonra kodu kur.

## Build / Run / Test
- Rust `~/.cargo/bin` altında (rustup); PATH'te değilse `PATH=$HOME/.cargo/bin:$PATH`.
- Geliştirme: `npm install`, sonra `npx tauri dev`
- Tip kontrolü: `npx tsc`; Rust: `cd src-tauri && cargo check`
- Paket: `npx tauri build` (deb/rpm)
