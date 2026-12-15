use crate::store::ProviderKind;
use std::path::{Path, PathBuf};

fn native_dir(profile: &Path, variable: &str, fallback: &str) -> PathBuf {
    let base = if crate::test_guard::is_enabled() {
        None
    } else {
        std::env::var_os(variable).map(PathBuf::from).filter(|path| path.is_absolute())
    };
    base.unwrap_or_else(|| profile.join(fallback)).join("opencode")
}

fn native_data_home(profile: &Path) -> PathBuf {
    native_dir(profile, "XDG_DATA_HOME", ".local/share")
}

pub fn default_home(profile: &Path) -> PathBuf {
    let native = native_data_home(profile);
    let legacy = profile.join(".opencode");
    if !home_ready(&native) && home_ready(&legacy) {
        return legacy;
    }
    native
}

fn has_config(home: &Path) -> bool {
    home.join("opencode.json").is_file() || home.join("opencode.jsonc").is_file()
}

pub fn home_ready(home: &Path) -> bool {
    home.join("auth.json").is_file()
        || has_config(home)
        || native_config_home(home).is_some_and(|config| has_config(&config))
}

fn native_config_home(home: &Path) -> Option<PathBuf> {
    let profile = crate::accounts::profile_home();
    let data = native_data_home(&profile);
    (home == data || data.canonicalize().is_ok_and(|path| path == home))
        .then(|| native_dir(&profile, "XDG_CONFIG_HOME", ".config"))
}

pub fn inspect_model(home: &Path) -> Option<String> {
    read_model(home).or_else(|| native_config_home(home).and_then(|config| read_model(&config)))
}

fn read_model(home: &Path) -> Option<String> {
    crate::fs_safe::read_text_bounded(&home.join("opencode.json"), 1024 * 1024)
        .or_else(|| crate::fs_safe::read_text_bounded(&home.join("opencode.jsonc"), 1024 * 1024))
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|value| {
            value
                .get("model")
                .and_then(|model| model.as_str())
                .map(str::to_owned)
        })
}

pub fn located(home: &Path) -> Option<PathBuf> {
    home_ready(home).then(|| home.to_path_buf())
}

pub fn provider() -> ProviderKind {
    ProviderKind::Opencode
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn readiness_checks_shape_without_reading_auth_contents() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("auth.json"), "not-json-secret").unwrap();
        assert!(home_ready(root.path()));
        assert_eq!(inspect_model(root.path()), None);
        std::fs::write(
            root.path().join("opencode.json"),
            r#"{"model":"deepseek/deepseek-chat"}"#,
        )
        .unwrap();
        assert_eq!(
            inspect_model(root.path()).as_deref(),
            Some("deepseek/deepseek-chat")
        );
    }
}
