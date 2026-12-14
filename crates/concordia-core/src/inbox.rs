use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_ITEM_BYTES: u64 = 512 * 1024;
const MAX_TITLE: usize = 200;
const MAX_BODY: usize = 100_000;
const MAX_PREVIEWS: usize = 8;
const MAX_LINKS: usize = 8;
const MAX_OPTIONS: usize = 9;
const MAX_LABEL: usize = 200;
const MAX_ANSWER: usize = 20_000;
const MAX_QUOTES: usize = 16;
const MAX_LISTED: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Urgent,
    Blocking,
    Soon,
    Whenever,
}

impl Severity {
    pub fn label(self) -> &'static str {
        match self {
            Self::Urgent => "Urgent",
            Self::Blocking => "Blocking",
            Self::Soon => "Soon",
            Self::Whenever => "Whenever",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Question,
    Decision,
    Review,
    Pr,
    Report,
    Approval,
    Notice,
}

impl Kind {
    pub fn label(self) -> &'static str {
        match self {
            Self::Question => "question",
            Self::Decision => "decision",
            Self::Review => "review",
            Self::Pr => "pr",
            Self::Report => "report",
            Self::Approval => "approval",
            Self::Notice => "notice",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Open,
    Answered,
    Delivered,
    Dismissed,
    Withdrawn,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewKind {
    Text,
    Markdown,
    Diff,
    Image,
    /// A video file. The character-grid renderer cannot play it; the item shows a card and `v`
    /// opens it in the system player.
    Video,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub kind: PreviewKind,
    #[serde(default)]
    pub label: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub path: Option<PathBuf>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub label: String,
    pub target: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ItemOption {
    pub label: String,
    #[serde(default)]
    pub recommended: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Quote {
    pub source: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Answer {
    pub text: String,
    pub option: Option<usize>,
    pub quotes: Vec<Quote>,
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub id: String,
    pub project: String,
    pub kind: Kind,
    pub severity: Severity,
    pub title: String,
    pub body: String,
    pub previews: Vec<Preview>,
    pub links: Vec<Link>,
    pub options: Vec<ItemOption>,
    pub status: Status,
    pub conversation: String,
    pub run: String,
    pub answer: Option<Answer>,
    pub created: u64,
    pub updated: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Caller {
    pub conversation: String,
    pub run: String,
    pub workspace: PathBuf,
}

pub fn dir(root: &Path) -> PathBuf {
    root.join("inbox")
}

fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok()
}

fn path(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("unknown inbox item: {id}"));
    }
    Ok(dir(root).join(format!("{id}.json")))
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub fn project_name(workspace: &Path) -> String {
    workspace.file_name().map_or_else(
        || "project".into(),
        |name| name.to_string_lossy().into_owned(),
    )
}

pub fn read(root: &Path, id: &str) -> Result<Item, String> {
    let file = path(root, id)?;
    let directory = crate::fs_safe::resolved_directory(&dir(root))
        .ok_or("inbox directory is linked or unavailable")?;
    if !crate::fs_safe::regular_owned_file(&file, &directory) {
        return Err(format!("unknown inbox item: {id}"));
    }
    let mut bytes = Vec::new();
    std::fs::File::open(&file)
        .and_then(|f| f.take(MAX_ITEM_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|_| format!("unknown inbox item: {id}"))?;
    if bytes.len() as u64 > MAX_ITEM_BYTES {
        return Err("inbox item exceeds 512 KiB".into());
    }
    let item: Item =
        serde_json::from_slice(&bytes).map_err(|_| format!("inbox item is invalid: {id}"))?;
    if item.id != id {
        return Err(format!("inbox item identity mismatch: {id}"));
    }
    Ok(item)
}

fn write(root: &Path, item: &Item) -> Result<(), String> {
    std::fs::create_dir_all(dir(root)).map_err(|e| e.to_string())?;
    crate::fs_safe::resolved_directory(&dir(root))
        .ok_or("inbox directory is linked or unavailable")?;
    let bytes = serde_json::to_vec(item).map_err(|e| e.to_string())?;
    let bytes = crate::redact::redact_bytes(&bytes);
    if bytes.len() as u64 > MAX_ITEM_BYTES {
        return Err("inbox item exceeds 512 KiB".into());
    }
    crate::state_io::write_atomic(&path(root, &item.id)?, &bytes).map_err(|e| e.to_string())
}

fn modify<T>(
    root: &Path,
    id: &str,
    change: impl FnOnce(&mut Item) -> Result<T, String>,
) -> Result<T, String> {
    let lock = path(root, id)?.with_extension("lock");
    crate::state_io::with_lock(&lock, || {
        let mut item = read(root, id).map_err(std::io::Error::other)?;
        let result = change(&mut item).map_err(std::io::Error::other)?;
        item.updated = now();
        write(root, &item).map_err(std::io::Error::other)?;
        Ok(result)
    })
    .map_err(|e| e.to_string())
}

pub fn list_all(root: &Path) -> Vec<Item> {
    let Ok(entries) = std::fs::read_dir(dir(root)) else {
        return Vec::new();
    };
    let mut items: Vec<Item> = entries
        .flatten()
        .take(MAX_LISTED * 4)
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                return None;
            }
            read(root, path.file_stem()?.to_str()?).ok()
        })
        .collect();
    items.sort_by(|a, b| {
        a.severity
            .cmp(&b.severity)
            .then(a.created.cmp(&b.created))
            .then(a.id.cmp(&b.id))
    });
    items.truncate(MAX_LISTED);
    items
}

pub fn open_items(root: &Path) -> Vec<Item> {
    list_all(root)
        .into_iter()
        .filter(|item| item.status == Status::Open)
        .collect()
}

fn text_arg(args: &Value, name: &str, max: usize) -> Result<Option<String>, String> {
    match args.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(text)) if text.chars().count() <= max => Ok(Some(text.clone())),
        Some(Value::String(_)) => Err(format!("inbox {name} is longer than {max} characters")),
        Some(_) => Err(format!("inbox {name} must be text")),
    }
}

fn enum_arg<T: serde::de::DeserializeOwned>(args: &Value, name: &str) -> Result<Option<T>, String> {
    match args.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => serde_json::from_value(value.clone())
            .map(Some)
            .map_err(|_| format!("inbox {name} is not a known value")),
    }
}

