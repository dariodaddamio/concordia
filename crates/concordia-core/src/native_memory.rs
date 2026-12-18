pub use crate::store::NativeSessionBinding as Binding;
use crate::{accounts, sessions, store::ProviderKind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
};

const TAIL_BYTES: u64 = 8 * 1024 * 1024;
const HEAD_BYTES: u64 = 64 * 1024;
const IDENTITY_BYTES: u64 = 1024 * 1024;
const LINE_BYTES: usize = 256 * 1024;
const MAX_MESSAGES: usize = 128;
const INDEX_BYTES: u64 = 256 * 1024;
const EXCERPT_BYTES: usize = 8192;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PointerFailureCause {
    FileDeletedOrMoved,
    Replaced,
    RewrittenOrTruncated,
    HeaderChanged,
    AccountHomeChanged,
    RecordTooLarge,
    SessionRejectedByProvider,
    RecordUnreadable,
}

impl PointerFailureCause {
    pub fn label(self) -> &'static str {
        match self {
            Self::FileDeletedOrMoved => "file deleted or moved",
            Self::Replaced => "file replaced",
            Self::RewrittenOrTruncated => "record rewritten or truncated",
            Self::HeaderChanged => "header changed",
            Self::AccountHomeChanged => "account home changed",
            Self::RecordTooLarge => "record too large",
            Self::SessionRejectedByProvider => "session rejected by provider",
            Self::RecordUnreadable => "record unreadable",
        }
    }

    pub fn from_error(error: &str) -> Self {
        let text = error.to_ascii_lowercase();
        if text.contains("home changed") || text.contains("home is unavailable") {
            Self::AccountHomeChanged
        } else if text.contains("record too large") || text.contains("exceeds the read bound") {
            Self::RecordTooLarge
        } else if text.contains("header changed") {
            Self::HeaderChanged
        } else if text.contains("truncated")
            || text.contains("indexed message changed")
            || text.contains("rewritten")
            || text.contains("compacted")
        {
            Self::RewrittenOrTruncated
        } else if text.contains("replaced") {
            Self::Replaced
        } else if text.contains("rejected") || text.contains("session identity mismatch") {
            Self::SessionRejectedByProvider
        } else if text.contains("not found")
            || text.contains("missing")
            || text.contains("deleted")
            || text.contains("moved")
        {
            Self::FileDeletedOrMoved
        } else {
            Self::RecordUnreadable
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    pub(super) fn fixture(provider: ProviderKind, root: &Path, account: &str) -> (PathBuf, String) {
        let home = root.join(account);
        let folder = home.join(if provider == ProviderKind::Codex {
            "sessions"
        } else {
            "projects/fixture"
        });
        fs::create_dir_all(&folder).unwrap();
        let session = "11111111-2222-4333-8444-555555555555".to_string();
        let path = folder.join(format!("{session}.jsonl"));
        let header = if provider == ProviderKind::Codex {
            json!({"type":"session_meta","payload":{"id":session}})
        } else {
            json!({"type":"system","sessionId":session})
        };
        fs::write(&path, format!("{header}\n")).unwrap();
        crate::store::upsert_stored_account(
            root,
            crate::store::StoredAccount {
                id: account.into(),
                provider,
                home_path: Some(home.to_string_lossy().into_owned()),
                label: account.into(),
                created_at: "0".into(),
            },
        )
        .unwrap();
        (path, session)
    }

    pub(super) fn message(provider: ProviderKind, text: &str) -> String {
        if provider == ProviderKind::Codex {
            json!({"type":"response_item","payload":{"role":"user","content":[{"type":"input_text","text":text}]}}).to_string() + "\n"
        } else {
            json!({"type":"user","message":{"role":"user","content":text}}).to_string() + "\n"
        }
    }

    pub(super) fn append(path: &Path, bytes: &[u8]) {
        fs::OpenOptions::new()
            .append(true)
            .open(path)
            .unwrap()
            .write_all(bytes)
            .unwrap();
    }
}

fn timestamp_ms(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    if !text.is_ascii()
        || !(20..=40).contains(&bytes.len())
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !matches!(bytes[10], b'T' | b't')
        || bytes[13] != b':'
        || bytes[16] != b':'
    {
        return None;
    }
    let number = |start: usize, end: usize| {
        let value = text.get(start..end)?;
        value
            .bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| value.parse::<u32>().ok())
            .flatten()
    };
    let (year, month, day, hour, minute, second) = (
        number(0, 4)?,
        number(5, 7)?,
        number(8, 10)?,
        number(11, 13)?,
        number(14, 16)?,
        number(17, 19)?,
    );
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 59
    {
        return None;
    }
    let zone = &text[19..];
    let (offset_minutes, fraction) = if zone.starts_with('.') {
        let end = zone.find(['Z', 'z', '+', '-']).unwrap_or(zone.len());
        let fraction = zone[1..end].parse::<u32>().ok()?;
        let scale = 10_i64.pow((3usize.saturating_sub(end - 1)).min(3) as u32);
        let rest = &zone[end..];
        (parse_zone(rest)?, Some(i64::from(fraction) * scale))
    } else {
        (parse_zone(zone)?, None)
    };
    let days = days_from_civil(year as i64, month as i64, day as i64)?;
    Some(
        (days * 86_400 + hour as i64 * 3600 + minute as i64 * 60 + second as i64) * 1000
            + fraction.unwrap_or(0)
            - offset_minutes * 60_000,
    )
}

fn parse_zone(zone: &str) -> Option<i64> {
    if zone.eq_ignore_ascii_case("z") {
        return Some(0);
    }
    let sign = match zone.as_bytes().first()? {
        b'+' => 1,
        b'-' => -1,
        _ => return None,
    };
    if zone.len() != 6 || zone.as_bytes()[3] != b':' {
        return None;
    }
    let hours: i64 = zone[1..3].parse().ok()?;
    let minutes: i64 = zone[4..6].parse().ok()?;
    (hours <= 23 && minutes <= 59).then_some(sign * (hours * 60 + minutes))
}

fn days_from_civil(year: i64, month: i64, day: i64) -> Option<i64> {
    if day == 0 {
        return None;
    }
    let year = year - i64::from(month <= 2);
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let yoe = year - era * 400;
    let month = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * month + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146097 + doe - 719468)
}

#[path = "cursor_history.rs"]
mod cursor_history;
pub use cursor_history::PRINT_MODE_HISTORY;
#[path = "memory_files.rs"]
pub mod files;
#[path = "native_references.rs"]
pub mod references;
#[path = "memory_retrieval.rs"]
pub mod retrieval;
#[path = "native_usage.rs"]
pub mod usage;

enum Source {
    File(File),
    Replay(std::io::Cursor<Vec<u8>>),
}

