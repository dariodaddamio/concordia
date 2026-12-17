//! Real turn runner, fake provider: argv fidelity, env isolation, streaming, failure and cancel
//! (including killing the whole process tree behind an npm-style `.cmd` shim).
//!
//! Environment variables are process-global, so every test takes `LOCK` and clears what it sets.

use concordia::provider::{
    run_provider_turn, run_provider_turn_with_progress, ProviderTurnRequest, RunningTurn,
    TurnProgress,
};
use concordia::store::{ProviderKind, TrustMode};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;

#[path = "support/process_alive.rs"]
mod process_alive;
use process_alive::process_alive;

static LOCK: Mutex<()> = Mutex::new(());

const FAKE: &str = env!("CARGO_BIN_EXE_concordia-fake-provider");
const AGY_ID: &str = "11111111-aaaa-bbbb-cccc-222222222222";

fn agy_capture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/streams/agy/1.5.30")
        .join(name)
}

fn agy_kind() -> ProviderKind {
    concordia::commands::parse_provider("antigravity").expect("Antigravity is a supported provider")
}

#[test]
fn agy_discovery_uses_the_standard_install_without_path() {
    use concordia::provider::{locate, LocateEnv, LocateSource};
    let dir = tempfile::tempdir().unwrap();
    let bin = dir.path().join("agy/bin/agy.exe");
    std::fs::create_dir_all(bin.parent().unwrap()).unwrap();
    std::fs::write(&bin, []).unwrap();
    let env = LocateEnv {
        path: Some(String::new()),
        localappdata: Some(dir.path().to_owned()),
        ..Default::default()
    };
    let found = locate(agy_kind(), &env).unwrap();
    assert_eq!(found.path, bin);
    assert_eq!(found.source, LocateSource::Fallback);
}

#[test]
fn agy_help_advertises_streaming_plan_and_effort() {
    let help = include_str!("fixtures/agy-help.txt");
    assert!(!help.contains("System.Management.Automation.RemoteException"));
    let caps = concordia::provider::compat::parse_help(agy_kind(), help).unwrap();
    assert!(caps.stream_json && caps.plan_mode && caps.effort);
}

fn agy_fixture() -> (Env, PathBuf, PathBuf, PathBuf) {
    let mut env = Env::new();
    let cwd = env.path("work");
    let home = env.path("account");
    let received = env.path("received");
    std::fs::create_dir_all(&cwd).unwrap();
    std::fs::create_dir_all(&home).unwrap();
    env.set("CONCORDIA_AGY_BIN", FAKE);
    env.set("FAKE_PROVIDER_AGY", "1");
    env.set("FAKE_PROVIDER_OUT", &received);
    env.set("FAKE_PROVIDER_STREAM", agy_capture("a-ok.jsonl"));
    env.set("GEMINI_API_KEY", "fixture-key");
    (env, cwd, home, received)
}

#[tokio::test]
async fn agy_launch_passes_native_options_and_the_exact_conversation() {
    let (mut env, cwd, home, received) = agy_fixture();
    env.set("FAKE_PROVIDER_STREAM", agy_capture("c-resume.jsonl"));
    let mut request = req(NASTY, &cwd, Some(&home));
    request.provider = agy_kind();
    request.model = Some("gemini-4-hydrogen-low");
    request.effort = Some("low");
    request.trust = TrustMode::Plan;
    request.native_session_id = Some(AGY_ID);
    run_provider_turn(&request, None).await.unwrap();
    let actual = read_received(&received);
    for (flag, value) in [
        ("--model", "gemini-4-hydrogen-low"),
        ("--effort", "low"),
        ("--mode", "plan"),
        ("--resume", AGY_ID),
        ("-p", NASTY),
        ("--output-format", "stream-json"),
    ] {
        assert!(
            actual.args.windows(2).any(|pair| pair == [flag, value]),
            "{flag}: {:?}",
            actual.args
        );
    }
    assert!(!actual
        .args
        .iter()
        .any(|arg| arg.contains("skip-permissions") || arg == "--continue"));
    let profile = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    assert!(actual
        .env
        .contains(&(profile.into(), home.to_string_lossy().into_owned())));
    if cfg!(windows) {
        assert!(!actual
            .env
            .contains(&("HOME".into(), home.to_string_lossy().into_owned())));
    }
    assert!(!actual.env.iter().any(|(key, _)| key == "GEMINI_API_KEY"));
    assert!(actual
        .env
        .contains(&("AGY_CLI_FORCE_FILE_TOKEN_STORAGE".into(), "1".into())));
    assert!(actual
        .env
        .contains(&("AGY_ENABLE_SHARED_SERVER".into(), "false".into())));

    for trust in [TrustMode::Edit, TrustMode::Full] {
        request.trust = trust;
        run_provider_turn(&request, None).await.unwrap();
        let actual = read_received(&received);
        assert!(actual
            .args
            .windows(2)
            .any(|pair| pair == ["--mode", "accept-edits"]));
        assert!(!actual
            .args
            .iter()
            .any(|arg| arg == "--dangerously-skip-permissions"));
    }

    request.trust = TrustMode::Ask;
    request.prompt = "--mode auto";
    request.home_path = None;
    run_provider_turn(&request, None).await.unwrap();
    let actual = read_received(&received);
    assert_eq!(actual.args.last().unwrap(), "--print=--mode auto");
    assert!(!actual.args.iter().any(|arg| arg == "--print-timeout"));
    assert!(!actual.args.iter().any(|arg| arg == "--mode" || arg == "--"));
    assert!(actual.stdin.is_none());
    assert!(!actual
        .env
        .iter()
        .any(|(key, _)| key == "AGY_CLI_FORCE_FILE_TOKEN_STORAGE"));

    std::fs::remove_file(&received).unwrap();
    let oversized = "x".repeat(24_001);
    request.prompt = &oversized;
    let error = run_provider_turn(&request, None).await.unwrap_err();
    assert!(error.to_string().contains("24000 UTF-8 bytes"), "{error}");
    assert!(
        !received.exists(),
        "provider started for an oversized prompt"
    );
}

