use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

#[path = "inbox_evidence.rs"]
mod evidence;
#[path = "inbox_index.rs"]
mod index;
#[path = "inbox_media.rs"]
pub mod media;
use evidence::refresh_evidence;
pub use evidence::PriorAnswer;
pub use index::{Index, Snapshot};

const MAX_ITEM_BYTES: u64 = 512 * 1024;
const MAX_TITLE: usize = 200;
const MAX_BODY: usize = 100_000;
const MAX_BLOCKER: usize = 1_000;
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<bool>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blocker: Option<String>,
    pub previews: Vec<Preview>,
    pub links: Vec<Link>,
    pub options: Vec<ItemOption>,
    pub status: Status,
    pub conversation: String,
    pub run: String,
    #[serde(default)]
    pub attempt: Option<String>,
    pub answer: Option<Answer>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub answer_history: Vec<PriorAnswer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    answer_evidence: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "is_zero")]
    answer_generation: u64,
    pub created: u64,
    pub updated: u64,
    #[serde(default)]
    pub revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review_revision: Option<u64>,
    #[serde(default)]
    pub workspace: Option<PathBuf>,
    #[serde(default)]
    pub video_gifs: Vec<Option<String>>,
    #[serde(default)]
    pub media_notes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    media_job: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub delivery_note: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub answer_returned: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    answer_dispatched: bool,
}

fn is_zero(value: &u64) -> bool {
    *value == 0
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Caller {
    pub conversation: String,
    pub run: String,
    pub attempt: Option<String>,
    pub workspace: PathBuf,
}

impl Item {
    pub fn answer_dispatched(&self) -> bool {
        self.answer_dispatched
    }

    pub fn matches_review(&self, revision: u64) -> bool {
        self.revision == revision || self.review_revision == Some(revision)
    }

    pub fn delivery_receipt(&self) -> String {
        if self.answer_generation == 0 {
            self.id.clone()
        } else {
            format!("{}~{}", self.id, self.answer_generation)
        }
    }
}

pub fn dir(root: &Path) -> PathBuf {
    root.join("inbox")
}

fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok_and(|uuid| uuid.hyphenated().to_string() == id)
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
    if item.title.chars().count() > MAX_TITLE
        || item
            .blocker
            .as_ref()
            .is_some_and(|s| s.chars().count() > MAX_BLOCKER)
        || item.media_notes.len() > MAX_PREVIEWS
        || item.media_notes.iter().any(|note| note.len() > 160)
    {
        return Err(format!(
            "inbox item display fields exceed their limits: {id}"
        ));
    }
    if item
        .answer
        .as_ref()
        .and_then(|answer| answer.option)
        .is_some_and(|number| number == 0 || number > item.options.len())
    {
        return Err(format!("inbox item has an invalid option: {id}"));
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
        item.updated = now();
        item.revision = item
            .revision
            .checked_add(1)
            .ok_or_else(|| std::io::Error::other("inbox item revision is exhausted"))?;
        let result = change(&mut item).map_err(std::io::Error::other)?;
        item.review_revision = None;
        write(root, &item).map_err(std::io::Error::other)?;
        Ok(result)
    })
    .map_err(|e| e.to_string())
}

fn scan(root: &Path, mut visit: impl FnMut(Item)) {
    let Ok(entries) = std::fs::read_dir(dir(root)) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) == Some("json") {
            if let Some(item) = path
                .file_stem()
                .and_then(|id| id.to_str())
                .and_then(|id| read(root, id).ok())
            {
                visit(item);
            }
        }
    }
}

fn list_matching(root: &Path, keep: impl Fn(&Item) -> bool) -> Vec<Item> {
    let mut items = Vec::new();
    scan(root, |item| {
        if keep(&item) {
            items.push(item);
            if items.len() >= MAX_LISTED * 2 {
                trim(&mut items);
            }
        }
    });
    trim(&mut items);
    items
}

fn order(a: &Item, b: &Item) -> std::cmp::Ordering {
    (a.severity, a.created, &a.id).cmp(&(b.severity, b.created, &b.id))
}

fn trim(items: &mut Vec<Item>) {
    items.sort_unstable_by(order);
    items.truncate(MAX_LISTED);
}

pub fn list_all(root: &Path) -> Vec<Item> {
    list_for_view(root, true)
}

pub fn list_for_view(root: &Path, closed: bool) -> Vec<Item> {
    let mut items = open_items(root);
    items.extend(list_matching(root, |item| item.status == Status::Answered));
    if closed {
        items.extend(list_matching(root, |item| {
            !matches!(item.status, Status::Open | Status::Answered)
        }));
    }
    with_live(items, std::iter::empty())
}