fn list_arg<T: serde::de::DeserializeOwned>(
    args: &Value,
    name: &str,
    max: usize,
) -> Result<Option<Vec<T>>, String> {
    match args.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => {
            let list: Vec<T> = serde_json::from_value(value.clone())
                .map_err(|_| format!("inbox {name} has an invalid entry"))?;
            if list.len() > max {
                return Err(format!("inbox {name} allows at most {max} entries"));
            }
            Ok(Some(list))
        }
    }
}

fn check_previews(previews: &mut [Preview], workspace: &Path) -> Result<(), String> {
    let workspace = workspace
        .canonicalize()
        .map_err(|_| "inbox workspace is unavailable")?;
    for preview in previews.iter_mut() {
        match (preview.kind, &preview.text, &preview.path) {
            (PreviewKind::Image, _, None) => return Err("an image preview needs a path".into()),
            (PreviewKind::Video, _, None) => return Err("a video preview needs a path".into()),
            (PreviewKind::Video, _, Some(path)) if !is_video_file(path) => {
                return Err("a video preview needs an mp4, webm, mov, m4v, mkv or avi file".into())
            }
            (_, None, None) => return Err("a preview needs text or a path".into()),
            (_, Some(text), _) if text.chars().count() > MAX_BODY => {
                return Err("a preview text is too long".into())
            }
            _ => {}
        }
        if let Some(path) = &preview.path {
            let full = if path.is_absolute() {
                path.clone()
            } else {
                workspace.join(path)
            };
            let full = full
                .canonicalize()
                .map_err(|_| format!("preview path not found: {}", path.display()))?;
            if !full.starts_with(&workspace) {
                return Err("a preview path must be inside the project".into());
            }
            // Stored absolute so the viewer can open it later, from any directory.
            preview.path = Some(full);
        }
    }
    Ok(())
}

fn check_options(options: &[ItemOption]) -> Result<(), String> {
    if options
        .iter()
        .any(|o| o.label.trim().is_empty() || o.label.chars().count() > MAX_LABEL)
    {
        return Err(format!("an option label needs 1 to {MAX_LABEL} characters"));
    }
    Ok(())
}

fn check_links(links: &[Link]) -> Result<(), String> {
    if links.iter().any(|l| {
        l.label.trim().is_empty() || l.target.trim().is_empty() || l.target.chars().count() > 2000
    }) {
        return Err("a link needs a label and a target".into());
    }
    Ok(())
}