impl Read for Source {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Self::File(file) => file.read(buffer),
            Self::Replay(replay) => replay.read(buffer),
        }
    }
}
impl Seek for Source {
    fn seek(&mut self, position: SeekFrom) -> std::io::Result<u64> {
        match self {
            Self::File(file) => file.seek(position),
            Self::Replay(replay) => replay.seek(position),
        }
    }
}
impl Source {
    fn len(&self) -> Result<u64, String> {
        match self {
            Self::File(file) => file.metadata().map(|m| m.len()).map_err(|e| e.to_string()),
            Self::Replay(replay) => Ok(replay.get_ref().len() as u64),
        }
    }
    fn identity(&self) -> Result<String, String> {
        match self {
            Self::File(file) => identity(file),
            Self::Replay(_) => Ok("cursor-acp-v1".into()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Span {
    pub start: u64,
    pub len: usize,
    pub sha256: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceIndex {
    pub version: u32,
    pub binding: Binding,
    pub relative_file: PathBuf,
    pub file_identity: String,
    pub source_len: u64,
    pub anchor_len: u64,
    pub anchor_sha256: String,
    pub messages: Vec<Span>,
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<HistoryPage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistoryPage {
    pub start: u64,
    pub end: u64,
    pub next: Option<u64>,
    pub message_base: usize,
    pub skipped_records: usize,
    pub skip_prefix: bool,
    pub parent: Option<String>,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Summary {
    pub id: String,
    pub home_id: String,
    pub file: PathBuf,
    pub provider: ProviderKind,
    pub account: String,
    pub session_id: String,
    pub messages: usize,
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<HistorySummary>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub native_protocol: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HistorySummary {
    pub first_message: usize,
    pub scanned_through: u64,
    pub snapshot_bytes: u64,
    pub next_cursor: Option<String>,
    pub skipped_records: usize,
    pub complete: bool,
    pub parent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Excerpt {
    pub source: Summary,
    pub message: usize,
    pub role: String,
    pub source_byte_start: u64,
    pub source_byte_end: u64,
    pub sha256: String,
    pub raw: String,
    pub next_offset: Option<usize>,
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn directory(root: &Path) -> PathBuf {
    root.join(".ao/native-memory")
}
fn normalize_home(home: &Path) -> Result<PathBuf, String> {
    fs::canonicalize(home).map_err(|_| "native account home is unavailable".into())
}

impl Binding {
    pub fn new(
        provider: ProviderKind,
        account: &str,
        home: &Path,
        session_id: &str,
    ) -> Result<Self, String> {
        if account.is_empty()
            || account.len() > 128
            || session_id.is_empty()
            || session_id.len() > 128
            || account
                .chars()
                .chain(session_id.chars())
                .any(char::is_control)
        {
            return Err("invalid native source identity".into());
        }
        Ok(Self {
            provider,
            account: account.into(),
            home: normalize_home(home)?,
            session_id: session_id.into(),
        })
    }

    fn account_home(&self, root: &Path) -> Result<PathBuf, String> {
        let account = accounts::get_account(root, &self.account)
            .ok_or("native source account is unavailable")?;
        let home = account
            .home_path
            .as_ref()
            .ok_or("native source account has no explicit home")?;
        if account.provider != self.provider || normalize_home(home)? != normalize_home(&self.home)?
        {
            return Err("native source binding changed; refusing another account/home".into());
        }
        normalize_home(home)
    }

    fn verify(&self, root: &Path) -> Result<PathBuf, String> {
        let home = self.account_home(root)?;
        let source_root = fs::canonicalize(home.join(match self.provider {
            ProviderKind::Codex => "sessions",
            _ => "projects",
        }))
        .map_err(|_| "native session source directory is unavailable")?;
        if !source_root.starts_with(&home) {
            return Err("native session directory escapes the bound home".into());
        }
        Ok(source_root)
    }
}

fn open_source(path: &Path, allowed: &Path) -> Result<File, String> {
    let canonical = fs::canonicalize(path).map_err(|_| "native source unavailable or moved")?;
    if !canonical.starts_with(allowed)
        || canonical.extension().is_none_or(|e| e != "jsonl")
        || canonical
            .components()
            .any(|part| part.as_os_str() == "subagents")
    {
        return Err("source is outside the registered native session tree".into());
    }
    let file = File::open(&canonical).map_err(|_| "native source cannot be opened")?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file()
        || fs::canonicalize(path).map_err(|_| "native source moved while opening")? != canonical
    {
        return Err("native source changed while opening".into());
    }
    Ok(file)
}

pub fn verified_claude_session(
    root: &Path,
    binding: &Binding,
    workspace: &Path,
    require_new_prompt: bool,
) -> Result<(sessions::SessionSummary, PathBuf), String> {
    if binding.provider != ProviderKind::Claude
        || uuid::Uuid::parse_str(&binding.session_id).is_err()
    {
        return Err("Claude requires an exact native session UUID".into());
    }
    let allowed = binding.verify(root)?;
    let (summary, path) = sessions::find_native_record(
        root,
        &binding.account,
        Some(binding.provider),
        &binding.session_id,
    )?
    .ok_or("Claude session is unavailable")?;
    let source_workspace = summary
        .cwd
        .as_deref()
        .and_then(|cwd| fs::canonicalize(cwd).ok())
        .ok_or("Claude session workspace is unavailable")?;
    if fs::canonicalize(workspace).ok().as_ref() != Some(&source_workspace) {
        return Err("Claude session belongs to another workspace".into());
    }
    let path = fs::canonicalize(path).map_err(|_| "Claude session transcript is unavailable")?;
    let mut header = Vec::new();
    let mut source = open_source(&path, &allowed)?;
    (&mut source)
        .take(IDENTITY_BYTES)
        .read_to_end(&mut header)
        .map_err(|e| e.to_string())?;
    if !sessions::identity_matches(binding.provider, &header, &binding.session_id)? {
        return Err("Claude transcript does not confirm the session ID".into());
    }
    if require_new_prompt {
        let len = source.metadata().map_err(|e| e.to_string())?.len();
        let start = len.saturating_sub(TAIL_BYTES);
        source
            .seek(SeekFrom::Start(start))
            .map_err(|e| e.to_string())?;
        let mut tail = Vec::new();
        source
            .take(TAIL_BYTES)
            .read_to_end(&mut tail)
            .map_err(|e| e.to_string())?;
        let has_prompt = tail
            .split(|byte| *byte == b'\n')
            .skip(usize::from(start > 0))
            .filter(|line| line.len() <= LINE_BYTES)
            .filter_map(|line| serde_json::from_slice::<Value>(line).ok())
            .any(|row| {
                row["type"] == "user"
                    && row["sessionId"] == binding.session_id
                    && row["forkedFrom"].is_null()
                    && row["isMeta"] != true
                    && sessions::claude_user_text(&row).is_some_and(|text| {
                        let text = crate::text_safe::visible_user_history(&text).trim();
                        !text.is_empty() && !text.starts_with('/')
                    })
            });
        if !has_prompt {
            return Err("Claude did not record a user message in the child chat".into());
        }
    }
    Ok((summary, path))
}

fn read_at(file: &mut Source, offset: u64, len: usize) -> Result<Vec<u8>, String> {
    file.seek(SeekFrom::Start(offset))
        .map_err(|e| e.to_string())?;
    let mut bytes = vec![0; len];
    file.read_exact(&mut bytes)
        .map_err(|_| "native source was truncated or became unreadable")?;
    Ok(bytes)
}

use crate::file_identity::of as identity;

fn message_role(value: &Value, provider: ProviderKind, session: &str) -> Option<(String, bool)> {
    if provider == ProviderKind::GrokBuild {
        if value["method"] != "session/update"
            || value.pointer("/params/sessionId").and_then(Value::as_str) != Some(session)
        {
            return None;
        }
        let role = match value
            .pointer("/params/update/sessionUpdate")
            .and_then(Value::as_str)?
        {
            "user_message_chunk" => "user",
            "agent_message_chunk" => "assistant",
            "tool_call" | "tool_call_update" => "tool",
            _ => return None,
        };
        return Some((role.into(), false));
    }
    if let Some(id) = value.get("sessionId").and_then(Value::as_str) {
        if id != session {
            return None;
        }
    }
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    let codex_event_message = provider == ProviderKind::Codex && kind == "event_msg";
    let payload = if provider == ProviderKind::Codex {
        value.get("payload").unwrap_or(value)
    } else {
        value.get("message").unwrap_or(value)
    };
    if codex_event_message {
        return match payload.get("type").and_then(Value::as_str) {
            Some("user_message") => Some(("user".into(), true)),
            Some("agent_message") => Some(("assistant".into(), true)),
            _ => None,
        };
    }
    if provider == ProviderKind::Codex && kind != "response_item" {
        return None;
    }
    if provider == ProviderKind::Claude && !matches!(kind, "user" | "assistant") {
        return None;
    }
    if provider == ProviderKind::Codex
        && matches!(
            payload.get("type").and_then(Value::as_str),
            Some(
                "function_call"
                    | "function_call_output"
                    | "custom_tool_call"
                    | "custom_tool_call_output"
            )
        )
    {
        return Some(("tool".into(), false));
    }
    let role = payload.get("role").and_then(Value::as_str).unwrap_or(kind);
    if !matches!(role, "user" | "assistant") {
        return None;
    }
    let content = payload.get("content")?;
    let has_text = content.as_str().is_some_and(|text| !text.is_empty())
        || content.as_array().is_some_and(|blocks| {
            blocks.iter().any(|b| {
                matches!(
                    b.get("type").and_then(Value::as_str),
                    Some("text" | "input_text" | "output_text") | None
                ) && b
                    .get("text")
                    .and_then(Value::as_str)
                    .is_some_and(|t| !t.is_empty())
            })
        });
    let has_tool = content.as_array().is_some_and(|blocks| {
        blocks.iter().any(|block| {
            matches!(
                block.get("type").and_then(Value::as_str),
                Some("tool_use" | "tool_result")
            )
        })
    });
    if has_text {
        Some((role.into(), false))
    } else {
        has_tool.then(|| ("tool".into(), false))
    }
}

pub fn cursor_text(root: &Path, binding: &Binding) -> Result<Vec<(String, String)>, String> {
    if binding.provider != ProviderKind::GrokBuild {
        return Err("Grok Build history requires a Grok Build binding".into());
    }
    let source = cursor_history::open(root, binding)?;
    let Source::Replay(replay) = source else {
        return Err("invalid Grok Build history transport".into());
    };
    let mut messages: Vec<(String, String)> = Vec::new();
    let mut previous = None;
    for raw in replay.get_ref().split(|b| *b == b'\n') {
        let Ok(value) = serde_json::from_slice::<Value>(raw) else {
            continue;
        };
        let Some((role, _)) = message_role(&value, ProviderKind::GrokBuild, &binding.session_id)
        else {
            continue;
        };
        if !matches!(role.as_str(), "user" | "assistant") {
            continue;
        }
        let Some(text) = value
            .pointer("/params/update/content/text")
            .and_then(Value::as_str)
        else {
            continue;
        };
        let key = value
            .pointer("/params/update/messageId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .map(|id| (role.clone(), id.to_owned()));
        if key.is_some() && key == previous {
            if let Some((_, content)) = messages.last_mut() {
                content.push_str(text);
            }
        } else {
            messages.push((role, text.into()));
        }
        previous = key;
    }
    Ok(messages)
}

pub fn context_observation(
    root: &Path,
    binding: &Binding,
    model: &str,
) -> Result<crate::capacity::Observation, String> {
    let mut observation = crate::capacity::Observation {
        binding: binding.clone(),
        requested_model: model.into(),
        native_model: None,
        native_turn_id: None,
        transport: "codex-rollout-jsonl",
        evidence_version: "last-request-v1",
        source: None,
        control: None,
        measurement: None,
        invalidation_reason: Some(crate::capacity::unavailable_reason(binding.provider).into()),
    };
    if binding.provider == ProviderKind::Claude {
        match control_checkpoint(root, binding) {
            Ok(checkpoint) => {
                return crate::capacity::claude_capacity::load(root, binding, model, &checkpoint)
            }
            Err(reason) => observation.invalidation_reason = Some(reason),
        }
    }
    if binding.provider != ProviderKind::Codex {
        observation.transport = "unavailable";
        return Ok(observation);
    }
    let (mut file, index) = open_bound(root, binding)?;
    let start = index.source_len.saturating_sub(TAIL_BYTES);
    let bytes = read_at(&mut file, start, (index.source_len - start) as usize)?;
    let begin = if start > 0 {
        bytes
            .iter()
            .position(|b| *b == b'\n')
            .map_or(bytes.len(), |n| n + 1)
    } else {
        0
    };
    let mut evidence = crate::capacity::SourceEvidence {
        file_identity: index.file_identity.clone(),
        source_bytes: index.source_len,
        tail_start: start,
        tail_sha256: digest(&bytes),
        record_start: None,
        record_bytes: None,
        record_sha256: None,
    };
    let mut offset = start + begin as u64;
    for raw in bytes[begin..].split(|b| *b == b'\n') {
        let record_start = offset;
        offset = offset.saturating_add(raw.len() as u64 + 1);
        if raw.is_empty() {
            continue;
        }
        if raw.len() > LINE_BYTES {
            observation.measurement = None;
            observation.native_turn_id = None;
            observation.invalidation_reason = Some("native record exceeds the read bound".into());
            continue;
        }
        let Ok(v) = serde_json::from_slice::<Value>(raw) else {
            observation.measurement = None;
            observation.invalidation_reason = Some("malformed or incomplete native record".into());
            continue;
        };
        if v["type"] == "compacted" {
            observation.measurement = None;
            observation.invalidation_reason =
                Some("native compaction has no refreshed last-request measurement".into());
        }
        if v["type"] == "turn_context" {
            let bounded_id = |pointer| {
                v.pointer(pointer)
                    .and_then(Value::as_str)
                    .filter(|value| {
                        !value.is_empty()
                            && value.len() <= 256
                            && !value.chars().any(char::is_control)
                    })
                    .map(str::to_owned)
            };
            observation.native_model = bounded_id("/payload/model");
            observation.native_turn_id = bounded_id("/payload/turn_id");
            observation.measurement = None;
            observation.invalidation_reason =
                Some("new native turn has no fresh last-request measurement".into());
        }
        if v["type"] == "event_msg" && v["payload"]["type"] == "task_started" {
            observation.measurement = None;
            observation.native_model = None;
            observation.native_turn_id = None;
            observation.invalidation_reason =
                Some("native turn started; waiting for exact turn context and usage".into());
        }
        if v["type"] == "event_msg" && v["payload"]["type"] == "token_count" {
            observation.measurement = v
                .pointer("/payload/info/last_token_usage/total_tokens")
                .and_then(Value::as_u64)
                .zip(
                    v.pointer("/payload/info/model_context_window")
                        .and_then(Value::as_u64),
                )
                .filter(|(_, window)| *window > 0)
                .map(|(used, window)| crate::capacity::Measurement { used, window });
            evidence.record_start = Some(record_start);
            evidence.record_bytes = Some(raw.len());
            evidence.record_sha256 = Some(digest(raw));
            observation.invalidation_reason = observation.measurement.is_none()
                .then(|| "native usage lacks valid last_token_usage/model_context_window; cumulative totals are not capacity".into());
        }
    }
    if observation.native_model.as_deref() != Some(model) || model == "?" {
        observation.measurement = None;
        observation.invalidation_reason =
            Some("native model does not match the selected model".into());
    } else if observation.native_turn_id.is_none() {
        observation.measurement = None;
        observation.invalidation_reason =
            Some("native source does not identify the exact turn; capacity remains unknown".into());
    }
    let (mut check, current) = open_bound(root, binding)?;
    if current.file_identity != index.file_identity
        || current.source_len != index.source_len
        || digest(&read_at(&mut check, start, bytes.len())?) != digest(&bytes)
    {
        return Err("native context source changed during measurement".into());
    }
    observation.source = Some(evidence);
    Ok(observation)
}

pub fn control_checkpoint(
    root: &Path,
    binding: &Binding,
) -> Result<crate::capacity::SourceEvidence, String> {
    let (mut file, index) = open_bound(root, binding)?;
    let start = index.source_len.saturating_sub(TAIL_BYTES);
    let bytes = read_at(&mut file, start, (index.source_len - start) as usize)?;
    if file.len()? != index.source_len || file.identity()? != index.file_identity {
        return Err("native source changed during context checkpoint".into());
    }
    Ok(crate::capacity::SourceEvidence {
        file_identity: index.file_identity,
        source_bytes: index.source_len,
        tail_start: start,
        tail_sha256: digest(&bytes),
        record_start: None,
        record_bytes: None,
        record_sha256: None,
    })
}

fn literal_exec_patches(input: &str) -> Option<Vec<(String, usize)>> {
    let calls = crate::tool_literals::literal_wrapper_calls(input)?;
    let mut patches = Vec::new();
    for (index, (name, argument)) in calls.into_iter().enumerate() {
        if name == "apply_patch" {
            patches.push((argument.as_str()?.to_owned(), index));
        } else if !argument.is_object() {
            return None;
        }
    }
    (!patches.is_empty()).then_some(patches)
}

pub(crate) fn successful_patch_output(output: &Value, result_index: Option<usize>) -> bool {
    let decoded = output
        .as_str()
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    let output = decoded.as_ref().unwrap_or(output);
    let output = if let Some(blocks) = output.as_array() {
        let Some(index) = result_index else {
            return false;
        };
        if !blocks
            .first()
            .and_then(|block| block["text"].as_str())
            .is_some_and(|text| text.starts_with("Script completed\n"))
        {
            return false;
        }
        let Some(text) = blocks
            .get(index + 1)
            .and_then(|block| block["text"].as_str())
        else {
            return false;
        };
        Value::String(text.into())
    } else {
        output.clone()
    };
    let parsed = output
        .as_str()
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    let structured = parsed.as_ref().unwrap_or(&output);
    if structured["is_error"] == true
        || structured["isError"] == true
        || structured["status"] == "failed"
        || structured
            .get("error")
            .is_some_and(|error| !error.is_null())
        || structured
            .pointer("/metadata/exit_code")
            .or_else(|| structured.get("exit_code"))
            .and_then(Value::as_i64)
            .is_some_and(|code| code != 0)
    {
        return false;
    }
    let text = structured["output"]
        .as_str()
        .or_else(|| output.as_str())
        .unwrap_or("");
    text.starts_with("Success. Updated the following files:")
        || result_index.is_some()
            && structured
                .as_object()
                .is_some_and(|object| object.is_empty())
}

pub(crate) fn codex_patch_inputs(
    root: &Path,
    binding: &Binding,
    not_before: i64,
) -> Result<Vec<String>, String> {
    codex_patch_inputs_between(root, binding, not_before, i64::MAX, None)
}

pub fn live_codex_patches(
    root: &Path,
    binding: &Binding,
    not_before: i64,
) -> Result<Vec<String>, String> {
    let (mut source, index) = open_bound(root, binding)?;
    let start = index.source_len.saturating_sub(TAIL_BYTES);
    let bytes = read_at(&mut source, start, (index.source_len - start) as usize)?;
    let mut turns = std::collections::BTreeMap::new();
    for raw in bytes
        .split(|byte| *byte == b'\n')
        .filter(|raw| raw.len() <= LINE_BYTES)
    {
        let Ok(event) = serde_json::from_slice::<Value>(raw) else {
            continue;
        };
        if event["type"] == "event_msg" && event["payload"]["type"] == "task_started" {
            if let (Some(turn), Some(at)) = (
                event["payload"]["turn_id"]
                    .as_str()
                    .filter(|id| id.len() <= 256),
                event["timestamp"].as_str().and_then(timestamp_ms),
            ) {
                if at >= not_before {
                    turns.insert(turn.to_owned(), at);
                }
            }
        }
    }
    if turns.len() != 1 {
        return Err("inline edit has no unique native turn in its bounded attempt window".into());
    }
    let (turn, started) = turns.into_iter().next().unwrap();
    let (mut check, current) = open_bound(root, binding)?;
    if current.file_identity != index.file_identity
        || current.source_len < index.source_len
        || read_at(&mut check, start, bytes.len())? != bytes
    {
        return Err("inline patch source changed during inspection".into());
    }
    codex_patch_inputs_between(root, binding, started, i64::MAX, Some(&turn))
}

fn codex_patch_inputs_between(
    root: &Path,
    binding: &Binding,
    not_before: i64,
    not_after: i64,
    turn: Option<&str>,
) -> Result<Vec<String>, String> {
    if binding.provider != ProviderKind::Codex {
        return Ok(Vec::new());
    }
    let (mut file, index) = open_bound(root, binding)?;
    let start = index.source_len.saturating_sub(TAIL_BYTES);
    let bytes = read_at(&mut file, start, (index.source_len - start) as usize)?;
    let begin = if start > 0 {
        bytes
            .iter()
            .position(|b| *b == b'\n')
            .map_or(bytes.len(), |n| n + 1)
    } else {
        0
    };
    let mut pending = std::collections::HashMap::<String, Vec<(String, Option<usize>)>>::new();
    let mut patches = Vec::new();
    let mut fresh_turn = false;
    for raw in bytes[begin..].split(|b| *b == b'\n') {
        if raw.len() > LINE_BYTES {
            pending.clear();
            continue;
        }
        let Ok(event) = serde_json::from_slice::<Value>(raw) else {
            continue;
        };
        if event["type"] == "turn_context"
            || event["type"] == "event_msg" && event["payload"]["type"] == "task_started"
        {
            fresh_turn = event["timestamp"]
                .as_str()
                .and_then(timestamp_ms)
                .is_some_and(|timestamp| timestamp >= not_before && timestamp <= not_after)
                && turn.is_none_or(|turn| event["payload"]["turn_id"] == turn);
            pending.clear();
        }
        if event["type"] == "event_msg" && event["payload"]["type"] == "task_complete" {
            fresh_turn = false;
            pending.clear();
        }
        if !fresh_turn || event["type"] != "response_item" {
            continue;
        }
        let payload = &event["payload"];
        let Some(id) = payload["call_id"].as_str().filter(|id| id.len() <= 256) else {
            continue;
        };
        if payload["type"] == "custom_tool_call"
            && matches!(
                payload["name"]
                    .as_str()
                    .and_then(|name| name.rsplit('.').next()),
                Some("apply_patch" | "exec")
            )
        {
            if let Some(input) = payload["input"]
                .as_str()
                .filter(|input| input.len() <= LINE_BYTES)
            {
                if pending.len() < 64 {
                    let direct = payload["name"]
                        .as_str()
                        .is_some_and(|name| name.rsplit('.').next() == Some("apply_patch"));
                    let patch = if direct {
                        Some(vec![(input.into(), None)])
                    } else {
                        literal_exec_patches(input).map(|patches| {
                            patches
                                .into_iter()
                                .map(|(patch, index)| (patch, Some(index)))
                                .collect()
                        })
                    };
                    if let Some(patch) = patch {
                        pending.insert(id.into(), patch);
                    }
                }
            }
        } else if payload["type"] == "custom_tool_call_output" {
            let Some(inputs) = pending.remove(id) else {
                continue;
            };
            let failed = payload["is_error"] == true || payload["status"] == "failed";
            if !failed {
                for (input, result_index) in inputs {
                    if successful_patch_output(&payload["output"], result_index)
                        && patches.len() < 64
                    {
                        patches.push(input);
                    }
                }
            }
        }
    }
    let (mut check, current) = open_bound(root, binding)?;
    if current.file_identity != index.file_identity
        || current.source_len < index.source_len
        || read_at(&mut check, start, bytes.len())? != bytes
    {
        return Err("native patch source changed during read".into());
    }
    Ok(patches)
}

pub fn historical_codex_patches(
    root: &Path,
    record: &crate::artifacts::Record,
) -> Result<Vec<String>, String> {
    let owner = &record.owner;
    if owner.provider != ProviderKind::Codex {
        return Ok(Vec::new());
    }
    let home = owner
        .home
        .as_deref()
        .ok_or("reported edit has no native home binding")?;
    let mut attempts = Vec::new();
    for origin in [
        crate::token_log::Origin::Main,
        crate::token_log::Origin::Worker,
    ] {
        if let Some(entry) =
            crate::token_log::load_attempt(root, origin, &owner.run_id, &owner.attempt_id)
                .map_err(|error| error.to_string())?
        {
            attempts.push(entry);
        }
    }
    if attempts.len() != 1 {
        return Err("historical edit has no unique immutable attempt receipt".into());
    }
    let entry = &attempts[0];
    let attribution = entry
        .attribution
        .as_ref()
        .ok_or("historical edit has no attribution")?;
    if !attribution.complete
        || attribution.outcome != "succeeded"
        || attribution.home_id != crate::token_log::Attribution::bound_home(Some(home))
        || entry.provider != "codex"
        || entry.account != owner.account
        || entry.chat.as_deref() != Some(record.native_session.as_str())
        || Path::new(&entry.project).canonicalize().ok() != owner.execution_cwd.canonicalize().ok()
        || crate::workspaces::directory_id(&owner.execution_cwd)? != record.execution_directory_id
    {
        return Err("historical edit attempt/account/session/workspace binding changed".into());
    }
    let binding = Binding::new(
        ProviderKind::Codex,
        &owner.account,
        home,
        &record.native_session,
    )?;
    let (mut file, index) = open_bound(root, &binding)?;
    let start = index.source_len.saturating_sub(TAIL_BYTES);
    let bytes = read_at(&mut file, start, (index.source_len - start) as usize)?;
    let end = i64::try_from(entry.at)
        .ok()
        .and_then(|seconds| seconds.checked_mul(1000))
        .ok_or("historical completion timestamp is invalid")?;
    let mut starts = std::collections::HashMap::new();
    let mut candidates = Vec::new();
    for raw in bytes
        .split(|byte| *byte == b'\n')
        .filter(|raw| raw.len() <= LINE_BYTES)
    {
        let Ok(event) = serde_json::from_slice::<Value>(raw) else {
            continue;
        };
        if event["type"] != "event_msg" {
            continue;
        }
        let (Some(id), Some(timestamp)) = (
            event["payload"]["turn_id"].as_str(),
            event["timestamp"].as_str().and_then(timestamp_ms),
        ) else {
            continue;
        };
        if event["payload"]["type"] == "task_started" && id.len() <= 256 {
            starts.insert(id.to_owned(), timestamp);
        } else if event["payload"]["type"] == "task_complete"
            && timestamp >= end.saturating_sub(5000)
            && timestamp < end.saturating_add(1000)
        {
            if let Some(started) = starts.get(id) {
                if *started <= timestamp
                    && record.native_turn.as_deref().is_none_or(|turn| turn == id)
                {
                    candidates.push((id.to_owned(), *started, timestamp));
                }
            }
        }
    }
    let (mut check, current) = open_bound(root, &binding)?;
    if current.file_identity != index.file_identity
        || current.source_len < index.source_len
        || read_at(&mut check, start, bytes.len())? != bytes
    {
        return Err("historical patch source changed during inspection".into());
    }
    if candidates.len() != 1 {
        return Err(
            "historical edit has no unique completed native turn in the bounded source window"
                .into(),
        );
    }
    let (turn, started, completed) = &candidates[0];
    codex_patch_inputs_between(root, &binding, *started, *completed, Some(turn))
}

pub fn verify_source(root: &Path, id: &str) -> Result<Summary, String> {
    let index = load(root, id)?;
    let mut source = open_index_source(root, &index)?;
    for span in &index.messages {
        let raw = read_at(&mut source, span.start, span.len)?;
        if digest(&raw) != span.sha256 {
            return Err("native source changed since indexing".into());
        }
    }
    if index.binding.provider != ProviderKind::GrokBuild {
        let _ = open_index_source(root, &index)?;
    }
    Ok(summary(id, &index))
}

pub fn assistant_text(root: &Path, id: &str) -> Result<String, String> {
    let index = load(root, id)?;
    let mut source = open_index_source(root, &index)?;
    let mut text = String::new();
    for span in index.messages.iter().filter(|m| m.role == "assistant") {
        let raw = read_at(&mut source, span.start, span.len)?;
        if digest(&raw) != span.sha256 {
            return Err("worker source changed since completion".into());
        }
        let value: Value = serde_json::from_slice(&raw).map_err(|_| "invalid worker source")?;
        let payload = match index.binding.provider {
            ProviderKind::Antigravity => {
                return Err("Antigravity native history is unavailable in Concordia".into())
            }
            ProviderKind::Codex => &value["payload"],
            ProviderKind::Claude => &value["message"],
            ProviderKind::GrokBuild | ProviderKind::Opencode => {
                &value["params"]["update"]
            }
        };
        let content = &payload["content"];
        let rendered = if let Some(blocks) = content.as_array() {
            blocks
                .iter()
                .filter_map(|b| b["text"].as_str())
                .collect::<Vec<_>>()
                .join("\n")
        } else {
            content
                .as_str()
                .or_else(|| content["text"].as_str())
                .or_else(|| payload["message"].as_str())
                .unwrap_or("")
                .to_owned()
        };
        if text.len() + rendered.len() > 1024 * 1024 {
            return Err("worker result exceeds display budget; inspect exact source chunks".into());
        }
        text.push_str(&rendered);
        if index.binding.provider != ProviderKind::GrokBuild {
            text.push('\n');
        }
    }
    if index.binding.provider != ProviderKind::GrokBuild {
        let _ = open_index_source(root, &index)?;
    }
    if text.trim().is_empty() {
        return Err("no assistant result in the recorded source window".into());
    }
    let suffix = if index.truncated {
        "\n[Bounded native window; inspect older source pages for omitted history.]"
    } else {
        ""
    };
    Ok(format!(
        "{}{suffix}",
        crate::text_safe::terminal_safe(&text)
    ))
}

pub fn index_session(
    root: &Path,
    provider: ProviderKind,
    account: &str,
    session_id: &str,
) -> Result<Summary, String> {
    let account_def = accounts::get_account(root, account).ok_or("unknown native account")?;
    if account_def.provider != provider {
        return Err("native account/provider mismatch".into());
    }
    let home = account_def.home_path.ok_or("native account has no home")?;
    index_bound(root, &Binding::new(provider, account, &home, session_id)?)
}

pub fn index_bound(root: &Path, binding: &Binding) -> Result<Summary, String> {
    let (mut file, index, _) =
        recent_index(root, binding, &mut sessions::DiscoveryCache::default())?;
    save_index(root, &mut file, index)
}

struct WindowCoverage {
    before: u64,
    skipped: bool,
}

fn recent_index(
    root: &Path,
    binding: &Binding,
    discovery: &mut sessions::DiscoveryCache,
) -> Result<(Source, SourceIndex, WindowCoverage), String> {
    let (mut file, mut index) = open_bound_cached(root, binding, discovery)?;
    let end = index.source_len;
    let coverage = index_window(&mut file, &mut index, end, MAX_MESSAGES)?;
    Ok((file, index, coverage))
}

fn index_window(
    file: &mut Source,
    index: &mut SourceIndex,
    end: u64,
    message_limit: usize,
) -> Result<WindowCoverage, String> {
    let start = end.saturating_sub(TAIL_BYTES);
    let bytes = read_at(file, start, (end - start) as usize)?;
    let skip = if start > 0 && read_at(file, start - 1, 1)? != b"\n" {
        bytes
            .iter()
            .position(|b| *b == b'\n')
            .map_or(bytes.len(), |i| i + 1)
    } else {
        0
    };
    let mut offset = start + skip as u64;
    let mut messages = Vec::new();
    let mut event_messages = Vec::new();
    let mut coverage = WindowCoverage {
        before: if skip == bytes.len() { start } else { offset },
        skipped: false,
    };
    for line in bytes[skip..].split_inclusive(|b| *b == b'\n') {
        if line.len() > LINE_BYTES {
            coverage.skipped = true;
            offset += line.len() as u64;
            continue;
        }
        if let Ok(value) = serde_json::from_slice::<Value>(line) {
            if let Some((role, is_event_message)) =
                message_role(&value, index.binding.provider, &index.binding.session_id)
            {
                let span = Span {
                    start: offset,
                    len: line.len(),
                    sha256: digest(line),
                    role,
                };
                if is_event_message {
                    event_messages.push(span);
                } else {
                    messages.push(span);
                }
            }
        } else if !line.iter().all(u8::is_ascii_whitespace) {
            coverage.skipped = true;
        }
        offset += line.len() as u64;
    }
    if !messages.iter().any(|span| span.role != "tool") {
        messages.extend(event_messages);
        messages.sort_by_key(|span| span.start);
    }
    if messages.len() > message_limit {
        messages.drain(..messages.len() - message_limit);
        coverage.before = messages[0].start;
    }
    index.messages = messages;
    index.truncated = coverage.before > 0 || coverage.skipped;
    Ok(coverage)
}

fn open_bound(root: &Path, binding: &Binding) -> Result<(Source, SourceIndex), String> {
    open_bound_cached(root, binding, &mut sessions::DiscoveryCache::default())
}

fn open_bound_cached(
    root: &Path,
    binding: &Binding,
    discovery: &mut sessions::DiscoveryCache,
) -> Result<(Source, SourceIndex), String> {
    if binding.provider == ProviderKind::GrokBuild {
        let home = binding.account_home(root)?;
        let mut source = cursor_history::open(root, binding)?;
        let source_len = source.len()?;
        let anchor_len = source_len.min(HEAD_BYTES);
        let head = read_at(&mut source, 0, anchor_len as usize)?;
        return Ok((
            source,
            SourceIndex {
                version: 1,
                binding: Binding {
                    home,
                    ..binding.clone()
                },
                relative_file: "acp-history".into(),
                file_identity: "cursor-acp-v1".into(),
                source_len,
                anchor_len,
                anchor_sha256: digest(&head),
                messages: Vec::new(),
                truncated: false,
                history: None,
            },
        ));
    }
    let allowed = binding.verify(root)?;
    let (_, path) = sessions::find_native_record_cached(
        root,
        &binding.account,
        Some(binding.provider),
        &binding.session_id,
        discovery,
    )?
    .ok_or("explicit native session was not found")?;
    let canonical = fs::canonicalize(&path).map_err(|_| "native source unavailable")?;
    let relative_file = canonical
        .strip_prefix(&allowed)
        .map_err(|_| "native source escapes its bound session tree")?
        .to_path_buf();
    let mut file = Source::File(open_source(&canonical, &allowed)?);
    let file_identity = file.identity()?;
    let source_len = file.len()?;
    let anchor_len = source_len.min(HEAD_BYTES);
    let head = read_at(&mut file, 0, anchor_len as usize)?;
    let identity_header = read_at(&mut file, 0, source_len.min(IDENTITY_BYTES) as usize)?;
    let owns_session =
        sessions::identity_matches(binding.provider, &identity_header, &binding.session_id)?;
    if !owns_session {
        return Err(
            "native source does not confirm the exact session identity in its bounded header"
                .into(),
        );
    }
    let index = SourceIndex {
        version: 1,
        binding: binding.clone(),
        relative_file,
        file_identity,
        source_len,
        anchor_len,
        anchor_sha256: digest(&head),
        messages: Vec::new(),
        truncated: false,
        history: None,
    };
    Ok((file, index))
}

fn save_index(root: &Path, file: &mut Source, mut index: SourceIndex) -> Result<Summary, String> {
    let source_len = index.source_len;
    let anchor_len = index.anchor_len;
    let binding = &index.binding;
    index.binding.home = normalize_home(&binding.home)?;
    if file.identity()? != index.file_identity
        || file.len()? < source_len
        || digest(&read_at(file, 0, anchor_len as usize)?) != index.anchor_sha256
    {
        return Err("native source changed while indexing; retry explicitly".into());
    }
    let encoded = serde_json::to_vec(&index).map_err(|e| e.to_string())?;
    if encoded.len() as u64 > INDEX_BYTES {
        return Err("native pointer index exceeds its metadata budget".into());
    }
    let id = digest(&encoded);
    crate::state_io::write_atomic(&directory(root).join(format!("{id}.json")), &encoded)
        .map_err(|e| e.to_string())?;
    Ok(summary(&id, &index))
}

fn summary(id: &str, index: &SourceIndex) -> Summary {
    Summary {
        id: id.into(),
        home_id: digest(index.binding.home.to_string_lossy().as_bytes()),
        file: index.relative_file.clone(),
        provider: index.binding.provider,
        account: index.binding.account.clone(),
        session_id: index.binding.session_id.clone(),
        messages: index.messages.len(),
        truncated: index.truncated,
        history: index.history.as_ref().map(|page| HistorySummary {
            first_message: page.message_base + 1,
            scanned_through: page.end,
            snapshot_bytes: index.source_len,
            next_cursor: page.next.map(|_| id.to_owned()),
            skipped_records: page.skipped_records,
            complete: page.next.is_none() && page.skipped_records == 0,
            parent: page.parent.clone(),
        }),
        native_protocol: (index.binding.provider == ProviderKind::GrokBuild)
            .then(|| "acp/session.load".into()),
    }
}

pub fn index_history(
    root: &Path,
    binding: &Binding,
    after: Option<&str>,
) -> Result<Summary, String> {
    let (mut file, mut index) = open_bound(root, binding)?;
    let mut start = 0;
    let mut message_base = 0;
    let mut skipped_records = 0;
    let mut skip_prefix = false;
    if let Some(cursor) = after {
        let previous = load(root, cursor)?;
        let page = previous
            .history
            .as_ref()
            .ok_or("cursor is not a whole-history page")?;
        if previous.binding != index.binding
            || previous.file_identity != index.file_identity
            || previous.relative_file != index.relative_file
        {
            return Err("whole-history cursor belongs to another native source".into());
        }
        if index.source_len < previous.source_len
            || digest(&read_at(&mut file, 0, previous.anchor_len as usize)?)
                != previous.anchor_sha256
            || digest(&read_at(
                &mut file,
                page.start,
                (page.end - page.start) as usize,
            )?) != page.sha256
        {
            return Err("whole-history cursor is stale: its source changed".into());
        }
        start = page
            .next
            .ok_or("whole-history snapshot already scanned; start a new index for appended data")?;
        message_base = page.message_base + previous.messages.len();
        if message_base > usize::MAX - MAX_MESSAGES - 1 {
            return Err("whole-history ordinal exceeds the supported range".into());
        }
        skipped_records = page.skipped_records;
        skip_prefix = page.skip_prefix;
        index.source_len = previous.source_len;
        index.anchor_len = previous.anchor_len;
        index.anchor_sha256 = previous.anchor_sha256;
    }
    let len = (index.source_len - start).min(TAIL_BYTES) as usize;
    let bytes = read_at(&mut file, start, len)?;
    let at_end = start + len as u64 == index.source_len;
    let mut consumed = 0;
    for line in bytes.split_inclusive(|b| *b == b'\n') {
        if skip_prefix {
            consumed += line.len();
            skip_prefix = !line.ends_with(b"\n");
            continue;
        }
        if !line.ends_with(b"\n") && !at_end {
            if consumed == 0 {
                skipped_records += 1;
                consumed += line.len();
                skip_prefix = true;
            }
            break;
        }
        if index.messages.len() == MAX_MESSAGES {
            break;
        }
        if let Ok(value) = serde_json::from_slice::<Value>(line) {
            if let Some((role, _)) = message_role(&value, binding.provider, &binding.session_id) {
                index.messages.push(Span {
                    start: start + consumed as u64,
                    len: line.len(),
                    sha256: digest(line),
                    role,
                });
            }
        } else if !line.iter().all(u8::is_ascii_whitespace) {
            skipped_records += 1;
        }
        consumed += line.len();
    }
    let end = start + consumed as u64;
    index.history = Some(HistoryPage {
        start,
        end,
        next: (end < index.source_len).then_some(end),
        message_base,
        skipped_records,
        skip_prefix,
        parent: after.map(str::to_owned),
        sha256: digest(&bytes[..consumed]),
    });
    index.truncated = end < index.source_len || skipped_records > 0;
    save_index(root, &mut file, index)
}

pub fn history_from_pointer(root: &Path, id: &str) -> Result<Summary, String> {
    let index = load(root, id)?;
    index_history(root, &index.binding, index.history.as_ref().map(|_| id))
}

fn load(root: &Path, id: &str) -> Result<SourceIndex, String> {
    if !valid_id(id) {
        return Err("invalid native pointer id (expected 64 lowercase hex characters)".into());
    }
    let file = File::open(directory(root).join(format!("{id}.json")))
        .map_err(|_| "native pointer index is unavailable")?;
    let mut bytes = Vec::new();
    file.take(INDEX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > INDEX_BYTES || digest(&bytes) != id {
        return Err("native pointer index is corrupt or replaced".into());
    }
    let index: SourceIndex =
        serde_json::from_slice(&bytes).map_err(|_| "malformed native pointer index")?;
    if index.version != 1 || index.messages.len() > MAX_MESSAGES || index.anchor_len > HEAD_BYTES {
        return Err("unsupported native pointer index".into());
    }
    if let Some(page) = &index.history {
        if page.start > page.end
            || page.end > index.source_len
            || page.end - page.start > TAIL_BYTES
            || page.next != (page.end < index.source_len).then_some(page.end)
            || page.next.is_some_and(|next| next <= page.start)
            || page.message_base > usize::MAX - MAX_MESSAGES - 1
            || !valid_id(&page.sha256)
            || page.parent.as_ref().is_some_and(|id| !valid_id(id))
        {
            return Err("invalid whole-history page metadata".into());
        }
    }
    let record_limit = if index.history.is_some() {
        TAIL_BYTES as usize
    } else {
        LINE_BYTES
    };
    let mut previous_end = 0;
    let mut total_bytes = 0u64;
    for span in &index.messages {
        let end = span
            .start
            .checked_add(span.len as u64)
            .ok_or("native source range overflow")?;
        total_bytes = total_bytes
            .checked_add(span.len as u64)
            .ok_or("native source byte budget overflow")?;
        if span.len > record_limit
            || end > index.source_len
            || span.start < previous_end
            || total_bytes > TAIL_BYTES
            || !valid_id(&span.sha256)
            || index
                .history
                .as_ref()
                .is_some_and(|page| span.start < page.start || end > page.end)
        {
            return Err("invalid native source ranges or byte budget".into());
        }
        previous_end = end;
    }
    Ok(index)
}

pub fn describe(root: &Path, id: &str) -> Result<Value, String> {
    describe_page(root, id, None, 20)
}

pub fn describe_page(
    root: &Path,
    id: &str,
    from_message: Option<usize>,
    limit: usize,
) -> Result<Value, String> {
    if !(1..=50).contains(&limit) {
        return Err("native source page limit must be 1..50".into());
    }
    let index = load(root, id)?;
    let _file = open_index_source(root, &index)?;
    let first = index.history.as_ref().map_or(1, |p| p.message_base + 1);
    let start = from_message
        .unwrap_or(first)
        .checked_sub(first)
        .filter(|start| *start <= index.messages.len())
        .ok_or("message is outside this index page")?;
    let end = (start + limit).min(index.messages.len());
    Ok(
        json!({"source":summary(id, &index),"next_unlisted_message":(end < index.messages.len()).then_some(first+end),
        "messages":index.messages.iter().enumerate().skip(start).take(limit).map(|(i,m)|json!({"message":first+i,"role":m.role,"byte_start":m.start,"bytes":m.len,"sha256":m.sha256})).collect::<Vec<_>>()}),
    )
}

fn open_index_source(root: &Path, index: &SourceIndex) -> Result<Source, String> {
    if index.relative_file.is_absolute()
        || index
            .relative_file
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
    {
        return Err("unsafe native source path in pointer".into());
    }
    let mut file = if index.binding.provider == ProviderKind::GrokBuild {
        index
            .binding
            .account_home(root)
            .map_err(|error| format!("account home changed or is unavailable: {error}"))?;
        if index.relative_file != Path::new("acp-history") {
            return Err("invalid Grok Build protocol source".into());
        }
        cursor_history::open(root, &index.binding)?
    } else {
        let allowed = index.binding.verify(root)?;
        Source::File(open_source(&allowed.join(&index.relative_file), &allowed)?)
    };
    let stamp = source_stamp(&file);
    if file.identity()? != index.file_identity {
        return Err(format!(
            "native source is stale: file replaced{}; index this session again",
            stamp
        ));
    }
    if file.len()? < index.source_len {
        return Err(format!(
            "native source is stale: file truncated{}; index this session again",
            stamp
        ));
    }
    if digest(&read_at(&mut file, 0, index.anchor_len as usize)?) != index.anchor_sha256 {
        return Err(format!(
            "native source is stale: original header changed{}",
            stamp
        ));
    }
    Ok(file)
}

fn source_stamp(source: &Source) -> String {
    let Source::File(file) = source else {
        return String::new();
    };
    let Some(modified) = file.metadata().ok().and_then(|m| m.modified().ok()) else {
        return String::new();
    };
    match modified.duration_since(std::time::UNIX_EPOCH) {
        Ok(duration) => format!(" at unix {}", duration.as_secs()),
        Err(_) => String::new(),
    }
}

pub fn read(
    root: &Path,
    id: &str,
    message: usize,
    offset: usize,
    max_bytes: usize,
) -> Result<Excerpt, String> {
    if !(1..=EXCERPT_BYTES).contains(&max_bytes) {
        return Err("native excerpt max_bytes must be 1..8192".into());
    }
    let index = load(root, id)?;
    let mut file = open_index_source(root, &index)?;
    let first = index.history.as_ref().map_or(1, |p| p.message_base + 1);
    let span = message
        .checked_sub(first)
        .and_then(|i| index.messages.get(i))
        .ok_or("native message ordinal is outside the indexed range")?;
    let record_limit = if index.history.is_some() {
        TAIL_BYTES as usize
    } else {
        LINE_BYTES
    };
    if span.len > record_limit
        || span
            .start
            .checked_add(span.len as u64)
            .is_none_or(|end| end > index.source_len)
    {
        return Err(if span.len > record_limit {
            format!(
                "native source record too large ({} bytes; limit {}); index this session again",
                span.len, record_limit
            )
        } else {
            "invalid native source range".into()
        });
    }
    let bytes = read_at(&mut file, span.start, span.len)?;
    if digest(&bytes) != span.sha256 {
        return Err("native source is stale: indexed message changed or was compacted".into());
    }
    if index.binding.provider != ProviderKind::GrokBuild
        && open_index_source(root, &index)?.identity()? != index.file_identity
    {
        return Err("native source replaced during read".into());
    }
    let raw = std::str::from_utf8(&bytes).map_err(|_| "native source is no longer UTF-8")?;
    if offset >= raw.len() || !raw.is_char_boundary(offset) {
        return Err("native excerpt offset is outside the message or splits UTF-8".into());
    }
    let mut end = offset.saturating_add(max_bytes).min(raw.len());
    while end > offset && !raw.is_char_boundary(end) {
        end -= 1;
    }
    if end == offset {
        return Err("max_bytes is too small for the next UTF-8 character".into());
    }
    Ok(Excerpt {
        source: summary(id, &index),
        message,
        role: span.role.clone(),
        source_byte_start: span.start + offset as u64,
        source_byte_end: span.start + end as u64,
        sha256: span.sha256.clone(),
        raw: raw[offset..end].into(),
        next_offset: (end < raw.len()).then_some(end),
    })
}

pub fn command(root: &Path, args: &[String]) -> Result<String, String> {
    let Some(operation) = args.first().map(String::as_str) else {
        return Err("usage: chat index SESSION --account ID --provider codex|claude|grok-build [--scope recent|whole --cursor INDEX] | chat excerpt INDEX [--message N --offset N --max-bytes N] | chat sources INDEX [--from-message N --limit N]".into());
    };
    let positional = args
        .get(1)
        .ok_or("native source command needs an exact session/index id")?;
    let mut options = std::collections::HashMap::new();
    let (pairs, remainder) = args[2..].as_chunks::<2>();
    for pair in pairs {
        if options.insert(pair[0].as_str(), pair[1].as_str()).is_some() {
            return Err("duplicate native source option".into());
        }
    }
    if !remainder.is_empty() {
        return Err("native source option needs a value".into());
    }
    let number = |key: &str, default: usize| -> Result<usize, String> {
        options
            .get(key)
            .map(|v| v.parse().map_err(|_| format!("invalid {key}")))
            .unwrap_or(Ok(default))
    };
    let allowed = match operation {
        "index" => &["--account", "--provider", "--scope", "--cursor"][..],
        "excerpt" => &["--message", "--offset", "--max-bytes"][..],
        "sources" => &["--from-message", "--limit"][..],
        _ => return Err("unknown native source operation".into()),
    };
    if options.keys().any(|key| !allowed.contains(key)) {
        return Err("unsupported native source option".into());
    }
    let value = match operation {
        "index" => {
            let provider = crate::commands::parse_provider(
                options
                    .get("--provider")
                    .ok_or("index requires --provider")?,
            )
            .ok_or("invalid native provider")?;
            let account = *options.get("--account").ok_or("index requires --account")?;
            let indexed = match options.get("--scope").copied().unwrap_or("recent") {
                "recent" if !options.contains_key("--cursor") => {
                    index_session(root, provider, account, positional)?
                }
                "whole" => {
                    let def =
                        accounts::get_account(root, account).ok_or("unknown native account")?;
                    if def.provider != provider {
                        return Err("native account/provider mismatch".into());
                    }
                    let binding = Binding::new(
                        provider,
                        account,
                        &def.home_path.ok_or("native account has no home")?,
                        positional,
                    )?;
                    index_history(root, &binding, options.get("--cursor").copied())?
                }
                _ => {
                    return Err(
                        "index --scope must be recent or whole; --cursor requires whole".into(),
                    )
                }
            };
            serde_json::to_value(indexed).map_err(|e| e.to_string())?
        }
        "sources" => describe_page(
            root,
            positional,
            options
                .get("--from-message")
                .map(|_| number("--from-message", 1))
                .transpose()?,
            number("--limit", 20)?,
        )?,
        "excerpt" => serde_json::to_value(read(
            root,
            positional,
            number("--message", 1)?,
            number("--offset", 0)?,
            number("--max-bytes", 4096)?,
        )?)
        .map_err(|e| e.to_string())?,
        _ => unreachable!(),
    };
    let output = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    if output.chars().count() > 16_000 {
        return Err(
            "native source result exceeds 16000 characters; request a smaller excerpt".into(),
        );
    }
    Ok(output + "\n")
}

#[cfg(test)]
mod more_tests {
    use super::*;
    #[test]
    fn exact_range_rewrite_past_the_anchor_and_tool_results_are_checked() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        fs::create_dir_all(home.join("sessions")).unwrap();
        let session = "11111111-2222-4333-8444-555555555555";
        let path = home.join("sessions").join(format!("{session}.jsonl"));
        crate::store::upsert_stored_account(
            dir.path(),
            crate::store::StoredAccount {
                id: "fixture".into(),
                provider: ProviderKind::Codex,
                home_path: Some(home.to_string_lossy().into_owned()),
                label: "Fixture".into(),
                created_at: "0".into(),
            },
        )
        .unwrap();
        let text = format!(
            "{}\n{}\n{}\n{}\n",
            json!({"type":"session_meta","payload":{"id":session}}),
            json!({"type":"system","padding":"x".repeat(70_000)}),
            json!({"type":"response_item","payload":{"type":"function_call_output","output":"original tool result"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"original request"}})
        );
        fs::write(&path, &text).unwrap();
        let indexed = index_session(dir.path(), ProviderKind::Codex, "fixture", session).unwrap();
        assert_eq!(indexed.messages, 2);
        assert_eq!(
            read(dir.path(), &indexed.id, 1, 0, 4096).unwrap().role,
            "tool"
        );
        fs::write(
            &path,
            text.replace("original tool result", "modified tool result"),
        )
        .unwrap();
        assert!(read(dir.path(), &indexed.id, 1, 0, 4096)
            .unwrap_err()
            .contains("indexed message changed"));
        let binding = Binding::new(ProviderKind::Codex, "fixture", &home, session).unwrap();
        let (prefix, notices) = handoff_prefix(dir.path(), &[binding]);
        assert!(notices.is_empty());
        assert!(prefix.contains("chat excerpt"));
        assert!(
            !prefix.contains("modified tool result"),
            "handoff includes pointers rather than copied messages"
        );
    }

    #[test]
    fn pointer_failure_cause_reuses_native_error_categories() {
        assert_eq!(
            PointerFailureCause::from_error("native source is stale: file replaced"),
            PointerFailureCause::Replaced
        );
        assert_eq!(
            PointerFailureCause::from_error("native source is stale: original header changed"),
            PointerFailureCause::HeaderChanged
        );
        assert_eq!(
            PointerFailureCause::from_error("native source record too large"),
            PointerFailureCause::RecordTooLarge
        );
        assert_eq!(
            PointerFailureCause::from_error("session rejected by provider"),
            PointerFailureCause::SessionRejectedByProvider
        );
    }
}

pub fn handoff_prefix(root: &Path, bindings: &[Binding]) -> (String, Vec<String>) {
    let mut sections = Vec::new();
    let mut notices = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for binding in bindings.iter().rev().take(8) {
        let key = serde_json::to_string(&(binding.provider, &binding.home, &binding.session_id))
            .unwrap_or_default();
        if !seen.insert(key) {
            continue;
        }
        if seen.len() > 3 {
            break;
        }
        match index_bound(root, binding) {
            Ok(source) => sections.push(format!(
                "{}: {}/{}/{}; {} indexed records{}",
                source.id,
                source.provider.as_str(),
                source.account,
                source.session_id,
                source.messages,
                if source.truncated {
                    " (recent bounded window; older records omitted)"
                } else {
                    ""
                }
            )),
            Err(error) => notices.push(format!(
                "native source {}/{} unavailable: {error}",
                binding.provider.as_str(),
                binding.account
            )),
        }
    }
    if sections.is_empty() && notices.is_empty() {
        return (String::new(), notices);
    }
    let mut body = sections.join(";");
    if !notices.is_empty() {
        if !body.is_empty() {
            body.push(';');
        }
        body.push_str(
            &notices
                .iter()
                .map(|notice| format!("unavailable={notice}"))
                .collect::<Vec<_>>()
                .join(";"),
        );
    }
    let read = if sections.is_empty() {
        "read_native=none; do not invent unavailable history"
    } else {
        "read_native=concordia chat sources INDEX [--from-message N]; read_exact=concordia chat excerpt INDEX --message N [--offset BYTE --max-bytes 4096]"
    };
    (format!("src={body}\n{read}"), notices)
}