#[cfg(windows)]
#[test]
fn agy_manual_login_hint_only_changes_the_child_environment() {
    use base64::Engine;
    let (env, _, _, received) = agy_fixture();
    let home = env.path("account 'two'");
    std::fs::create_dir_all(&home).unwrap();
    let plan = concordia::connect::plan_login(agy_kind(), Some(&home), &|_| true).unwrap();
    let hint = concordia::connect::manual_login_hint(&plan);
    assert!(!hint.contains("fixture-key"));
    let script = format!(
        "{hint}; if ($env:USERPROFILE -ne 'operator-profile' -or $env:HOME -ne 'operator-home' \
         -or $env:GEMINI_API_KEY -ne 'fixture-key') {{ exit 3 }}"
    );
    let encoded = base64::engine::general_purpose::STANDARD.encode(
        script
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>(),
    );
    let result = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand", &encoded])
        .env("USERPROFILE", "operator-profile")
        .env("HOME", "operator-home")
        .output()
        .unwrap();
    assert!(result.status.success(), "manual hint changed its caller");
    let actual = read_received(&received);
    assert_eq!(actual.args, ["login"]);
    assert!(actual
        .env
        .contains(&("USERPROFILE".into(), home.to_string_lossy().into_owned())));
    assert!(actual
        .env
        .contains(&("HOME".into(), "operator-home".into())));
    assert!(!actual.env.iter().any(|(key, _)| key == "GEMINI_API_KEY"));
}

#[tokio::test]
async fn agy_output_preserves_the_response_and_conversation_id() {
    let (mut env, cwd, home, _) = agy_fixture();
    let mut request = req("fixture prompt", &cwd, Some(&home));
    request.provider = agy_kind();
    let result = run_provider_turn(&request, None).await.unwrap();
    assert_eq!(result.text, "ok\n");
    assert_eq!(result.session_id.as_deref(), Some(AGY_ID));
    assert_eq!(
        result.terminal_outcome,
        concordia::provider::turn::TurnTerminalOutcome::Success,
    );

    request.native_session_id = Some("33333333-aaaa-bbbb-cccc-444444444444");
    let result = run_provider_turn(&request, None).await.unwrap();
    assert!(result.failed);
    assert!(result.session_id.is_none());

    env.set("FAKE_PROVIDER_STREAM", agy_capture("b-hello.jsonl"));
    request.native_session_id = None;
    let (tx, mut rx) = mpsc::channel(64);
    let result = run_provider_turn_with_progress(&request, None, Some(tx))
        .await
        .unwrap();
    assert_eq!(
        result.text,
        "Created [hello.txt](file:///C:/fixture/work/hello.txt) containing `hi`.\n"
    );
    assert_eq!(result.cards.len(), 1);
    assert_eq!(
        result.cards[0].status,
        concordia::provider::stream_cards::CardStatus::Done
    );
    assert!(result.cards[0].title.to_lowercase().contains("write"));
    let mut saw_tool_start = false;
    let mut usage = None;
    while let Some(event) = rx.recv().await {
        match event {
            TurnProgress::Card(card)
                if card.id == result.cards[0].id
                    && card.status == concordia::provider::stream_cards::CardStatus::Running =>
            {
                saw_tool_start = true;
            }
            TurnProgress::Usage(update) => usage = Some(update),
            _ => {}
        }
    }
    assert!(saw_tool_start);
    let usage = usage.unwrap();
    assert_eq!((usage.input, usage.output), (Some(22152), Some(238)));
}

#[tokio::test]
async fn agy_turn_errors_show_native_detail_or_the_raw_event() {
    let (mut env, cwd, home, _) = agy_fixture();
    let capture = std::fs::read_to_string(agy_capture("a-ok.jsonl")).unwrap();
    let (events, terminal) = capture.trim_end().rsplit_once('\n').unwrap();
    let terminal: serde_json::Value = serde_json::from_str(terminal).unwrap();
    let stream = env.path("failed.jsonl");
    env.set("FAKE_PROVIDER_STREAM", &stream);
    let mut request = req("fixture prompt", &cwd, Some(&home));
    request.provider = agy_kind();

    for detail in [
        serde_json::json!("Fixture failure"),
        serde_json::json!({"reason": "Fixture failure"}),
    ] {
        let mut event = terminal.clone();
        let result = event["result"].as_object_mut().unwrap();
        result.remove("response");
        result.insert("status".into(), "ERROR".into());
        result.insert("fixture_diagnostic".into(), detail.clone());
        let line = event.to_string();
        std::fs::write(&stream, format!("{events}\n{line}\n")).unwrap();
        let (tx, mut rx) = mpsc::channel(64);
        let outcome = run_provider_turn_with_progress(&request, None, Some(tx))
            .await
            .unwrap();
        assert!(outcome.failed);
        let expected = detail.as_str().unwrap_or(&line);
        let mut seen = false;
        while let Some(event) = rx.recv().await {
            seen |= matches!(event, TurnProgress::Error(ref message) if message == expected);
        }
        assert!(seen, "missing diagnostic {expected}");
    }
}

