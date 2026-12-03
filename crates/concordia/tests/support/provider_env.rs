use std::sync::{Mutex, MutexGuard};

static LOCK: Mutex<()> = Mutex::new(());

pub struct ProviderEnv {
    _guard: MutexGuard<'static, ()>,
    _dir: tempfile::TempDir,
}

impl ProviderEnv {
    pub fn new() -> Self {
        let guard = LOCK.lock().unwrap_or_else(|error| error.into_inner());
        let dir = tempfile::tempdir().unwrap();
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
        ] {
            std::env::set_var(key, env!("CARGO_BIN_EXE_concordia-fake-provider"));
        }
        std::env::set_var("CONCORDIA_TEST_GUARD", "1");
        std::env::set_var("CONCORDIA_TEST_HOME", dir.path().join("home"));
        std::env::set_var("CONCORDIA_STATE_DIR", dir.path().join("state"));
        std::env::set_var("CONCORDIA_RELEASE_CACHE_DIR", dir.path().join("cache"));
        Self {
            _guard: guard,
            _dir: dir,
        }
    }
}

impl Drop for ProviderEnv {
    fn drop(&mut self) {
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
            "CONCORDIA_TEST_GUARD",
            "CONCORDIA_TEST_HOME",
            "CONCORDIA_STATE_DIR",
            "CONCORDIA_RELEASE_CACHE_DIR",
        ] {
            std::env::remove_var(key);
        }
    }
}
