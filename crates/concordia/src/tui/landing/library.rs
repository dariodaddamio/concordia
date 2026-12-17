use super::*;
use crate::chat_library::{self, Change, Entry};
use crate::native_memory::retrieval::{chat_content_match, ChatSearchScope};
use crate::native_memory::Binding;

type SearchCandidate = (SessionSummary, Option<Binding>);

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
    pub(super) query: String,
    pub(super) results: Vec<(SessionSummary, Option<String>)>,
    pub(super) status: String,
    pub(super) menu: Option<Menu>,
    search: Option<(mpsc::Receiver<SearchResult>, mpsc::Sender<()>, bool)>,
    older: Vec<SearchCandidate>,
    unavailable: usize,
    limited: bool,
    submitted: String,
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
    older: Vec<SearchCandidate>,
    unavailable: usize,
    limited: bool,
}

pub(super) struct Menu {
    pub(super) chat: SessionSummary,
    binding: Binding,
    pub(super) choices: Vec<(String, Option<Change>)>,
    pub(super) selected: usize,
    pub(super) moving: bool,
}

impl Library {
    pub(super) fn entry(&self, chat: &SessionSummary) -> Option<&Entry> {
        self.entries
            .iter()
            .find(|entry| same_chat(&entry.summary, chat))
    }

    pub(super) fn inventory(&self, recent: &[SessionSummary]) -> Vec<SessionSummary> {
        let mut chats = recent.to_vec();
        let ids: HashSet<_> = recent
            .iter()
            .map(|chat| {
                (
                    chat.provider,
                    chat.account.as_str(),
                    chat.session_id.as_str(),
                )
            })
            .collect();
        chats.extend(self.entries.iter().filter_map(|entry| {
            let chat = &entry.summary;
            (!ids.contains(&(
                chat.provider,
                chat.account.as_str(),
                chat.session_id.as_str(),
            )))
            .then(|| chat.clone())
        }));
        chats
    }

    pub(super) fn view_of(&self, chat: &SessionSummary, now: u128) -> View {
        match self.entry(chat) {
            Some(entry) if entry.archived => View::Archived,
            Some(entry) if entry.snoozed_until_ms > now => View::Snoozed,
            _ => View::Active,
        }
    }

    pub(super) fn append_query(&mut self, text: &str) {
        if self.search.is_some() {
            return;
        }
        for c in text.chars().filter(|c| !c.is_control()) {
            if self.query.len() + c.len_utf8() > 512 {
                break;
            }
            self.query.push(c);
        }
        self.results.clear();
        self.older.clear();
        self.unavailable = 0;
        self.limited = false;
        self.submitted.clear();
        self.status.clear();
    }

    pub(super) fn searched(&self) -> bool {
        !self.submitted.is_empty()
    }

    pub(super) fn can_search_older(&self) -> bool {
        !self.older.is_empty() && !self.busy()
    }

    pub(super) fn cancel_search(&mut self) {
        self.search = None;
        self.query.clear();
        self.append_query("");
    }

    pub(super) fn launch_search(&mut self, root: PathBuf, older: bool) {
        let query = self.query.trim().to_lowercase();
        if query.is_empty() || self.busy() || (older && !self.can_search_older()) {
            return;
        }
        let candidates = older.then(|| self.older.clone());
        let (tx, rx) = mpsc::channel();
        let (keep, cancel) = mpsc::channel();
        match std::thread::Builder::new()
            .name("concordia-chat-search".into())
            .spawn(move || {
                const CONTENT_CHATS: usize = 40;
                let inventory = match candidates {
                    Some(chats) => chats,
                    None => Library {
                        entries: chat_library::entries(&root),
                        ..Library::default()
                    }
                    .inventory(&scan_home_sessions(&root))
                    .into_iter()
                    .map(|chat| (chat, None))
                    .collect::<Vec<_>>(),
                };
                let deadline = Instant::now() + std::time::Duration::from_secs(4);
                let mut report = SearchResult::default();
                let mut checked = 0;
                for (chat, binding) in inventory {
                    if matches!(cancel.try_recv(), Err(mpsc::TryRecvError::Disconnected)) {
                        return;
                    }
                    if !older
                        && chat
                            .preview
                            .as_deref()
                            .is_some_and(|title| title.to_lowercase().contains(&query))
                    {
                        report.matches.push((chat, None));
                        continue;
                    }
                    if checked == CONTENT_CHATS || Instant::now() >= deadline {
                        if older {
                            report.limited = true;
                        } else {
                            report.older.push((chat, None));
                        }
                        continue;
                    }
                    checked += 1;
                    let scope = match (older, binding.is_some()) {
                        (false, _) => ChatSearchScope::Recent,
                        (true, true) => ChatSearchScope::Older,
                        (true, false) => ChatSearchScope::Extended,
                    };
                    let result = binding
                        .map_or_else(|| chat_library::binding(&root, &chat), Ok)
                        .and_then(|binding| {
                            chat_content_match(&root, &binding, &query, scope)
                                .map(|result| (result, binding))
                        });
                    match result {
                        Ok((result, binding)) => {
                            report.limited |= result.partial;
                            if let Some(hit) = result.hit {
                                let preview = excerpt(&hit, &query);
                                report.matches.push((chat, Some(preview)));
                            } else if result.has_older {
                                report.older.push((chat, Some(binding)));
                            }
                        }
                        Err(_) => report.unavailable += 1,
                    }
                }
                let _ = tx.send(report);
            }) {
            Ok(_) => {
                self.search = Some((rx, keep, older));
                self.submitted = self.query.clone();
                self.status = if older {
                    "Searching older history…"
                } else {
                    "Searching chat titles and recent messages…"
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
                let added = report.matches.len();
                self.results.extend(report.matches);
                self.older = report.older;
                self.limited |= report.limited;
                self.unavailable += report.unavailable;
                let count = self.results.len();
                let matches = if count == 1 { "match" } else { "matches" };
                self.status = if *older {
                    format!("{count} {matches} · {added} from older history")
                } else {
                    format!("{count} {matches} · Recent")
                };
                if self.unavailable > 0 {
                    self.status
                        .push_str(&format!(" · {} unreadable", self.unavailable));
                }
                if self.limited || !self.older.is_empty() {
                    self.status.push_str(" · Partial history");
                }
            }
            Err(mpsc::TryRecvError::Empty) => return false,
            Err(mpsc::TryRecvError::Disconnected) => {
                if !*older {
                    self.submitted.clear();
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
}

fn excerpt(text: &str, query: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = line.to_lowercase();
    let start = lower.find(query).unwrap_or(0);
    let preceding = lower[..start].chars().count().saturating_sub(12);
    let mut excerpt: String = line.chars().skip(preceding).take(100).collect();
    if preceding > 0 {
        excerpt.insert(0, '…');
    }
    excerpt
}

pub(super) fn menu(app: &mut App) {
    let Some(landing) = app.landing.as_mut() else {
        return;
    };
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
            landing.library.entries = chat_library::entries(&app.state_root);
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