#[tokio::test]
async fn agy_resume_streams_before_result_and_tracks_turn_usage() {
    let (mut env, cwd, home, _) = agy_fixture();
    let gate = env.path("gate");
    env.set("FAKE_PROVIDER_MODE", "gated-stream");
    env.set("FAKE_PROVIDER_GATE", &gate);
    env.set("FAKE_PROVIDER_STREAM", agy_capture("c-resume.jsonl"));
    let mut request = req("fixture prompt", &cwd, Some(&home));
    request.provider = agy_kind();
    request.native_session_id = Some(AGY_ID);
    let (tx, mut rx) = mpsc::channel(64);
    let turn = run_provider_turn_with_progress(&request, None, Some(tx));
    let observe = async {
        let delta = tokio::time::timeout(Duration::from_secs(3), async {
            while let Some(event) = rx.recv().await {
                if matches!(event, TurnProgress::TextDelta(ref text) if text == "ok") {
                    return true;
                }
            }
            false
        })
        .await;
        std::fs::write(&gate, []).unwrap();
        let mut usage = None;
        while let Some(event) = rx.recv().await {
            if let TurnProgress::Usage(update) = event {
                usage = Some(update);
            }
        }
        (delta, usage)
    };
    let (turn, (delta, usage)) = tokio::join!(turn, observe);
    assert!(
        delta.unwrap(),
        "expected the text delta before agy sent its result"
    );
    assert_eq!(turn.unwrap().text, "ok\n");
    let usage = usage.unwrap();
    assert_eq!(
        (usage.input, usage.output, usage.cached),
        (Some(2439), Some(33), Some(8779))
    );
}

#[tokio::test]
async fn agy_unhandled_native_event_is_logged_and_the_reply_continues() {
    let (mut env, cwd, home, _) = agy_fixture();
    let log_root = env.path("logs");
    concordia::logging::init(&log_root);
    let capture = std::fs::read_to_string(agy_capture("a-ok.jsonl")).unwrap();
    let (init, rest) = capture.split_once('\n').unwrap();
    let command = std::fs::read_to_string(agy_capture("usage-stream.stdout.txt")).unwrap();
    let unknown = command
        .trim_start_matches('\u{feff}')
        .lines()
        .next()
        .unwrap();
    let stream = env.path("stream.jsonl");
    std::fs::write(&stream, format!("{init}\n{unknown}\n{rest}")).unwrap();
    env.set("FAKE_PROVIDER_STREAM", &stream);
    let mut request = req("fixture prompt", &cwd, Some(&home));
    request.provider = agy_kind();
    let result = run_provider_turn(&request, None).await.unwrap();
    assert!(!result.failed);
    assert_eq!(result.text, "ok\n");
    let log = std::fs::read_to_string(concordia::logging::log_path(&log_root)).unwrap();
    assert!(log
        .lines()
        .any(|line| line.contains("DEBUG") && line.contains("command_result")));
    assert!(!log.contains("remaining_fraction"));
}

