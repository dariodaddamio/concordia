use super::{App, Area, Hits, MsgRole, PickerKind, FOOTER_HINT};
use crate::sessions::{format_relative_time, SessionSummary};
use crossterm::event::{KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEvent, MouseEventKind};
use ratatui::layout::{Constraint, Direction, Layout, Rect};
use ratatui::style::{Color, Modifier, Style};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Paragraph};
use ratatui::Frame;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Instant;
use unicode_width::UnicodeWidthStr;

pub(super) mod library;
use library::{Library, View};

const RECENT_CHATS: usize = 40;
const WORK_PROJECTS: usize = 6;
const TWO_PANES_MIN: u16 = 70;
const LIBRARY_BAR_ROWS: u16 = 2;
const SEARCH_BAR_ROWS: u16 = 7;
type ProviderHealth = [(&'static str, &'static str, bool); crate::connect::ACCOUNT_CLIS.len()];

#[derive(Debug, Clone)]
pub struct ChatGroup {
    pub folder: String,
    root: Option<PathBuf>,
    pub sessions: Vec<SessionSummary>,
    pub expanded: bool,
    pub quick_questions: bool,
    pub quick_sessions: Vec<SessionSummary>,
}

#[derive(Debug, Clone)]
pub(crate) struct LandingMeter {
    pub(crate) provider: crate::store::ProviderKind,
    pub(crate) account: String,
    pub(crate) snapshot: crate::usage::UsageSnapshot,
}

pub fn group_sessions(sessions: Vec<SessionSummary>, cwd: &Path) -> Vec<ChatGroup> {
    group_library_sessions(sessions, cwd, &Library::default())
}

fn group_library_sessions(
    sessions: Vec<SessionSummary>,
    cwd: &Path,
    library: &Library,
) -> Vec<ChatGroup> {
    let current = crate::workspace_paths::display_path(&project_root(cwd));
    let probe = crate::cursor_usage::probe_dir();
    let mut groups: BTreeMap<PathBuf, Vec<SessionSummary>> = BTreeMap::new();
    for session in sessions {
        let origin = match session.cwd.as_deref().map(Path::new) {
            Some(path) if path == probe => continue,
            Some(path) => crate::workspace_paths::display_path(&project_root(path)),
            None => PathBuf::from("other"),
        };
        let folder = library
            .entry(&session)
            .and_then(|entry| entry.group.clone())
            .unwrap_or(origin);
        groups.entry(folder).or_default().push(session);
    }
    let name = |path: &Path| {
        path.file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "other".into())
    };
    let mut names = BTreeMap::<String, usize>::new();
    for root in groups.keys() {
        *names.entry(name(root)).or_default() += 1;
    }
    let mut groups: Vec<_> = groups
        .into_iter()
        .map(|(root, mut sessions)| {
            sessions.sort_by_key(|s| {
                std::cmp::Reverse((
                    library.entry(s).is_some_and(|entry| entry.pinned),
                    s.modified_ms,
                ))
            });
            let expanded = current == root;
            let folder = name(&root);
            let folder = if names[&folder] > 1 {
                let parent = root
                    .parent()
                    .and_then(Path::file_name)
                    .map(|p| p.to_string_lossy());
                format!("{}/{}", parent.as_deref().unwrap_or("?"), folder)
            } else {
                folder
            };
            ChatGroup {
                folder,
                root: (root != Path::new("other")).then_some(root),
                sessions,
                expanded,
                quick_questions: false,
                quick_sessions: Vec::new(),
            }
        })
        .collect();
    groups.sort_by(|a, b| {
        b.expanded.cmp(&a.expanded).then_with(|| {
            let newest = |g: &ChatGroup| {
                g.sessions
                    .first()
                    .or(g.quick_sessions.first())
                    .map(|s| s.modified_ms)
                    .unwrap_or(0)
            };
            newest(b).cmp(&newest(a))
        })
    });
    groups
}

fn hidden_workspace(path: &Path, temp_root: Option<&Path>) -> bool {
    let norm = |p: &Path| {
        crate::workspace_paths::display_path(p)
            .to_string_lossy()
            .replace('/', "\\")
            .to_ascii_lowercase()
    };
    let text = norm(path);
    if let Some(temp_root) = temp_root {
        let temp = norm(temp_root);
        if text == temp || text.starts_with(&(temp.clone() + "\\")) {
            return true;
        }
    }
    text.split('\\')
        .filter(|part| !part.is_empty())
        .any(|part| {
            part == "target"
                || part.starts_with("concordia-test")
                || part.starts_with("concordia-qual")
                || part == "live-qualification-20261104"
        })
}

fn hidden_chat(library: &Library, session: &SessionSummary, temp_root: Option<&Path>) -> bool {
    library.entry(session).is_none()
        && session
            .cwd
            .as_deref()
            .is_some_and(|cwd| hidden_workspace(Path::new(cwd), temp_root))
}

fn default_hidden_temp_root() -> Option<PathBuf> {
    (!cfg!(test)).then(std::env::temp_dir)
}

pub(super) fn workspace_unavailable(session: &SessionSummary) -> bool {
    session.cwd.as_deref().is_some_and(|cwd| {
        let path = Path::new(cwd);
        !path.is_absolute() || !path.is_dir()
    }) || (session.provider == crate::store::ProviderKind::Claude && session.cwd.is_none())
}

fn display_library_groups(
    sessions: Vec<SessionSummary>,
    cwd: &Path,
    now_ms: u128,
    library: &Library,
) -> Vec<ChatGroup> {
    let mut groups = group_library_sessions(sessions, cwd, library);
    let mut result = Vec::new();
    for mut group in groups.drain(..) {
        let (quick, recent): (Vec<_>, Vec<_>) = group.sessions.into_iter().partition(|session| {
            library.view == View::Active
                && library.entry(session).is_none()
                && session.user_messages <= 2
                && now_ms.saturating_sub(session.modified_ms) >= 86_400_000
        });
        group.expanded |= library.view != View::Active;
        group.sessions = recent;
        group.quick_sessions = quick;
        if !group.sessions.is_empty() || !group.quick_sessions.is_empty() {
            result.push(group);
        }
    }
    result
}

