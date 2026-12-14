use super::stream_cards::{StreamPart, TurnUsage};
use super::{PlannedTurn, ProviderKind, ProviderTurnRequest};
use anyhow::{bail, ensure, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const KIND: ProviderKind = ProviderKind::Antigravity;
pub(crate) const INSTALL_HINT: &str =
    "agy not found. Install Antigravity with winget install Google.AntigravityCLI or irm https://antigravity.google/cli/install.ps1 | iex";
pub(super) const EFFORTS: &[&str] = &["none", "low", "medium", "high", "xhigh", "max"];

pub fn binary() -> Result<PathBuf> {
    let located = super::locate_real(KIND).map_err(|_| anyhow::anyhow!(INSTALL_HINT))?;
    ensure!(located.path.is_file(), "{INSTALL_HINT}");
    ensure!(
        !super::launch::is_batch_shim(&located.path.to_string_lossy()),
        "Antigravity requires the native agy executable"
    );
    Ok(located.path)
}

pub fn account_env(home: Option<&Path>) -> Vec<(String, String)> {
    let Some(home) = home else {
        return Vec::new();
    };
    let mut env = vec![
        ("HOME".into(), home.to_string_lossy().into_owned()),
        ("USERPROFILE".into(), home.to_string_lossy().into_owned()),
    ];
    if isolated(home) {
        env.extend([
            ("AGY_CLI_FORCE_FILE_TOKEN_STORAGE".into(), "1".into()),
            ("AGY_ENABLE_SHARED_SERVER".into(), "false".into()),
        ]);
    }
    env
}

fn isolated(home: &Path) -> bool {
    let same = dirs::home_dir()
        .and_then(|path| path.canonicalize().ok())
        .zip(home.canonicalize().ok())
        .is_some_and(|(native, selected)| native == selected);
    !same
}

pub fn account_env_remove(home: Option<&Path>) -> &'static [&'static str] {
    if home.is_some_and(isolated) {
        &[
            "AGY_ACCOUNT",
            "AGY_ADC_AUTH",
            "AGY_CLI_TOKEN_SEEDED",
            "AGY_LLM_GATEWAY_API_KEY",
            "ANTIGRAVITY_APP_DATA_DIR",
            "ANTIGRAVITY_GEMINI_DIR",
            "GEMINI_API_KEY",
            "GEMINI_HOME",
            "GOOGLE_API_KEY",
            "GOOGLE_APPLICATION_CREDENTIALS",
            "JETSKI_OAUTH_TOKEN",
        ]
    } else {
        &[]
    }
}