#[tokio::test]
async fn agy_sign_in_updates_without_blocking_account_checks() {
    let (_env, _, home, _) = agy_fixture();
    let start = Instant::now();
    assert!(!concordia::accounts::is_logged_in(agy_kind(), &home));
    assert!(start.elapsed() < Duration::from_millis(400));
    tokio::time::timeout(Duration::from_secs(4), async {
        while !concordia::accounts::is_logged_in(agy_kind(), &home) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn agy_add_account_skips_unknown_status_and_reuses_a_signed_out_slot() {
    let (mut env, _, _, _) = agy_fixture();
    env.set("FAKE_AGY_SIGNED_OUT", "1");
    let state = env.path("state");
    let fx = concordia::connect::Effects {
        has_bin: &|_| true,
        launch: &|_| Err("fixture login could not start".into()),
    };
    let add = || concordia::connect::add_account_with(&state, agy_kind(), &fx);
    let first = add().unwrap();
    let second = add().unwrap();
    assert_ne!(first.account, second.account);
    assert_ne!(first.home, second.home);
    tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            let slot = concordia::connect::pick_slot(&state, agy_kind()).unwrap();
            if slot.reused {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    let retry = add().unwrap();
    assert!([first, second]
        .iter()
        .any(|slot| slot.account == retry.account && slot.home == retry.home));
    assert_eq!(std::fs::read_dir(state.join("homes")).unwrap().count(), 2);
}

#[tokio::test]
async fn agy_add_account_reuses_a_signed_out_slot_during_status_refresh() {
    let (mut env, _, _, _) = agy_fixture();
    env.set("FAKE_AGY_SIGNED_OUT", "1");
    let state = env.path("state");
    let fx = concordia::connect::Effects {
        has_bin: &|_| true,
        launch: &|_| Err("fixture login could not start".into()),
    };
    let add = || concordia::connect::add_account_with(&state, agy_kind(), &fx);
    let first = add().unwrap();
    tokio::time::timeout(Duration::from_secs(4), async {
        while !concordia::connect::pick_slot(&state, agy_kind())
            .unwrap()
            .reused
        {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();

    tokio::time::sleep(Duration::from_secs(3)).await;
    let retry = add().unwrap();
    assert_eq!(retry.account, first.account);
    assert_eq!(retry.home, first.home);
    assert_eq!(std::fs::read_dir(state.join("homes")).unwrap().count(), 1);
}

#[test]
fn agy_models_reads_the_four_tsv_rows() {
    let (env, _, home, _) = agy_fixture();
    let state = env.path("state");
    let account = "antigravity-fixture";
    concordia::store::upsert_stored_account(
        &state,
        concordia::store::StoredAccount {
            id: account.into(),
            provider: agy_kind(),
            home_path: Some(home.to_string_lossy().into_owned()),
            label: "Fixture".into(),
            created_at: "0".into(),
        },
    )
    .unwrap();
    let models = concordia::models::refresh_at(&state, agy_kind(), account).unwrap();
    assert_eq!(models.models.len(), 4);
    assert!(models
        .models
        .iter()
        .any(|model| model.id == "gemini-4-hydrogen-low"
            && model.display_name == "Gemini 4 Hydrogen (Low)"));
}

#[tokio::test]
async fn agy_weekly_usage_applies_with_or_without_a_model() {
    let (env, _, home, _) = agy_fixture();
    let state = env.path("state");
    let account = "antigravity-fixture";
    let mut usage = concordia::usage::UsageFetcher::new(state.clone());
    usage.snapshot(agy_kind(), account, &home);
    tokio::time::timeout(Duration::from_secs(5), async {
        while !usage.poll() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let snapshot = usage.snapshot(agy_kind(), account, &home);
    assert_eq!(snapshot.windows[0].label, "Weekly limit");
    assert_eq!(
        snapshot.windows[0].resets.as_deref(),
        Some("2026-12-21T18:51:32Z")
    );
    assert_eq!(snapshot.windows[0].left_pct().round(), 98.0);
    let future_report = include_str!("fixtures/streams/agy/1.5.30/usage-json.stdout.txt")
        .trim_start_matches('\u{feff}')
        .replace("2026-12-21T18:51:32Z", "2099-12-21T18:51:32Z");
    let state = env.path("future-usage");
    let mut usage = concordia::usage::UsageFetcher::new(state.clone())
        .with_antigravity_runner(Arc::new(move |_| Ok(future_report.clone())));
    usage.snapshot(agy_kind(), account, &home);
    tokio::time::timeout(Duration::from_secs(5), async {
        while !usage.poll() {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    for model in [None, Some("gemini-4-hydrogen-low")] {
        let observed = concordia::usage::peek_cached_usage_for_model(
            &state,
            agy_kind(),
            account,
            &home,
            model,
        )
        .unwrap();
        assert_eq!(observed.remaining_pct.unwrap().round(), 98.0);
    }
    let cache = std::fs::read_dir(state.join("usage-cache"))
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let mut legacy: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&cache).unwrap()).unwrap();
    legacy["windows"][0]["label"] = "weekly".into();
    legacy["windows"][0]["bucket"] = "Gemini 4".into();
    std::fs::write(cache, serde_json::to_vec(&legacy).unwrap()).unwrap();
    let snapshot = concordia::usage::UsageFetcher::new(state).snapshot(agy_kind(), account, &home);
    assert_eq!(snapshot.windows[0].label, "Weekly limit");
    assert!(snapshot.windows[0].bucket.is_none());
}

#[test]
fn agy_model_failure_names_the_native_command_and_fixed_login_hint() {
    let (mut env, _, home, _) = agy_fixture();
    env.set("FAKE_AGY_MODELS_FAIL", "1");
    let state = env.path("state");
    concordia::store::upsert_stored_account(
        &state,
        concordia::store::StoredAccount {
            id: "agy-error".into(),
            provider: agy_kind(),
            home_path: Some(home.to_string_lossy().into_owned()),
            label: "Fixture".into(),
            created_at: "0".into(),
        },
    )
    .unwrap();
    let error = concordia::models::refresh_at(&state, agy_kind(), "agy-error")
        .err()
        .unwrap();
    assert!(error.contains("agy models failed"), "{error}");
    assert!(error.contains("/use add antigravity"));
    assert!(!error.contains("private provider diagnostic"));
}

#[test]
fn agy_recent_sessions_use_native_metadata_titles() {
    let (env, _, home, _) = agy_fixture();
    let native = home.join(".gemini/antigravity-cli");
    std::fs::create_dir_all(native.join("conversations")).unwrap();
    std::fs::create_dir_all(native.join("cache")).unwrap();
    std::fs::write(
        native.join("conversations").join(format!("{AGY_ID}.db")),
        [],
    )
    .unwrap();
    std::fs::write(
        native.join("conversations/33333333-aaaa-bbbb-cccc-444444444444.db"),
        [],
    )
    .unwrap();
    let path = native.join("cache/conversation_metadata.json");
    let mut metadata =
        include_bytes!("fixtures/streams/agy/1.5.30/conversation_metadata.json").to_vec();
    metadata.resize(1024 * 1024 + 1, b' ');
    std::fs::write(&path, &metadata).unwrap();
    let state = env.path("state");
    concordia::store::upsert_stored_account(
        &state,
        concordia::store::StoredAccount {
            id: "agy-recent".into(),
            provider: agy_kind(),
            home_path: Some(home.to_string_lossy().into_owned()),
            label: "Fixture".into(),
            created_at: "0".into(),
        },
    )
    .unwrap();
    let rows = concordia::sessions::list_recent_sessions(&state, 20);
    let rows: Vec<_> = rows
        .iter()
        .filter(|row| row.account == "agy-recent")
        .collect();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].preview.as_deref(), Some("Captured turn"));

    metadata.resize(8 * 1024 * 1024 + 1, b' ');
    std::fs::write(path, metadata).unwrap();
    let scan = concordia::sessions::list_native_records_bounded(
        &state,
        20,
        Some("agy-recent"),
        Some(agy_kind()),
    );
    assert!(scan.truncated);
    assert!(scan.antigravity_metadata_truncated);
    assert!(scan.records.is_empty());

    let fallback_cache = home.join(".gemini/cache");
    std::fs::create_dir_all(&fallback_cache).unwrap();
    std::fs::write(
        fallback_cache.join("conversation_metadata.json"),
        include_bytes!("fixtures/streams/agy/1.5.30/conversation_metadata.json"),
    )
    .unwrap();
    let scan = concordia::sessions::list_native_records_bounded(
        &state,
        20,
        Some("agy-recent"),
        Some(agy_kind()),
    );
    assert!(!scan.truncated);
    assert!(!scan.antigravity_metadata_truncated);
    assert_eq!(scan.records.len(), 1);
    assert_eq!(scan.records[0].0.preview.as_deref(), Some("Captured turn"));
}

struct Env {
    _guard: MutexGuard<'static, ()>,
    dir: tempfile::TempDir,
    keys: Vec<&'static str>,
}

impl Env {
    fn new() -> Self {
        let mut env = Env {
            _guard: LOCK.lock().unwrap_or_else(|e| e.into_inner()),
            dir: tempfile::tempdir().unwrap(),
            keys: Vec::new(),
        };
        let root = env.dir.path().to_path_buf();
        env.set("CONCORDIA_TEST_GUARD", "1");
        env.set("CONCORDIA_TEST_HOME", root.join("home"));
        env.set("CONCORDIA_STATE_DIR", root.join("state"));
        env.set(
            "CONCORDIA_RELEASE_CACHE_DIR",
            root.join("cache").join("releases"),
        );
        env
    }
    fn set(&mut self, k: &'static str, v: impl AsRef<std::ffi::OsStr>) {
        std::env::set_var(k, v);
        self.keys.push(k);
    }
    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }
    fn use_codex(&mut self, via_cmd_shim: bool) {
        let bin = if via_cmd_shim {
            let shim = self.path("codex.cmd");
            std::fs::write(&shim, format!("@ECHO off\r\n\"{FAKE}\" %*\r\n")).unwrap();
            shim
        } else {
            PathBuf::from(FAKE)
        };
        self.set("CONCORDIA_CODEX_BIN", bin);
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        for k in &self.keys {
            std::env::remove_var(k);
        }
    }
}

fn unhex(s: &str) -> String {
    let bytes: Vec<u8> = (0..s.len() / 2)
        .map(|i| u8::from_str_radix(&s[i * 2..i * 2 + 2], 16).unwrap())
        .collect();
    String::from_utf8(bytes).unwrap()
}

#[derive(Debug, Default)]
struct Received {
    args: Vec<String>,
    env: Vec<(String, String)>,
    cwd: String,
    stdin: Option<String>,
}

fn read_received(path: &Path) -> Received {
    let mut r = Received::default();
    for line in std::fs::read_to_string(path)
        .expect("fake provider output")
        .lines()
    {
        if let Some(h) = line.strip_prefix("ARG:") {
            r.args.push(unhex(h));
        } else if let Some(rest) = line.strip_prefix("ENV:") {
            let (k, v) = rest.split_once('=').unwrap();
            r.env.push((k.to_string(), unhex(v)));
        } else if let Some(h) = line.strip_prefix("CWD:") {
            r.cwd = unhex(h);
        } else if let Some(h) = line.strip_prefix("STDIN:") {
            r.stdin = Some(unhex(h));
        }
    }
    r
}

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("fixtures")
        .join("control-plane")
        .join(name)
}

fn req<'a>(prompt: &'a str, cwd: &'a Path, home: Option<&'a Path>) -> ProviderTurnRequest<'a> {
    ProviderTurnRequest {
        images: &[],
        provider: ProviderKind::Codex,
        prompt,
        cwd,
        home_path: home,
        model: None,
        effort: None,
        fast: false,
        native_session_id: None,
        trust: TrustMode::Edit,
        context_prefix: None,
        local_time: None,
        compaction: Default::default(),
    }
}

fn prompt_arg(r: &Received) -> &str {
    r.args.last().expect("at least the prompt arg")
}

const NASTY: &str = "line one\nline two with \"double\" and 'single' quotes\n\
    percent %PATH% %1 caret ^ amp & pipe | redirect < > paren (x) bang !\n\
    unicode 日本語 émoji ✓\n  indented\ttab";

#[tokio::test]
async fn shell_start_arrives_while_provider_waits_for_completion_gate() {
    use concordia::provider::stream_cards::CardStatus;
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "gated-stream");
    env.set("FAKE_PROVIDER_STREAM", fixture("codex-stream.jsonl"));
    let gate = env.path("release-stream");
    env.set("FAKE_PROVIDER_GATE", &gate);
    let (tx, mut rx) = mpsc::channel(64);
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let request = req("stream before completion", &cwd, None);
    let run = run_provider_turn_with_progress(&request, None, Some(tx));
    tokio::pin!(run);
    tokio::time::timeout(Duration::from_secs(10), async {
        loop {
            tokio::select! {
                result = &mut run => panic!("provider finished before gate release: {result:?}"),
                event = rx.recv() => match event.expect("progress stream open") {
                    TurnProgress::Card(card) if card.status == CardStatus::Running => break,
                    _ => {}
                }
            }
        }
    })
    .await
    .expect("running shell event must arrive before completion");
    assert!(!gate.exists());
    std::fs::write(gate, "release").unwrap();
    let outcome = tokio::time::timeout(Duration::from_secs(10), run)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(outcome.exit_code, Some(0));
    assert!(outcome
        .cards
        .iter()
        .any(|card| card.status == CardStatus::Done));
}

#[tokio::test]
async fn streams_session_text_and_cards_through_the_real_runner() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "stream");
    env.set("FAKE_PROVIDER_STREAM", fixture("codex-stream.jsonl"));
    let home = env.path("home");
    std::fs::create_dir_all(&home).unwrap();
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);

    let (tx, mut rx) = mpsc::channel(64);
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outcome = run_provider_turn_with_progress(&req("hi", &cwd, Some(&home)), None, Some(tx))
        .await
        .unwrap();

    assert_eq!(outcome.exit_code, Some(0));
    assert!(!outcome.cancelled);
    assert_eq!(
        outcome.session_id.as_deref(),
        Some("11111111-2222-3333-4444-555555555555")
    );
    assert!(outcome.text.contains("parity hello"), "{:?}", outcome.text);
    assert!(!outcome.cards.is_empty());

    let mut saw_session = false;
    let mut saw_text = false;
    while let Ok(ev) = rx.try_recv() {
        match ev {
            TurnProgress::Session(_) => saw_session = true,
            TurnProgress::Text(_) => saw_text = true,
            _ => {}
        }
    }
    assert!(saw_session && saw_text);

    let got = read_received(&out_file);
    assert!(got
        .env
        .iter()
        .any(|(k, v)| k == "CODEX_HOME" && Path::new(v) == home));
    assert_eq!(
        Path::new(&got.cwd).canonicalize().unwrap(),
        cwd.canonicalize().unwrap()
    );
    assert!(got.args.iter().all(|a| a != "--last" && a != "--continue"));
    assert_eq!(&got.args[..2], ["exec", "--json"]);
}

