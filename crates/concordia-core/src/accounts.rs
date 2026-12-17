use crate::store::{list_stored_accounts, ProviderKind, StoredAccount};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AccountDef {
    pub provider: ProviderKind,
    pub account: String,
    pub home_path: Option<PathBuf>,
    pub label: String,
    pub custom: bool,
}

#[cfg(any(test, feature = "test-support"))]
pub static TEST_ENV: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn profile_home() -> PathBuf {
    std::env::var("CONCORDIA_CODEX_HOME_BASE")
        .map(PathBuf::from)
        .unwrap_or_else(|_| crate::test_guard::test_home())
}

pub fn normalize_account_id(id: &str) -> String {
    match id {
        "codex-a" | "codex-default" => "codex".into(),
        "codex-b" => "codex-2".into(),
        "claude-default" | "claude-a" => "claude".into(),
        "cursor-default" | "cursor-a" => "cursor".into(),
        other => other.to_string(),
    }
}

pub fn display_provider_name(provider: ProviderKind) -> &'static str {
    match provider {
        ProviderKind::Codex => "Codex",
        ProviderKind::Claude => "Claude",
        ProviderKind::GrokBuild => "Grok Build",
        ProviderKind::Opencode => "opencode",
        ProviderKind::Antigravity => "Antigravity",
    }
}

pub fn display_account_name(provider: ProviderKind, account: &str) -> String {
    let cap = display_provider_name(provider);
    let id = normalize_account_id(account);
    if provider == ProviderKind::GrokBuild && id == "grok" {
        return "Grok CLI".into();
    }
    if id == provider.as_str() || (provider == ProviderKind::GrokBuild && id == "cursor") {
        return cap.to_string();
    }
    let numbered = id.strip_prefix(&format!("{}-", provider.as_str()));
    let (number, cap) = if provider == ProviderKind::GrokBuild {
        if let Some(number) = id.strip_prefix("grok-").filter(|_| numbered.is_none()) {
            (Some(number), "Grok CLI")
        } else {
            (numbered.or_else(|| id.strip_prefix("cursor-")), cap)
        }
    } else {
        (numbered, cap)
    };
    if let Some(number) = number.filter(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit()))
    {
        return format!("{cap} {number}");
    }
    id
}

pub fn format_account_heading(
    provider: ProviderKind,
    account: &str,
    nickname: Option<&str>,
) -> String {
    let provider_name = display_provider_name(provider);
    let account_name = nickname
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| name.to_string())
        .unwrap_or_else(|| display_account_name(provider, account));
    if account_name.starts_with(provider_name)
        || (provider == ProviderKind::GrokBuild && account_name.starts_with("Grok CLI"))
    {
        account_name
    } else {
        format!("{provider_name} · {account_name}")
    }
}

pub fn set_nickname(root: &Path, account: &str, name: &str) -> anyhow::Result<()> {
    let id = normalize_account_id(account);
    anyhow::ensure!(get_account(root, &id).is_some(), "unknown account: {id}");
    let name = name.trim();
    anyhow::ensure!(
        name.chars().count() <= 48 && !name.chars().any(char::is_control),
        "nickname must be at most 48 characters without control characters"
    );
    crate::store::modify_store(root, |store| {
        if name.is_empty() {
            store.account_nicknames.remove(&id);
        } else {
            store.account_nicknames.insert(id, name.to_string());
        }
        Ok(())
    })
}

pub fn is_logged_in(provider: ProviderKind, home: &Path) -> bool {
    login_status(provider, home) == Some(true)
}

pub(crate) fn login_status(provider: ProviderKind, home: &Path) -> Option<bool> {
    crate::test_guard::check_not_real_state(home);
    dir_login_status(provider, home)
}

fn dir_login_status(provider: ProviderKind, home: &Path) -> Option<bool> {
    Some(match provider {
        ProviderKind::Codex => home.join("auth.json").is_file(),
        ProviderKind::Claude => {
            let cred = if home.join(".credentials.json").is_file() {
                home.join(".credentials.json")
            } else {
                home.join("credentials.json")
            };
            fs::metadata(&cred)
                .map(|m| m.is_file() && m.len() > 20)
                .unwrap_or(false)
        }
        ProviderKind::GrokBuild if crate::provider::grok::uses_grok_home(home) => {
            home.join("config.toml").is_file() && home.join("auth.json").is_file()
        }
        ProviderKind::GrokBuild => cursor_home_ready(home),
        ProviderKind::Opencode => crate::provider::opencode::home_ready(home),
        ProviderKind::Antigravity => return crate::provider::antigravity::home_status(home),
    })
}

fn cursor_home_ready(home: &Path) -> bool {
    for name in ["concordia-api-key", "api-key"] {
        let p = home.join(name);
        if p.is_file()
            && crate::fs_safe::read_text_bounded(&p, 16 * 1024)
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
        {
            return true;
        }
    }
    let cfg = home.join("cli-config.json");
    if !cfg.is_file() {
        return false;
    }
    crate::fs_safe::read_text_bounded(&cfg, 1024 * 1024)
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|j| {
            j.get("authInfo")
                .and_then(|a| a.get("email"))
                .and_then(|e| e.as_str())
                .map(|e| !e.is_empty())
        })
        .unwrap_or(false)
}