pub fn create(root: &Path, caller: &Caller, args: &Value) -> Result<Item, String> {
    let title = text_arg(args, "title", MAX_TITLE)?
        .filter(|t| !t.trim().is_empty())
        .ok_or("inbox needs title")?;
    let severity: Severity = enum_arg(args, "severity")?.ok_or("inbox needs severity")?;
    let kind: Kind = enum_arg(args, "kind")?.unwrap_or(Kind::Notice);
    let body = text_arg(args, "body", MAX_BODY)?.unwrap_or_default();
    let mut previews = list_arg::<Preview>(args, "previews", MAX_PREVIEWS)?.unwrap_or_default();
    let links = list_arg::<Link>(args, "links", MAX_LINKS)?.unwrap_or_default();
    let options = list_arg::<ItemOption>(args, "options", MAX_OPTIONS)?.unwrap_or_default();
    check_previews(&mut previews, &caller.workspace)?;
    check_options(&options)?;
    check_links(&links)?;
    let stamp = now();
    let item = Item {
        id: uuid::Uuid::new_v4().to_string(),
        project: project_name(&caller.workspace),
        kind,
        severity,
        title,
        body,
        previews,
        links,
        options,
        status: Status::Open,
        conversation: caller.conversation.clone(),
        run: caller.run.clone(),
        answer: None,
        created: stamp,
        updated: stamp,
    };
    write(root, &item)?;
    Ok(item)
}

fn owned(item: &Item, caller: &Caller) -> Result<(), String> {
    if item.conversation != caller.conversation {
        return Err(format!("unknown inbox item: {}", item.id));
    }
    Ok(())
}

pub fn read_own(root: &Path, caller: &Caller, id: &str) -> Result<Item, String> {
    let item = read(root, id)?;
    owned(&item, caller)?;
    Ok(item)
}

pub fn update(root: &Path, caller: &Caller, id: &str, args: &Value) -> Result<Item, String> {
    let title = text_arg(args, "title", MAX_TITLE)?;
    let body = text_arg(args, "body", MAX_BODY)?;
    let severity: Option<Severity> = enum_arg(args, "severity")?;
    let mut previews = list_arg::<Preview>(args, "previews", MAX_PREVIEWS)?;
    let links = list_arg::<Link>(args, "links", MAX_LINKS)?;
    let options = list_arg::<ItemOption>(args, "options", MAX_OPTIONS)?;
    if let Some(previews) = &mut previews {
        check_previews(previews, &caller.workspace)?;
    }
    if let Some(options) = &options {
        check_options(options)?;
    }
    if let Some(links) = &links {
        check_links(links)?;
    }
    modify(root, id, |item| {
        owned(item, caller)?;
        if item.status != Status::Open {
            return Err("only an open inbox item can be updated".into());
        }
        if let Some(title) = title.filter(|t| !t.trim().is_empty()) {
            item.title = title;
        }
        if let Some(body) = body {
            item.body = body;
        }
        if let Some(severity) = severity {
            item.severity = severity;
        }
        if let Some(previews) = previews {
            item.previews = previews;
        }
        if let Some(links) = links {
            item.links = links;
        }
        if let Some(options) = options {
            item.options = options;
        }
        Ok(item.clone())
    })
}

pub fn withdraw(root: &Path, caller: &Caller, id: &str) -> Result<Item, String> {
    modify(root, id, |item| {
        owned(item, caller)?;
        if item.status == Status::Open {
            item.status = Status::Withdrawn;
        }
        Ok(item.clone())
    })
}

pub fn list_own(root: &Path, caller: &Caller) -> Vec<Item> {
    list_all(root)
        .into_iter()
        .filter(|item| item.conversation == caller.conversation)
        .collect()
}