#[tokio::test]
async fn nasty_prompt_survives_a_direct_exe_byte_for_byte() {
    let mut env = Env::new();
    env.use_codex(false);
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);
    env.set("FAKE_PROVIDER_MODE", "stream");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();

    run_provider_turn(&req(NASTY, &cwd, None), None)
        .await
        .unwrap();
    assert_eq!(prompt_arg(&read_received(&out_file)), NASTY);
}

async fn received_via_shim(prompt: &str, with_managed_home: bool) -> Received {
    let mut env = Env::new();
    env.use_codex(true);
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);
    env.set("FAKE_PROVIDER_READ_STDIN", "1");
    env.set("FAKE_PROVIDER_MODE", "stream");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let home = with_managed_home.then(|| {
        let home = env.path("state").join("homes").join("codex-3");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(
            home.join("config.toml"),
            "[sandbox_workspace_write] # workspace policy\r\nexclude_slash_tmp = true\r\n",
        )
        .unwrap();
        home
    });
    run_provider_turn(&req(prompt, &cwd, home.as_deref()), None)
        .await
        .expect("turn must start behind a .cmd shim");
    if let Some(home) = home {
        let config = std::fs::read_to_string(home.join("config.toml")).unwrap();
        assert_eq!(
            config,
            "[sandbox_workspace_write] # workspace policy\r\nnetwork_access = true\r\nexclude_slash_tmp = true\r\n"
        );
    }
    read_received(&out_file)
}

