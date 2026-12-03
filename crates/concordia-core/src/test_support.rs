use std::fs;
use std::path::Path;

fn b64url(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..=c.len() {
            out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

pub fn codex_login(home: &Path, email: &str) {
    fs::create_dir_all(home).unwrap();
    let payload = b64url(format!(r#"{{"email":"{email}"}}"#).as_bytes());
    let jwt = format!("e30.{payload}.sig");
    fs::write(
        home.join("auth.json"),
        format!(
            r#"{{"tokens":{{"id_token":"{jwt}","access_token":"x","account_id":"acct-{email}"}}}}"#
        ),
    )
    .unwrap();
}

#[cfg(test)]
static PROVIDER_ENV_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[cfg(test)]
pub struct ProviderBinEnv {
    _guard: std::sync::MutexGuard<'static, ()>,
    _dir: tempfile::TempDir,
}

#[cfg(test)]
impl ProviderBinEnv {
    pub fn new() -> Self {
        let guard = PROVIDER_ENV_LOCK
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let binary = dir.path().join("provider-stub.exe");
        std::fs::write(&binary, b"stub").unwrap();
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
        ] {
            std::env::set_var(key, &binary);
        }
        Self {
            _guard: guard,
            _dir: dir,
        }
    }
}

#[cfg(test)]
impl Default for ProviderBinEnv {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
impl Drop for ProviderBinEnv {
    fn drop(&mut self) {
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
        ] {
            std::env::remove_var(key);
        }
    }
}

#[cfg(test)]
impl Drop for ProviderBinEnv {
    fn drop(&mut self) {
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
        ] {
            std::env::remove_var(key);
        }
    }
}
