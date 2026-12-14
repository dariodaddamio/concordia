use crate::store::{store_dir, ProviderKind};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_TITLE_CHARS: usize = 80;
const MAX_RECORD_BYTES: u64 = 32 * 1024;
pub const INJECTED_WRAPPER_TAGS: &[&str] = &[
    "recommended_plugins",
    "environment_context",
    "user_instructions",
    "system-reminder",
    "task-notification",
    "local-command-caveat",
    "system",
    "developer",
    "instructions",
    "context",
    "concordia_context",
];

fn clean(raw: &str) -> String {
    let mut plain = String::new();
    let mut chars = raw.chars().take(64 * 1024).peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for code in chars.by_ref() {
                if ('@'..='~').contains(&code) {
                    break;
                }
            }
        } else {
            plain.push(c);
        }
    }
    let safe: String = plain.chars().filter(|c| !c.is_control() || c.is_whitespace())
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
        .collect();
    let text = safe.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.chars().count() <= MAX_TITLE_CHARS {
        return text;
    }
    let mut title: String = text.chars().take(MAX_TITLE_CHARS - 1).collect();
    title.push('…');
    title
}

pub fn sanitize(raw: &str) -> Option<String> {
    let title = clean(raw);
    (!title.is_empty()).then_some(title)
}