#[tokio::test]
async fn a_multi_line_special_character_prompt_behind_a_cmd_shim_arrives_intact_over_stdin() {
    let got = received_via_shim(NASTY, false).await;
    assert_eq!(
        got.stdin.as_deref(),
        Some(NASTY),
        "prompt must arrive byte-for-byte"
    );
    assert_eq!(
        prompt_arg(&got),
        "-",
        "codex reads its prompt from stdin when given `-`"
    );
    assert!(!got.args.iter().any(|a| a.contains("line one")));
}

#[tokio::test]
async fn a_very_long_prompt_behind_a_cmd_shim_arrives_intact_over_stdin() {
    let long = "word ".repeat(4000);
    let got = received_via_shim(&long, false).await;
    assert_eq!(got.stdin.as_deref(), Some(long.as_str()));
    assert_eq!(prompt_arg(&got), "-");
}

#[tokio::test]
async fn a_simple_prompt_behind_a_cmd_shim_keeps_the_proven_argv_path() {
    let got = received_via_shim("fix the bug in src/main.rs, please?", true).await;
    assert_eq!(
        got.stdin.as_deref(),
        Some(""),
        "nothing is piped for a plain prompt"
    );
    assert_eq!(prompt_arg(&got), "fix the bug in src/main.rs, please?");
    assert!(!got.args.iter().any(|arg| arg.contains("network_access")));
}

#[tokio::test]
async fn a_prompt_that_looks_like_a_flag_is_never_passed_as_one() {
    let mut env = Env::new();
    env.use_codex(false);
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);
    env.set("FAKE_PROVIDER_READ_STDIN", "1");
    env.set("FAKE_PROVIDER_MODE", "stream");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let flag = "--dangerously-bypass-approvals-and-sandbox";
    run_provider_turn(&req(flag, &cwd, None), None)
        .await
        .unwrap();
    let got = read_received(&out_file);
    assert!(!got.args.iter().any(|a| a == flag), "{:?}", got.args);
    assert_eq!(got.stdin.as_deref(), Some(flag));
}

#[tokio::test]
async fn provider_stderr_is_captured_so_failures_can_be_explained() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "fail");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outcome = run_provider_turn(&req("hi", &cwd, None), None)
        .await
        .unwrap();
    assert_eq!(outcome.exit_code, Some(3));
    assert!(
        outcome.stderr_tail.contains("simulated failure"),
        "{:?}",
        outcome.stderr_tail
    );
}

#[tokio::test]
async fn a_provider_flooding_stderr_cannot_deadlock_the_turn() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "flood");
    env.set("FAKE_PROVIDER_STREAM", fixture("codex-stream.jsonl"));
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outcome = tokio::time::timeout(
        Duration::from_secs(20),
        run_provider_turn(&req("hi", &cwd, None), None),
    )
    .await
    .expect("an unread stderr pipe would hang here")
    .unwrap();
    assert_eq!(outcome.exit_code, Some(0));
    assert!(outcome.text.contains("parity hello"));
    assert!(outcome.stderr_tail.lines().count() <= 12);
    assert!(outcome.stderr_tail.contains("flood line"));
}

#[tokio::test]
async fn stderr_without_newlines_is_bounded() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "stderr-flood-no-newline");
    env.set("FAKE_PROVIDER_STREAM", fixture("codex-stream.jsonl"));
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outcome = tokio::time::timeout(
        Duration::from_secs(20),
        run_provider_turn(&req("hi", &cwd, None), None),
    )
    .await
    .expect("bounded stderr must not hang")
    .unwrap();
    assert_eq!(outcome.exit_code, Some(0));
    assert!(outcome.stderr_tail.len() <= 1024 * 1024 + 32);
}

#[tokio::test]
async fn a_failing_provider_reports_its_exit_code_not_a_panic() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "fail");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let outcome = run_provider_turn(&req("hi", &cwd, None), None)
        .await
        .unwrap();
    assert_eq!(outcome.exit_code, Some(3));
    assert!(!outcome.cancelled);
}

#[tokio::test]
async fn a_missing_provider_binary_is_a_clear_error() {
    let mut env = Env::new();
    env.set("CONCORDIA_CODEX_BIN", env.path("definitely-not-here.exe"));
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let err = run_provider_turn(&req("hi", &cwd, None), None)
        .await
        .unwrap_err();
    assert!(format!("{err:#}").contains("spawn"), "{err:#}");
}

