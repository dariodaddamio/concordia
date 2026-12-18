use super::*;

const CANDIDATES: usize = 8;
const HITS: usize = 12;
const OLDER_CHAT_MESSAGES: usize = 1024;

#[derive(Debug, Serialize)]
pub struct Hit {
    pub source: Summary,
    pub message: usize,
    pub role: String,
    pub byte_start: u64,
    pub sha256: String,
    pub preview: String,
    pub relationship: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Report {
    pub hits: Vec<Hit>,
    pub pages: Vec<Summary>,
    pub incomplete: bool,
    pub unavailable: Vec<String>,
}

pub(super) fn contains_text(value: &Value, query: &str) -> Option<String> {
    match value {
        Value::String(text) if text.to_lowercase().contains(query) => Some(text.clone()),
        Value::Array(items) => items.iter().find_map(|v| contains_text(v, query)),
        Value::Object(fields) => fields
            .iter()
            .filter(|(key, _)| {
                matches!(
                    key.as_str(),
                    "text"
                        | "content"
                        | "message"
                        | "input"
                        | "output"
                        | "arguments"
                        | "params"
                        | "update"
                        | "payload"
                )
            })
            .find_map(|(_, v)| contains_text(v, query)),
        _ => None,
    }
}

pub struct ChatContentMatch {
    pub hit: Option<String>,
    pub partial: bool,
    pub has_older: bool,
}

pub enum ChatSearchScope {
    Recent,
    Older,
    Extended,
}

pub struct ChatSearch<'a> {
    root: &'a Path,
    query: &'a str,
    discovery: sessions::DiscoveryCache,
}

impl<'a> ChatSearch<'a> {
    pub fn supports_content(provider: ProviderKind) -> bool {
        matches!(
            provider,
            ProviderKind::Claude | ProviderKind::Codex | ProviderKind::GrokBuild
        )
    }

    pub fn new(root: &'a Path, query: &'a str) -> Self {
        Self {
            root,
            query,
            discovery: sessions::DiscoveryCache::default(),
        }
    }

    pub fn find(
        &mut self,
        binding: &Binding,
        scope: ChatSearchScope,
    ) -> Result<ChatContentMatch, String> {
        let (mut file, mut index, recent) = recent_index(self.root, binding, &mut self.discovery)?;
        let mut hit = if matches!(scope, ChatSearchScope::Older) {
            None
        } else {
            match_chat_messages(&mut file, &index, self.query)?
        };
        let has_older = recent.before > 0;
        let mut partial = recent.skipped;
        if !matches!(scope, ChatSearchScope::Recent) && hit.is_none() && has_older {
            let older = index_window(&mut file, &mut index, recent.before, OLDER_CHAT_MESSAGES)?;
            hit = match_chat_messages(&mut file, &index, self.query)?;
            partial |= older.skipped || older.before > 0;
        }
        if binding.provider != ProviderKind::GrokBuild {
            let _ = open_index_source(self.root, &index)?;
        }
        Ok(ChatContentMatch {
            hit,
            partial,
            has_older: matches!(scope, ChatSearchScope::Recent) && has_older,
        })
    }
}

fn match_chat_messages(
    file: &mut Source,
    index: &SourceIndex,
    query: &str,
) -> Result<Option<String>, String> {
    for span in index.messages.iter().rev() {
        if !matches!(span.role.as_str(), "user" | "assistant") {
            continue;
        }
        let bytes = read_at(file, span.start, span.len)?;
        if digest(&bytes) != span.sha256 {
            return Err("native message changed while searching".into());
        }
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid native message")?;
        let provider = index.binding.provider;
        let text = if provider == ProviderKind::GrokBuild {
            value
                .pointer("/params/update/content/text")
                .and_then(Value::as_str)
                .map(str::to_owned)
        } else if provider == ProviderKind::Codex && value["type"] == "event_msg" {
            value
                .pointer("/payload/message")
                .and_then(Value::as_str)
                .map(str::to_owned)
        } else {
            let content = if provider == ProviderKind::Codex {
                &value["payload"]["content"]
            } else {
                &value["message"]["content"]
            };
            content.as_str().map(str::to_owned).or_else(|| {
                Some(
                    content
                        .as_array()?
                        .iter()
                        .filter_map(|block| {
                            match block.get("type").and_then(Value::as_str).unwrap_or("text") {
                                "text" | "input_text" | "output_text" => block["text"].as_str(),
                                _ => None,
                            }
                        })
                        .collect::<Vec<_>>()
                        .join("\n"),
                )
            })
        };
        let Some(text) = text else { continue };
        let text = if span.role == "user" {
            if value["isMeta"] == true {
                continue;
            }
            crate::text_safe::visible_user_history(&text)
        } else {
            &text
        };
        let text = crate::text_safe::terminal_safe(text);
        let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
        if line.to_lowercase().contains(query) {
            return Ok(Some(line));
        }
    }
    Ok(None)
}

