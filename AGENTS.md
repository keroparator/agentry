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
- Tauri 2. Backend Rust (`src-tauri/`): `pty.rs` PTY oturumları (`portable-pty`), `store.rs` grup kaydı.
- Frontend (`src/`): Vite + TypeScript, framework yok; terminal `@xterm/xterm` + `@xterm/addon-fit`.
- PTY çıktısı frontend'e Tauri `Channel` üzerinden base64 olarak akar.

Kod bütünüyle agent'lar tarafından yazılır; Kerem kod yazmaz. Açıklamalar ve kararlar kod okumadan anlaşılacak şekilde yazılmalı.

## Build / Run / Test
- Rust `~/.cargo/bin` altında (rustup); PATH'te değilse `PATH=$HOME/.cargo/bin:$PATH`.
- Geliştirme: `npm install`, sonra `npx tauri dev`
- Tip kontrolü: `npx tsc`; Rust: `cd src-tauri && cargo check`
- Paket: `npx tauri build` (deb/rpm)