pub fn answer(
    root: &Path,
    id: &str,
    text: &str,
    option: Option<usize>,
    quotes: Vec<Quote>,
) -> Result<Item, String> {
    if text.chars().count() > MAX_ANSWER {
        return Err(format!("an answer is longer than {MAX_ANSWER} characters"));
    }
    if quotes.len() > MAX_QUOTES {
        return Err(format!("an answer allows at most {MAX_QUOTES} quotes"));
    }
    modify(root, id, |item| {
        if item.status != Status::Open {
            return Err("this inbox item is not open".into());
        }
        if option.is_some_and(|n| n == 0 || n > item.options.len()) {
            return Err("that option does not exist".into());
        }
        if text.trim().is_empty() && option.is_none() {
            return Err("an answer needs text or an option".into());
        }
        item.answer = Some(Answer {
            text: text.to_owned(),
            option,
            quotes,
            at: now(),
        });
        item.status = Status::Answered;
        Ok(item.clone())
    })
}

pub fn dismiss(root: &Path, id: &str) -> Result<Item, String> {
    modify(root, id, |item| {
        if item.status == Status::Open {
            item.status = Status::Dismissed;
        }
        Ok(item.clone())
    })
}

pub fn mark_delivered(root: &Path, id: &str) -> Result<(), String> {
    modify(root, id, |item| {
        if item.status == Status::Answered {
            item.status = Status::Delivered;
        }
        Ok(())
    })
}

pub fn answered_for(root: &Path, conversation: &str) -> Vec<Item> {
    list_all(root)
        .into_iter()
        .filter(|item| item.conversation == conversation && item.status == Status::Answered)
        .collect()
}

pub fn delivery_text(item: &Item) -> Option<String> {
    let answer = item.answer.as_ref()?;
    let mut out = format!("Re: inbox item \"{}\" ({})\n", item.title, item.id);
    for quote in &answer.quotes {
        out.push_str(&format!("> [{}]\n", quote.source));
        for line in quote.text.lines() {
            out.push_str(&format!("> {line}\n"));
        }
    }
    if let Some(n) = answer.option {
        let label = item.options.get(n - 1).map_or("", |o| o.label.as_str());
        out.push_str(&format!("Chosen option {n}: {label}\n"));
    }
    if !answer.text.trim().is_empty() {
        out.push_str(&answer.text);
        out.push('\n');
    }
    Some(out)
}

pub fn tool_schema() -> Value {
    json!({"name":"inbox","description":"Put something in the owner's inbox: a question, a decision with options, a screenshot, a PR, a report. Everything the owner needs to answer must be in the item. Severity: urgent = security or data at risk; blocking = your work is stopped until they answer; soon = you are using a default until told otherwise; whenever = taste or nice-to-have. The owner's answer comes back to this conversation as a new message, also after your turn has ended; call status to read it sooner.","inputSchema":{"type":"object","additionalProperties":false,"properties":{"action":{"enum":["create","update","withdraw","status","list"]},"item_id":{"type":"string"},"title":{"type":"string"},"body":{"type":"string","description":"Markdown"},"kind":{"enum":["question","decision","review","pr","report","approval","notice"]},"severity":{"enum":["urgent","blocking","soon","whenever"]},"previews":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"properties":{"kind":{"enum":["text","markdown","diff","image","video"]},"label":{"type":"string"},"text":{"type":"string"},"path":{"type":"string","description":"File inside the project. Image paths may be PNG, JPEG, WebP or GIF (a GIF plays in place); video paths open in the owner's player"}},"required":["kind"]}},"links":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string"},"target":{"type":"string"}},"required":["label","target"]}},"options":{"type":"array","maxItems":9,"items":{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string"},"recommended":{"type":"boolean"}},"required":["label"]}}},"required":["action"]}})
}

pub fn caller_from_env() -> Result<Caller, String> {
    let conversation = std::env::var("CONCORDIA_PARENT_CONVERSATION")
        .ok()
        .filter(|v| !v.is_empty())
        .ok_or("inbox requires a verified parent conversation")?;
    let run = std::env::var("CONCORDIA_PARENT_RUN")
        .ok()
        .filter(|v| uuid::Uuid::parse_str(v).is_ok())
        .ok_or("inbox requires a verified parent run")?;
    let workspace = std::env::var_os("CONCORDIA_PROJECT_DIR")
        .map(PathBuf::from)
        .ok_or("inbox requires a verified workspace")?
        .canonicalize()
        .map_err(|_| "inbox workspace is unavailable")?;
    Ok(Caller {
        conversation,
        run,
        workspace,
    })
}

fn item_json(item: &Item) -> Value {
    serde_json::to_value(item).unwrap_or(Value::Null)
}

