use std::path::{Path, PathBuf};
use std::process::Command;

const CONCORDIA: &str = env!("CARGO_BIN_EXE_concordia");

fn pointer_state() -> (bool, Option<String>, Option<std::time::SystemTime>) {
    let p: PathBuf = concordia::update::current_pointer_path();
    let content = std::fs::read_to_string(&p).ok();
    let mtime = std::fs::metadata(&p).and_then(|m| m.modified()).ok();
    (p.exists(), content, mtime)
}

#[test]
fn version_is_read_only_and_never_repoints_the_install() {
    let before = pointer_state();
    let scratch = tempfile::tempdir().unwrap();
    let out = Command::new(CONCORDIA)
        .arg("--version")
        .env("CONCORDIA_STATE_DIR", scratch.path())
        .env("CONCORDIA_RELEASE_CACHE_DIR", scratch.path().join("cache"))
        .env("CONCORDIA_TEST_GUARD", "1")
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.starts_with("concordia "), "{text}");
    assert!(text.contains(concordia::version::BUILD_STAMP), "{text}");
    assert_eq!(
        pointer_state(),
        before,
        "--version changed the install pointer"
    );
}

#[test]
fn help_lists_the_surface_users_need() {
    let scratch = tempfile::tempdir().unwrap();
    let out = Command::new(CONCORDIA)
        .arg("--help")
        .env("CONCORDIA_TEST_GUARD", "1")
        .env("CONCORDIA_TEST_HOME", scratch.path().join("home"))
        .env("CONCORDIA_STATE_DIR", scratch.path().join("state"))
        .env(
            "CONCORDIA_RELEASE_CACHE_DIR",
            scratch.path().join("cache").join("releases"),
        )
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    for needle in [
        "/use [add]",
        "/copy",
        "/doctor",
        "concordia doctor",
        "concordia chat list",
        "/threads",
        "Connect:",
        "Mouse:",
        "concordia window",
    ] {
        assert!(text.contains(needle), "help missing {needle}:\n{text}");
    }
    if cfg!(windows) {
        assert!(text.contains("native app window (image paste and file drop)"));
    }
}

#[test]
fn an_unknown_argument_exits_2_with_a_hint() {
    let scratch = tempfile::tempdir().unwrap();
    let out = Command::new(CONCORDIA)
        .arg("--bogus")
        .env("CONCORDIA_TEST_GUARD", "1")
        .env("CONCORDIA_TEST_HOME", scratch.path().join("home"))
        .env("CONCORDIA_STATE_DIR", scratch.path().join("state"))
        .env(
            "CONCORDIA_RELEASE_CACHE_DIR",
            scratch.path().join("cache").join("releases"),
        )
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&out.stderr).contains("--help"));
}

fn doctor_command(root: &Path) -> Command {
    let mut command = Command::new(CONCORDIA);
    command
        .arg("doctor")
        .env("CONCORDIA_TEST_GUARD", "1")
        .env("CONCORDIA_TEST_HOME", root.join("home"))
        .env("CONCORDIA_STATE_DIR", root.join("state"))
        .env("CONCORDIA_INSTALL_DIR", root.join("install"))
        .env("CONCORDIA_RELEASE_CACHE_DIR", root.join("cache"))
        .env("CONCORDIA_CODEX_BIN", root.join("missing-codex.exe"))
        .env("CONCORDIA_CLAUDE_BIN", root.join("missing-claude.exe"))
        .env("CONCORDIA_AGENT_BIN", root.join("missing-agent.exe"))
        .env("CONCORDIA_GROK_BIN", root.join("missing-grok.exe"));
    command
}

#[test]
fn doctor_reports_and_its_exit_code_matches_its_findings() {
    let scratch = tempfile::tempdir().unwrap();
    let out = doctor_command(scratch.path()).output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.starts_with("concordia doctor"), "{text}");
    assert!(text.contains("build"), "{text}");
    assert!(text.contains("state"), "{text}");
    let has_fail = text.lines().any(|line| line.starts_with("fail  "));
    assert_eq!(
        out.status.code(),
        Some(if has_fail { 1 } else { 0 }),
        "{text}"
    );
    let leftovers: Vec<_> = std::fs::read_dir(scratch.path().join("state"))
        .unwrap()
        .flatten()
        .collect();
    assert!(
        leftovers.is_empty(),
        "doctor left files behind: {leftovers:?}"
    );
}

#[test]
fn doctor_flags_an_unreadable_store_with_a_nonzero_exit() {
    let scratch = tempfile::tempdir().unwrap();
    let store = scratch.path().join("state").join(".ao").join("store.json");
    std::fs::create_dir_all(store.parent().unwrap()).unwrap();
    std::fs::write(&store, "{ broken").unwrap();
    let out = doctor_command(scratch.path()).output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    assert_eq!(out.status.code(), Some(1), "{text}");
    assert!(text.contains("unreadable"), "{text}");
    assert_eq!(std::fs::read_to_string(store).unwrap(), "{ broken");
}