fn project_root(folder: &Path) -> PathBuf {
    let pointer = folder.join(".git");
    let main = std::fs::symlink_metadata(&pointer)
        .ok()
        .filter(|metadata| metadata.is_file())
        .and_then(|_| std::fs::File::open(&pointer).ok())
        .and_then(|file| {
            use std::io::Read;
            let mut text = String::new();
            file.take(4097).read_to_string(&mut text).ok()?;
            if text.len() > 4096 {
                return None;
            }
            let gitdir = PathBuf::from(text.trim().strip_prefix("gitdir:")?.trim());
            let gitdir = if gitdir.is_absolute() {
                gitdir
            } else {
                folder.join(gitdir)
            };
            let dot_git = gitdir.parent()?.parent()?;
            (dot_git.file_name()? == ".git").then(|| dot_git.parent().map(Path::to_path_buf))?
        });
    let root = main.as_deref().unwrap_or(folder);
    std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectWork {
    pub folder: String,
    pub items: Option<Vec<WorkItem>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkItem {
    pub text: String,
    pub queued: bool,
}

pub fn parse_open_work(stdout: &str) -> Option<Vec<WorkItem>> {
    let value: serde_json::Value = serde_json::from_str(stdout.trim()).ok()?;
    let text = |v: &serde_json::Value, key: &str| {
        v.get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_string)
    };
    let mut items = Vec::new();
    for plan in value.get("plans")?.as_array()? {
        if let Some(slice) = text(plan, "slice") {
            items.push(WorkItem {
                text: slice,
                queued: false,
            });
        }
    }
    for row in value.get("rows")?.as_array()? {
        if let Some(item) = text(row, "item") {
            let queued = text(row, "status").is_some_and(|s| s.starts_with("queued"));
            items.push(WorkItem { text: item, queued });
        }
    }
    Some(items)
}

fn harness_program(state_root: &Path) -> Option<String> {
    crate::harness::connections::load(state_root)
        .ok()?
        .into_iter()
        .find_map(|c| {
            let program = c.manifest_path.strip_prefix("command:")?.to_string();
            crate::harness::adapter::is_harness_program(&program).then_some(program)
        })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pane {
    Chats,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Mode {
    Browse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ChatRow {
    Group(usize),
    Chat(usize, usize),
    Quick(usize),
    QuickChat(usize, usize),
    Found(usize),
}

pub struct Landing {
    welcome: bool,
    chats_ready: bool,
    accounts_ready: bool,
    agy_status_revision: u64,
    accounts: Vec<crate::accounts::AccountDef>,
    load_run: Option<u64>,
    load_failures: u8,
    load_data_received: bool,
    provider_health_received: bool,
    load_started: Instant,
    load_retry_at: Option<Instant>,
    provider_health: ProviderHealth,
    provider_health_ready: bool,
    from_chat: bool,
    chats: HomeChats,
    library: Library,
    hidden_total: usize,
    show_all: bool,
    pub(crate) hidden_temp_root: Option<PathBuf>,
    groups: Vec<ChatGroup>,
    pane: Pane,
    mode: Mode,
    chat_sel: usize,
    chat_top: usize,
    pub(crate) work: Vec<ProjectWork>,
    work_rx: Option<mpsc::Receiver<ProjectWork>>,
    work_area: Area,
    last_click: Option<(usize, Instant)>,
    tokens_24h: u64,
    tokens_all_time: u64,
    tokens_checked: Instant,
    tokens_generation: Option<u64>,
    tokens_ready: bool,
    tokens_partial: bool,
    tokens_error: Option<String>,
    pub(crate) meters: Vec<LandingMeter>,
    sessions_generation: Option<u64>,
}

struct HomeLoadRun {
    run: u64,
    chat_result: Option<HomeChatData>,
    chat_failed: bool,
    provider_health: Option<ProviderHealth>,
    finished: bool,
}

#[derive(Clone)]
struct HomeChatData {
    chats: HomeChats,
    generation: u64,
    program: Option<String>,
    store_warning: Option<String>,
}

static HOME_LOAD_RUN: std::sync::LazyLock<std::sync::Mutex<HashMap<PathBuf, HomeLoadRun>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));
static HOME_LOAD_RUN_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
#[cfg(test)]
static HOME_LOAD_SPAWN_FAILURES: std::sync::LazyLock<std::sync::Mutex<HashMap<PathBuf, usize>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(HashMap::new()));
#[cfg(test)]
static HOME_LOAD_SCAN_PANICS: std::sync::LazyLock<
    std::sync::Mutex<Option<(PathBuf, std::sync::atomic::AtomicUsize)>>,
> = std::sync::LazyLock::new(|| std::sync::Mutex::new(None));

impl Landing {
    fn rows(&self) -> Vec<ChatRow> {
        if self.library.view == View::Search {
            return (0..self.library.results.len())
                .map(ChatRow::Found)
                .collect();
        }
        let mut rows = Vec::new();
        for (g, group) in self.groups.iter().enumerate() {
            rows.push(ChatRow::Group(g));
            if group.expanded {
                rows.extend((0..group.sessions.len()).map(|s| ChatRow::Chat(g, s)));
                if !group.quick_sessions.is_empty() {
                    rows.push(ChatRow::Quick(g));
                    if group.quick_questions {
                        rows.extend(
                            (0..group.quick_sessions.len()).map(|s| ChatRow::QuickChat(g, s)),
                        );
                    }
                }
            }
        }
        rows
    }

    fn selected_chat(&self) -> Option<&SessionSummary> {
        match *self.rows().get(self.chat_sel)? {
            ChatRow::Chat(g, s) => self.groups.get(g)?.sessions.get(s),
            ChatRow::QuickChat(g, s) => self.groups.get(g)?.quick_sessions.get(s),
            ChatRow::Found(s) => self.library.results.get(s).map(|(chat, _)| chat),
            _ => None,
        }
    }

    fn regroup(&mut self, cwd: &Path) {
        let now = library::now_ms();
        let inventory = self.chat_inventory();
        self.library.expires = self
            .library
            .entries
            .iter()
            .map(|entry| entry.snoozed_until_ms)
            .filter(|until| *until > now)
            .min();
        let mut hidden = 0;
        let sessions = inventory
            .into_iter()
            .filter(|chat| {
                if self.library.view_of(chat, now) != self.library.view {
                    return false;
                }
                let hide = self.library.view == View::Active
                    && hidden_chat(&self.library, chat, self.hidden_temp_root.as_deref());
                hidden += usize::from(hide);
                !hide || self.show_all
            })
            .collect();
        self.hidden_total = hidden;
        self.groups = display_library_groups(sessions, cwd, now, &self.library);
        self.chat_top = 0;
        self.chat_sel = self.chat_sel.min(self.rows().len().saturating_sub(1));
        self.last_click = None;
    }

    fn chat_inventory(&self) -> Vec<SessionSummary> {
        let mut chats = self.library.inventory(&self.chats.sessions);
        chats.retain(|chat| !self.chats.broken_handoffs.contains(&chat_key(chat)));
        chats
    }

    fn hint(&self, welcome: bool, has_draft: bool) -> String {
        if self.library.menu.is_some() {
            return "↑↓ Select · Enter Apply · Esc Back".into();
        }
        if self.library.view == View::Search {
            if self.library.busy() {
                return "Esc Cancel search".into();
            }
            if self.library.searched() && self.library.results.is_empty() {
                return "Esc Back".into();
            }
            return if self.library.searched() && !self.library.results.is_empty() {
                "↑↓ Select · Enter Open · F7 Actions · Esc Back"
            } else {
                "Enter Search · Esc Back"
            }
            .into();
        }
        if welcome {
            return if has_draft { "" } else { "Enter add account" }.into();
        }
        if has_draft {
            return FOOTER_HINT.into();
        }
        let mut hints = Vec::new();
        match self.rows().get(self.chat_sel) {
            Some(ChatRow::Group(group)) if self.groups[*group].expanded => {
                hints.push("Enter collapse folder".into());
            }
            Some(ChatRow::Group(_)) => hints.push("Enter expand folder".into()),
            Some(ChatRow::Quick(group)) if self.groups[*group].quick_questions => {
                hints.push("Enter hide quick chats".into());
            }
            Some(ChatRow::Quick(_)) => hints.push("Enter show quick chats".into()),
            Some(ChatRow::Chat(..) | ChatRow::QuickChat(..) | ChatRow::Found(..)) => {
                hints.push("Enter open chat · F7 actions".into())
            }
            None => {}
        }
        hints.push("Esc chat".into());
        if self.library.view != View::Search {
            hints.push("Ctrl+L views".into());
        }
        if self.hidden_total > 0 {
            hints.push(if self.show_all {
                "h hide".into()
            } else {
                format!("h show {} hidden", self.hidden_total)
            });
        }
        hints.join(" · ")
    }
}

pub(super) fn open(app: &mut App) {
    let accounts = crate::accounts::accounts_with_auth(&app.state_root);
    let cached = cached_recent_chats(&app.state_root);
    let chats_ready = cached.is_some();
    let (chats, generation) = cached.unwrap_or_default();
    let empty = chats.sessions.is_empty();
    if chats_ready
        && empty
        && !accounts.is_empty()
        && crate::store::store_read_error(&app.state_root).is_none()
    {
        start_home_refresh(&app.state_root);
        return;
    }
    open_with_mode(app, chats, None, false);
    if let Some(landing) = app.landing.as_mut() {
        landing.accounts = accounts;
        landing.accounts_ready = true;
        landing.chats_ready = chats_ready;
        landing.welcome = empty && landing.accounts.is_empty();
        landing.sessions_generation = chats_ready.then_some(generation);
    }
    refresh_meters(app);
    start_home_load(app);
}

#[cfg(test)]
pub(super) fn open_with(app: &mut App, chats: impl Into<HomeChats>, program: Option<String>) {
    let chats = chats.into();
    if chats.sessions.is_empty() {
        let store = crate::store::load_store(&app.state_root);
        if !store.accounts.is_empty() {
            app.landing = None;
            return;
        }
    }
    open_with_mode(app, chats, program, false);
    if let Some(landing) = app.landing.as_mut() {
        landing.chats_ready = true;
        landing.accounts = crate::accounts::accounts_with_auth(&app.state_root);
        landing.accounts_ready = true;
        landing.provider_health = crate::connect::account_cli_status();
        landing.provider_health_ready = true;
        landing.welcome = landing.chats.sessions.is_empty() && landing.accounts.is_empty();
    }
}

#[cfg(test)]
pub(crate) fn open_loading_for_test(app: &mut App) {
    open_with_mode(app, HomeChats::default(), None, false);
}

#[cfg(test)]
pub(crate) fn apply_home_data_for_test(app: &mut App, sessions: Vec<SessionSummary>) {
    apply_home_chat(
        app,
        HomeChatData {
            chats: sessions.into(),
            generation: 1,
            program: None,
            store_warning: None,
        },
    );
    apply_provider_health(
        app,
        crate::connect::ACCOUNT_CLIS.map(|(id, label, _)| (id, label, false)),
    );
}

#[cfg(test)]
pub(crate) fn apply_home_chat_for_test(app: &mut App, sessions: Vec<SessionSummary>) {
    apply_home_chat(
        app,
        HomeChatData {
            chats: sessions.into(),
            generation: 1,
            program: None,
            store_warning: None,
        },
    );
}

#[cfg(test)]
pub(crate) fn set_accounts_for_test(app: &mut App, accounts: Vec<crate::accounts::AccountDef>) {
    if let Some(landing) = app.landing.as_mut() {
        landing.accounts = accounts;
        landing.accounts_ready = true;
    }
    refresh_meters(app);
}

#[cfg(test)]
pub(crate) fn set_hidden_temp_root(app: &mut App, root: PathBuf) {
    if let Some(landing) = app.landing.as_mut() {
        landing.hidden_temp_root = Some(root);
        landing.regroup(&app.cwd);
    }
}

#[cfg(test)]
pub(crate) fn seed_home_cache_for_test(state_root: &Path, sessions: &[SessionSummary]) {
    write_home_cache(state_root, &sessions.to_vec().into());
}

#[cfg(test)]
pub(crate) fn home_cache_sessions_for_test(state_root: &Path) -> usize {
    read_home_cache(state_root).map_or(0, |chats| chats.sessions.len())
}

#[cfg(test)]
pub(crate) fn fail_home_load_attempts_for_test(app: &App, attempts: usize) {
    HOME_LOAD_SPAWN_FAILURES
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(app.state_root.clone(), attempts);
}

#[cfg(test)]
pub(crate) fn panic_home_load_scans_for_test(app: &App, attempts: usize) {
    *HOME_LOAD_SCAN_PANICS
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some((
        app.state_root.clone(),
        std::sync::atomic::AtomicUsize::new(attempts),
    ));
}

#[cfg(test)]
pub(crate) fn start_home_load_for_test(app: &mut App) {
    start_home_load(app);
}

#[cfg(test)]
pub(crate) fn retry_home_load_now_for_test(app: &mut App) {
    if let Some(landing) = app.landing.as_mut() {
        landing.load_retry_at = Some(Instant::now());
    }
}

#[cfg(test)]
pub(crate) fn home_retry_count_for_test(app: &App) -> u8 {
    app.landing
        .as_ref()
        .map(|landing| landing.load_failures)
        .unwrap_or(0)
}

#[cfg(test)]
pub(crate) fn provider_health_ready_for_test(app: &App) -> bool {
    app.landing
        .as_ref()
        .is_some_and(|landing| landing.provider_health_ready)
}

pub(super) fn open_home(app: &mut App) {
    app.tab_request = Some(super::tabs::TabAction::Home);
}

pub(super) fn back_to_chat(app: &mut App) {
    if !welcome_visible(app) {
        app.tab_request = Some(super::tabs::TabAction::BackToChat);
    }
}

pub(super) fn can_host_home(app: &App) -> bool {
    !app.busy
        && app.native_session_id.is_none()
        && !app
            .messages
            .iter()
            .any(|message| matches!(message.role, MsgRole::User | MsgRole::Assistant))
}

type ChatKey = (crate::store::ProviderKind, String, String);

fn chat_key(chat: &SessionSummary) -> ChatKey {
    (chat.provider, chat.account.clone(), chat.session_id.clone())
}

#[derive(Clone, Default, serde::Serialize, serde::Deserialize)]
pub(super) struct HomeChats {
    sessions: Vec<SessionSummary>,
    broken_handoffs: HashSet<ChatKey>,
}

#[cfg(test)]
impl From<Vec<SessionSummary>> for HomeChats {
    fn from(sessions: Vec<SessionSummary>) -> Self {
        Self {
            sessions,
            ..Self::default()
        }
    }
}

struct RecentChats {
    state_root: PathBuf,
    chats: HomeChats,
    generation: u64,
    epoch: u64,
}

static RECENT_CHAT_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn next_recent_chat_generation() -> u64 {
    RECENT_CHAT_GENERATION.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
}

static RECENT_CHAT_CACHE: std::sync::Mutex<Option<RecentChats>> = std::sync::Mutex::new(None);

fn recent_chat_cache() -> std::sync::MutexGuard<'static, Option<RecentChats>> {
    RECENT_CHAT_CACHE
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}

fn ensure_recent_chat_cache(
    state_root: &Path,
) -> std::sync::MutexGuard<'static, Option<RecentChats>> {
    let mut cache = recent_chat_cache();
    let replace = cache
        .as_ref()
        .is_none_or(|entry| entry.state_root != state_root);
    if replace {
        let epoch = next_recent_chat_generation();
        *cache = Some(RecentChats {
            state_root: state_root.to_path_buf(),
            chats: HomeChats::default(),
            generation: epoch,
            epoch,
        });
    }
    cache
}

fn begin_recent_chat_scan(state_root: &Path) -> u64 {
    drop(ensure_recent_chat_cache(state_root));
    next_recent_chat_generation()
}