pub fn call(root: &Path, caller: &Caller, args: &Value) -> Result<String, String> {
    let action = args
        .get("action")
        .and_then(Value::as_str)
        .ok_or("inbox needs action")?;
    let id = || {
        args.get("item_id")
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
            .ok_or_else(|| "inbox needs item_id".to_string())
    };
    match action {
        "create" => {
            let item = create(root, caller, args)?;
            Ok(json!({"item_id":item.id,"status":"open"}).to_string())
        }
        "update" => Ok(item_json(&update(root, caller, id()?, args)?).to_string()),
        "withdraw" => Ok(item_json(&withdraw(root, caller, id()?)?).to_string()),
        "status" => Ok(item_json(&read_own(root, caller, id()?)?).to_string()),
        "list" => {
            let items: Vec<Value> = list_own(root, caller)
                .iter()
                .map(|i| json!({"item_id":i.id,"title":i.title,"severity":i.severity,"status":i.status}))
                .collect();
            Ok(json!({"items":items}).to_string())
        }
        other => Err(format!("unknown inbox action: {other}")),
    }
}

pub const ALL_KINDS: [Kind; 7] = [
    Kind::Question,
    Kind::Decision,
    Kind::Review,
    Kind::Pr,
    Kind::Report,
    Kind::Approval,
    Kind::Notice,
];

/// What the list view shows. `None` and empty mean "everything".
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Filter {
    pub kind: Option<Kind>,
    pub project: Option<String>,
    pub query: String,
    /// Include answered, delivered, dismissed and withdrawn items (the decision log).
    pub closed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Row {
    Header(String),
    /// Index into the item slice given to [`rows`].
    Item(usize),
}

/// Rows for the list: one header per project, projects ordered by their most urgent item, items
/// inside a project by severity then age. Items are expected in [`list_all`] order.
pub fn rows(items: &[Item], filter: &Filter) -> Vec<Row> {
    let query = filter.query.trim().to_lowercase();
    let mut groups: Vec<(String, Vec<usize>)> = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if !filter.closed && item.status != Status::Open {
            continue;
        }
        if filter.kind.is_some_and(|kind| kind != item.kind)
            || filter.project.as_ref().is_some_and(|p| p != &item.project)
            || (!query.is_empty() && !item.title.to_lowercase().contains(&query))
        {
            continue;
        }
        match groups.iter_mut().find(|(name, _)| name == &item.project) {
            Some((_, members)) => members.push(index),
            None => groups.push((item.project.clone(), vec![index])),
        }
    }
    let rank = |members: &Vec<usize>| members.iter().map(|&i| items[i].severity).min();
    groups.sort_by(|a, b| rank(&a.1).cmp(&rank(&b.1)).then(a.0.cmp(&b.0)));
    let mut out = Vec::new();
    for (name, members) in groups {
        out.push(Row::Header(name));
        out.extend(members.into_iter().map(Row::Item));
    }
    out
}

/// Projects that have at least one item, for the project filter to cycle through.
pub fn projects(items: &[Item]) -> Vec<String> {
    let mut names: Vec<String> = items.iter().map(|i| i.project.clone()).collect();
    names.sort();
    names.dedup();
    names
}

/// Open Urgent and Blocking items: the number on the header badge (design note, question 6).
pub fn badge_count(items: &[Item]) -> usize {
    items
        .iter()
        .filter(|i| i.status == Status::Open && i.severity <= Severity::Blocking)
        .count()
}

/// A live "needs you" entry (a question, approval, paused queue, worker result or sign-in notice
/// that a chat holds in memory) shown as an inbox item. It is never stored: it answers through the
/// chat's own panel and disappears when that panel closes.
pub fn live_item(live: &crate::needs_you::Item, at: u64) -> Item {
    use crate::needs_you::ItemKind;
    let (kind, severity) = match live.kind {
        ItemKind::Approval => (Kind::Approval, Severity::Blocking),
        ItemKind::Question => (Kind::Question, Severity::Blocking),
        ItemKind::SignedOut => (Kind::Notice, Severity::Blocking),
        ItemKind::WorkerResult => (Kind::Report, Severity::Soon),
        ItemKind::PausedQueue | ItemKind::InterruptedRequest | ItemKind::IdleNotice => {
            (Kind::Notice, Severity::Soon)
        }
    };
    let created = at.saturating_sub(live.created.elapsed().as_secs());
    let mut body = format!(
        "{} in chat **{}** ({}).",
        live.kind.label(),
        live.chat,
        live.agent
    );
    for part in [&live.request, &live.context] {
        if !part.trim().is_empty() {
            body.push_str("\n\n");
            body.push_str(part.trim());
        }
    }
    Item {
        id: format!("live:{}", live.id),
        project: live.project.clone(),
        kind,
        severity,
        title: live.title.clone(),
        body,
        previews: Vec::new(),
        links: Vec::new(),
        options: Vec::new(),
        status: Status::Open,
        conversation: live.session_id.clone(),
        run: String::new(),
        answer: None,
        created,
        updated: created,
    }
}