fn search_page(root: &Path, id: &str, query: &str, report: &mut Report) -> Result<(), String> {
    let index = load(root, id)?;
    let mut source = open_index_source(root, &index)?;
    let mut hits = Vec::new();
    for (n, span) in index.messages.iter().enumerate() {
        let bytes = read_at(&mut source, span.start, span.len)?;
        if digest(&bytes) != span.sha256 {
            return Err("native message changed since indexing".into());
        }
        let value: Value = serde_json::from_slice(&bytes).map_err(|_| "invalid native record")?;
        if let Some(text) = contains_text(&value, query) {
            if report.hits.len() + hits.len() >= HITS {
                report.incomplete = true;
                break;
            }
            let preview: String = crate::text_safe::terminal_safe(&text)
                .chars()
                .take(240)
                .collect();
            hits.push(Hit {
                source: summary(id, &index),
                message: index.history.as_ref().map_or(0, |p| p.message_base) + n + 1,
                role: span.role.clone(),
                byte_start: span.start,
                sha256: span.sha256.clone(),
                preview,
                relationship: "lexical suggestion; not a confirmed relationship",
            });
        }
    }
    let _ = open_index_source(root, &index)?;
    report.incomplete |= index.truncated
        || index
            .history
            .as_ref()
            .is_some_and(|p| p.next.is_some() || p.skipped_records > 0);
    report.hits.extend(hits);
    report.pages.push(summary(id, &index));
    Ok(())
}

