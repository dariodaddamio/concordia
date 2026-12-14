use super::stream_cards::{tool_label, CardStatus, StreamCard, StreamPart, TurnUsage};
use super::{PlannedTurn, ProviderKind, ProviderTurnRequest};
use anyhow::{bail, ensure, Result};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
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
    let Some(home) = home.filter(|home| isolated(home)) else {
        return Vec::new();
    };
    vec![
        (
            if cfg!(windows) { "USERPROFILE" } else { "HOME" }.into(),
            home.to_string_lossy().into_owned(),
        ),
        ("AGY_CLI_FORCE_FILE_TOKEN_STORAGE".into(), "1".into()),
        ("AGY_ENABLE_SHARED_SERVER".into(), "false".into()),
    ]
}

fn isolated(home: &Path) -> bool {
    let same = dirs::home_dir()
        .and_then(|path| path.canonicalize().ok())
        .zip(home.canonicalize().ok())
        .is_some_and(|(native, selected)| native == selected);
    !same
}

pub(crate) const ISOLATED_ENV_REMOVE: &[&str] = &[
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
];

pub fn account_env_remove(home: Option<&Path>) -> &'static [&'static str] {
    if home.is_some_and(isolated) {
        ISOLATED_ENV_REMOVE
    } else {
        &[]
    }
}