async fn wait_for_file(path: &Path, secs: u64) -> String {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(secs) {
        if let Ok(s) = std::fs::read_to_string(path) {
            if !s.trim().is_empty() {
                return s;
            }
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("timed out waiting for {}", path.display());
}

async fn cancel_scenario(via_cmd_shim: bool, mode: &str) {
    let mut env = Env::new();
    env.use_codex(via_cmd_shim);
    env.set("FAKE_PROVIDER_MODE", mode);
    let pid_file = env.path("pid.txt");
    env.set("FAKE_PROVIDER_PID", &pid_file);
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();

    let (htx, mut hrx) = mpsc::unbounded_channel::<Arc<RunningTurn>>();
    let cwd2 = cwd.clone();
    let task =
        tokio::spawn(async move { run_provider_turn(&req("hi", &cwd2, None), Some(htx)).await });

    let handle = tokio::time::timeout(Duration::from_secs(10), hrx.recv())
        .await
        .expect("handle")
        .expect("handle sent");
    let pid: u32 = wait_for_file(&pid_file, 15).await.trim().parse().unwrap();
    assert!(
        process_alive(pid),
        "provider should be running before cancel"
    );
    if mode == "eof-hang" {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }

    handle.cancel();
    let outcome = tokio::time::timeout(Duration::from_secs(10), task)
        .await
        .expect("runner must return promptly after cancel")
        .unwrap()
        .unwrap();
    assert!(outcome.cancelled);

    let start = Instant::now();
    while process_alive(pid) && start.elapsed() < Duration::from_secs(5) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(
        !process_alive(pid),
        "provider pid {pid} survived cancel (via_cmd_shim={via_cmd_shim})"
    );
}

#[tokio::test]
async fn cancelling_one_turn_does_not_kill_another() {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", "hang");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();

    let (tx1, mut rx1) = mpsc::unbounded_channel::<Arc<RunningTurn>>();
    let first_cwd = cwd.clone();
    let first =
        tokio::spawn(
            async move { run_provider_turn(&req("first", &first_cwd, None), Some(tx1)).await },
        );
    let first_handle = tokio::time::timeout(Duration::from_secs(10), rx1.recv())
        .await
        .unwrap()
        .unwrap();
    let (tx2, mut rx2) = mpsc::unbounded_channel::<Arc<RunningTurn>>();
    let second_cwd = cwd.clone();
    let second = tokio::spawn(async move {
        run_provider_turn(&req("second", &second_cwd, None), Some(tx2)).await
    });
    let second_handle = tokio::time::timeout(Duration::from_secs(10), rx2.recv())
        .await
        .unwrap()
        .unwrap();

    first_handle.cancel();
    let first_outcome = tokio::time::timeout(Duration::from_secs(10), first)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(first_outcome.cancelled);
    let other_start = Instant::now();
    while !second_handle.child_is_alive().await && other_start.elapsed() < Duration::from_secs(5) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(
        second_handle.child_is_alive().await,
        "the other provider was killed (pid={})",
        second_handle.process_id()
    );

    second_handle.cancel();
    let second_outcome = tokio::time::timeout(Duration::from_secs(10), second)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(second_outcome.cancelled);
}

#[tokio::test]
async fn cancel_stops_a_direct_provider() {
    cancel_scenario(false, "hang").await;
}

#[tokio::test]
async fn cancel_stops_the_provider_behind_a_cmd_shim_not_just_the_shim() {
    cancel_scenario(true, "hang").await;
}

#[cfg(windows)]
#[tokio::test]
async fn cancel_after_stdout_eof_is_reported_as_cancellation() {
    cancel_scenario(false, "eof-hang").await;
}

async fn stream_after_odd_output(mode: &'static str) -> concordia::provider::TurnOutcome {
    let mut env = Env::new();
    env.use_codex(false);
    env.set("FAKE_PROVIDER_MODE", mode);
    env.set("FAKE_PROVIDER_STREAM", fixture("codex-stream.jsonl"));
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    tokio::time::timeout(
        Duration::from_secs(30),
        run_provider_turn(&req("hi", &cwd, None), None),
    )
    .await
    .expect("turn must not hang")
    .unwrap()
}

#[tokio::test]
async fn invalid_utf8_from_the_provider_does_not_truncate_the_reply() {
    let outcome = stream_after_odd_output("badutf8").await;
    assert_eq!(outcome.exit_code, Some(0));
    assert_eq!(
        outcome.session_id.as_deref(),
        Some("11111111-2222-3333-4444-555555555555")
    );
    assert!(outcome.text.contains("parity hello"), "{:?}", outcome.text);
}

#[tokio::test]
async fn a_multi_megabyte_line_is_bounded_and_the_rest_of_the_stream_still_parses() {
    let outcome = stream_after_odd_output("longline").await;
    assert_eq!(outcome.exit_code, Some(0));
    assert!(
        outcome.text.contains("parity hello"),
        "stream after the long line was lost"
    );
    assert!(
        outcome.text.len() < 2 * 1024 * 1024,
        "reply text ballooned to {} bytes",
        outcome.text.len()
    );
}

fn req_for<'a>(
    provider: ProviderKind,
    prompt: &'a str,
    cwd: &'a Path,
    session: Option<&'a str>,
) -> ProviderTurnRequest<'a> {
    ProviderTurnRequest {
        images: &[],
        provider,
        prompt,
        cwd,
        home_path: None,
        model: None,
        effort: None,
        fast: false,
        native_session_id: session,
        trust: TrustMode::Edit,
        context_prefix: None,
        local_time: None,
        compaction: Default::default(),
    }
}

fn arg_after<'a>(r: &'a Received, flag: &str) -> Option<&'a str> {
    r.args
        .windows(2)
        .find(|w| w[0] == flag)
        .map(|w| w[1].as_str())
}