pub fn real_user_text(prompt: &str) -> String {
    let mut text: String = crate::prompt_time::strip_header(prompt)
        .chars()
        .take(64 * 1024)
        .collect();
    for tag in INJECTED_WRAPPER_TAGS {
        let open = format!("<{tag}>");
        let close = format!("</{tag}>");
        while let Some(start) = text.find(&open) {
            let Some(end) = text[start + open.len()..].find(&close) else {
                text.truncate(start);
                break;
            };
            text.replace_range(start..start + open.len() + end + close.len(), " ");
        }
    }
    if let Some(start) = text.find("# AGENTS.md instructions") {
        let before = &text[..start];
        let after = &text[start..];
        text = if let Some(boundary) = after.find("\n\n") {
            format!("{before}{}", &after[boundary + 2..])
        } else {
            before.to_string()
        };
    }
    text.lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty()
                && !line.starts_with('<')
                && !line.starts_with("[concordia map]")
                && !line.starts_with("more:")
                && !line.starts_with("asked:")
                && !line.starts_with("# AGENTS.md")
                && !line.starts_with("```")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn title_from_prompt(prompt: &str) -> String {
    clean(real_user_text(prompt).trim_start_matches(['#', ' ', '\t']))
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Identity {
    provider: ProviderKind,
    account: String,
    home: String,
    session_id: String,
}

impl Identity {
    fn new(provider: ProviderKind, account: &str, home: &Path, session_id: &str) -> Option<Self> {
        if account.is_empty() || session_id.is_empty() || home.as_os_str().is_empty() {
            return None;
        }
        let normalized_path: PathBuf = home.components().collect();
        let mut normalized = normalized_path.to_string_lossy().replace('\\', "/");
        if cfg!(windows) {
            normalized.make_ascii_lowercase();
        }
        while normalized.ends_with('/') && normalized.len() > 1 {
            normalized.pop();
        }
        Some(Self {
            provider,
            account: account.into(),
            home: normalized,
            session_id: session_id.into(),
        })
    }

    fn path(&self, root: &Path, provider: &str) -> PathBuf {
        #[derive(Serialize)]
        struct Key<'a> {
            provider: &'a str,
            account: &'a str,
            home: &'a str,
            session_id: &'a str,
        }
        let encoded = serde_json::to_vec(&Key {
            provider,
            account: &self.account,
            home: &self.home,
            session_id: &self.session_id,
        })
        .expect("string identity serializes");
        let hash = encoded.iter().fold(0xcbf29ce484222325u64, |h, b| {
            (h ^ u64::from(*b)).wrapping_mul(0x100000001b3)
        });
        store_dir(root)
            .join("session-titles")
            .join(format!("{hash:016x}.json"))
    }

    fn legacy_path(&self, root: &Path) -> Option<PathBuf> {
        (self.provider == ProviderKind::GrokBuild)
            .then(|| self.path(root, self.provider.native_key(Some(Path::new(&self.home)))))
    }
}

#[derive(Serialize, Deserialize)]
struct Record {
    identity: Identity,
    title: String,
}

fn read(path: &Path) -> Option<Record> {
    let file = File::open(path).ok()?;
    if file.metadata().ok()?.len() > MAX_RECORD_BYTES {
        return None;
    }
    let mut raw = String::new();
    file.take(MAX_RECORD_BYTES).read_to_string(&mut raw).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn get(
    root: &Path,
    provider: ProviderKind,
    account: &str,
    home: &Path,
    session_id: &str,
) -> Option<String> {
    let identity = Identity::new(provider, account, home, session_id)?;
    let path = identity.path(root, provider.as_str());
    let record = if path.exists() {
        read(&path)
    } else {
        read(&identity.legacy_path(root)?)
    }?;
    if record.identity != identity {
        return None;
    }
    let title = clean(&record.title);
    (!title.is_empty()).then_some(title)
}

pub fn set(
    root: &Path,
    provider: ProviderKind,
    account: &str,
    home: &Path,
    session_id: &str,
    title: Option<&str>,
) -> Result<(), String> {
    let identity = Identity::new(provider, account, home, session_id)
        .ok_or("title requires an explicit session identity")?;
    let path = identity.path(root, provider.as_str());
    let dir = path.parent().ok_or("session title directory is missing")?;
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let owned = crate::fs_safe::resolved_directory(dir)
        .ok_or("session title directory is linked or unavailable")?;
    let lock = path.with_extension("lock");
    if lock.exists() && !crate::fs_safe::regular_owned_file(&lock, &owned) {
        return Err("session title lock is not a regular owned file".into());
    }
    crate::state_io::with_lock(&lock, || {
        if path.exists()
            && (!crate::fs_safe::regular_owned_file(&path, &owned)
                || read(&path).is_none_or(|record| record.identity != identity))
        {
            return Err(std::io::Error::other(
                "session title record is invalid or belongs to another identity",
            ));
        }
        let Some(title) = title else {
            if let Some(legacy) = identity.legacy_path(root).filter(|legacy| legacy.exists()) {
                if !crate::fs_safe::regular_owned_file(&legacy, &owned)
                    || read(&legacy).is_none_or(|record| record.identity != identity)
                {
                    return Err(std::io::Error::other(
                        "legacy session title record is invalid or belongs to another identity",
                    ));
                }
                fs::remove_file(legacy)?;
            }
            return match fs::remove_file(&path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
                result => result,
            };
        };
        let title =
            sanitize(title).ok_or_else(|| std::io::Error::other("session title is empty"))?;
        let bytes = serde_json::to_vec(&Record { identity, title })?;
        if bytes.len() as u64 > MAX_RECORD_BYTES {
            return Err(std::io::Error::other("session title identity is too large"));
        }
        crate::state_io::write_atomic(&path, &bytes)
    })
    .map_err(|error| error.to_string())
}

pub fn set_if_absent(
    root: &Path,
    provider: ProviderKind,
    account: &str,
    home: &Path,
    session_id: &str,
    title: &str,
) -> Result<(), String> {
    let identity = Identity::new(provider, account, home, session_id)
        .ok_or("title requires an explicit session identity")?;
    let title = clean(title);
    if title.is_empty() {
        return Err("session title is empty".into());
    }
    let path = identity.path(root, provider.as_str());
    if let Some(existing) = std::iter::once(path.clone())
        .chain(identity.legacy_path(root))
        .find(|path| path.exists())
    {
        return match read(&existing) {
            Some(record) if record.identity == identity => Ok(()),
            _ => Err("session title record is invalid or belongs to another identity".into()),
        };
    }
    let bytes = serde_json::to_vec(&Record { identity, title }).map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_RECORD_BYTES {
        return Err("session title identity is too large".into());
    }
    let dir = path.parent().ok_or("session title directory is missing")?;
    fs::create_dir_all(dir).map_err(|e| format!("create session title directory: {e}"))?;
    let temporary = dir.join(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(|e| e.to_string())?;
        file.write_all(&bytes)
            .and_then(|_| file.sync_all())
            .map_err(|e| e.to_string())?;
        drop(file);
        match fs::hard_link(&temporary, &path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                if get(root, provider, account, home, session_id).is_some() {
                    Ok(())
                } else {
                    Err("session title identity collision or invalid record".into())
                }
            }
            Err(e) => Err(format!("publish session title: {e}")),
        }
    })();
    let _ = fs::remove_file(temporary);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_title_survives_automatic_naming_and_clears_with_an_explicit_edit() {
        let root = tempfile::tempdir().unwrap();
        let provider = ProviderKind::GrokBuild;
        for key in ["cursor", "grok"] {
            let home = root.path().join(format!(".{key}"));
            let identity = Identity::new(provider, "account", &home, "session").unwrap();
            let path = identity.path(root.path(), key);
            let mut record = serde_json::json!({"identity":identity,"title":"Saved title"});
            record["identity"]["provider"] = key.into();
            crate::state_io::write_atomic(&path, &serde_json::to_vec(&record).unwrap()).unwrap();
            let title = || get(root.path(), provider, "account", &home, "session");
            set_if_absent(
                root.path(),
                provider,
                "account",
                &home,
                "session",
                "New prompt",
            )
            .unwrap();
            assert_eq!(title().as_deref(), Some("Saved title"));
            set(
                root.path(),
                provider,
                "account",
                &home,
                "session",
                Some("Renamed"),
            )
            .unwrap();
            assert_eq!(title().as_deref(), Some("Renamed"));
            set(root.path(), provider, "account", &home, "session", None).unwrap();
            assert_eq!(title(), None);
            assert!(!path.exists());
        }
    }

    #[test]
    fn titles_strip_context_and_sanitize_unicode_controls() {
        assert_eq!(title_from_prompt("<environment_context>\nprivate setup\n</environment_context>\nFix the resume picker\nextra detail"), "Fix the resume picker extra detail");
        let title = title_from_prompt(&format!(
            "\u{1b}[31mFix\u{1b}[0m\t日本語\u{202e} {}",
            "🦀".repeat(100)
        ));
        assert!(title.starts_with("Fix 日本語 "));
        assert_eq!(title.chars().count(), 80);
        assert!(title.ends_with('…'));
        assert!(!title.contains('\u{202e}'));
        assert_eq!(title_from_prompt("<context>setup</context>"), "");
        assert_eq!(
            title_from_prompt("# AGENTS.md instructions\nRead PLAN.md"),
            ""
        );
    }

    #[test]
    fn title_is_single_line() {
        assert_eq!(
            title_from_prompt("fix the login\nwith the saved token"),
            "fix the login with the saved token"
        );
    }

    #[test]
    fn real_text_after_injected_block_becomes_title() {
        let prompt = "<recommended_plugins>\n[synthetic plugin]\n</recommended_plugins>\n\nRepair the resume picker";
        assert_eq!(title_from_prompt(prompt), "Repair the resume picker");
        assert_eq!(
            real_user_text(
                "<environment_context>synthetic\n</environment_context>\n\nKeep this request"
            ),
            "Keep this request"
        );
    }

    #[test]
    fn persisted_title_survives_restart_and_first_title_wins() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("synthetic-home");
        set_if_absent(
            dir.path(),
            ProviderKind::Codex,
            "synthetic",
            &home,
            "session",
            "Fix resume",
        )
        .unwrap();
        set_if_absent(
            dir.path(),
            ProviderKind::Codex,
            "synthetic",
            &home,
            "session",
            "Unrelated follow-up",
        )
        .unwrap();
        assert_eq!(
            get(
                dir.path(),
                ProviderKind::Codex,
                "synthetic",
                &home,
                "session"
            )
            .as_deref(),
            Some("Fix resume")
        );
        let records: Vec<_> = fs::read_dir(store_dir(dir.path()).join("session-titles"))
            .unwrap()
            .collect();
        assert_eq!(records.len(), 1);
        assert!(get(
            dir.path(),
            ProviderKind::Claude,
            "synthetic",
            &home,
            "session"
        )
        .is_none());
        assert!(get(dir.path(), ProviderKind::Codex, "other", &home, "session").is_none());
        assert!(get(
            dir.path(),
            ProviderKind::Codex,
            "synthetic",
            &home.join("other"),
            "session"
        )
        .is_none());
        assert!(get(dir.path(), ProviderKind::Codex, "synthetic", &home, "other").is_none());
    }

    #[test]
    fn concurrent_writers_publish_one_complete_record() {
        let dir = tempfile::tempdir().unwrap();
        std::thread::scope(|scope| {
            for title in ["First title", "Second title", "Third title"] {
                let root = dir.path();
                scope.spawn(move || {
                    set_if_absent(
                        root,
                        ProviderKind::Codex,
                        "synthetic",
                        Path::new("synthetic-home"),
                        "session",
                        title,
                    )
                    .unwrap()
                });
            }
        });
        let title = get(
            dir.path(),
            ProviderKind::Codex,
            "synthetic",
            Path::new("synthetic-home"),
            "session",
        )
        .unwrap();
        assert!(["First title", "Second title", "Third title"].contains(&title.as_str()));
        assert_eq!(
            fs::read_dir(store_dir(dir.path()).join("session-titles"))
                .unwrap()
                .count(),
            1
        );
    }
}
