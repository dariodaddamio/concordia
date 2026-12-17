use super::*;
use crate::chat_library::{self, Change, Entry};
use crate::native_memory::retrieval::{ChatSearch, ChatSearchScope};
use crate::native_memory::Binding;
use crate::tui::editor::Editor;
use std::collections::VecDeque;

type SearchCandidate = (SessionSummary, Option<Binding>);
const SEARCH_PAGE: usize = RECENT_CHATS;

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(super) enum View {
    #[default]
    Active,
    Snoozed,
    Archived,
    Search,
}

impl View {
    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Active => "Active",
            Self::Snoozed => "Snoozed",
            Self::Archived => "Archived",
            Self::Search => "Search",
        }
    }

    pub(super) fn next(self) -> Self {
        match self {
            Self::Active | Self::Search => Self::Snoozed,
            Self::Snoozed => Self::Archived,
            Self::Archived => Self::Active,
        }
    }

    pub(super) fn empty(self) -> &'static str {
        match self {
            Self::Active => "No active chats.",
            Self::Snoozed => "No snoozed chats.",
            Self::Archived => "No archived chats.",
            Self::Search => "No matching chats.",
        }
    }
}

#[derive(Default)]
pub(super) struct Library {
    pub(super) view: View,
    pub(super) entries: Vec<Entry>,
    revision: Option<u64>,
    pub(super) query: Editor,
    pub(super) results: Vec<(SessionSummary, Option<String>)>,
    pub(super) status: String,
    pub(super) menu: Option<Menu>,
    search: Option<(mpsc::Receiver<SearchResult>, mpsc::Sender<()>, bool)>,
    older: VecDeque<SearchCandidate>,
    pub(super) searched_chats: usize,
    pub(super) total_chats: usize,
    pub(super) unavailable: usize,
    pub(super) older_matches: Option<usize>,
    pub(super) inventory_limited: bool,
    history_limited: bool,
    submitted: bool,
    pub(super) expires: Option<u128>,
}

pub(in crate::tui) fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

pub(super) fn same_chat(a: &SessionSummary, b: &SessionSummary) -> bool {
    a.provider == b.provider && a.account == b.account && a.session_id == b.session_id
}

#[derive(Default)]
struct SearchResult {
    matches: Vec<(SessionSummary, Option<String>)>,
    older: VecDeque<SearchCandidate>,
    inventory: Option<(usize, bool)>,
    searched_chats: usize,
    unavailable: usize,
    history_limited: bool,
}

pub(super) struct Menu {
    pub(super) chat: SessionSummary,
    binding: Binding,
    pub(super) choices: Vec<(String, Option<Change>)>,
    pub(super) selected: usize,
    pub(super) moving: bool,
}

impl Library {
    pub(super) fn refresh_entries(&mut self, root: &Path) -> bool {
        let revision = chat_library::revision();
        if self.revision == Some(revision) {
            return false;
        }
        self.entries = chat_library::entries(root);
        self.revision = Some(revision);
        true
    }

    pub(super) fn entry(&self, chat: &SessionSummary) -> Option<&Entry> {
        self.entries
            .iter()
            .find(|entry| same_chat(&entry.summary, chat))
    }

    pub(super) fn inventory(&self, recent: &[SessionSummary]) -> Vec<SessionSummary> {
        let mut ids = HashSet::new();
        recent
            .iter()
            .chain(self.entries.iter().map(|entry| &entry.summary))
            .filter(|chat| {
                ids.insert((
                    chat.provider,
                    chat.account.as_str(),
                    chat.session_id.as_str(),
                ))
            })
            .cloned()
            .collect()
    }

    pub(super) fn view_of(&self, chat: &SessionSummary, now: u128) -> View {
        match self.entry(chat) {
            Some(entry) if entry.archived => View::Archived,
            Some(entry) if entry.snoozed_until_ms > now => View::Snoozed,
            _ => View::Active,
        }
    }

    pub(super) fn insert_query(&mut self, text: &str) {
        let mut room = 512usize.saturating_sub(
            self.query
                .chars()
                .iter()
                .copied()
                .map(char::len_utf8)
                .sum::<usize>(),
        );
        let text: String = crate::text_safe::terminal_safe(text)
            .chars()
            .map(|c| if c.is_whitespace() { ' ' } else { c })
            .take_while(|c| {
                if c.len_utf8() <= room {
                    room -= c.len_utf8();
                    true
                } else {
                    false
                }
            })
            .collect();
        self.edit_query(|editor| editor.insert_str(&text));
    }