#[tokio::test]
async fn a_claude_conversation_names_its_session_then_resumes_it() {
    let mut env = Env::new();
    env.set("CONCORDIA_CLAUDE_BIN", FAKE);
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);
    env.set("FAKE_PROVIDER_MODE", "stream");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();

    let first = run_provider_turn(&req_for(ProviderKind::Claude, "hello", &cwd, None), None)
        .await
        .unwrap();
    let got = read_received(&out_file);
    let sid = arg_after(&got, "--session-id").expect("first turn must name its session");
    assert_eq!(sid.len(), 36, "a UUID: {sid}");
    assert!(arg_after(&got, "--resume").is_none());
    assert_eq!(first.session_id.as_deref(), Some(sid));

    let sid = sid.to_string();
    let second = run_provider_turn(
        &req_for(ProviderKind::Claude, "and again", &cwd, Some(&sid)),
        None,
    )
    .await
    .unwrap();
    let got = read_received(&out_file);
    assert_eq!(arg_after(&got, "--resume"), Some(sid.as_str()));
    assert!(arg_after(&got, "--session-id").is_none());
    assert_eq!(prompt_arg(&got), "and again");
    assert!(
        second.session_id.is_none(),
        "an existing session is not re-reported as new"
    );
}

#[tokio::test]
async fn a_failed_first_claude_turn_does_not_leave_a_session_to_resume() {
    let mut env = Env::new();
    env.set("CONCORDIA_CLAUDE_BIN", FAKE);
    env.set("FAKE_PROVIDER_MODE", "fail");
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let out = run_provider_turn(&req_for(ProviderKind::Claude, "hi", &cwd, None), None)
        .await
        .unwrap();
    assert_eq!(out.exit_code, Some(3));
    assert!(out.session_id.is_none(), "{:?}", out.session_id);
}

#[tokio::test]
async fn a_cursor_conversation_gets_a_created_chat_and_resumes_it() {
    let mut env = Env::new();
    env.set("CONCORDIA_AGENT_BIN", FAKE);
    let out_file = env.path("received.txt");
    env.set("FAKE_PROVIDER_OUT", &out_file);
    env.set("FAKE_PROVIDER_MODE", "stream");
    let id = "3f2a9c1e-7b44-4d0a-9e51-0a1b2c3d4e5f";
    env.set("FAKE_PROVIDER_CHAT_OUT", format!(r#"{{"chatId":"{id}"}}"#));
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();

    let first = run_provider_turn(&req_for(ProviderKind::GrokBuild, "hello", &cwd, None), None)
        .await
        .unwrap();
    let got = read_received(&out_file);
    assert_eq!(arg_after(&got, "--resume"), Some(id));
    assert_eq!(prompt_arg(&got), "hello", "the prompt stays last");
    assert_eq!(first.session_id.as_deref(), Some(id));

    let second = run_provider_turn(&req_for(ProviderKind::GrokBuild, "more", &cwd, Some(id)), None)
        .await
        .unwrap();
    let got = read_received(&out_file);
    assert_eq!(arg_after(&got, "--resume"), Some(id));
    assert!(second.session_id.is_none());
}

#[tokio::test]
async fn cursor_refuses_dispatch_when_create_chat_is_unusable() {
    for (label, key, value) in [
        ("garbage output", "FAKE_PROVIDER_CHAT_OUT", "no id here"),
        ("a failing command", "FAKE_PROVIDER_CHAT_FAIL", "1"),
    ] {
        let mut env = Env::new();
        env.set("CONCORDIA_AGENT_BIN", FAKE);
        let out_file = env.path("received.txt");
        env.set("FAKE_PROVIDER_OUT", &out_file);
        env.set("FAKE_PROVIDER_MODE", "stream");
        env.set(key, value);
        let cwd = env.path("work");
        std::fs::create_dir_all(&cwd).unwrap();
        let error = run_provider_turn(&req_for(ProviderKind::GrokBuild, "hello", &cwd, None), None)
            .await
            .unwrap_err();
        assert!(
            error.to_string().contains("exact native chat"),
            "{label}: {error}"
        );
        assert_eq!(
            read_received(&out_file).args,
            ["create-chat"],
            "{label}: only metadata initialization may run; no model turn"
        );
    }
}

#[tokio::test]
async fn a_claude_result_line_with_usage_reaches_progress_but_never_the_reply() {
    let mut env = Env::new();
    env.set("CONCORDIA_CLAUDE_BIN", FAKE);
    env.set("FAKE_PROVIDER_MODE", "stream");
    let stream = env.path("claude-stream.jsonl");
    std::fs::write(
        &stream,
        concat!(
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"synthetic reply"}]}}"#,
            "\n",
            r#"{"type":"result","subtype":"success","is_error":false,"result":"synthetic reply","total_cost_usd":0.5,"usage":{"input_tokens":1200,"output_tokens":34,"cache_read_input_tokens":800}}"#,
            "\n"
        ),
    )
    .unwrap();
    env.set("FAKE_PROVIDER_STREAM", &stream);
    let cwd = env.path("work");
    std::fs::create_dir_all(&cwd).unwrap();
    let (tx, mut rx) = mpsc::channel(64);
    let outcome = run_provider_turn_with_progress(
        &req_for(ProviderKind::Claude, "hi", &cwd, None),
        None,
        Some(tx),
    )
    .await
    .unwrap();
    assert_eq!(outcome.text.trim(), "synthetic reply");
    let mut usage = None;
    while let Ok(ev) = rx.try_recv() {
        if let TurnProgress::Usage(u) = ev {
            usage = Some(u);
        }
    }
    let u = usage.expect("usage progress event");
    assert_eq!(
        (u.input, u.output, u.cached),
        (Some(1200), Some(34), Some(800))
    );
    assert_eq!(u.cost_usd, Some(0.5));
}