fn publish_recent_chats(state_root: &Path, generation: u64, chats: HomeChats) -> bool {
    let mut cache = recent_chat_cache();
    let Some(entry) = cache
        .as_mut()
        .filter(|entry| entry.state_root == state_root)
    else {
        return false;
    };
    if generation <= entry.generation {
        return false;
    }
    entry.chats = chats;
    entry.generation = generation;
    true
}

fn scan_recent_chats_for_run(state_root: &Path, run: u64) -> Option<(HomeChats, u64)> {
    #[cfg(test)]
    if home_load_scan_should_panic(state_root) {
        panic!("injected home scan panic");
    }
    let generation = begin_recent_chat_scan(state_root);
    let chats = scan_home_sessions(state_root);
    let run_guard = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
    let current = run_guard
        .get(state_root)
        .is_some_and(|state| state.run == run);
    if !current || !publish_recent_chats(state_root, generation, chats.clone()) {
        return None;
    }
    write_home_cache(state_root, &chats);
    Some((chats, generation))
}

fn chat_scan_rejection_is_failure(state_root: &Path, run: u64) -> bool {
    let shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
    shared.get(state_root).is_some_and(|state| state.run == run)
}

#[cfg(test)]
fn home_load_scan_should_panic(state_root: &Path) -> bool {
    let shared = HOME_LOAD_SCAN_PANICS
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let Some((target, remaining)) = shared.as_ref() else {
        return false;
    };
    if target != state_root {
        return false;
    }
    let mut remaining = remaining.load(std::sync::atomic::Ordering::SeqCst);
    while remaining > 0 {
        match shared.as_ref().unwrap().1.compare_exchange(
            remaining,
            remaining - 1,
            std::sync::atomic::Ordering::SeqCst,
            std::sync::atomic::Ordering::SeqCst,
        ) {
            Ok(_) => return true,
            Err(current) => remaining = current,
        }
    }
    false
}

pub(super) fn scan_home_sessions(state_root: &Path) -> HomeChats {
    let tasks = crate::store::list_tasks(state_root);
    let diagnostics = crate::sessions::diagnose_tasks(state_root, &tasks);
    let broken_handoffs = diagnostics
        .iter()
        .filter(|chat| chat.handoff_map_id.is_some() && chat.handoff_map.is_none())
        .map(|chat| {
            (
                chat.provider,
                chat.account.clone(),
                chat.native_session_id.clone(),
            )
        })
        .collect::<HashSet<_>>();
    let (mut sessions, _) = scan_recent_chats(state_root, &tasks, &diagnostics);
    sessions.retain(|chat| !broken_handoffs.contains(&chat_key(chat)));
    HomeChats {
        sessions,
        broken_handoffs,
    }
}

pub(super) fn scan_recent_chats(
    state_root: &Path,
    tasks: &[crate::store::TaskRecord],
    diagnostics: &[crate::sessions::ChatDiagnostic],
) -> (Vec<SessionSummary>, bool) {
    let scan = crate::sessions::scan_recent_sessions(state_root, RECENT_CHATS);
    let mut sessions: Vec<_> = scan.records.into_iter().map(|(session, _)| session).collect();
    let entries = crate::chat_library::entries(state_root);
    let mut ids: HashSet<_> = sessions
        .iter()
        .chain(entries.iter().map(|entry| &entry.summary))
        .map(|chat| (chat.provider, chat.account.clone(), chat.session_id.clone()))
        .collect();
    for (task, diagnostic) in tasks.iter().zip(diagnostics) {
        if diagnostic.cause().is_none() {
            continue;
        }
        let Some(session) = task.sessions.last() else {
            continue;
        };
        if ids.insert((
            session.provider,
            session.account.clone(),
            session.native_session_id.clone(),
        )) {
            let (seconds, millis) = task
                .updated_at
                .trim_end_matches('Z')
                .split_once('.')
                .unwrap_or((&task.updated_at, "0"));
            sessions.push(SessionSummary {
                provider: session.provider,
                account: session.account.clone(),
                session_id: session.native_session_id.clone(),
                cwd: Some(session.workspace.clone()).filter(|cwd| !cwd.is_empty()),
                preview: Some(task.title.clone()),
                modified_ms: seconds.parse::<u64>().unwrap_or_default() as u128 * 1000
                    + millis.parse::<u64>().unwrap_or_default() as u128,
                user_messages: 0,
            });
        }
    }
    (sessions, scan.truncated)
}

pub(super) fn resume_visibility(app: &App) -> (bool, Option<PathBuf>) {
    app.landing.as_ref().map_or_else(
        || (false, default_hidden_temp_root()),
        |landing| (landing.show_all, landing.hidden_temp_root.clone()),
    )
}

pub(super) fn resume_groups(
    state_root: &Path,
    cwd: &Path,
    recent: &[SessionSummary],
    show_all: bool,
    hidden_temp_root: Option<&Path>,
) -> (Vec<ChatGroup>, Vec<SessionSummary>) {
    let mut library = Library::default();
    library.refresh_entries(state_root);
    let now = library::now_ms();
    let (active, mut archived): (Vec<_>, Vec<_>) = library
        .inventory(recent)
        .into_iter()
        .partition(|chat| library.view_of(chat, now) == View::Active);
    let active = active
        .into_iter()
        .filter(|chat| show_all || !hidden_chat(&library, chat, hidden_temp_root))
        .collect();
    archived.sort_by_key(|chat| std::cmp::Reverse(chat.modified_ms));
    (group_library_sessions(active, cwd, &library), archived)
}

fn cached_recent_chats(state_root: &Path) -> Option<(HomeChats, u64)> {
    if let Some(cached) = recent_chat_cache()
        .as_ref()
        .filter(|cache| cache.state_root == state_root && cache.generation > cache.epoch)
    {
        return Some((cached.chats.clone(), cached.generation));
    }
    let chats = read_home_cache(state_root)?;
    let mut cache = ensure_recent_chat_cache(state_root);
    let generation = cache.as_ref().unwrap().epoch + 1;
    cache.as_mut().unwrap().chats = chats.clone();
    cache.as_mut().unwrap().generation = generation;
    Some((chats, generation))
}

fn home_cache_path(state_root: &Path) -> PathBuf {
    state_root.join("cache").join("home-chats.json")
}

fn read_home_cache(state_root: &Path) -> Option<HomeChats> {
    let path = home_cache_path(state_root);
    let metadata = std::fs::metadata(&path).ok()?;
    (metadata.len() <= 1024 * 1024).then_some(())?;
    let bytes = std::fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_home_cache(state_root: &Path, chats: &HomeChats) {
    let dir = state_root.join("cache");
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let path = home_cache_path(state_root);
    let temp = path.with_extension("json.tmp");
    let Ok(bytes) = serde_json::to_vec(chats) else {
        return;
    };
    if std::fs::write(&temp, bytes).is_ok() {
        let _ = std::fs::rename(temp, path);
    }
}

pub(super) fn open_home_tab(app: &mut App) {
    let accounts = crate::accounts::accounts_with_auth(&app.state_root);
    let cached = cached_recent_chats(&app.state_root);
    let chats_ready = cached.is_some();
    let (chats, generation) = cached.unwrap_or_default();
    let empty = chats.sessions.is_empty();
    open_with_mode(app, chats, None, true);
    if let Some(landing) = app.landing.as_mut() {
        landing.accounts = accounts;
        landing.accounts_ready = true;
        landing.chats_ready = chats_ready;
        landing.welcome = empty && landing.accounts.is_empty();
        landing.sessions_generation = chats_ready.then_some(generation);
    }
    refresh_meters(app);
    start_home_load(app);
}

fn start_home_load(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    let root = app.state_root.clone();
    let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(run) = shared.get(&root) {
        if !run.finished {
            landing.load_run = Some(run.run);
            return;
        }
    }
    let run = HOME_LOAD_RUN_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    shared.insert(
        root.clone(),
        HomeLoadRun {
            run,
            chat_result: None,
            chat_failed: false,
            provider_health: None,
            finished: false,
        },
    );
    landing.load_run = Some(run);
    landing.load_started = Instant::now();
    let worker_root = root.clone();
    let spawned = if home_load_spawn_should_fail(&root) {
        Err(std::io::Error::other("injected home load spawn failure"))
    } else {
        std::thread::Builder::new()
            .name("concordia-home-load".into())
            .spawn(move || run_home_load(worker_root, run))
    };
    match spawned {
        Ok(handle) => {
            drop(handle);
            landing.load_retry_at = None;
        }
        Err(_) => {
            shared.remove(&root);
            landing.load_run = None;
            landing.load_failures = landing.load_failures.saturating_add(1);
            landing.load_retry_at = (landing.load_failures < 5)
                .then(|| Instant::now() + std::time::Duration::from_secs(1));
        }
    }
}

fn start_home_refresh(state_root: &Path) {
    let root = state_root.to_path_buf();
    let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
    if shared.get(&root).is_some_and(|run| !run.finished) {
        return;
    }
    let run = HOME_LOAD_RUN_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    shared.insert(
        root.clone(),
        HomeLoadRun {
            run,
            chat_result: None,
            chat_failed: false,
            provider_health: None,
            finished: false,
        },
    );
    let spawned = std::thread::Builder::new()
        .name("concordia-home-refresh".into())
        .spawn(move || run_home_load(root, run));
    if spawned.is_err() {
        shared.remove(&state_root.to_path_buf());
    }
}

fn run_home_load(root: PathBuf, run: u64) {
    let chat_scan = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let (chats, generation) = scan_recent_chats_for_run(&root, run)?;
        let store_warning = crate::store::store_read_error(&root).map(|error| {
            format!("Account and chat index unavailable: {error}. Original state kept; run concordia doctor.")
        });
        let program = harness_program(&root);
        Some(HomeChatData {
            chats,
            generation,
            program,
            store_warning,
        })
    }));
    let chat_failed = chat_scan.is_err()
        || (chat_scan.as_ref().is_ok_and(|result| result.is_none())
            && chat_scan_rejection_is_failure(&root, run));
    {
        let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(run_state) = shared.get_mut(&root).filter(|state| state.run == run) {
            run_state.chat_failed = chat_failed;
            run_state.chat_result = chat_scan.ok().flatten();
        } else {
            return;
        }
    }
    let provider_health = crate::connect::account_cli_status();
    let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(run_state) = shared.get_mut(&root).filter(|state| state.run == run) {
        run_state.provider_health = Some(provider_health);
        run_state.finished = true;
    }
}

fn home_load_spawn_should_fail(root: &Path) -> bool {
    #[cfg(test)]
    {
        let mut failures = HOME_LOAD_SPAWN_FAILURES
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(remaining) = failures.get_mut(root).filter(|remaining| **remaining > 0) {
            *remaining -= 1;
            return true;
        }
    }
    #[cfg(not(test))]
    let _ = root;
    false
}

fn poll_recent_chats(app: &mut App) -> bool {
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    let Some(shown) = landing.sessions_generation else {
        return false;
    };
    let Some((chats, generation)) =
        cached_recent_chats(&app.state_root).filter(|(_, generation)| *generation > shown)
    else {
        return false;
    };
    apply_session_list(app, chats, generation);
    true
}

#[derive(Clone)]
enum SelectedRow {
    Session(ChatKey),
    Group(String),
    Quick(String),
}