    pub(super) fn edit_query(&mut self, edit: impl FnOnce(&mut Editor)) {
        let revision = self.query.revision();
        edit(&mut self.query);
        if revision != self.query.revision() {
            self.search = None;
            self.clear_results();
        }
    }

    fn clear_results(&mut self) {
        self.results.clear();
        self.older.clear();
        self.searched_chats = 0;
        self.total_chats = 0;
        self.unavailable = 0;
        self.older_matches = None;
        self.inventory_limited = false;
        self.history_limited = false;
        self.submitted = false;
        self.status.clear();
    }

    pub(super) fn searched(&self) -> bool {
        self.submitted
    }

    pub(super) fn can_search_older(&self) -> bool {
        !self.older.is_empty() && !self.busy()
    }

    pub(super) fn partial_history(&self) -> bool {
        self.history_limited
            || self.inventory_limited
            || self.unavailable > 0
            || !self.older.is_empty()
    }

    pub(super) fn cancel_search(&mut self) {
        self.search = None;
        self.query = Editor::default();
        self.clear_results();
    }

    pub(super) fn launch_search(&mut self, root: PathBuf, older: bool) {
        let query = Self::search_term(&self.query.text());
        if query.is_empty() || self.busy() || (older && !self.can_search_older()) {
            return;
        }
        let candidates = older.then(|| self.older.clone());
        let (tx, rx) = mpsc::channel();
        let (keep, cancel) = mpsc::channel();
        match std::thread::Builder::new()
            .name("concordia-chat-search".into())
            .spawn(move || {
                let cancelled =
                    || matches!(cancel.try_recv(), Err(mpsc::TryRecvError::Disconnected));
                let mut report = SearchResult::default();
                let mut pending = match candidates {
                    Some(chats) => chats,
                    None => {
                        let scan = crate::sessions::scan_saved_chats(&root, cancelled);
                        if cancelled() {
                            return;
                        }
                        let saved = scan
                            .records
                            .into_iter()
                            .map(|(chat, _)| chat)
                            .collect::<Vec<_>>();
                        let library = Library {
                            entries: chat_library::entries(&root),
                            ..Library::default()
                        };
                        let inventory = library.inventory(&saved);
                        report.inventory = Some((inventory.len(), scan.truncated));
                        inventory.into_iter().map(|chat| (chat, None)).collect()
                    }
                };
                let deadline = Instant::now() + std::time::Duration::from_secs(4);
                let mut search = ChatSearch::new(&root, &query);
                for checked in 0..SEARCH_PAGE {
                    if checked > 0 && Instant::now() >= deadline {
                        break;
                    }
                    let Some((chat, binding)) = pending.pop_front() else {
                        break;
                    };
                    if cancelled() {
                        return;
                    }
                    report.searched_chats += usize::from(binding.is_none());
                    if binding.is_none()
                        && chat
                            .preview
                            .as_deref()
                            .is_some_and(|title| Self::search_term(title).contains(&query))
                    {
                        report.matches.push((chat, None));
                        continue;
                    }
                    let scope = match (older, binding.is_some()) {
                        (false, _) => ChatSearchScope::Recent,
                        (true, true) => ChatSearchScope::Older,
                        (true, false) => ChatSearchScope::Extended,
                    };
                    let result = binding
                        .map_or_else(|| chat_library::binding(&root, &chat), Ok)
                        .and_then(|binding| {
                            search.find(&binding, scope).map(|result| (result, binding))
                        });
                    match result {
                        Ok((result, binding)) => {
                            report.history_limited |= result.partial;
                            if let Some(hit) = result.hit {
                                let preview = excerpt(&hit, &query);
                                report.matches.push((chat, Some(preview)));
                            } else if result.has_older {
                                report.older.push_back((chat, Some(binding)));
                            }
                        }
                        Err(_) => report.unavailable += 1,
                    }
                }
                pending.append(&mut report.older);
                report.older = pending;
                let _ = tx.send(report);
            }) {
            Ok(_) => {
                self.search = Some((rx, keep, older));
                self.submitted = true;
                self.status = if older {
                    "Searching older history…"
                } else {
                    "Searching recent chats…"
                }
                .into();
            }
            Err(error) => self.status = format!("Couldn't start chat search: {error}"),
        }
    }