pub fn builtin_accounts() -> Vec<AccountDef> {
    let home = profile_home();
    vec![
        AccountDef {
            provider: ProviderKind::Antigravity,
            account: "antigravity".into(),
            home_path: Some(
                std::env::var_os("AO_ANTIGRAVITY_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(crate::test_guard::test_home),
            ),
            label: "Antigravity".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::Codex,
            account: "codex".into(),
            home_path: Some(
                std::env::var("AO_CODEX_HOME")
                    .or_else(|_| std::env::var("AO_CODEX_HOME_A"))
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| home.join(".codex")),
            ),
            label: "Codex".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::Codex,
            account: "codex-2".into(),
            home_path: Some(
                std::env::var("AO_CODEX_HOME_2")
                    .or_else(|_| std::env::var("AO_CODEX_HOME_B"))
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| home.join(".codex-2")),
            ),
            label: "Codex 2".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::Claude,
            account: "claude".into(),
            home_path: Some(
                std::env::var("AO_CLAUDE_CONFIG_DIR")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| home.join(".claude")),
            ),
            label: "Claude".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::GrokBuild,
            account: "cursor".into(),
            home_path: Some(
                std::env::var("AO_CURSOR_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| home.join(".cursor")),
            ),
            label: "Grok Build".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::GrokBuild,
            account: "grok".into(),
            home_path: Some(
                std::env::var("AO_GROK_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| home.join(".grok")),
            ),
            label: "Grok CLI".into(),
            custom: false,
        },
        AccountDef {
            provider: ProviderKind::Opencode,
            account: "opencode".into(),
            home_path: Some(
                std::env::var("AO_OPENCODE_HOME")
                    .map(PathBuf::from)
                    .unwrap_or_else(|_| crate::provider::opencode::default_home(&home)),
            ),
            label: "opencode".into(),
            custom: false,
        },
    ]
}

pub fn list_all_accounts(state_root: &Path) -> Vec<AccountDef> {
    list_accounts(state_root, false)
}

#[cfg(test)]
#[test]
fn daily_opencode_is_detected_from_the_native_auth_location() {
    let root = tempfile::tempdir().unwrap();
    let home = profile_home().join(".local/share/opencode");
    std::fs::create_dir_all(&home).unwrap();
    let auth = home.join("auth.json");
    std::fs::write(&auth, "synthetic auth marker").unwrap();
    let account = accounts_with_auth(root.path())
        .into_iter()
        .find(|account| account.provider == ProviderKind::Opencode);
    std::fs::remove_file(auth).unwrap();
    assert_eq!(account.and_then(|account| account.home_path), Some(home));
}

pub fn setup_accounts(state_root: &Path) -> Vec<AccountDef> {
    list_accounts(state_root, true)
}

fn list_accounts(state_root: &Path, include_hidden: bool) -> Vec<AccountDef> {
    let mut by_id: HashMap<String, AccountDef> = HashMap::new();
    for a in builtin_accounts() {
        by_id.insert(a.account.clone(), a);
    }
    for s in list_stored_accounts(state_root) {
        merge_stored(&mut by_id, s);
    }
    let store = crate::store::load_store(state_root);
    let hidden = store.hidden_accounts;
    let mut out: Vec<_> = by_id
        .into_values()
        .filter(|a| include_hidden || !hidden.contains(&a.account))
        .collect();
    for a in &mut out {
        if !a.custom {
            a.label = display_account_name(a.provider, &a.account);
        }
        if let Some(name) = store.account_nicknames.get(&a.account) {
            a.label = format!("{name} ({})", display_account_name(a.provider, &a.account));
        }
    }
    out.sort_by(|a, b| {
        a.provider
            .as_str()
            .cmp(b.provider.as_str())
            .then_with(|| a.account.cmp(&b.account))
    });
    out
}

pub fn identity_key(provider: ProviderKind, home: &Path) -> Option<String> {
    let id = crate::identity::inspect_provider(provider, home);
    if !id.logged_in {
        return None;
    }
    id.account_id
        .or(id.login)
        .map(|l| l.trim().to_ascii_lowercase())
        .filter(|l| !l.is_empty())
}

pub fn duplicate_groups(state_root: &Path) -> Vec<Vec<AccountDef>> {
    let mut by_key: std::collections::BTreeMap<(String, String), Vec<AccountDef>> =
        std::collections::BTreeMap::new();
    for a in accounts_with_auth(state_root) {
        let Some(home) = a.home_path.clone() else {
            continue;
        };
        if let Some(key) = identity_key(a.provider, &home) {
            by_key
                .entry((a.provider.as_str().to_string(), key))
                .or_default()
                .push(a);
        }
    }
    by_key
        .into_values()
        .filter(|g| g.len() > 1)
        .map(|mut g| {
            g.sort_by(|a, b| {
                a.custom
                    .cmp(&b.custom)
                    .then_with(|| a.account.cmp(&b.account))
            });
            g
        })
        .collect()
}

pub fn duplicate_of(state_root: &Path, id: &str) -> Option<AccountDef> {
    let want = normalize_account_id(id);
    duplicate_groups(state_root)
        .into_iter()
        .find(|g| g.iter().any(|a| a.account == want))
        .and_then(|g| g.into_iter().find(|a| a.account != want))
}

fn merge_stored(by_id: &mut HashMap<String, AccountDef>, s: StoredAccount) {
    let id = normalize_account_id(&s.id);
    by_id.insert(
        id.clone(),
        AccountDef {
            provider: s.provider,
            account: id,
            home_path: s.home_path.map(PathBuf::from),
            label: s.label,
            custom: true,
        },
    );
}

pub fn get_account(state_root: &Path, id: &str) -> Option<AccountDef> {
    let want = normalize_account_id(id);
    list_all_accounts(state_root)
        .into_iter()
        .find(|a| a.account == want)
}

pub fn accounts_with_auth(state_root: &Path) -> Vec<AccountDef> {
    list_all_accounts(state_root)
        .into_iter()
        .filter(|a| {
            a.home_path
                .as_ref()
                .and_then(|h| dir_login_status(a.provider, h))
                == Some(true)
        })
        .collect()
}