fn apply_session_list(app: &mut App, chats: HomeChats, generation: u64) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    let key = chat_key;
    let old_sel = landing.chat_sel;
    let selected = match landing.rows().get(old_sel).copied() {
        Some(ChatRow::Chat(g, s)) => landing.groups[g]
            .sessions
            .get(s)
            .map(|session| SelectedRow::Session(key(session))),
        Some(ChatRow::QuickChat(g, s)) => landing.groups[g]
            .quick_sessions
            .get(s)
            .map(|session| SelectedRow::Session(key(session))),
        Some(ChatRow::Found(s)) => landing
            .library
            .results
            .get(s)
            .map(|(chat, _)| SelectedRow::Session(key(chat))),
        Some(ChatRow::Group(g)) => landing
            .groups
            .get(g)
            .map(|group| SelectedRow::Group(group.folder.clone())),
        Some(ChatRow::Quick(g)) => landing
            .groups
            .get(g)
            .map(|group| SelectedRow::Quick(group.folder.clone())),
        None => None,
    };
    let state: BTreeMap<String, (bool, bool)> = landing
        .groups
        .iter()
        .map(|group| {
            (
                group.folder.clone(),
                (group.expanded, group.quick_questions),
            )
        })
        .collect();
    let old_top = landing.chat_top;
    landing.chats = chats;
    landing.regroup(&app.cwd);
    for group in &mut landing.groups {
        if let Some((expanded, quick)) = state.get(&group.folder) {
            group.expanded = *expanded;
            group.quick_questions = *quick;
        }
    }
    landing.sessions_generation = Some(generation);
    let rows = landing.rows();
    landing.chat_sel = selected
        .and_then(|selected| {
            rows.iter().position(|row| match (&selected, *row) {
                (SelectedRow::Session(wanted), ChatRow::Chat(g, s)) => {
                    key(&landing.groups[g].sessions[s]) == *wanted
                }
                (SelectedRow::Session(wanted), ChatRow::QuickChat(g, s)) => {
                    key(&landing.groups[g].quick_sessions[s]) == *wanted
                }
                (SelectedRow::Session(wanted), ChatRow::Found(s)) => {
                    key(&landing.library.results[s].0) == *wanted
                }
                (SelectedRow::Group(wanted), ChatRow::Group(g)) => {
                    landing.groups[g].folder == *wanted
                }
                (SelectedRow::Quick(wanted), ChatRow::Quick(g)) => {
                    landing.groups[g].folder == *wanted
                }
                _ => false,
            })
        })
        .unwrap_or_else(|| old_sel.min(rows.len().saturating_sub(1)));
    landing.chat_top = old_top.min(rows.len().saturating_sub(1));
}

#[cfg(test)]
pub(crate) fn apply_session_list_for_test(
    app: &mut App,
    sessions: Vec<SessionSummary>,
    generation: u64,
) {
    apply_session_list(app, sessions.into(), generation);
}

fn begin_work_load(program: String, groups: &[ChatGroup]) -> Option<mpsc::Receiver<ProjectWork>> {
    let mut projects: Vec<PathBuf> = Vec::new();
    for group in groups {
        let Some(cwd) = group.sessions.iter().find_map(|s| s.cwd.as_deref()) else {
            continue;
        };
        let path = PathBuf::from(cwd);
        if path.join("docs/plans/active.md").is_file() && !projects.contains(&path) {
            projects.push(path);
        }
    }
    projects.truncate(WORK_PROJECTS);
    let (tx, rx) = mpsc::channel();
    std::thread::Builder::new()
        .name("concordia-open-work".into())
        .spawn(move || {
            for project in projects {
                let argv = [
                    program.clone(),
                    "run".into(),
                    "plan:open".into(),
                    "--json".into(),
                ];
                let outcome = crate::harness::run::run_command(
                    &argv,
                    &project,
                    crate::harness::run::DEFAULT_TIMEOUT,
                );
                let folder = project
                    .file_name()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                if tx
                    .send(ProjectWork {
                        folder,
                        items: parse_open_work(&outcome.stdout),
                    })
                    .is_err()
                {
                    return;
                }
            }
        })
        .ok()?;
    Some(rx)
}

fn open_with_mode(app: &mut App, chats: HomeChats, program: Option<String>, from_chat: bool) {
    let welcome = false;
    let hidden_temp_root = default_hidden_temp_root();
    let mut landing = Landing {
        welcome,
        chats_ready: !chats.sessions.is_empty(),
        accounts_ready: false,
        agy_status_revision: 0,
        accounts: Vec::new(),
        load_run: None,
        load_failures: 0,
        load_data_received: false,
        provider_health_received: false,
        load_started: Instant::now(),
        load_retry_at: None,
        provider_health: crate::connect::ACCOUNT_CLIS.map(|(id, label, _)| (id, label, false)),
        provider_health_ready: false,
        from_chat,
        hidden_total: 0,
        chats,
        library: Library::default(),
        show_all: false,
        hidden_temp_root,
        groups: Vec::new(),
        pane: Pane::Chats,
        mode: Mode::Browse,
        chat_sel: 0,
        chat_top: 0,
        work: Vec::new(),
        work_rx: None,
        work_area: Area::default(),
        last_click: None,
        tokens_24h: 0,
        tokens_all_time: 0,
        tokens_checked: Instant::now(),
        tokens_generation: None,
        tokens_ready: false,
        tokens_partial: false,
        tokens_error: None,
        meters: Vec::new(),
        sessions_generation: None,
    };
    landing.library.refresh_entries(&app.state_root);
    landing.regroup(&app.cwd);
    landing.work_rx = program.and_then(|program| begin_work_load(program, &landing.groups));
    app.footer_left = landing.hint(welcome, !app.editor.text().is_empty());
    app.landing = Some(landing);
}

fn refresh_meters(app: &mut App) {
    let accounts = app
        .landing
        .as_ref()
        .map(|landing| landing.accounts.clone())
        .unwrap_or_default();
    let meters = accounts
        .into_iter()
        .filter_map(|account| {
            let home = account.home_path?;
            Some(LandingMeter {
                provider: account.provider,
                account: account.account.clone(),
                snapshot: app
                    .usage_fetcher
                    .snapshot(account.provider, &account.account, &home),
            })
        })
        .collect();
    if let Some(landing) = app.landing.as_mut() {
        landing.meters = meters;
    }
}

pub(super) fn close(app: &mut App) {
    if app.landing.take().is_some() {
        app.footer_left = FOOTER_HINT.into();
    }
}

pub(super) fn show_status(app: &mut App, status: &str) -> bool {
    if !visible(app) {
        return false;
    }
    if let Some(landing) = app.landing.as_mut() {
        landing.library.status = crate::text_safe::terminal_safe(status);
    }
    true
}

pub(super) fn handle_paste(app: &mut App, text: &str) -> bool {
    if !visible(app) || text.is_empty() {
        return false;
    }
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    if landing.library.menu.is_some() {
        return true;
    }
    if landing.library.view != View::Search {
        return false;
    }
    let revision = landing.library.query.revision();
    landing.library.insert_query(text);
    if revision != landing.library.query.revision() {
        landing.chat_sel = 0;
        landing.last_click = None;
    }
    true
}

pub(super) fn visible(app: &App) -> bool {
    app.landing.is_some()
        && app.picker.as_ref().is_none_or(|picker| {
            matches!(
                picker.kind,
                PickerKind::Model | PickerKind::Effort | PickerKind::Use
            )
        })
        && (app
            .landing
            .as_ref()
            .is_some_and(|landing| landing.from_chat)
            || (!app.continuation.waiting()
                && !app.keep.turn_recovery_notice
                && !app.deleg.has_recovery_notice()
                && !app
                    .messages
                    .iter()
                    .any(|m| matches!(m.role, MsgRole::User | MsgRole::Assistant))))
}

pub(super) fn library_has_focus(app: &App) -> bool {
    visible(app)
        && app.landing.as_ref().is_some_and(|landing| {
            landing.library.view == View::Search || landing.library.menu.is_some()
        })
}

pub(super) fn editing_goal(_app: &App) -> bool {
    false
}

pub(super) fn welcome_visible(app: &App) -> bool {
    visible(app)
        && app.landing.as_ref().is_some_and(|landing| {
            landing.welcome
                && landing.chats_ready
                && landing.accounts_ready
                && landing.provider_health_ready
        })
}

pub(super) fn usage_box_visible(app: &App, width: u16) -> bool {
    visible(app) && width >= TWO_PANES_MIN
}

pub(super) fn poll(app: &mut App) -> bool {
    if app.landing.is_none() {
        return false;
    }
    let run = app.landing.as_ref().and_then(|landing| landing.load_run);
    let completed = run.and_then(|run| {
        let shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
        shared
            .get(&app.state_root)
            .filter(|state| state.run == run)
            .map(|state| {
                (
                    state.finished,
                    state.chat_result.clone(),
                    state.chat_failed,
                    state.provider_health,
                )
            })
    });
    let timed_out = app.landing.as_ref().is_some_and(|landing| {
        landing.load_run == run
            && landing.load_started.elapsed() >= std::time::Duration::from_secs(20)
            && completed
                .as_ref()
                .is_some_and(|(finished, _, _, _)| !*finished)
    });
    let mut applied = false;
    if timed_out {
        applied = true;
        let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
        if shared
            .get(&app.state_root)
            .is_some_and(|state| Some(state.run) == run)
        {
            shared.remove(&app.state_root);
        }
        if let Some(landing) = app.landing.as_mut() {
            landing.load_run = None;
            landing.load_failures = landing.load_failures.saturating_add(1);
            landing.load_retry_at = (landing.load_failures < 5)
                .then(|| Instant::now() + std::time::Duration::from_secs(1));
        }
    } else {
        match completed {
            Some((finished, chat_result, chat_failed, provider_health)) => {
                if let Some(data) = chat_result {
                    applied = true;
                    apply_home_chat(app, data);
                    if let Some(landing) = app.landing.as_mut() {
                        landing.load_data_received = true;
                    }
                    let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(state) = shared
                        .get_mut(&app.state_root)
                        .filter(|state| Some(state.run) == run)
                    {
                        state.chat_result = None;
                    }
                }
                if let Some(provider_health) = provider_health {
                    applied = true;
                    apply_provider_health(app, provider_health);
                    if let Some(landing) = app.landing.as_mut() {
                        landing.provider_health_received = true;
                    }
                    let mut shared = HOME_LOAD_RUN.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(state) = shared
                        .get_mut(&app.state_root)
                        .filter(|state| Some(state.run) == run)
                    {
                        state.provider_health = None;
                    }
                }
                if finished {
                    applied = true;
                    if let Some(landing) = app.landing.as_mut() {
                        landing.load_run = None;
                        if chat_failed {
                            landing.load_failures = landing.load_failures.saturating_add(1);
                            landing.load_retry_at = (landing.load_failures < 5)
                                .then(|| Instant::now() + std::time::Duration::from_secs(1));
                        } else {
                            landing.load_failures = 0;
                            landing.load_retry_at = None;
                        }
                    }
                }
            }
            _ if app.landing.as_ref().is_some_and(|landing| {
                landing.load_run.is_none()
                    && landing
                        .load_retry_at
                        .is_some_and(|retry| retry <= Instant::now())
            }) =>
            {
                applied = true;
                start_home_load(app)
            }
            _ => {}
        }
    }
    if let Some(landing) = app.landing.as_mut() {
        let revision = crate::provider::antigravity::status_revision();
        if landing.agy_status_revision != revision {
            landing.agy_status_revision = revision;
            landing.accounts = crate::accounts::accounts_with_auth(&app.state_root);
            landing.welcome = landing.chats.sessions.is_empty() && landing.accounts.is_empty();
            applied = true;
        }
    }
    refresh_meters(app);
    let mut changed = poll_recent_chats(app) || applied;
    let Some(landing) = app.landing.as_mut() else {
        return changed;
    };
    let Some(rx) = landing.work_rx.as_ref() else {
        return changed;
    };
    loop {
        match rx.try_recv() {
            Ok(work) => {
                landing.work.push(work);
                changed = true;
            }
            Err(mpsc::TryRecvError::Empty) => return changed,
            Err(mpsc::TryRecvError::Disconnected) => {
                landing.work_rx = None;
                return true;
            }
        }
    }
}