pub fn conversation_args(session: Option<&str>) -> Result<Vec<String>> {
    let Some(id) = session.filter(|id| !id.trim().is_empty()) else {
        return Ok(Vec::new());
    };
    ensure!(valid_id(id), "Invalid Antigravity conversation ID");
    Ok(vec!["--resume".into(), id.into()])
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
    let mut argv = vec!["--output-format".into(), "stream-json".into()];
    argv.extend(super::turn_options::cli_args(KIND, &req.options())?);
    match req.trust {
        TrustMode::Plan => argv.extend(["--mode".into(), "plan".into()]),
        TrustMode::Edit | TrustMode::Full => argv.extend(["--mode".into(), "accept-edits".into()]),
        TrustMode::Ask => argv.extend(["--print-timeout".into(), "120s".into()]),
    }
    argv.extend(conversation_args(req.native_session_id)?);
    if prompt.starts_with('-') {
        argv.push(format!("--print={prompt}"));
    } else {
        argv.extend(["-p".into(), prompt.clone()]);
    }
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

#[derive(Default)]
pub(super) struct Stream {
    pub(super) expected: Option<String>,
    pub(super) failed: Option<bool>,
    session: Option<String>,
    saw_text: bool,
    last_usage_step: Option<u64>,
    usage: TurnUsage,
}

impl Stream {
    fn bind(&mut self, id: Option<&str>, parts: &mut Vec<StreamPart>) -> Result<()> {
        let Some(id) = id.filter(|id| !id.is_empty()) else {
            return Ok(());
        };
        for known in [self.expected.as_deref(), self.session.as_deref()]
            .into_iter()
            .flatten()
        {
            ensure!(
                id == known,
                "Antigravity returned a different conversation ID"
            );
        }
        ensure!(
            valid_id(id),
            "Antigravity returned an invalid conversation ID"
        );
        if self.session.is_none() {
            self.session = Some(id.to_owned());
            parts.push(StreamPart::Session(id.to_owned()));
        }
        Ok(())
    }

    pub(super) fn parse(&mut self, event: &Value, line: &str) -> Result<Vec<StreamPart>> {
        let mut parts = Vec::new();
        let kind = event["event"].as_str();
        if matches!(kind, Some("init" | "step_update" | "result")) {
            self.bind(event["conversation_id"].as_str(), &mut parts)?;
        }
        match kind {
            Some("init") => {
                ensure!(
                    event["conversation_id"].as_str().is_some_and(valid_id),
                    "Antigravity init is missing a valid conversation ID"
                );
            }
            Some("step_update") => {
                let step = &event["step_update"];
                ensure!(
                    step["conversation_id"].as_str().is_some_and(valid_id),
                    "Antigravity step is missing a valid conversation ID"
                );
                self.bind(step["conversation_id"].as_str(), &mut parts)?;
                self.step(step, &mut parts);
            }
            Some("result") => {
                ensure!(
                    self.failed.is_none(),
                    "Antigravity returned multiple terminal results"
                );
                let result = &event["result"];
                self.bind(result["conversation_id"].as_str(), &mut parts)?;
                match result["status"].as_str() {
                    Some("SUCCESS") => {
                        ensure!(
                            self.session.is_some(),
                            "Antigravity omitted its conversation ID"
                        );
                        self.failed = Some(false);
                        if let Some(text) = result["response"].as_str().filter(|_| !self.saw_text) {
                            parts.push(StreamPart::Text(text.to_owned()));
                        }
                    }
                    Some("ERROR") => {
                        self.failed = Some(true);
                        parts.push(StreamPart::Error(turn_error(result, line)));
                    }
                    _ => bail!("Antigravity returned an unrecognized result status"),
                }
            }
            Some(kind) => log_unknown("event", kind),
            None => bail!("Missing Antigravity event type"),
        }
        Ok(parts)
    }

    fn step(&mut self, step: &Value, parts: &mut Vec<StreamPart>) {
        let state = step["state"].as_str();
        let index = step["step_index"].as_u64();
        match step["step_type"].as_str() {
            Some("user_input" | "system_message") => {}
            Some("agent_response") => {
                if let Some(text) = step["text_delta"].as_str().filter(|text| !text.is_empty()) {
                    self.saw_text = true;
                    parts.push(StreamPart::TextDelta(text.to_owned()));
                }
                let usage = TurnUsage::from_json(step.get("usage"), "cache_read_tokens");
                // Completed agent responses are ordered by conversation step index.
                if let Some(index) = index.filter(|index| {
                    state == Some("DONE")
                        && self.last_usage_step.is_none_or(|last| *index > last)
                        && !usage.is_empty()
                }) {
                    self.last_usage_step = Some(index);
                    fn sum(total: &mut Option<u64>, next: Option<u64>) {
                        if let Some(next) = next {
                            *total = Some(total.unwrap_or_default().saturating_add(next));
                        }
                    }
                    sum(&mut self.usage.input, usage.input);
                    sum(&mut self.usage.output, usage.output);
                    sum(&mut self.usage.cached, usage.cached);
                    parts.push(StreamPart::Usage(self.usage.clone()));
                }
            }
            Some("tool") => {
                let info = &step["tool_info"];
                let Some(name) = step["tool_name"].as_str().or_else(|| info["name"].as_str())
                else {
                    log_unknown("tool update", "missing name");
                    return;
                };
                let status = match state {
                    Some("ACTIVE") => CardStatus::Running,
                    Some("DONE") => CardStatus::Done,
                    Some("ERROR") => CardStatus::Error,
                    _ => {
                        log_unknown("tool state", state.unwrap_or("missing"));
                        return;
                    }
                };
                if let Some(index) = index {
                    let args = &info["parameters"];
                    let detail = ["Path", "path", "CommandLine", "command"]
                        .iter()
                        .find_map(|key| args[*key].as_str())
                        .map(crate::text_safe::terminal_safe);
                    parts.push(StreamPart::Card(StreamCard {
                        id: format!("agy-step-{index}"),
                        title: tool_label(&crate::text_safe::terminal_safe(name)),
                        detail,
                        status,
                    }));
                }
            }
            kind => log_unknown("step", kind.unwrap_or("missing")),
        }
    }
}

fn turn_error(result: &Value, line: &str) -> String {
    if let Some(fields) = result.as_object() {
        let mut details = fields
            .iter()
            .filter(|(key, _)| !matches!(key.as_str(), "status" | "conversation_id"))
            .filter_map(|(_, value)| value.as_str())
            .map(crate::text_safe::terminal_safe)
            .filter(|text| !text.trim().is_empty());
        if let (Some(text), None) = (details.next(), details.next()) {
            return text;
        }
    }
    crate::text_safe::terminal_safe(line)
}

fn log_unknown(field: &str, kind: &str) {
    let kind = if kind.len() <= 64 && kind.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        kind
    } else {
        "unrecognized"
    };
    crate::logging::debug(&format!("Antigravity ignored unknown {field}: {kind}"));
}