pub fn open_items(root: &Path) -> Vec<Item> {
    list_matching(root, |item| item.status == Status::Open)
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
        evidence::check_preview(preview)?;
        match (preview.kind, &preview.text, &preview.path) {
            (PreviewKind::Image, _, None) => return Err("an image preview needs a path".into()),
            (PreviewKind::Video, _, None) => return Err("a video preview needs a path".into()),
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
            let (full, _) = media::open_attachment(&workspace, &full, preview.kind)?;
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
    if links
        .iter()
        .any(|l| l.label.trim().is_empty() || !media::web_target(&l.target))
    {
        return Err("a link needs a label and an HTTP or HTTPS address".into());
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
    let blocker = text_arg(args, "blocker", MAX_BLOCKER)?.filter(|s| !s.trim().is_empty());
    let mut previews = list_arg::<Preview>(args, "previews", MAX_PREVIEWS)?.unwrap_or_default();
    let links = list_arg::<Link>(args, "links", MAX_LINKS)?.unwrap_or_default();
    let options = list_arg::<ItemOption>(args, "options", MAX_OPTIONS)?.unwrap_or_default();
    let workspace = caller
        .workspace
        .canonicalize()
        .map_err(|_| "inbox workspace is unavailable")?;
    check_previews(&mut previews, &workspace)?;
    check_options(&options)?;
    check_links(&links)?;
    let stamp = now();
    let mut item = Item {
        id: uuid::Uuid::now_v7().to_string(),
        project: project_name(&caller.workspace),
        kind,
        severity,
        title,
        body,
        blocker,
        previews,
        links,
        options,
        status: Status::Open,
        conversation: caller.conversation.clone(),
        run: caller.run.clone(),
        attempt: caller.attempt.clone(),
        answer: None,
        answer_history: Vec::new(),
        answer_evidence: None,
        answer_generation: 0,
        created: stamp,
        updated: stamp,
        revision: 0,
        review_revision: None,
        workspace: Some(workspace),
        video_gifs: Vec::new(),
        media_notes: Vec::new(),
        media_job: None,
        delivery_note: None,
        answer_returned: false,
        answer_dispatched: false,
    };
    media::mark_pending(&mut item);
    write(root, &item)?;
    media::schedule(root, &item);
    Ok(item)
}

fn owned(item: &Item, caller: &Caller) -> Result<(), String> {
    if item.conversation != caller.conversation || item.run != caller.run {
        return Err(format!("unknown inbox item: {}", item.id));
    }
    Ok(())
}

pub fn read_own(root: &Path, caller: &Caller, id: &str) -> Result<Item, String> {
    let item = read(root, id)?;
    owned(&item, caller)?;
    refresh_evidence(root, item)
}

pub fn update(root: &Path, caller: &Caller, id: &str, args: &Value) -> Result<Item, String> {
    let title = text_arg(args, "title", MAX_TITLE)?;
    let body = text_arg(args, "body", MAX_BODY)?;
    let blocker = text_arg(args, "blocker", MAX_BLOCKER)?;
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
    let mut previews_changed = false;
    let result = modify(root, id, |item| {
        owned(item, caller)?;
        if matches!(item.status, Status::Dismissed | Status::Withdrawn) {
            return Err("a dismissed or withdrawn inbox item cannot be updated".into());
        }
        let previous_evidence = item
            .answer
            .as_ref()
            .filter(|_| !item.answer_dispatched || previews.is_some() || options.is_some())
            .map(|_| {
                item.answer_evidence
                    .clone()
                    .or_else(|| item.current_evidence())
            });
        let previous_option = item
            .answer
            .as_ref()
            .and_then(|answer| answer.option)
            .and_then(|number| item.options.get(number - 1))
            .map(|option| option.label.clone());
        if let Some(title) = title.filter(|t| !t.trim().is_empty()) {
            item.title = title;
        }
        if let Some(body) = body {
            item.body = body;
        }
        if let Some(blocker) = blocker {
            item.blocker = Some(blocker).filter(|s| !s.trim().is_empty());
        }
        if let Some(severity) = severity {
            item.severity = severity;
        }
        if let Some(previews) = previews.filter(|previews| *previews != item.previews) {
            previews_changed = true;
            item.previews = previews;
            item.workspace = Some(caller.workspace.canonicalize().map_err(|e| e.to_string())?);
            media::mark_pending(item);
        }
        if let Some(links) = links {
            item.links = links;
        }
        if let Some(options) = options {
            item.options = options;
        }
        if let Some(previous_evidence) = previous_evidence {
            let option_changed = item
                .answer
                .as_ref()
                .and_then(|answer| answer.option)
                .and_then(|number| item.options.get(number - 1))
                .map(|option| &option.label)
                != previous_option.as_ref();
            if item.current_evidence() != previous_evidence || option_changed {
                item.reopen(previous_option);
            }
        }
        Ok(item.clone())
    })?;
    if previews_changed {
        media::schedule(root, &result);
    }
    Ok(result)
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
    list_matching(root, |item| owned(item, caller).is_ok())
}

pub fn answer(
    root: &Path,
    id: &str,
    text: &str,
    option: Option<usize>,
    quotes: Vec<Quote>,
) -> Result<Item, String> {
    let revision = read(root, id)?.revision;
    answer_reviewed(root, id, revision, text, option, quotes)
}

pub fn answer_reviewed(
    root: &Path,
    id: &str,
    revision: u64,
    text: &str,
    option: Option<usize>,
    quotes: Vec<Quote>,
) -> Result<Item, String> {
    let current = read(root, id)?;
    answer_with_evidence(
        root,
        id,
        revision,
        current.current_evidence(),
        text,
        option,
        quotes,
    )
}

pub fn answer_with_evidence(
    root: &Path,
    id: &str,
    revision: u64,
    evidence: Option<Vec<String>>,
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
        if item.revision != revision.saturating_add(1) && item.review_revision != Some(revision) {
            return Err("Item changed. Open it again to review the current version.".into());
        }
        if item.status != Status::Open {
            return Err("this inbox item is not open".into());
        }
        let evidence = evidence.ok_or("Open the item again to review its action evidence.")?;
        if item.current_evidence().as_ref() != Some(&evidence) {
            return Err("Action evidence changed. Open the item again to review it.".into());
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
        item.answer_evidence = Some(evidence);
        item.status = Status::Answered;
        Ok(item.clone())
    })
}

pub fn read_current(root: &Path, id: &str) -> Result<Item, String> {
    refresh_evidence(root, read(root, id)?)
}

pub fn dismiss(root: &Path, id: &str) -> Result<Item, String> {
    modify(root, id, |item| {
        if item.status == Status::Open {
            item.status = Status::Dismissed;
        }
        Ok(item.clone())
    })
}

pub fn mark_delivered(root: &Path, receipt: &str) -> Result<(), String> {
    modify_receipt(root, receipt, |item| {
        if item.status == Status::Answered {
            item.status = Status::Delivered;
            item.delivery_note = None;
            item.answer_returned = false;
        }
        Ok(())
    })
}

pub fn mark_dispatched(root: &Path, receipt: &str) -> Result<(), String> {
    let id = receipt_item_id(receipt).ok_or("Invalid inbox reply receipt.")?;
    modify(root, id, |item| {
        if item.delivery_receipt() != receipt || item.evidence_changed() {
            return Err("Action evidence changed. Review the item and answer again.".into());
        }
        if !matches!(item.status, Status::Answered | Status::Delivered)
            || item.answer.is_none()
            || item.answer_returned
            || item.answer_dispatched
        {
            return Err("Inbox reply is unavailable for dispatch.".into());
        }
        item.status = Status::Delivered;
        item.delivery_note = None;
        item.answer_dispatched = true;
        Ok(())
    })
}

pub fn return_answer(root: &Path, receipt: &str) -> Result<(), String> {
    modify_receipt(root, receipt, |item| {
        if !matches!(item.status, Status::Answered | Status::Delivered)
            || item.answer.is_none()
            || item.answer_dispatched
        {
            return Err("Inbox reply is unavailable.".into());
        }
        item.status = Status::Answered;
        item.answer_returned = true;
        Ok(())
    })
}

pub fn retry_answer(root: &Path, receipt: &str) -> Result<(), String> {
    modify_receipt(root, receipt, |item| {
        if item.status != Status::Answered || !item.answer_returned {
            return Err("Inbox reply is unavailable for retry.".into());
        }
        item.answer_returned = false;
        Ok(())
    })
}

fn modify_receipt(
    root: &Path,
    receipt: &str,
    change: impl FnOnce(&mut Item) -> Result<(), String>,
) -> Result<(), String> {
    let id = receipt_item_id(receipt).ok_or("Invalid inbox reply receipt.")?;
    if read_current(root, id)?.delivery_receipt() != receipt {
        return Ok(());
    }
    modify(root, id, |item| {
        if item.delivery_receipt() == receipt {
            change(item)?;
        }
        Ok(())
    })
}

fn receipt_item_id(receipt: &str) -> Option<&str> {
    let id = match receipt.split_once('~') {
        Some((id, generation)) if generation.parse::<u64>().is_ok_and(|n| n > 0) => id,
        Some(_) => return None,
        None => receipt,
    };
    valid_id(id).then_some(id)
}

pub fn read_receipt(root: &Path, receipt: &str) -> Result<Option<Item>, String> {
    let id = receipt_item_id(receipt).ok_or("Invalid inbox reply receipt.")?;
    let item = read_current(root, id)?;
    Ok((item.delivery_receipt() == receipt).then_some(item))
}

pub(crate) fn note_delivery(root: &Path, item: &Item, reason: &str) -> Result<(), String> {
    if item.delivery_note.as_deref() == Some(reason) {
        return Ok(());
    }
    modify(root, &item.id, |current| {
        if current.status == Status::Answered {
            current.delivery_note = Some(reason.into());
        }
        Ok(())
    })
}

pub fn answered_for(root: &Path, conversation: &str) -> Vec<Item> {
    answered_matching(root, conversation, |_| true)
}

pub fn answered_matching(
    root: &Path,
    conversation: &str,
    filter: impl Fn(&Item) -> bool,
) -> Vec<Item> {
    list_matching(root, |item| {
        item.conversation == conversation && item.status == Status::Answered && filter(item)
    })
}

pub fn answers_for_run(root: &Path, conversation: &str, run: &str) -> Vec<Item> {
    list_matching(root, |item| {
        item.conversation == conversation && item.run == run && item.status == Status::Answered
    })
}

pub fn delivery_text(item: &Item) -> Option<String> {
    let answer = item.answer.as_ref()?;
    let title = item.title.replace(['\r', '\n'], " ");
    let mut out = format!("Re: inbox item \"{title}\" ({})\n", item.delivery_receipt());
    for quote in &answer.quotes {
        out.push_str(&format!("> [{}]\n", quote.source));
        for line in quote.text.lines() {
            out.push_str(&format!("> {line}\n"));
        }
    }
    if !answer.quotes.is_empty() {
        out.push('\n');
    }
    if let Some(n) = answer.option {
        let label = item.options.get(n.checked_sub(1)?)?.label.as_str();
        out.push_str(&format!("Chosen option {n}: {label}\n"));
    }
    if !answer.text.trim().is_empty() {
        out.push_str(&answer.text);
        out.push('\n');
    }
    Some(out)
}

pub fn prompt_receipt(prompt: &str) -> Option<&str> {
    let title = prompt.lines().next()?.strip_prefix("Re: inbox item \"")?;
    let (_, receipt) = title.rsplit_once("\" (")?;
    receipt
        .strip_suffix(')')
        .filter(|receipt| receipt_item_id(receipt).is_some())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatRoute {
    pub conversation: String,
    pub run: String,
    pub attempt: Option<String>,
    pub provider: crate::store::ProviderKind,
    pub account: String,
    pub home: Option<String>,
    pub workspace: PathBuf,
    pub session: String,
}

fn route_file(root: &Path, run: &str) -> Result<PathBuf, String> {
    let canonical = uuid::Uuid::parse_str(run).map_err(|_| "invalid inbox run")?;
    Ok(root.join("inbox-runs").join(format!("{canonical}.json")))
}

pub fn chat_route(root: &Path, item: &Item) -> Option<ChatRoute> {
    let path = route_file(root, item.attempt.as_deref().unwrap_or(&item.run)).ok()?;
    let directory = crate::fs_safe::resolved_directory(path.parent()?)?;
    if !crate::fs_safe::regular_owned_file(&path, &directory) {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(16_385)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 16_384 {
        return None;
    }
    let route: ChatRoute = serde_json::from_slice(&bytes).ok()?;
    (route.run == item.run
        && route.conversation == item.conversation
        && item
            .attempt
            .as_ref()
            .is_none_or(|attempt| route.attempt.as_ref() == Some(attempt)))
    .then_some(route)
}

pub fn remember_chat_route(root: &Path, route: &ChatRoute) -> Result<(), String> {
    let path = route_file(root, route.attempt.as_deref().unwrap_or(&route.run))?;
    let parent = path.parent().ok_or("inbox run directory unavailable")?;
    std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    crate::fs_safe::resolved_directory(parent).ok_or("inbox run directory is linked")?;
    let bytes = serde_json::to_vec(route).map_err(|e| e.to_string())?;
    match crate::state_io::write_atomic_new(&path, &bytes) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

pub fn tool_schema() -> Value {
    let preview = json!({
        "type":"object",
        "additionalProperties":false,
        "properties":{
            "kind":{"enum":["text","markdown","diff","image","video"]},
            "label":{"type":"string"},
            "text":{"type":"string"},
            "path":{"type":"string","description":"File inside the project. Images play in place. Videos open in the owner's player."},
            "action":{"type":"boolean","description":"True for text or Markdown that defines the action, such as the plan being approved. Defaults to true for diffs and false for other previews. Changes to action evidence request a fresh answer."}
        },
        "required":["kind"]
    });
    json!({"name":"inbox","description":"Put something in the owner's inbox: a question, a decision with options, a screenshot, a PR, a report. Explain what is blocked in blocker and cite the exact evidence in previews. Include any earlier decisions the answer depends on in body. Severity: urgent = security or data at risk; blocking = your work is stopped until they answer; soon = you are using a default until told otherwise; whenever = taste or nice-to-have. The answer goes to the asking run and resumes its native session after the turn ends. Call status to read a saved answer sooner.","inputSchema":{"type":"object","additionalProperties":false,"properties":{"action":{"enum":["create","update","withdraw","status","list"]},"item_id":{"type":"string"},"offset":{"type":"integer","minimum":0,"description":"Use next_offset from the previous page. For status, concatenate content fragments and parse the item JSON."},"revision":{"type":"integer","minimum":0,"description":"Pass the first status page revision on later pages."},"title":{"type":"string"},"body":{"type":"string","description":"Markdown. Include relevant history, dependencies and options."},"blocker":{"type":"string","maxLength":1000,"description":"What cannot proceed without the owner and why. For nonblocking questions, explain what the answer changes."},"kind":{"enum":["question","decision","review","pr","report","approval","notice"]},"severity":{"enum":["urgent","blocking","soon","whenever"]},"previews":{"type":"array","maxItems":8,"items":preview},"links":{"type":"array","maxItems":8,"items":{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string"},"target":{"type":"string"}},"required":["label","target"]}},"options":{"type":"array","maxItems":9,"items":{"type":"object","additionalProperties":false,"properties":{"label":{"type":"string"},"recommended":{"type":"boolean"}},"required":["label"]}}},"required":["action"]}})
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
    let attempt = std::env::var("CONCORDIA_PARENT_ATTEMPT")
        .ok()
        .filter(|v| uuid::Uuid::parse_str(v).is_ok());
    let workspace = std::env::var_os("CONCORDIA_PROJECT_DIR")
        .map(PathBuf::from)
        .ok_or("inbox requires a verified workspace")?
        .canonicalize()
        .map_err(|_| "inbox workspace is unavailable")?;
    Ok(Caller {
        conversation,
        run,
        attempt,
        workspace,
    })
}

fn summary(item: &Item) -> Value {
    json!({"item_id":item.id,"title":item.title,"severity":item.severity,
           "status":item.status,"revision":item.revision,"media_notes":item.media_notes})
}

fn status_page(item: &Item, offset: usize) -> Result<String, String> {
    let serialized = serde_json::to_string(item).map_err(|e| e.to_string())?;
    if !serialized.is_char_boundary(offset) {
        return Err("inbox status offset is outside the item or a UTF-8 boundary".into());
    }
    let mut end = (offset + 2048).min(serialized.len());
    while !serialized.is_char_boundary(end) {
        end -= 1;
    }
    let mut page = summary(item);
    page["content"] = json!(&serialized[offset..end]);
    page["next_offset"] = json!((end < serialized.len()).then_some(end));
    if offset == 0 {
        let with_answer = json!(item.answer);
        if with_answer.to_string().len() <= 4096 {
            page["answer"] = with_answer;
        }
    }
    Ok(page.to_string())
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
    let offset = || -> Result<usize, String> {
        match args.get("offset") {
            None => Ok(0),
            Some(value) => value
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .ok_or_else(|| "inbox offset must be a nonnegative integer".into()),
        }
    };
    match action {
        "create" => {
            let item = create(root, caller, args)?;
            Ok(summary(&item).to_string())
        }
        "update" => Ok(summary(&update(root, caller, id()?, args)?).to_string()),
        "withdraw" => Ok(summary(&withdraw(root, caller, id()?)?).to_string()),
        "status" => {
            let item = read_own(root, caller, id()?)?;
            if args
                .get("revision")
                .is_some_and(|revision| revision.as_u64() != Some(item.revision))
            {
                return Err("inbox item changed; restart status pagination".into());
            }
            status_page(&item, offset()?)
        }
        "list" => {
            let offset = offset()?;
            let mut entries = Vec::new();
            scan(root, |item| {
                if item.conversation == caller.conversation && item.run == caller.run {
                    let priority = if item.status == Status::Open { 0 } else { 1 };
                    entries.push((
                        (priority, item.severity, item.created, item.id.clone()),
                        summary(&item),
                    ));
                }
            });
            entries.sort_unstable_by(|a, b| a.0.cmp(&b.0));
            let mut remaining = entries.into_iter().skip(offset).peekable();
            let mut items = Vec::new();
            let mut bytes = 0;
            while let Some((_, item)) = remaining.peek() {
                bytes += item.to_string().len() + 1;
                if bytes > 16_000 {
                    break;
                }
                items.push(remaining.next().unwrap().1);
            }
            let next = remaining.peek().map(|_| offset + items.len());
            Ok(json!({"items":items,"next_offset":next}).to_string())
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

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Filter {
    pub kind: Option<Kind>,
    pub project: Option<String>,
    pub query: String,
    pub closed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Row {
    Header(String),
    Item(usize),
}

pub fn rows(items: &[Item], filter: &Filter) -> Vec<Row> {
    let query = filter.query.trim().to_lowercase();
    let mut groups: Vec<(String, Vec<usize>)> = Vec::new();
    for (index, item) in items.iter().enumerate() {
        if !filter.closed && !matches!(item.status, Status::Open | Status::Answered) {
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

pub fn projects(items: &[Item]) -> Vec<String> {
    let mut names: Vec<String> = items.iter().map(|i| i.project.clone()).collect();
    names.sort();
    names.dedup();
    names
}

pub fn badge_count(items: &[Item]) -> usize {
    items
        .iter()
        .filter(|i| i.status == Status::Open && i.severity <= Severity::Blocking)
        .count()
}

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
        "{} in chat {} ({}).",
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
        blocker: live
            .decision
            .as_ref()
            .map(|decision| decision.blocker.clone()),
        previews: live
            .decision
            .as_ref()
            .map_or_else(Vec::new, |decision| decision.previews.clone()),
        links: Vec::new(),
        options: Vec::new(),
        status: Status::Open,
        conversation: live.session_id.clone(),
        run: String::new(),
        attempt: None,
        answer: None,
        answer_history: Vec::new(),
        answer_evidence: None,
        answer_generation: 0,
        created,
        updated: created,
        revision: 0,
        review_revision: None,
        workspace: None,
        video_gifs: Vec::new(),
        media_notes: Vec::new(),
        media_job: None,
        delivery_note: None,
        answer_returned: false,
        answer_dispatched: false,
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

#[cfg(test)]
mod tests {
    use super::*;

    fn caller(workspace: &Path, conversation: &str) -> Caller {
        Caller {
            conversation: conversation.into(),
            run: uuid::Uuid::new_v4().to_string(),
            attempt: None,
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
    fn inbox_review_ids_are_canonical_and_same_second_items_keep_filing_order() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let mut ids = Vec::new();
        for _ in 0..16 {
            let id = make(root.path(), &asker, "soon");
            assert!(path(root.path(), &format!("{{{id}}}")).is_err());
            assert!(path(root.path(), &format!("urn:uuid:{id}")).is_err());
            ids.push(id);
        }
        assert_eq!(
            open_items(root.path())
                .into_iter()
                .map(|item| item.id)
                .collect::<Vec<_>>(),
            ids
        );
    }

    #[test]
    fn inbox_review_mcp_files_videos_with_a_pending_preview() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        std::fs::write(root.path().join("video.mp4"), b"\0\0\0\x0cftypisom").unwrap();
        let args = json!({
            "action":"create", "title":"Recording", "severity":"soon",
            "previews":[{"kind":"video","path":"video.mp4"}]
        });
        let result: Value =
            serde_json::from_str(&call(root.path(), &asker, &args).unwrap()).unwrap();
        let id = result["item_id"].as_str().unwrap();
        assert_eq!(result["media_notes"][0], "Preparing video preview…");
        let updated = update(root.path(), &asker, id, &args).unwrap();
        assert_eq!(updated.media_notes, ["Preparing video preview…"]);
        assert!(answer(root.path(), id, "continue", None, vec![]).is_ok());
    }

    #[test]
    fn inbox_review_index_only_reloads_after_an_atomic_change() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let id = make(root.path(), &asker, "soon");
        let index = Index::new(root.path());
        index.refresh_blocking();
        assert_eq!(index.snapshot().list(false).len(), 1);
        let file = path(root.path(), &id).unwrap();
        let bytes = std::fs::read(&file).unwrap();
        std::fs::write(&file, b"partial, unpublished write").unwrap();
        index.refresh_blocking();
        assert_eq!(
            index.snapshot().list(false).len(),
            1,
            "the unchanged directory was reparsed"
        );
        crate::state_io::write_atomic(&file, &bytes).unwrap();
        answer(root.path(), &id, "continue", None, vec![]).unwrap();
        index.refresh_blocking();
        assert_eq!(index.snapshot().list(false)[0].status, Status::Answered);
    }

    fn wait_for_video(root: &Path, id: &str) -> Item {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        loop {
            let item = read(root, id).unwrap();
            if item.media_job.is_none() {
                return item;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "video preview stayed pending"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    #[test]
    fn inbox_review_video_launch_uses_the_validated_bytes_after_replacement() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let original = root.path().join("video.mp4");
        let content = b"\0\0\0\x0cftypisomoriginal";
        std::fs::write(&original, content).unwrap();
        let item = create(
            root.path(),
            &asker,
            &json!({
                "title":"Recording", "severity":"soon",
                "previews":[{"kind":"video","path":"video.mp4"}]
            }),
        )
        .unwrap();
        let (_staging, launch_path) = media::stage_video(&item, 0).unwrap();
        std::fs::write(&original, b"replacement").unwrap();
        assert_eq!(std::fs::read(launch_path).unwrap(), content);
    }

    #[test]
    fn inbox_sibling_runs_cannot_read_or_change_each_others_items() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "shared-chat");
        let sibling = caller(root.path(), "shared-chat");
        let id = make(root.path(), &asker, "blocking");
        assert!(read_own(root.path(), &sibling, &id).is_err());
        assert!(update(root.path(), &sibling, &id, &json!({"title":"changed"})).is_err());
        assert!(withdraw(root.path(), &sibling, &id).is_err());
        assert!(list_own(root.path(), &sibling).is_empty());
    }

    #[test]
    fn inbox_urgent_history_cannot_hide_open_items_or_answers() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let history = caller(root.path(), "history");
        for _ in 0..MAX_LISTED {
            let id = make(root.path(), &history, "urgent");
            dismiss(root.path(), &id).unwrap();
        }
        for index in 0..2_000 {
            std::fs::File::create(dir(root.path()).join(format!("000-{index:04}.lock"))).unwrap();
        }
        let id = make(root.path(), &asker, "blocking");
        assert!(open_items(root.path()).iter().any(|item| item.id == id));
        assert_eq!(list_own(root.path(), &asker)[0].id, id);
        answer(root.path(), &id, "ready", None, vec![]).unwrap();
        assert_eq!(answered_for(root.path(), "asker")[0].id, id);
    }

    #[test]
    fn inbox_attachment_boundary_rejects_non_files_unsupported_images_and_large_files() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        std::fs::create_dir(root.path().join("directory.png")).unwrap();
        std::fs::write(root.path().join("plain.png"), b"plain text").unwrap();
        std::fs::File::create(root.path().join("large.txt"))
            .unwrap()
            .set_len(1024 * 1024)
            .unwrap();
        for (kind, path) in [
            ("image", "directory.png"),
            ("image", "plain.png"),
            ("text", "large.txt"),
        ] {
            assert!(
                call(
                    root.path(),
                    &asker,
                    &json!({
                        "action":"create", "title":"Review", "severity":"soon",
                        "previews":[{"kind":kind,"path":path}]
                    })
                )
                .is_err(),
                "{path}"
            );
        }
        assert!(call(
            root.path(),
            &asker,
            &json!({
                "action":"create", "title":"Review", "severity":"soon",
                "links":[{"label":"local file","target":"file:///sample.txt"}]
            })
        )
        .is_err());
    }

    #[test]
    fn inbox_video_without_a_gif_retains_the_original_card() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let video = root.path().join("unreadable.mp4");
        std::fs::write(&video, b"\0\0\0\x0cftypisom").unwrap();
        let result = call(
            root.path(),
            &asker,
            &json!({
                "action":"create", "title":"Recording", "severity":"soon",
                "previews":[{"kind":"video","path":"unreadable.mp4"}]
            }),
        )
        .unwrap();
        let result: Value = serde_json::from_str(&result).unwrap();
        assert!(!result["media_notes"].as_array().unwrap().is_empty());
        let item = wait_for_video(root.path(), result["item_id"].as_str().unwrap());
        assert!(!item.media_notes.is_empty());
        assert_eq!(
            media::video_path(&item, 0).unwrap(),
            video.canonicalize().unwrap()
        );
        assert!(media::read_video_gif(root.path(), &item, 0).is_err());
    }

    #[test]
    #[ignore = "requires FFmpeg on PATH"]
    fn inbox_filing_creates_a_gif_from_a_real_video() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let output = root.path().join("sample.mp4");
        let ffmpeg = which::which(if cfg!(windows) {
            "ffmpeg.exe"
        } else {
            "ffmpeg"
        })
        .unwrap();
        let status = crate::process_ui::command(ffmpeg)
            .args([
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=32x32:r=12",
                "-t",
                "0.25",
                "-c:v",
                "mpeg4",
                "-threads",
                "1",
            ])
            .arg(output)
            .status()
            .unwrap();
        assert!(status.success());
        let item = create(
            root.path(),
            &asker,
            &json!({
                "title":"Recording", "severity":"soon",
                "previews":[{"kind":"video","path":"sample.mp4"}]
            }),
        )
        .unwrap();
        let ready = wait_for_video(root.path(), &item.id);
        assert!(ready.media_notes.is_empty(), "{:?}", ready.media_notes);
        assert!(ready.revision > item.revision);
        let stale_page = call(
            root.path(),
            &asker,
            &json!({
                "action":"status", "item_id":item.id, "offset":1, "revision":item.revision
            }),
        );
        assert!(stale_page
            .unwrap_err()
            .contains("restart status pagination"));
        let data = media::read_video_gif(root.path(), &ready, 0).unwrap();
        assert!(matches!(
            image::guess_format(&data),
            Ok(image::ImageFormat::Gif)
        ));
        assert!(answer_reviewed(
            root.path(),
            &item.id,
            item.revision,
            "continue",
            None,
            vec![]
        )
        .is_ok());
    }

    #[test]
    fn inbox_mcp_pages_fit_the_transport_even_with_escaped_text() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let id = create(
            root.path(),
            &asker,
            &json!({
                "title":"Review", "severity":"soon", "body":"\n".repeat(25_000)
            }),
        )
        .unwrap()
        .id;
        answer(root.path(), &id, "yes", None, vec![]).unwrap();
        let status = call(
            root.path(),
            &asker,
            &json!({"action":"status","item_id":id}),
        )
        .unwrap();
        assert!(status.len() < crate::mcp::MAX_RESULT_CHARS);
        let first: Value = serde_json::from_str(&status).unwrap();
        assert_eq!(first["answer"]["text"], "yes");
        assert!(first["next_offset"].is_number());
        let mut snapshot = first["content"].as_str().unwrap().to_string();
        let mut next = first["next_offset"].as_u64();
        while let Some(offset) = next {
            let page = call(
                root.path(),
                &asker,
                &json!({
                    "action":"status", "item_id":id, "offset":offset, "revision":first["revision"]
                }),
            )
            .unwrap();
            assert!(page.len() < crate::mcp::MAX_RESULT_CHARS);
            let page: Value = serde_json::from_str(&page).unwrap();
            snapshot.push_str(page["content"].as_str().unwrap());
            next = page["next_offset"].as_u64();
        }
        assert_eq!(
            serde_json::from_str::<Item>(&snapshot).unwrap().body,
            "\n".repeat(25_000)
        );
        for _ in 0..100 {
            create(
                root.path(),
                &asker,
                &json!({"title":"a".repeat(200),"severity":"soon"}),
            )
            .unwrap();
        }
        let list = call(root.path(), &asker, &json!({"action":"list"})).unwrap();
        assert!(list.len() < crate::mcp::MAX_RESULT_CHARS);
        let page: Value = serde_json::from_str(&list).unwrap();
        let next = page["next_offset"].as_u64().unwrap();
        let later = call(root.path(), &asker, &json!({"action":"list","offset":next})).unwrap();
        let later: Value = serde_json::from_str(&later).unwrap();
        assert_ne!(page["items"][0]["item_id"], later["items"][0]["item_id"]);
    }

    #[test]
    fn inbox_persisted_option_zero_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let id = make(root.path(), &asker, "blocking");
        let item = answer(root.path(), &id, "", Some(1), vec![]).unwrap();
        let mut raw = serde_json::to_value(item).unwrap();
        raw["answer"]["option"] = json!(0);
        std::fs::write(path(root.path(), &id).unwrap(), raw.to_string()).unwrap();
        assert!(read(root.path(), &id).is_err());
        assert!(answered_for(root.path(), "asker").is_empty());
    }

    #[test]
    fn inbox_an_update_invalidates_an_open_reply_draft() {
        let root = tempfile::tempdir().unwrap();
        let asker = caller(root.path(), "asker");
        let id = make(root.path(), &asker, "blocking");
        let reviewed = read(root.path(), &id).unwrap();
        update(
            root.path(),
            &asker,
            &id,
            &json!({"options":[{"label":"replaced"}]}),
        )
        .unwrap();
        assert!(answer_reviewed(root.path(), &id, reviewed.revision, "", Some(1), vec![]).is_err());
        assert_eq!(read(root.path(), &id).unwrap().status, Status::Open);
    }

    #[cfg(unix)]
    #[test]
    fn inbox_a_filed_preview_cannot_follow_a_replaced_parent() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let workspace = root.path().join("project");
        let asker = caller(&workspace, "asker");
        std::fs::create_dir_all(workspace.join("previews")).unwrap();
        std::fs::write(workspace.join("previews/detail.txt"), "original").unwrap();
        let item = create(
            root.path(),
            &asker,
            &json!({
                "title":"Review", "severity":"soon",
                "previews":[{"kind":"text","path":"previews/detail.txt"}]
            }),
        )
        .unwrap();
        std::fs::rename(workspace.join("previews"), workspace.join("archive")).unwrap();
        std::fs::write(outside.path().join("detail.txt"), "outside").unwrap();
        std::os::unix::fs::symlink(outside.path(), workspace.join("previews")).unwrap();
        assert!(media::read_preview(&read(root.path(), &item.id).unwrap(), 0).is_err());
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
        assert!(text.contains("> line two\n\nChosen option"));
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
        image::RgbaImage::new(1, 1)
            .save(ws.path().join("shot.png"))
            .unwrap();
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
        assert_eq!(rows(&items, &Filter::default()).len(), 5);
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