fn refresh_groups(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    let generation = landing.sessions_generation.unwrap_or_default();
    let chats = landing.chats.clone();
    apply_session_list(app, chats, generation);
}

pub(super) fn poll_library(app: &mut App) -> bool {
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    let changed = landing.library.poll_search();
    if landing.library.refresh_entries(&app.state_root)
        || landing
            .library
            .expires
            .is_some_and(|until| until <= library::now_ms())
    {
        refresh_groups(app);
        return true;
    }
    changed
}

fn apply_home_chat(app: &mut App, data: HomeChatData) {
    let HomeChatData {
        chats,
        generation,
        program,
        store_warning,
    } = data;
    {
        let Some(landing) = app.landing.as_mut() else {
            return;
        };
        landing.welcome = chats.sessions.is_empty()
            && landing.library.entries.is_empty()
            && landing.accounts.is_empty()
            && store_warning.is_none();
        landing.chats_ready = true;
    }
    let skip_home = chats.sessions.is_empty()
        && store_warning.is_none()
        && app.landing.as_ref().is_some_and(|landing| {
            !landing.from_chat
                && landing.library.view == View::Active
                && landing.library.entries.is_empty()
                && !landing.accounts.is_empty()
        });
    if let Some(warning) = store_warning {
        app.store_warning = Some(warning);
    }
    if skip_home {
        close(app);
        return;
    }
    let stale = app
        .landing
        .as_ref()
        .and_then(|landing| landing.sessions_generation)
        .is_some_and(|shown| generation < shown);
    if !stale {
        apply_session_list(app, chats, generation);
    }
    if let Some(program) = program {
        let Some(landing) = app.landing.as_mut() else {
            return;
        };
        if landing.work_rx.is_none() {
            let groups = landing.groups.clone();
            landing.work_rx = begin_work_load(program, &groups);
        }
    }
    refresh_meters(app);
}

fn apply_provider_health(app: &mut App, provider_health: ProviderHealth) {
    if let Some(landing) = app.landing.as_mut() {
        landing.provider_health = provider_health;
        landing.provider_health_ready = true;
    }
}

fn activate_chat(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    if landing.library.busy() {
        return;
    }
    match landing.rows().get(landing.chat_sel).copied() {
        Some(ChatRow::Group(g)) => landing.groups[g].expanded = !landing.groups[g].expanded,
        Some(ChatRow::Quick(g)) => {
            landing.groups[g].quick_questions = !landing.groups[g].quick_questions
        }
        Some(ChatRow::Chat(..) | ChatRow::QuickChat(..) | ChatRow::Found(..)) => {
            let session = landing.selected_chat().expect("selected chat row").clone();
            if workspace_unavailable(&session) {
                landing.library.status = "Original workspace unavailable.".into();
                return;
            }
            if app.request_resume_session_in_workspace(
                &session.account,
                &session.session_id,
                session.cwd.as_deref().map(Path::new),
            ) {
                close(app);
            }
        }
        None => {}
    }
}

fn set_pane(app: &mut App, pane: Pane) {
    if let Some(landing) = app.landing.as_mut() {
        landing.pane = pane;
    }
}

pub(super) fn navigation_key(app: &mut App, key: KeyEvent) -> bool {
    if app.picker.is_some()
        || app.workspace.focused.is_some()
        || app.queue.focused
        || app.queue.edit.is_some()
        || app.activity.detail.is_some()
        || app.questions.focused
        || editing_goal(app)
        || app.landing.as_ref().is_some_and(|landing| {
            landing.library.view == View::Search || landing.library.menu.is_some()
        })
    {
        return false;
    }
    let plain = key.modifiers.is_empty() && app.editor.text().is_empty();
    let navigation = key.modifiers == KeyModifiers::ALT;
    if !plain && !navigation {
        return false;
    }
    match key.code {
        KeyCode::Left => {
            if !visible(app)
                || app
                    .landing
                    .as_ref()
                    .is_some_and(|landing| !landing.from_chat && !landing.chats_ready)
            {
                open_home(app);
            }
            true
        }
        KeyCode::Right if visible(app) => {
            back_to_chat(app);
            true
        }
        _ => false,
    }
}

fn select_view(app: &mut App, view: View) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    landing.pane = Pane::Chats;
    if landing.library.view == view {
        return;
    }
    landing.library.view = view;
    landing.library.cancel_search();
    landing.chat_sel = 0;
    landing.regroup(&app.cwd);
}

pub(super) fn handle_key(app: &mut App, key: KeyEvent) -> bool {
    if matches!(key.code, KeyCode::Char('c' | 'C')) && key.modifiers == KeyModifiers::CONTROL {
        return false;
    }
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    if let Some(menu) = landing.library.menu.as_mut() {
        match key.code {
            KeyCode::Esc => landing.library.menu = None,
            KeyCode::Up => menu.selected = previous(menu.selected, menu.choices.len()),
            KeyCode::Down => menu.selected = next(menu.selected, menu.choices.len()),
            KeyCode::Home => menu.selected = 0,
            KeyCode::End => menu.selected = menu.choices.len().saturating_sub(1),
            KeyCode::Enter => library::choose(app),
            _ => {}
        }
        return true;
    }
    if !landing.welcome
        && (landing.chats_ready || landing.accounts_ready)
        && matches!(
            (key.code, key.modifiers),
            (KeyCode::Char('f' | 'F'), KeyModifiers::CONTROL)
        )
    {
        select_view(app, View::Search);
        return true;
    }
    if (landing.chats_ready || landing.library.view == View::Search) && !landing.welcome {
        match (key.code, key.modifiers) {
            (KeyCode::Char('l' | 'L'), KeyModifiers::CONTROL) => {
                let view = landing.library.view.next();
                select_view(app, view);
                return true;
            }
            (KeyCode::F(7), KeyModifiers::NONE) if landing.selected_chat().is_some() => {
                library::menu(app);
                return true;
            }
            _ => {}
        }
    }
    if landing.library.view == View::Search {
        let rows = landing.library.results.len();
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL)
            && !key.modifiers.contains(KeyModifiers::ALT);
        if matches!(key.code, KeyCode::Char('v' | 'V')) && ctrl
            || key.code == KeyCode::Insert && key.modifiers.contains(KeyModifiers::SHIFT)
        {
            match super::clipboard::get_text() {
                Ok(text) => {
                    handle_paste(app, &text);
                }
                Err(error) => app.flash(format!("Paste failed: {error}")),
            }
            return true;
        }
        match key.code {
            KeyCode::Esc => select_view(app, View::Active),
            KeyCode::Enter if landing.library.busy() => {}
            KeyCode::Enter if !landing.library.searched() => {
                landing.library.launch_search(app.state_root.clone(), false);
            }
            KeyCode::Enter => activate_chat(app),
            KeyCode::Char('o' | 'O') if key.modifiers == KeyModifiers::CONTROL => {
                landing.library.launch_search(app.state_root.clone(), true);
            }
            KeyCode::Up => landing.chat_sel = previous(landing.chat_sel, rows),
            KeyCode::Down => landing.chat_sel = next(landing.chat_sel, rows),
            _ => {
                let ctrl = key.modifiers == KeyModifiers::CONTROL;
                let revision = landing.library.query.revision();
                match key.code {
                    KeyCode::Left => landing.library.edit_query(|e| e.move_left(false)),
                    KeyCode::Right => landing.library.edit_query(|e| e.move_right(false)),
                    KeyCode::Home => landing.library.edit_query(|e| e.move_to(0, false)),
                    KeyCode::End => landing
                        .library
                        .edit_query(|e| e.move_to(e.chars().len(), false)),
                    KeyCode::Backspace if ctrl => {
                        landing.library.edit_query(|e| e.delete_word_left())
                    }
                    KeyCode::Backspace => landing.library.edit_query(|e| e.backspace()),
                    KeyCode::Delete => landing.library.edit_query(|e| e.delete()),
                    KeyCode::Char('u' | 'U') if ctrl => landing.library.edit_query(|e| e.clear()),
                    KeyCode::Char(c)
                        if !key
                            .modifiers
                            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                    {
                        landing.library.insert_query(c.encode_utf8(&mut [0; 4]));
                    }
                    _ => {}
                }
                if revision != landing.library.query.revision() {
                    landing.chat_sel = 0;
                    landing.last_click = None;
                }
            }
        }
        return true;
    }
    if key.modifiers.contains(KeyModifiers::CONTROL) {
        return false;
    }
    if app
        .landing
        .as_ref()
        .is_some_and(|l| l.mode == Mode::Browse && l.pane == Pane::Chats)
        && app.editor.text().starts_with('/')
        && !app.palette_entries().is_empty()
    {
        return false;
    }

    let welcome = welcome_visible(app);
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    let plain = !key
        .modifiers
        .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT);
    let list_key = matches!(key.code, KeyCode::Up | KeyCode::Down)
        && plain
        && !app.editor.text().contains('\n');
    if !app.editor.text().is_empty()
        && !list_key
        && !matches!(key.code, KeyCode::Tab | KeyCode::BackTab | KeyCode::Esc)
        && landing.pane == Pane::Chats
    {
        return false;
    }
    if key.code == KeyCode::Enter && welcome {
        app.open_add_provider_picker();
        return true;
    }
    let rows = landing.rows().len();
    match (key.code, landing.pane) {
        (KeyCode::Esc, _) if landing.library.view != View::Active => select_view(app, View::Active),
        (KeyCode::Esc, _) => back_to_chat(app),
        (KeyCode::Up, Pane::Chats) => landing.chat_sel = previous(landing.chat_sel, rows),
        (KeyCode::Down, Pane::Chats) => landing.chat_sel = next(landing.chat_sel, rows),
        (KeyCode::Enter, Pane::Chats) => activate_chat(app),
        (KeyCode::Char('r'), Pane::Chats) if landing.load_failures >= 5 && plain => {
            landing.load_failures = 0;
            landing.load_retry_at = Some(Instant::now());
        }
        (KeyCode::Char(' '), Pane::Chats)
            if matches!(
                landing.rows().get(landing.chat_sel),
                Some(ChatRow::Group(_))
            ) =>
        {
            activate_chat(app)
        }
        (KeyCode::Char('h'), Pane::Chats) if plain && landing.hidden_total > 0 => {
            landing.show_all = !landing.show_all;
            landing.regroup(&app.cwd);
        }
        (KeyCode::Char(_), _) if plain => {
            set_pane(app, Pane::Chats);
            return false;
        }
        _ => return false,
    }
    true
}