pub(crate) fn command_output(
    home: &Path,
    subcommand: &str,
    args: &[&str],
    timeout: Duration,
) -> Result<String, String> {
    let hint = "Run /use add antigravity to sign in to the selected account.";
    let output = capture_command(home, subcommand, args, timeout)
        .map_err(|error| format!("agy {subcommand} failed: {error}. {hint}"))?;
    if !output.status.success() {
        return Err(format!(
            "agy {subcommand} failed ({}). {hint}",
            output.status
        ));
    }
    String::from_utf8(output.stdout)
        .map(|mut text| {
            if text.starts_with('\u{feff}') {
                text.drain(..'\u{feff}'.len_utf8());
            }
            text
        })
        .map_err(|_| format!("agy {subcommand} returned invalid text. {hint}"))
}

fn capture_command(
    home: &Path,
    subcommand: &str,
    args: &[&str],
    timeout: Duration,
) -> Result<std::process::Output, String> {
    let mut command = crate::process_ui::command(binary().map_err(|error| error.to_string())?);
    command
        .arg(subcommand)
        .args(args)
        .envs(account_env(Some(home)))
        .current_dir(home);
    for key in account_env_remove(Some(home)) {
        command.env_remove(key);
    }
    crate::process_lifetime::capture(command, timeout, 1024 * 1024)
}

#[derive(Default)]
struct LoginStatus {
    checked: Option<(Instant, Option<bool>)>,
    pending: bool,
}

static STATUS: LazyLock<Mutex<HashMap<PathBuf, LoginStatus>>> = LazyLock::new(Mutex::default);
static STATUS_REVISION: AtomicU64 = AtomicU64::new(0);

pub fn status_revision() -> u64 {
    STATUS_REVISION.load(Ordering::Acquire)
}

pub(crate) fn home_ready(home: &Path) -> bool {
    home_status(home) == Some(true)
}

pub(crate) fn home_status(home: &Path) -> Option<bool> {
    if !home.is_dir()
        || (crate::test_guard::is_enabled() && std::env::var_os("CONCORDIA_AGY_BIN").is_none())
    {
        return Some(false);
    }
    let mut status = STATUS.lock().unwrap_or_else(|error| error.into_inner());
    status.retain(|_, entry| {
        entry.pending
            || entry
                .checked
                .is_some_and(|(at, _)| at.elapsed() < Duration::from_secs(300))
    });
    let entry = status.entry(home.to_owned()).or_default();
    let ready = entry.checked.and_then(|(_, ready)| ready);
    let fresh = entry.checked.is_some_and(|(at, ready)| {
        at.elapsed() < Duration::from_secs(if ready == Some(true) { 60 } else { 3 })
    });
    if !fresh && !entry.pending {
        let home = home.to_owned();
        entry.pending = std::thread::Builder::new()
            .name("concordia-agy-login-status".into())
            .spawn(move || {
                let ready = capture_command(&home, "login", &["--status"], Duration::from_secs(2))
                    .ok()
                    .and_then(|output| match output.status.code() {
                        Some(0) => Some(true),
                        Some(1) => Some(false),
                        _ => None,
                    });
                let mut status = STATUS.lock().unwrap_or_else(|error| error.into_inner());
                let entry = status.entry(home).or_default();
                let changed = ready != entry.checked.and_then(|(_, ready)| ready);
                entry.checked = Some((Instant::now(), ready));
                entry.pending = false;
                if changed {
                    STATUS_REVISION.fetch_add(1, Ordering::Release);
                }
            })
            .is_ok();
    }
    ready.filter(|ready| *ready || fresh)
}
