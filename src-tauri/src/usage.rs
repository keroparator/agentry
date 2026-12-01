//! Remaining-usage readout for the usage menu.
//!
//! None of these are official APIs; each provider fails on its own and only its
//! row says "alınamadı". Tokens are read from the agent's own credential file,
//! used for one request and dropped. They never leave this module (no UI, logs
//! or disk).

use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;

use serde::Serialize;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub label: String,
    pub used_percent: f64,
    /// Unix seconds.
    pub resets_at: Option<i64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Provider {
    pub id: String,
    pub name: String,
    pub plan: Option<String>,
    pub windows: Vec<Window>,
    pub error: Option<String>,
}

fn provider(id: &str, name: &str) -> Provider {
    Provider { id: id.into(), name: name.into(), plan: None, windows: vec![], error: None }
}

#[tauri::command(async)]
pub fn usage_read() -> Vec<Provider> {
    let claude = std::thread::spawn(claude);
    let codex = std::thread::spawn(codex);
    let mut gemini = provider("gemini", "Gemini (agy)");
    gemini.error = Some("desteklenmiyor".into());
    vec![
        claude.join().unwrap_or_else(|_| failed("claude", "Claude", "hata")),
        codex.join().unwrap_or_else(|_| failed("codex", "Codex", "hata")),
        gemini,
    ]
}

fn failed(id: &str, name: &str, why: &str) -> Provider {
    let mut p = provider(id, name);
    p.error = Some(why.into());
    p
}

// ---------- Claude: GET api.anthropic.com/api/oauth/usage ----------

fn parse_rfc3339_secs(s: &str) -> Option<i64> {
    // "2026-12-02T03:00:00.090525+00:00" → unix seconds (UTC offsets only need +00:00 here,
    // but handle any ±hh:mm).
    let (date, rest) = s.split_once('T')?;
    let mut d = date.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, day) = (d.next()??, d.next()??, d.next()??);
    let time = &rest[..8.min(rest.len())];
    let mut t = time.split(':').map(|x| x.parse::<i64>().ok());
    let (hh, mm, ss) = (t.next()??, t.next()??, t.next()??);
    let offset = rest
        .rfind(['+', '-'])
        .filter(|&i| i >= 8)
        .and_then(|i| {
            let sign = if &rest[i..i + 1] == "-" { -1 } else { 1 };
            let (oh, om) = rest[i + 1..].split_once(':')?;
            Some(sign * (oh.parse::<i64>().ok()? * 3600 + om.parse::<i64>().ok()? * 60))
        })
        .unwrap_or(0);
    // Days from civil (Howard Hinnant).
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(days * 86400 + hh * 3600 + mm * 60 + ss - offset)
}

fn claude() -> Provider {
    let mut p = provider("claude", "Claude");
    let token = (|| {
        let path = dirs::home_dir()?.join(".claude/.credentials.json");
        let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
        let o = v.get("claudeAiOauth")?;
        Some((
            o.get("accessToken")?.as_str()?.to_string(),
            o.get("subscriptionType").and_then(|s| s.as_str()).map(str::to_string),
        ))
    })();
    let Some((token, plan)) = token else {
        p.error = Some("giriş bilgisi yok".into());
        return p;
    };
    p.plan = plan;
    let resp = ureq::get("https://api.anthropic.com/api/oauth/usage")
        .set("Authorization", &format!("Bearer {token}"))
        .set("anthropic-beta", "oauth-2025-04-20")
        .set("User-Agent", "agentry")
        .timeout(Duration::from_secs(10))
        .call();
    drop(token);
    let v: serde_json::Value = match resp {
        Ok(r) => match r.into_json() {
            Ok(v) => v,
            Err(_) => {
                p.error = Some("yanıt okunamadı".into());
                return p;
            }
        },
        Err(ureq::Error::Status(401, _)) => {
            p.error = Some("oturum süresi dolmuş; Claude'u bir kez aç".into());
            return p;
        }
        Err(_) => {
            p.error = Some("alınamadı".into());
            return p;
        }
    };
    for (key, label) in [("five_hour", "5 saat"), ("seven_day", "7 gün")] {
        if let Some(w) = v.get(key).filter(|w| !w.is_null()) {
            if let Some(u) = w.get("utilization").and_then(|u| u.as_f64()) {
                p.windows.push(Window {
                    label: label.into(),
                    used_percent: u,
                    resets_at: w.get("resets_at").and_then(|r| r.as_str()).and_then(parse_rfc3339_secs),
                });
            }
        }
    }
    if p.windows.is_empty() {
        p.error = Some("veri yok".into());
    }
    p
}

// ---------- Codex: `codex app-server` JSON-RPC account/rateLimits/read ----------

fn window_label(mins: i64) -> String {
    match mins {
        m if m >= 1440 => format!("{} gün", m / 1440),
        m if m >= 60 => format!("{} saat", m / 60),
        m => format!("{m} dk"),
    }
}

fn codex() -> Provider {
    let mut p = provider("codex", "Codex");
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
    let child = Command::new(shell)
        .args(["-l", "-c", "exec codex app-server"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else {
        p.error = Some("codex bulunamadı".into());
        return p;
    };
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let _ = writeln!(
        stdin,
        r#"{{"jsonrpc":"2.0","id":1,"method":"initialize","params":{{"clientInfo":{{"name":"agentry","version":"{}"}}}}}}
{{"jsonrpc":"2.0","method":"initialized"}}
{{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read"}}"#,
        env!("CARGO_PKG_VERSION")
    );
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                if v.get("id").and_then(|i| i.as_i64()) == Some(2) {
                    let _ = tx.send(v);
                    return;
                }
            }
        }
    });
    let reply = rx.recv_timeout(Duration::from_secs(15));
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    let Ok(v) = reply else {
        p.error = Some("alınamadı".into());
        return p;
    };
    let Some(rl) = v.pointer("/result/rateLimits") else {
        p.error = Some("veri yok".into());
        return p;
    };
    p.plan = rl.get("planType").and_then(|s| s.as_str()).map(str::to_string);
    for key in ["primary", "secondary"] {
        if let Some(w) = rl.get(key).filter(|w| !w.is_null()) {
            if let Some(u) = w.get("usedPercent").and_then(|u| u.as_f64()) {
                let mins = w.get("windowDurationMins").and_then(|m| m.as_i64()).unwrap_or(0);
                p.windows.push(Window {
                    label: window_label(mins),
                    used_percent: u,
                    resets_at: w.get("resetsAt").and_then(|r| r.as_i64()),
                });
            }
        }
    }
    if p.windows.is_empty() {
        p.error = Some("veri yok".into());
    }
    p
}

#[cfg(test)]
mod tests {
    #[test]
    fn rfc3339() {
        assert_eq!(super::parse_rfc3339_secs("1970-01-01T00:00:00+00:00"), Some(0));
        assert_eq!(super::parse_rfc3339_secs("2026-12-02T03:00:00.090525+00:00"), Some(1796180400));
        assert_eq!(super::parse_rfc3339_secs("2026-12-02T06:00:00+03:00"), Some(1796180400));
    }
}