fn previous(selected: usize, count: usize) -> usize {
    if selected == 0 {
        count.saturating_sub(1)
    } else {
        selected - 1
    }
}

fn next(selected: usize, count: usize) -> usize {
    if count == 0 || selected + 1 >= count {
        0
    } else {
        selected + 1
    }
}

pub(super) fn clickable(app: &App, hits: &Hits, x: u16, y: u16) -> bool {
    let welcome = welcome_visible(app);
    if let Some(landing) = app.landing.as_ref() {
        if welcome {
            return super::contains(hits.landing_chats_area, x, y);
        }
        let label = landing.pane == Pane::Chats
            && landing.hidden_total > 0
            && app.footer_left.find(" · h").is_some_and(|byte_start| {
                let start = app.footer_left[..byte_start].chars().count() as u16;
                y == hits.areas.footer.y && x >= start && x < app.footer_left.chars().count() as u16
            });
        if label {
            return true;
        }
    }
    if hits
        .landing_library_controls
        .iter()
        .any(|area| super::contains(*area, x, y))
    {
        return true;
    }
    app.landing.as_ref().is_some_and(|l| {
        (super::contains(hits.landing_chats_area, x, y)
            && hits.landing_list_top + ((y - hits.landing_chats_area.y) as usize)
                < l.library
                    .menu
                    .as_ref()
                    .map_or_else(|| l.rows().len(), |menu| menu.choices.len()))
            || super::contains(l.work_area, x, y)
    })
}

pub(super) fn handle_mouse(app: &mut App, hits: &mut Hits, m: MouseEvent) -> bool {
    let welcome = welcome_visible(app);
    let Some(landing) = app.landing.as_mut() else {
        return false;
    };
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        if let Some(index) = hits
            .landing_library_controls
            .iter()
            .position(|area| super::contains(*area, m.column, m.row))
        {
            match index {
                0 => select_view(app, View::Search),
                1 => {
                    let view = landing.library.view.next();
                    select_view(app, view);
                }
                2 => library::menu(app),
                _ => {
                    if let Some(landing) = app.landing.as_mut() {
                        landing.library.launch_search(app.state_root.clone(), true);
                    }
                }
            }
            return true;
        }
    }
    if welcome
        && m.kind == MouseEventKind::Down(MouseButton::Left)
        && super::contains(hits.landing_chats_area, m.column, m.row)
    {
        app.open_add_provider_picker();
        return true;
    }
    let inside = |r: Rect| {
        m.column >= r.x && m.column < r.x + r.width && m.row >= r.y && m.row < r.y + r.height
    };
    if let Some(menu) = landing.library.menu.as_mut() {
        if inside(hits.landing_chats_area.rect()) {
            match m.kind {
                MouseEventKind::ScrollUp => {
                    menu.selected = previous(menu.selected, menu.choices.len())
                }
                MouseEventKind::ScrollDown => {
                    menu.selected = next(menu.selected, menu.choices.len())
                }
                MouseEventKind::Down(MouseButton::Left) => {
                    let row =
                        hits.landing_list_top + usize::from(m.row - hits.landing_chats_area.y);
                    if row < menu.choices.len() {
                        menu.selected = row;
                        library::choose(app);
                    }
                }
                _ => return false,
            }
            return true;
        }
        return false;
    }
    let footer_label = landing.pane == Pane::Chats
        && landing.hidden_total > 0
        && inside(hits.areas.footer)
        && m.row == hits.areas.footer.y
        && app.footer_left.find(" · h").is_some_and(|byte_start| {
            let start = app.footer_left[..byte_start].chars().count() as u16;
            m.column >= start && m.column < app.footer_left.chars().count() as u16
        });
    if matches!(m.kind, MouseEventKind::Down(MouseButton::Left)) && footer_label {
        landing.show_all = !landing.show_all;
        landing.regroup(&app.cwd);
        return true;
    }
    let rows = landing.rows().len();
    match m.kind {
        MouseEventKind::ScrollUp if inside(hits.landing_chats_area.rect()) => {
            landing.chat_sel = landing.chat_sel.saturating_sub(3);
        }
        MouseEventKind::ScrollDown if inside(hits.landing_chats_area.rect()) => {
            landing.chat_sel = (landing.chat_sel + 3).min(rows.saturating_sub(1));
        }
        MouseEventKind::Down(MouseButton::Left) if inside(hits.landing_chats_area.rect()) => {
            let row = hits.landing_list_top + (m.row - hits.landing_chats_area.y) as usize;
            if row >= rows {
                return true;
            }
            let again = landing
                .last_click
                .is_some_and(|(r, at)| r == row && at.elapsed().as_millis() < 500);
            let toggles = matches!(
                landing.rows().get(row),
                Some(ChatRow::Group(_) | ChatRow::Quick(_))
            );
            landing.chat_sel = row;
            landing.last_click = (!toggles).then(|| (row, Instant::now()));
            set_pane(app, Pane::Chats);
            if again || toggles {
                activate_chat(app);
            }
        }
        _ => return false,
    }
    true
}

fn clipped(text: String, width: usize) -> String {
    if text.width() <= width {
        return text;
    }
    if width <= 1 {
        return "…".chars().take(width).collect();
    }
    let mut used = 0;
    let mut result: String = text
        .chars()
        .take_while(|c| {
            used += unicode_width::UnicodeWidthChar::width(*c).unwrap_or(0);
            used < width
        })
        .collect();
    result.push('…');
    result
}

fn meter_window(window: &crate::usage::UsageWindow, cells: usize) -> String {
    let left = window.left_pct().round() as usize;
    let filled = (left * cells / 100).min(cells);
    let bar = format!("{}{}", "█".repeat(filled), "░".repeat(cells - filled));
    format!("{} [{bar}] {left}% left", window.label)
}

fn meter_lines(meter: &LandingMeter, width: usize) -> Vec<(String, Option<Color>)> {
    let snapshot = &meter.snapshot;
    let mut heading = crate::accounts::display_account_name(meter.provider, &meter.account);
    if let Some(plan) = snapshot.plan.as_deref().filter(|p| !p.trim().is_empty()) {
        heading.push_str(&format!(" · {plan}"));
    }
    if snapshot.limit_hit {
        heading.push_str(" · limit reached");
    }
    if let Some(stale) = snapshot.stale.as_deref() {
        heading.push_str(&format!(" · from {stale} ago"));
    }
    let cells = if width < 32 {
        3
    } else if width < 48 {
        6
    } else {
        10
    };
    let mut lines = vec![(clipped(heading, width), None)];
    for window in &snapshot.windows {
        if let Some(billing) = window.billing_text() {
            lines.push((clipped(format!("  {billing}"), width), None));
            continue;
        }
        let reset = window.reset_text();
        if window.expired_for_ui() {
            let meter = format!("  {} [{}] usage unknown", window.label, "░".repeat(cells));
            let full = format!("{meter}  {reset}");
            if full.chars().count() <= width {
                lines.push((full, None));
            } else {
                lines.push((clipped(meter, width), None));
                lines.push((clipped(format!("    {reset}"), width), None));
            }
            continue;
        }
        let used = (100.0 - window.left_pct()).round() as i64;
        let tone = Some(super::usage_style::tone_color(used, snapshot.limit_hit));
        let meter = format!("  {}", meter_window(window, cells));
        let full = format!("{meter}  {reset}");
        if full.chars().count() <= width {
            lines.push((full, tone));
            continue;
        }
        lines.push((clipped(meter, width), tone));
        lines.push((clipped(format!("    {reset}"), width), None));
    }
    if snapshot.windows.is_empty() {
        let state = snapshot.summary.trim();
        let state = if state.is_empty() {
            crate::usage::NO_USAGE_DATA
        } else {
            state
        };
        lines.push((clipped(format!("  {state}"), width), None));
    }
    lines
}

fn meter_rows(meters: &[LandingMeter], width: usize) -> usize {
    meters.iter().map(|m| meter_lines(m, width).len()).sum()
}

pub(super) fn usage_generation(app: &App) -> Option<u64> {
    app.landing
        .as_ref()
        .and_then(|landing| landing.tokens_generation)
}

pub(super) fn needs_usage(app: &App) -> bool {
    app.landing.as_ref().is_some_and(|landing| {
        landing.tokens_generation.is_none()
            && (!landing.tokens_ready || landing.tokens_checked.elapsed().as_secs() >= 60)
    })
}

pub(super) fn begin_usage(app: &mut App, generation: u64) {
    if let Some(landing) = app.landing.as_mut() {
        landing.tokens_generation = Some(generation);
        landing.tokens_checked = Instant::now();
    }
}

pub(super) fn apply_usage(
    app: &mut App,
    generation: u64,
    result: Result<(u64, u64, bool), String>,
) {
    let Some(landing) = app
        .landing
        .as_mut()
        .filter(|landing| landing.tokens_generation == Some(generation))
    else {
        return;
    };
    landing.tokens_generation = None;
    landing.tokens_ready = true;
    landing.tokens_checked = Instant::now();
    match result {
        Ok((day, total, partial)) => {
            landing.tokens_24h = day;
            landing.tokens_all_time = total;
            landing.tokens_partial = partial;
            landing.tokens_error = None;
        }
        Err(error) => landing.tokens_error = Some(error),
    }
}