pub fn conversation_args(session: Option<&str>) -> Result<Vec<String>> {
    let Some(id) = session.filter(|id| !id.trim().is_empty()) else {
        return Ok(Vec::new());
    };
    ensure!(valid_id(id), "Invalid Antigravity conversation ID");
    Ok(vec!["--conversation".into(), id.into()])
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

pub(super) fn plan(req: &ProviderTurnRequest<'_>, prompt: String) -> Result<PlannedTurn> {
    use crate::store::TrustMode;
    let mut argv = vec![
        "--print".into(),
        "--input-format".into(),
        "stream-json".into(),
        "--output-format".into(),
        "stream-json".into(),
    ];
    argv.extend(super::turn_options::cli_args(KIND, &req.options())?);
    match req.trust {
        TrustMode::Plan => argv.extend(["--mode".into(), "plan".into()]),
        TrustMode::Edit | TrustMode::Full => argv.extend(["--mode".into(), "accept-edits".into()]),
        TrustMode::Ask => {}
    }
    argv.extend(conversation_args(req.native_session_id)?);
    argv.push(prompt.clone());
    Ok(PlannedTurn {
        command: binary()?.to_string_lossy().into_owned(),
        argv,
        env: account_env(req.home_path),
        env_remove: account_env_remove(req.home_path)
            .iter()
            .map(|key| (*key).into())
            .collect(),
        cwd: req.cwd.to_string_lossy().into_owned(),
        prompt,
        new_session_id: None,
        provider: KIND,
        standing_context: None,
    })
}

pub(super) fn input(prompt: &str) -> String {
    format!("{}\n", json!({"event":"user","message":{"content":prompt}}))
}

pub(super) fn parse_line(
    line: &str,
    expected: Option<&str>,
    bound: Option<&str>,
    terminal: &mut Option<bool>,
) -> Result<Vec<StreamPart>> {
    let event: Value = serde_json::from_str(line)?;
    let kind = event["event"]
        .as_str()
        .ok_or_else(|| anyhow::anyhow!("Missing Antigravity event type"))?;
    let mut parts = Vec::new();
    match kind {
        "init" | "result" => {
            let result = &event["result"];
            let id = event["conversation_id"].as_str();
            let result_id = result["conversation_id"]
                .as_str()
                .filter(|id| !id.is_empty());
            let id = id.or(result_id);
            if let Some(id) = id {
                ensure!(
                    valid_id(id)
                        && expected.or(bound).is_none_or(|expected| expected == id)
                        && result_id.is_none_or(|result_id| result_id == id),
                    "Antigravity returned a different conversation ID"
                );
                if bound.is_none() {
                    parts.push(StreamPart::Session(id.to_owned()));
                }
            }
            if kind == "init" {
                ensure!(
                    id.is_some(),
                    "Antigravity init is missing a conversation ID"
                );
                return Ok(parts);
            }
            ensure!(
                terminal.is_none(),
                "Antigravity returned multiple terminal results"
            );
            match result["status"].as_str() {
                Some("SUCCESS") => {
                    ensure!(
                        id.is_some() || bound.is_some(),
                        "Antigravity omitted its conversation ID"
                    );
                    *terminal = Some(false);
                    if let Some(text) = result["response"].as_str() {
                        parts.push(StreamPart::Text(text.to_owned()));
                    }
                }
                Some("ERROR") => {
                    *terminal = Some(true);
                    parts.push(StreamPart::Error(
                        result["error"]
                            .as_str()
                            .unwrap_or("Antigravity reported a turn error")
                            .to_owned(),
                    ));
                }
                _ => bail!("Antigravity returned an unrecognized result status"),
            }
            if let Some(usage) = result["usage"].as_object() {
                let value = |key: &str| usage.get(key).and_then(Value::as_u64);
                let input = value("input_tokens");
                let output = value("output_tokens");
                if input.is_some() || output.is_some() {
                    parts.push(StreamPart::Usage(TurnUsage {
                        input,
                        output,
                        cached: value("cache_read_tokens"),
                        ..Default::default()
                    }));
                }
            }
        }
        _ => {}
    }
    Ok(parts)
}

pub(crate) fn command_output(home: &Path, args: &[&str], timeout: Duration) -> Result<String, String> {
    let mut command = crate::process_ui::command(binary().map_err(|error| error.to_string())?);
    command
        .args(args)
        .envs(account_env(Some(home)))
        .current_dir(home);
    for key in account_env_remove(Some(home)) {
        command.env_remove(key);
    }
    let output = crate::process_lifetime::capture(command, timeout, 1024 * 1024)?;
    if !output.status.success() {
        return Err(format!("agy {} failed (exit {})", args[0], output.status));
    }
    String::from_utf8(output.stdout).map_err(|_| format!("agy {} returned invalid text", args[0]))
}

pub(crate) fn home_ready(home: &Path) -> bool {
    use std::sync::{LazyLock, Mutex};
    static STATUS: LazyLock<Mutex<HashMap<PathBuf, (Instant, bool)>>> =
        LazyLock::new(Mutex::default);

    if !home.is_dir()
        || (crate::test_guard::is_enabled() && std::env::var_os("CONCORDIA_AGY_BIN").is_none())
    {
        return false;
    }
    let mut status = STATUS.lock().unwrap_or_else(|error| error.into_inner());
    status.retain(|_, (checked, ready)| {
        checked.elapsed() < Duration::from_secs(if *ready { 60 } else { 3 })
    });
    if let Some((_, ready)) = status.get(home) {
        return *ready;
    }
    let ready = command_output(home, &["login", "--status"], Duration::from_secs(2)).is_ok();
    status.insert(home.to_owned(), (Instant::now(), ready));
    ready
}