pub fn recall(
    root: &Path,
    query: &str,
    source: Option<&str>,
    account: Option<&str>,
    workspace: Option<&Path>,
) -> Result<Report, String> {
    if query.trim().is_empty() || query.len() > 512 {
        return Err("recall query must contain 1..512 UTF-8 bytes".into());
    }
    let query = query.to_lowercase();
    let mut report = Report {
        hits: Vec::new(),
        pages: Vec::new(),
        incomplete: false,
        unavailable: Vec::new(),
    };
    if let Some(id) = source {
        let index = load(root, id)?;
        if account.is_some_and(|a| a != index.binding.account) {
            return Err("recall source belongs to another account".into());
        }
        if workspace.is_some() {
            return Err("workspace filter applies to discovery, not an explicit source".into());
        }
        search_page(root, id, &query, &mut report)?;
        return Ok(report);
    }
    let scan = sessions::list_native_records_bounded(root, 1000, account, None);
    report.incomplete = scan.truncated;
    let workspace = workspace
        .map(fs::canonicalize)
        .transpose()
        .map_err(|_| "workspace is unavailable")?;
    let mut candidates = 0;
    for (session, _) in scan.records {
        if let Some(workspace) = &workspace {
            if session
                .cwd
                .as_ref()
                .and_then(|p| fs::canonicalize(p).ok())
                .as_ref()
                != Some(workspace)
            {
                continue;
            }
        }
        if candidates >= CANDIDATES {
            report.incomplete = true;
            break;
        }
        candidates += 1;
        if session.provider == ProviderKind::GrokBuild {
            report.unavailable.push(format!(
                "{} / {}: index this Grok Build session explicitly through ACP",
                session.account, session.session_id
            ));
            report.incomplete = true;
            continue;
        }
        let result = index_session(
            root,
            session.provider,
            &session.account,
            &session.session_id,
        )
        .and_then(|page| search_page(root, &page.id, &query, &mut report));
        if let Err(error) = result {
            report.incomplete = true;
            report.unavailable.push(format!(
                "{} / {}: {error}",
                session.account, session.session_id
            ));
        }
    }
    Ok(report)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Handoff {
    pub parent: Binding,
    pub child: Binding,
    pub workspace: PathBuf,
}

pub fn observe_handoff(
    root: &Path,
    parent: &Binding,
    child: &Binding,
    workspace: &Path,
) -> Result<(), String> {
    if parent == child {
        return Ok(());
    }
    parent.account_home(root)?;
    child.account_home(root)?;
    let event = Handoff {
        parent: parent.clone(),
        child: child.clone(),
        workspace: fs::canonicalize(workspace).map_err(|e| e.to_string())?,
    };
    let bytes = serde_json::to_vec(&event).map_err(|e| e.to_string())?;
    let path = directory(root)
        .join("handoffs")
        .join(format!("{}.json", digest(&bytes)));
    crate::state_io::write_atomic(&path, &bytes).map_err(|e| e.to_string())
}

pub(super) fn read_handoff(path: &Path) -> Result<Handoff, String> {
    let mut bytes = Vec::new();
    File::open(path)
        .and_then(|f| f.take(16385).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() > 16384 {
        return Err("handoff metadata exceeds budget".into());
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid handoff metadata".into())
}

pub fn handoffs(root: &Path, id: &str) -> Result<Value, String> {
    let index = load(root, id)?;
    let _ = open_index_source(root, &index)?;
    let mut rows = Vec::new();
    let mut incomplete = false;
    if let Ok(entries) = fs::read_dir(directory(root).join("handoffs")) {
        for (n, entry) in entries.enumerate() {
            if n >= 512 {
                incomplete = true;
                break;
            }
            let Ok(entry) = entry else { continue };
            let event = read_handoff(&entry.path())?;
            if event.parent != index.binding && event.child != index.binding {
                continue;
            }
            let other = if event.parent == index.binding {
                &event.child
            } else {
                &event.parent
            };
            let other = index_bound(root, other);
            rows.push(json!({"reason":"observed-context-handoff","parent":event.parent,"child":event.child,"workspace":event.workspace,"other_source":other.as_ref().ok(),"source_available":other.is_ok()}));
            if rows.len() >= 24 {
                incomplete = true;
                break;
            }
        }
    }
    Ok(json!({"source":id,"links":rows,"incomplete":incomplete}))
}

pub fn command(root: &Path, args: &[String]) -> Result<String, String> {
    let usage = "chat recall TEXT [--source INDEX] [--account ID] [--workspace DIR] | chat file-facts INDEX [OFFSET REVISION] | chat handoffs INDEX";
    let value = match args.first().map(String::as_str) {
        Some("file-facts") => super::files::command(root, args)?,
        Some("recall") => {
            let query = args.get(1).ok_or(usage)?;
            let mut source = None;
            let mut account = None;
            let mut workspace = None;
            let mut seen = std::collections::HashSet::new();
            for pair in args[2..].chunks(2) {
                if pair.len() != 2 || !seen.insert(pair[0].as_str()) {
                    return Err(usage.into());
                }
                match pair[0].as_str() {
                    "--source" => source = Some(pair[1].as_str()),
                    "--account" => account = Some(pair[1].as_str()),
                    "--workspace" => workspace = Some(Path::new(&pair[1])),
                    _ => return Err(usage.into()),
                }
            }
            serde_json::to_value(recall(root, query, source, account, workspace)?)
                .map_err(|e| e.to_string())?
        }
        Some("handoffs") if args.len() == 2 => handoffs(root, &args[1])?,
        _ => return Err(usage.into()),
    };
    serde_json::to_string_pretty(&value).map_err(|e| e.to_string())
}

#[cfg(test)]
mod memory_retrieval_tests {
    use super::*;

    #[test]
    fn chat_content_search_requires_a_supported_history_reader() {
        assert!(!ChatSearch::supports_content(ProviderKind::Antigravity));
        assert!(!ChatSearch::supports_content(ProviderKind::Opencode));
        assert!(ChatSearch::supports_content(ProviderKind::Claude));
        assert!(ChatSearch::supports_content(ProviderKind::Codex));
        assert!(ChatSearch::supports_content(ProviderKind::GrokBuild));
    }
}