pub fn is_video_file(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
        ["mp4", "webm", "mov", "m4v", "mkv", "avi"]
            .iter()
            .any(|v| e.eq_ignore_ascii_case(v))
    })
}

pub fn is_live(item: &Item) -> bool {
    item.id.starts_with("live:")
}

/// Stored items plus the live ones, in the order of [`list_all`].
pub fn with_live(mut items: Vec<Item>, live: impl Iterator<Item = Item>) -> Vec<Item> {
    items.extend(live);
    items.sort_by(|a, b| {
        a.severity
            .cmp(&b.severity)
            .then(a.created.cmp(&b.created))
            .then(a.id.cmp(&b.id))
    });
    items
}

pub fn age_label(created: u64, at: u64) -> String {
    let secs = at.saturating_sub(created);
    match secs {
        0..=59 => "now".into(),
        60..=3599 => format!("{}m", secs / 60),
        3600..=86_399 => format!("{}h", secs / 3600),
        _ => format!("{}d", secs / 86_400),
    }
}

pub fn unix_now() -> u64 {
    now()
}

/// Reads a text preview that lives in a file, bounded so a huge file cannot stall the view.
pub fn read_text_file(path: &Path) -> Result<String, String> {
    const LIMIT: u64 = 256 * 1024;
    let file =
        std::fs::File::open(path).map_err(|e| format!("cannot open {}: {e}", path.display()))?;
    let mut bytes = Vec::new();
    file.take(LIMIT)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn caller(workspace: &Path, conversation: &str) -> Caller {
        Caller {
            conversation: conversation.into(),
            run: uuid::Uuid::new_v4().to_string(),
            workspace: workspace.to_path_buf(),
        }
    }

    fn make(root: &Path, who: &Caller, severity: &str) -> String {
        let reply = call(
            root,
            who,
            &json!({"action":"create","title":"Pick one","severity":severity,"kind":"decision","options":[{"label":"A","recommended":true},{"label":"B"}]}),
        )
        .unwrap();
        serde_json::from_str::<Value>(&reply).unwrap()["item_id"]
            .as_str()
            .unwrap()
            .to_owned()
    }

    #[test]
    fn items_sort_by_severity_and_agents_see_only_their_own() {
        let root = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        let a = caller(ws.path(), "chat-a");
        let b = caller(ws.path(), "chat-b");
        let soon = make(root.path(), &a, "soon");
        let urgent = make(root.path(), &b, "urgent");
        let order: Vec<_> = list_all(root.path()).into_iter().map(|i| i.id).collect();
        assert_eq!(order, vec![urgent.clone(), soon.clone()]);
        assert!(read_own(root.path(), &a, &urgent).is_err());
        assert!(update(root.path(), &a, &urgent, &json!({"title":"x"})).is_err());
        assert!(withdraw(root.path(), &a, &urgent).is_err());
        assert_eq!(list_own(root.path(), &a).len(), 1);
    }

    #[test]
    fn an_answer_is_kept_and_formatted_for_the_asking_chat() {
        let root = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        let a = caller(ws.path(), "chat-a");
        let id = make(root.path(), &a, "blocking");
        assert!(answer(root.path(), &id, "", Some(3), vec![]).is_err());
        let item = answer(
            root.path(),
            &id,
            "go with it",
            Some(2),
            vec![Quote {
                source: "body".into(),
                text: "line one\nline two".into(),
            }],
        )
        .unwrap();
        assert_eq!(item.status, Status::Answered);
        let text = delivery_text(&item).unwrap();
        assert!(text.contains("> line two"));
        assert!(text.contains("Chosen option 2: B"));
        assert!(text.contains("go with it"));
        assert_eq!(answered_for(root.path(), "chat-a").len(), 1);
        assert!(answered_for(root.path(), "chat-b").is_empty());
        assert!(answer(root.path(), &id, "again", None, vec![]).is_err());
        mark_delivered(root.path(), &id).unwrap();
        assert!(answered_for(root.path(), "chat-a").is_empty());
        assert_eq!(
            read_own(root.path(), &a, &id).unwrap().status,
            Status::Delivered
        );
    }

    #[test]
    fn bad_input_is_refused_at_the_boundary() {
        let root = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("p.png"), b"x").unwrap();
        let a = caller(ws.path(), "chat-a");
        let bad = |args: Value| call(root.path(), &a, &args).is_err();
        assert!(bad(json!({"action":"create","title":"t"})));
        assert!(bad(
            json!({"action":"create","title":"t","severity":"huge"})
        ));
        assert!(bad(
            json!({"action":"create","title":" ","severity":"soon"})
        ));
        let ten: Vec<_> = (0..10).map(|n| json!({"label":n.to_string()})).collect();
        assert!(bad(
            json!({"action":"create","title":"t","severity":"soon","options":ten})
        ));
        let path = outside.path().join("p.png");
        assert!(bad(
            json!({"action":"create","title":"t","severity":"soon","previews":[{"kind":"image","path":path}]})
        ));
        assert!(bad(
            json!({"action":"create","title":"t","severity":"soon","previews":[{"kind":"image","path":"../x.png"}]})
        ));
        assert!(bad(json!({"action":"bogus"})));
        assert!(list_all(root.path()).is_empty());
    }

    #[test]
    fn a_preview_inside_the_project_is_accepted() {
        let root = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        std::fs::write(ws.path().join("shot.png"), b"x").unwrap();
        let a = caller(ws.path(), "chat-a");
        let item = create(
            root.path(),
            &a,
            &json!({"action":"create","title":"Look","severity":"whenever","previews":[{"kind":"image","path":"shot.png"},{"kind":"markdown","text":"# hi"}]}),
        )
        .unwrap();
        assert_eq!(item.previews.len(), 2);
        assert_eq!(item.project, project_name(ws.path()));
    }

    #[test]
    fn secrets_in_an_item_are_redacted_on_disk() {
        let root = tempfile::tempdir().unwrap();
        let ws = tempfile::tempdir().unwrap();
        let a = caller(ws.path(), "chat-a");
        let secret = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
        let id = make(root.path(), &a, "soon");
        update(root.path(), &a, &id, &json!({"body":secret})).unwrap();
        assert_ne!(read(root.path(), &id).unwrap().body, secret);
    }

    #[test]
    fn the_list_groups_by_project_and_filters() {
        let root = tempfile::tempdir().unwrap();
        let ws_a = tempfile::tempdir().unwrap();
        let ws_b = tempfile::tempdir().unwrap();
        let a = caller(ws_a.path(), "chat-a");
        let b = caller(ws_b.path(), "chat-b");
        let soon = make(root.path(), &a, "soon");
        let urgent = make(root.path(), &b, "urgent");
        let whenever = make(root.path(), &a, "whenever");
        let items = list_all(root.path());
        let all = rows(&items, &Filter::default());
        // Project b first (it has the urgent item), then project a's two items by severity.
        assert!(matches!(all[0], Row::Header(_)) && matches!(all[2], Row::Header(_)));
        let ids: Vec<_> = all
            .iter()
            .filter_map(|r| match r {
                Row::Item(i) => Some(items[*i].id.clone()),
                Row::Header(_) => None,
            })
            .collect();
        assert_eq!(ids, vec![urgent.clone(), soon, whenever]);
        assert_eq!(badge_count(&items), 1);
        let only = rows(
            &items,
            &Filter {
                project: Some(items[0].project.clone()),
                ..Filter::default()
            },
        );
        assert_eq!(only.len(), 2);
        let none = rows(
            &items,
            &Filter {
                kind: Some(Kind::Report),
                ..Filter::default()
            },
        );
        assert!(none.is_empty());
        answer(root.path(), &urgent, "ok", None, vec![]).unwrap();
        let items = list_all(root.path());
        assert_eq!(rows(&items, &Filter::default()).len(), 3);
        assert_eq!(
            rows(
                &items,
                &Filter {
                    closed: true,
                    ..Filter::default()
                }
            )
            .len(),
            5
        );
    }
}