pub(super) fn draw(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.landing_library_controls = Default::default();
    hits.landing_list_top = 0;
    let welcome_visible = welcome_visible(app);
    if let Some(landing) = app.landing.as_ref().filter(|_| app.picker.is_none()) {
        hits.footer_left = landing.hint(welcome_visible, !app.editor.text().is_empty());
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    if let Some(landing) = app.landing.as_ref() {
        let key = titles_key(&landing.groups);
        let stale = hits.landing_titles.as_ref().is_none_or(|(at, cached, _)| {
            at.elapsed() >= std::time::Duration::from_secs(2) || *cached != key
        });
        if stale {
            let (key, titles) = build_titles(&app.state_root, &landing.groups);
            hits.landing_titles = Some((Instant::now(), key, titles));
        }
    }
    let titles: Vec<Vec<String>> = hits
        .landing_titles
        .as_ref()
        .map(|(_, _, titles)| titles.clone())
        .unwrap_or_default();
    let Some(landing) = app.landing.as_ref() else {
        return;
    };
    let chat_sel = landing.chat_sel;
    let mut chat_top = landing.chat_top;
    let chats_loading = !landing.chats_ready;
    let accounts_loading = !landing.accounts_ready;
    let welcome_skeleton = landing.accounts_ready
        && landing.accounts.is_empty()
        && landing.chats_ready
        && landing.welcome;
    let chats_waiting = (landing.library.view == View::Active
        && (chats_loading || (landing.groups.is_empty() && !landing.provider_health_ready)))
        || welcome_skeleton;
    let usage_status = if !landing.tokens_ready {
        Some(" reading usage… ")
    } else if landing.tokens_error.is_some() {
        Some(" recorded usage unavailable ")
    } else {
        None
    };
    let narrow_goals = false;
    let panes = if area.width >= TWO_PANES_MIN {
        Layout::default()
            .direction(Direction::Horizontal)
            .constraints([Constraint::Percentage(55), Constraint::Percentage(45)])
            .split(area)
            .to_vec()
    } else {
        vec![area]
    };
    let border = |focused: bool| {
        if focused {
            Style::default()
        } else {
            Style::default().fg(Color::DarkGray)
        }
    };
    let selected = Style::default()
        .fg(Color::Cyan)
        .add_modifier(Modifier::BOLD);
    let dim = Style::default().add_modifier(Modifier::DIM);
    let provider_lines = || {
        landing.provider_health.into_iter().map(|(_, label, found)| {
            let status = match (landing.provider_health_ready, found) {
                (true, true) => "CLI found",
                (true, false) => "CLI not found",
                (false, _) => "Checking…",
            };
            Line::from(format!("  {label} · {status}"))
        })
    };

    if !narrow_goals {
        let mut block = Block::default()
            .borders(Borders::ALL)
            .title(if welcome_visible || welcome_skeleton {
                " Welcome to Concordia ".to_owned()
            } else if landing.library.view == View::Active {
                " chats ".to_owned()
            } else {
                format!(" chats · {} ", landing.library.view.label())
            })
            .border_style(border(landing.pane == Pane::Chats));
        let usage = if usage_status.is_none()
            && (landing.tokens_24h > 0 || landing.tokens_all_time > 0 || landing.tokens_partial)
        {
            let day = super::token_line::compact(landing.tokens_24h);
            let total = super::token_line::compact(landing.tokens_all_time);
            let coverage = if landing.tokens_partial { " (partial)" } else { "" };
            let full = format!(
                " {day} tokens in last 24h · {total} logged locally{coverage} "
            );
            let width = usize::from(panes[0].width.saturating_sub(2));
            if full.chars().count() <= width {
                Some(full)
            } else {
                let short = format!(" {day} tokens logged in the last 24h ");
                (short.len() <= width).then_some(short)
            }
        } else {
            None
        };
        if let Some(usage) = usage.filter(|_| !welcome_visible) {
            block = block.title_bottom(Line::styled(usage, dim).right_aligned());
        }
        let inner = block.inner(panes[0]);
        f.render_widget(block, panes[0]);
        if welcome_skeleton || welcome_visible {
            let mut lines = vec![
                Line::from("Connect an account to start chatting."),
                Line::default(),
                Line::from("Provider CLIs"),
            ];
            if landing.load_failures >= 5 {
                lines.push(Line::from("Couldn't load chats - press r to retry"));
            } else if chats_loading {
                lines.push(Line::from("Loading chats…"));
            }
            lines.extend(provider_lines());
            lines.push(Line::styled("[ Enter ] Add account", selected));
            hits.landing_chats_area = if lines.len() <= inner.height as usize {
                Area::new(
                    inner.x,
                    inner.y + lines.len() as u16 - 1,
                    inner.width.min(21),
                    1,
                )
            } else {
                Area::default()
            };
            f.render_widget(Paragraph::new(lines), inner);
        } else if chats_waiting {
            let mut lines = vec![Line::from(if landing.load_failures >= 5 {
                "Couldn't load chats - press r to retry"
            } else {
                "Loading chats…"
            })];
            lines.extend(provider_lines());
            let reserved = LIBRARY_BAR_ROWS.min(inner.height);
            f.render_widget(
                Paragraph::new(lines),
                Rect {
                    y: inner.y + reserved,
                    height: inner.height - reserved,
                    ..inner
                },
            );
        } else {
            let list_area = draw_library_bar(f, inner, landing, hits, selected);
            hits.landing_chats_area = list_area.into();
            if let Some(menu) = &landing.library.menu {
                let height = usize::from(list_area.height);
                let top = (menu.selected + 1).saturating_sub(height);
                hits.landing_list_top = top;
                let choices = menu
                    .choices
                    .iter()
                    .enumerate()
                    .skip(top)
                    .take(height)
                    .map(|(index, (label, _))| {
                        let focused = index == menu.selected;
                        Line::styled(
                            format!(
                                "{}{}",
                                if focused { "> " } else { "  " },
                                crate::text_safe::terminal_safe(label)
                            ),
                            if focused { selected } else { Style::default() },
                        )
                    })
                    .collect::<Vec<_>>();
                f.render_widget(Paragraph::new(choices), list_area);
            } else {
                let rows = landing.rows();
                let height = list_area.height as usize;
                if chat_sel < chat_top {
                    chat_top = chat_sel;
                } else if height > 0 && chat_sel >= chat_top + height {
                    chat_top = chat_sel + 1 - height;
                }
                hits.landing_list_top = chat_top;
                let width = inner.width as usize;
                let query = Library::search_term(&landing.library.query.text());
                let lines: Vec<Line> = rows
                    .iter()
                    .enumerate()
                    .skip(chat_top)
                    .take(height)
                    .map(|(i, row)| {
                        let focused = i == chat_sel && landing.pane == Pane::Chats;
                        let lead = if focused { "> " } else { "  " };
                        let (left, when, header) = match *row {
                            ChatRow::Group(g) => {
                                let group = &landing.groups[g];
                                let mark = if group.expanded { "▾" } else { "▸" };
                                (
                                    format!(
                                        "{mark} {} ({})",
                                        group.folder,
                                        group.sessions.len() + group.quick_sessions.len()
                                    ),
                                    format_relative_time(
                                        group
                                            .sessions
                                            .first()
                                            .or(group.quick_sessions.first())
                                            .unwrap()
                                            .modified_ms,
                                        now,
                                    ),
                                    true,
                                )
                            }
                            ChatRow::Chat(g, s) => (
                                format!(
                                    "  {}{}",
                                    chat_marker(landing, &landing.groups[g].sessions[s], now),
                                    titles[g][s]
                                ),
                                format_relative_time(
                                    landing.groups[g].sessions[s].modified_ms,
                                    now,
                                ),
                                false,
                            ),
                            ChatRow::Quick(g) => {
                                let group = &landing.groups[g];
                                let mark = if group.quick_questions { "▾" } else { "▸" };
                                (
                                    format!(
                                        "  {mark} Quick questions ({})",
                                        group.quick_sessions.len()
                                    ),
                                    format_relative_time(group.quick_sessions[0].modified_ms, now),
                                    false,
                                )
                            }
                            ChatRow::QuickChat(g, s) => (
                                format!(
                                    "    {}",
                                    crate::sessions::clean_preview(
                                        landing.groups[g].quick_sessions[s].preview.as_deref(),
                                        80
                                    )
                                ),
                                format_relative_time(
                                    landing.groups[g].quick_sessions[s].modified_ms,
                                    now,
                                ),
                                false,
                            ),
                            ChatRow::Found(s) => {
                                let (chat, preview) = &landing.library.results[s];
                                let marker = chat_marker(landing, chat, now);
                                let name =
                                    crate::sessions::clean_preview(chat.preview.as_deref(), 512);
                                let title = format!("{marker}{name}");
                                let when = preview
                                    .as_deref()
                                    .map(|_| "Message".to_owned())
                                    .unwrap_or_else(|| "Title".into());
                                let room = width.saturating_sub(lead.len() + when.width() + 1);
                                let text = if let Some(preview) = preview {
                                    let query_width = query.width();
                                    let title_room =
                                        (width / 2).min(room.saturating_sub(query_width + 4));
                                    if title_room >= 5 {
                                        format!("{} · {preview}", clipped(title, title_room))
                                    } else {
                                        preview.clone()
                                    }
                                } else if title.width() > room
                                    && !clipped(title.clone(), room).to_lowercase().contains(&query)
                                {
                                    let hit = library::excerpt(&name, &query);
                                    if marker.width() + query.width() < room {
                                        format!("{marker}{hit}")
                                    } else {
                                        hit
                                    }
                                } else {
                                    title
                                };
                                (text, when, false)
                            }
                        };
                        let room = width.saturating_sub(lead.len() + when.width() + 1);
                        let left = clipped(crate::text_safe::terminal_safe(&left), room);
                        let gap = width.saturating_sub(lead.len() + left.width() + when.width());
                        let base = if focused {
                            selected
                        } else if header {
                            Style::default().add_modifier(Modifier::BOLD)
                        } else {
                            Style::default()
                        };
                        Line::from(vec![
                            Span::styled(lead, base),
                            Span::styled(left, base),
                            Span::raw(" ".repeat(gap)),
                            Span::styled(when, if focused { selected } else { dim }),
                        ])
                    })
                    .collect();
                let lines = if lines.is_empty() {
                    let text = if landing.library.view == View::Search
                        && (!landing.library.searched() || landing.library.busy())
                    {
                        ""
                    } else if landing.library.view == View::Active
                        && landing.chats.sessions.is_empty()
                    {
                        "No chats yet."
                    } else {
                        landing.library.view.empty()
                    };
                    vec![Line::from(text)]
                } else {
                    lines
                };
                f.render_widget(Paragraph::new(lines), list_area);
            }
        }
    } else {
        hits.landing_chats_area = Area::default();
    }

    let right = if narrow_goals {
        Some(area)
    } else {
        panes.get(1).copied()
    };
    let Some(right) = right else {
        return;
    };
    let (usage_area, right) = {
        let usage_rows = meter_rows(&landing.meters, right.width.saturating_sub(2) as usize);
        let usage_height = (usage_rows as u16).max(1) + 2;
        if right.height <= usage_height.saturating_add(7) {
            (Some(right), Rect::default())
        } else {
            let chunks = Layout::default()
                .direction(Direction::Vertical)
                .constraints([Constraint::Length(usage_height), Constraint::Min(5)])
                .split(right);
            (Some(chunks[0]), chunks[1])
        }
    };
    if let Some(usage_area) = usage_area {
        let mut block = Block::default()
            .borders(Borders::ALL)
            .title(" usage ")
            .border_style(border(false));
        if let Some(status) = usage_status {
            block = block.title_bottom(Line::styled(status, dim).right_aligned());
        }
        let inner = block.inner(usage_area);
        f.render_widget(block, usage_area);
        let width = inner.width as usize;
        let all: Vec<Vec<(String, Option<Color>)>> = landing
            .meters
            .iter()
            .map(|meter| meter_lines(meter, width))
            .collect();
        let mut lines: Vec<Line> = Vec::new();
        for meter in &all {
            for (row, (text, tone)) in meter.iter().enumerate() {
                lines.push(if row == 0 {
                    Line::styled(text.clone(), Style::default().add_modifier(Modifier::BOLD))
                } else if let (Some(tone), Some(open), Some(close)) =
                    (tone, text.find('['), text.find(']'))
                {
                    let bar = &text[open + 1..close];
                    let filled: String = bar.chars().filter(|c| *c == '█').collect();
                    let empty: String = bar.chars().filter(|c| *c != '█').collect();
                    Line::from(vec![
                        Span::styled(text[..=open].to_owned(), dim),
                        Span::styled(filled, Style::default().fg(*tone)),
                        Span::styled(empty, dim),
                        Span::styled(text[close..].to_owned(), Style::default().fg(*tone)),
                    ])
                } else {
                    Line::styled(text.clone(), dim)
                });
            }
        }
        if accounts_loading {
            lines = vec![Line::from("Loading usage…")];
        } else if all.is_empty() {
            lines = vec![Line::from("No connected accounts.")];
        }
        f.render_widget(Paragraph::new(lines), inner);
    }
    if right.width == 0 || right.height == 0 {
        return;
    }
    let block = Block::default()
        .borders(Borders::ALL)
        .title(" open work ")
        .border_style(border(false));
    let inner = block.inner(right);
    f.render_widget(block, right);
    let mut lines: Vec<Line> = Vec::new();
    if lines.is_empty() && landing.work.is_empty() {
        for (text, style) in [
            (
                "No open work.",
                Style::default().add_modifier(Modifier::BOLD),
            ),
            ("", dim),
            (
                "To-dos from projects you connect with /harness show up here.",
                dim,
            ),
            (
                "Use the chat and repository files for task objectives.",
                dim,
            ),
            ("", dim),
            ("Open a chat to continue.", Style::default()),
        ] {
            lines.push(Line::styled(text, style));
        }
    }
    if !landing.work.is_empty() {
        if !lines.is_empty() {
            lines.push(Line::default());
        }
        lines.push(Line::styled(
            "open to-dos",
            Style::default().add_modifier(Modifier::BOLD),
        ));
        for project in &landing.work {
            match &project.items {
                Some(items) if items.is_empty() => continue,
                Some(items) => {
                    lines.push(Line::styled(
                        format!("{} · {}", project.folder, items.len()),
                        dim,
                    ));
                    for item in items {
                        lines.push(Line::styled(
                            format!("  ○ {}", item.text),
                            if item.queued { dim } else { Style::default() },
                        ));
                    }
                }
                None => {
                    lines.push(Line::styled(project.folder.clone(), dim));
                    lines.push(Line::styled(
                        "  Update this project's /harness setup to list its to-dos",
                        dim,
                    ));
                }
            }
        }
    }
    let visual: Vec<Line> = lines
        .into_iter()
        .flat_map(|line| wrap_goal_line(line, inner.width as usize))
        .collect();
    let height = inner.height as usize;
    f.render_widget(
        Paragraph::new(visual.into_iter().take(height).collect::<Vec<_>>()),
        inner,
    );
}

fn chat_marker(landing: &Landing, chat: &SessionSummary, now: u128) -> String {
    let mut marker = String::new();
    if let Some(entry) = landing.library.entry(chat) {
        if entry.pinned {
            marker.push_str("Pinned · ");
        }
        if entry.forked_from.is_some() {
            marker.push_str("Fork · ");
        }
        if landing.library.view == View::Search {
            match landing.library.view_of(chat, now) {
                View::Snoozed => marker.push_str("Snoozed · "),
                View::Archived => marker.push_str("Archived · "),
                _ => {}
            }
        }
    }
    marker
}

fn draw_library_bar(
    f: &mut Frame,
    inner: Rect,
    landing: &Landing,
    hits: &mut Hits,
    emphasis: Style,
) -> Rect {
    let library = &landing.library;
    let mut x = inner.x;
    let top = if let Some(menu) = &library.menu {
        let heading = if menu.moving {
            "Move to workspace group"
        } else {
            "Chat actions"
        };
        Line::styled(heading, emphasis)
    } else {
        let mut spans = vec![];
        let next_view = format!("[{}]", library.view.next().label());
        let actions_label = "[F7 Actions]";
        let search_label =
            if "[Ctrl+F Search]".width() + next_view.width() + actions_label.width() + 2
                <= usize::from(inner.width)
            {
                "[Ctrl+F Search]"
            } else {
                "[Ctrl+F]"
            };
        let controls = [search_label.to_owned(), next_view, actions_label.to_owned()];
        for (index, label) in controls.into_iter().enumerate() {
            if index == 2 && (library.busy() || landing.selected_chat().is_none()) {
                break;
            }
            let width = label.width() as u16;
            if x.saturating_add(width) > inner.right() {
                break;
            }
            hits.landing_library_controls[index] = Area::new(x, inner.y, width, 1);
            x = x.saturating_add(width + 1);
            spans.push(Span::styled(label, emphasis));
            spans.push(Span::raw(" "));
        }
        Line::from(spans)
    };
    let detail = if library.view == View::Search && library.menu.is_none() {
        let prefix = "Find: ";
        let room = usize::from(inner.width).saturating_sub(prefix.len());
        let (_, column) = library.query.cursor_pos(1024);
        let offset = column.saturating_sub(room.saturating_sub(1));
        let query = library.query.text();
        let start = query
            .char_indices()
            .find(|(i, _)| query[..*i].width() >= offset)
            .map_or(query.len(), |(i, _)| i);
        if landing.pane == Pane::Chats && room > 0 && inner.height > 1 {
            let caret = column.saturating_sub(query[..start].width()) as u16;
            f.set_cursor_position((inner.x + prefix.len() as u16 + caret, inner.y + 1));
        }
        format!("{prefix}{}", &query[start..])
    } else if let Some(menu) = &library.menu {
        crate::sessions::clean_preview(menu.chat.preview.as_deref(), 80)
    } else if !library.status.is_empty() {
        library.status.clone()
    } else if let Some(entry) = landing.selected_chat().and_then(|chat| library.entry(chat)) {
        entry
            .forked_from
            .as_deref()
            .map(|id| fork_source_label(id, inner.width))
            .unwrap_or_default()
    } else {
        String::new()
    };
    let mut lines = vec![top, Line::from(detail)];
    if library.view == View::Search && library.menu.is_none() {
        let status = if !library.status.is_empty() {
            library.status.clone()
        } else if library.searched() {
            let count = library.results.len();
            let noun = if count == 1 { "match" } else { "matches" };
            if let Some(added) = library.older_matches {
                format!("{count} {noun} · {added} from older history")
            } else {
                format!("{count} {noun} · Recent")
            }
        } else {
            "Type a title or message, then press Enter.".into()
        };
        lines.push(Line::from(status));
        lines.push(Line::from(
            if library.searched() && (!library.busy() || library.total_chats > 0) {
                format!(
                    "Searched {} of {} chats",
                    library.searched_chats, library.total_chats
                )
            } else {
                String::new()
            },
        ));
        lines.push(Line::from(library.coverage()));
        let source = landing
            .selected_chat()
            .map(|chat| {
                let entry = library.entry(chat);
                if let Some(parent) = entry.and_then(|entry| entry.forked_from.as_deref()) {
                    return fork_source_label(parent, inner.width);
                }
                let workspace = entry
                    .and_then(|entry| entry.group.as_deref())
                    .or_else(|| chat.cwd.as_deref().map(Path::new))
                    .and_then(Path::file_name)
                    .map(|name| name.to_string_lossy());
                let detail = match workspace {
                    Some(workspace) => {
                        format!("{} · {workspace} · {}", chat.account, chat.session_id)
                    }
                    None => format!("{} · {}", chat.account, chat.session_id),
                };
                if detail.width() > usize::from(inner.width) {
                    chat.session_id.clone()
                } else {
                    detail
                }
            })
            .unwrap_or_default();
        lines.push(Line::from(crate::text_safe::terminal_safe(&source)));
        if library.can_search_older() {
            let label = "[Ctrl+O Search older history]";
            let row = inner.y.saturating_add(lines.len() as u16);
            if row < inner.bottom() && label.width() <= usize::from(inner.width) {
                hits.landing_library_controls[3] = Area::new(inner.x, row, label.width() as u16, 1);
            }
            lines.push(Line::styled(label, emphasis));
        } else {
            lines.push(Line::default());
        }
    }
    if library.view == View::Search {
        lines.resize(usize::from(SEARCH_BAR_ROWS), Line::default());
    }
    let height = (lines.len() as u16).min(inner.height);
    f.render_widget(Paragraph::new(lines), Rect { height, ..inner });
    Rect {
        y: inner.y + height,
        height: inner.height - height,
        ..inner
    }
}

fn fork_source_label(parent: &str, width: u16) -> String {
    let label = format!("Forked from {parent}");
    if label.width() <= usize::from(width) {
        label
    } else {
        parent.to_owned()
    }
}

fn wrap_goal_line(line: Line<'_>, width: usize) -> Vec<Line<'static>> {
    let mut chars = Vec::new();
    let mut runs = Vec::new();
    for span in line.spans {
        let start = chars.len();
        chars.extend(span.content.chars());
        runs.push((start, chars.len(), line.style.patch(span.style)));
    }
    let mut ranges = Vec::new();
    let mut logical_start = 0;
    for end in 0..=chars.len() {
        if end == chars.len() || chars[end] == '\n' {
            ranges.extend(
                super::text::wrap_ranges(&chars[logical_start..end], width)
                    .into_iter()
                    .map(|(a, b)| (logical_start + a, logical_start + b)),
            );
            logical_start = end + 1;
        }
    }
    ranges
        .into_iter()
        .map(|(start, end)| {
            Line::from(
                runs.iter()
                    .filter_map(|&(a, b, style)| {
                        let (a, b) = (a.max(start), b.min(end));
                        (a < b).then(|| Span::styled(chars[a..b].iter().collect::<String>(), style))
                    })
                    .collect::<Vec<_>>(),
            )
        })
        .collect()
}

fn titles_key(groups: &[ChatGroup]) -> Vec<String> {
    groups
        .iter()
        .enumerate()
        .flat_map(|(index, group)| {
            group
                .sessions
                .iter()
                .map(move |session| format!("{index}|{}", session.session_id))
        })
        .collect()
}

fn build_titles(state_root: &Path, groups: &[ChatGroup]) -> (Vec<String>, Vec<Vec<String>>) {
    let mut homes = std::collections::HashMap::new();
    let key = titles_key(groups);
    let titles = groups
        .iter()
        .map(|group| {
            group
                .sessions
                .iter()
                .map(|session| chat_title(state_root, session, &mut homes))
                .collect()
        })
        .collect();
    (key, titles)
}

fn chat_title(
    state_root: &Path,
    session: &SessionSummary,
    homes: &mut std::collections::HashMap<String, Option<PathBuf>>,
) -> String {
    homes
        .entry(session.account.clone())
        .or_insert_with(|| {
            crate::accounts::get_account(state_root, &session.account).and_then(|a| a.home_path)
        })
        .clone()
        .and_then(|home| {
            crate::session_titles::get(
                state_root,
                session.provider,
                &session.account,
                &home,
                &session.session_id,
            )
        })
        .unwrap_or_else(|| crate::sessions::clean_preview(session.preview.as_deref(), 80))
}