    pub(super) fn poll_search(&mut self) -> bool {
        let Some((rx, _, older)) = self.search.as_ref() else {
            return false;
        };
        match rx.try_recv() {
            Ok(report) => {
                if *older {
                    self.older_matches =
                        Some(self.older_matches.unwrap_or_default() + report.matches.len());
                }
                if let Some((count, limited)) = report.inventory {
                    self.total_chats = count;
                    self.inventory_limited = limited;
                }
                self.results.extend(report.matches);
                self.older = report.older;
                self.history_limited |= report.history_limited;
                self.searched_chats += report.searched_chats;
                self.unavailable += report.unavailable;
                self.status.clear();
            }
            Err(mpsc::TryRecvError::Empty) => return false,
            Err(mpsc::TryRecvError::Disconnected) => {
                if !*older {
                    self.submitted = false;
                }
                self.status = "Chat search stopped. Try again.".into();
            }
        }
        self.search = None;
        true
    }

    pub(super) fn busy(&self) -> bool {
        self.search.is_some()
    }

    pub(super) fn search_term(text: &str) -> String {
        text.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase()
    }
}

pub(super) fn excerpt(text: &str, query: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = line.to_lowercase();
    let query = query.split_whitespace().collect::<Vec<_>>().join(" ");
    let start = lower.find(&query).unwrap_or(0);
    let mut folded_bytes = 0;
    let start = line
        .char_indices()
        .find_map(|(offset, ch)| {
            folded_bytes += ch.to_lowercase().map(char::len_utf8).sum::<usize>();
            (folded_bytes > start).then_some(offset)
        })
        .unwrap_or(0);
    line[start..].chars().take(100).collect()
}

pub(super) fn menu(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    if landing.library.busy() {
        return;
    }
    let Some(chat) = landing.selected_chat().cloned() else {
        return;
    };
    let binding = match chat_library::binding(&app.state_root, &chat) {
        Ok(binding) => binding,
        Err(error) => {
            landing.library.status = format!("Chat actions unavailable: {error}");
            return;
        }
    };
    let pinned = landing
        .library
        .entry(&chat)
        .is_some_and(|entry| entry.pinned);
    let mut choices = vec![(
        if pinned { "Unpin" } else { "Pin" }.into(),
        Some(Change::Pin(!pinned)),
    )];
    match landing.library.view_of(&chat, now_ms()) {
        View::Archived => choices.push(("Restore".into(), Some(Change::Restore))),
        View::Snoozed => {
            choices.push(("Wake now".into(), Some(Change::Restore)));
            choices.push(("Archive".into(), Some(Change::Archive)));
        }
        _ => {
            choices.push((
                "Snooze for 1 hour".into(),
                Some(Change::SnoozeUntil(3_600_000)),
            ));
            choices.push((
                "Snooze for 1 day".into(),
                Some(Change::SnoozeUntil(86_400_000)),
            ));
            choices.push(("Archive".into(), Some(Change::Archive)));
        }
    }
    choices.push(("Move to workspace group…".into(), None));
    landing.library.menu = Some(Menu {
        chat,
        binding,
        choices,
        selected: 0,
        moving: false,
    });
}

pub(super) fn choose(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
    let Some(mut menu) = landing.library.menu.take() else {
        return;
    };
    let (label, change) = menu.choices[menu.selected].clone();
    let Some(change) = change else {
        let mut folders = BTreeMap::new();
        let chats = landing.library.inventory(&landing.all_sessions);
        for group in group_sessions(chats, &app.cwd) {
            if let Some(root) = group.root.filter(|root| root.is_dir()) {
                folders.insert(root, group.folder);
            }
        }
        let cwd = crate::workspace_paths::display_path(&project_root(&app.cwd));
        folders.entry(cwd.clone()).or_insert_with(|| {
            cwd.file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        });
        menu.choices = vec![("Original workspace".into(), Some(Change::Move(None)))];
        menu.choices.extend(
            folders
                .into_iter()
                .map(|(path, name)| (name, Some(Change::Move(Some(path))))),
        );
        menu.selected = 0;
        menu.moving = true;
        landing.library.menu = Some(menu);
        return;
    };
    let change = match change {
        Change::SnoozeUntil(duration) => Change::SnoozeUntil(now_ms().saturating_add(duration)),
        change => change,
    };
    match chat_library::change(&app.state_root, &menu.binding, &menu.chat, change) {
        Ok(()) => {
            landing.library.refresh_entries(&app.state_root);
            landing.library.status = if menu.moving {
                format!("Moved to {label}")
            } else {
                match label.as_str() {
                    "Pin" => "Chat pinned",
                    "Unpin" => "Chat unpinned",
                    "Archive" => "Chat archived",
                    "Restore" => "Chat restored",
                    "Wake now" => "Chat awake",
                    _ => "Chat snoozed",
                }
                .into()
            };
            refresh_groups(app);
        }
        Err(error) => landing.library.status = format!("Chat change failed: {error}"),
    }
}
