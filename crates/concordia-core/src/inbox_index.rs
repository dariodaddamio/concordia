use super::{dir, order, scan, trim, with_live, Item, Severity, Status, MAX_LISTED};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::SystemTime;

const WATCH_BATCH: usize = 16;

#[derive(Default)]
pub struct Snapshot {
    ready: bool,
    open: Vec<Item>,
    answered: HashMap<String, Vec<Item>>,
    closed: Vec<Item>,
    badge: usize,
    watching: Vec<String>,
}

impl Snapshot {
    fn load(root: &Path) -> Self {
        let mut snapshot = Self {
            ready: true,
            ..Self::default()
        };
        scan(root, |mut item| {
            if item.watches_evidence() {
                snapshot.watching.push(item.id.clone());
            }
            item.body = String::new();
            item.previews = Vec::new();
            item.links = Vec::new();
            item.options = Vec::new();
            item.answer = None;
            item.answer_history = Vec::new();
            item.video_gifs = Vec::new();
            item.media_notes = Vec::new();
            match item.status {
                Status::Open => {
                    snapshot.badge += usize::from(item.severity <= Severity::Blocking);
                    snapshot.open.push(item);
                }
                Status::Answered => snapshot
                    .answered
                    .entry(item.conversation.clone())
                    .or_default()
                    .push(item),
                _ => {
                    snapshot.closed.push(item);
                    if snapshot.closed.len() == MAX_LISTED * 2 {
                        trim(&mut snapshot.closed);
                    }
                }
            }
        });
        snapshot.open.sort_unstable_by(order);
        for items in snapshot.answered.values_mut() {
            items.sort_unstable_by(order);
        }
        trim(&mut snapshot.closed);
        snapshot.watching.sort_unstable();
        snapshot
    }

    pub fn badge(&self) -> usize {
        self.badge
    }

    pub fn is_ready(&self) -> bool {
        self.ready
    }

    pub(crate) fn pending_runs(&self, conversation: &str) -> std::collections::HashSet<&str> {
        self.open
            .iter()
            .filter(|item| item.conversation == conversation)
            .chain(self.answers(conversation))
            .map(|item| item.run.as_str())
            .collect()
    }

    pub fn answers(&self, conversation: &str) -> &[Item] {
        self.answered.get(conversation).map_or(&[], Vec::as_slice)
    }

    pub fn list(&self, closed: bool) -> Vec<Item> {
        let mut items = self
            .open
            .iter()
            .take(MAX_LISTED)
            .cloned()
            .collect::<Vec<_>>();
        let mut answers = self.answered.values().flatten().collect::<Vec<_>>();
        answers.sort_unstable_by(|a, b| order(a, b));
        items.extend(answers.into_iter().take(MAX_LISTED).cloned());
        if closed {
            items.extend(self.closed.iter().cloned());
        }
        with_live(items, std::iter::empty())
    }

    fn pending_media(&self) -> impl Iterator<Item = &Item> {
        self.open
            .iter()
            .chain(self.answered.values().flatten())
            .chain(&self.closed)
            .filter(|item| item.media_job.is_some())
    }
}

#[derive(Default)]
struct State {
    modified: Option<Option<SystemTime>>,
    loading: bool,
    snapshot: Arc<Snapshot>,
    watch_cursor: usize,
}

pub struct Index {
    root: PathBuf,
    state: Arc<Mutex<State>>,
}

impl Index {
    pub fn new(root: &Path) -> Self {
        static ROOTS: OnceLock<Mutex<HashMap<PathBuf, Weak<Mutex<State>>>>> = OnceLock::new();
        let mut roots = ROOTS.get_or_init(Default::default).lock().unwrap();
        roots.retain(|_, state| state.strong_count() > 0);
        let state = roots.get(root).and_then(Weak::upgrade).unwrap_or_else(|| {
            let state = Arc::new(Mutex::new(State::default()));
            roots.insert(root.to_owned(), Arc::downgrade(&state));
            state
        });
        Self {
            root: root.to_owned(),
            state,
        }
    }

    pub fn snapshot(&self) -> Arc<Snapshot> {
        self.state.lock().unwrap().snapshot.clone()
    }

    pub fn refresh(&self) {
        let mut state = self.state.lock().unwrap();
        if state.loading {
            return;
        }
        state.loading = true;
        let index = Self {
            root: self.root.clone(),
            state: self.state.clone(),
        };
        if std::thread::Builder::new()
            .name("inbox-index".into())
            .spawn(move || index.refresh_blocking())
            .is_err()
        {
            state.loading = false;
        }
    }

    pub(crate) fn fresh_snapshot(&self) -> Option<Arc<Snapshot>> {
        let modified = std::fs::metadata(dir(&self.root))
            .and_then(|meta| meta.modified())
            .ok();
        let state = self.state.lock().unwrap();
        (state.modified == Some(modified)).then(|| state.snapshot.clone())
    }

    pub(crate) fn refresh_blocking(&self) {
        let (snapshot, cursor) = {
            let mut state = self.state.lock().unwrap();
            let count = state.snapshot.watching.len();
            let cursor = state.watch_cursor.checked_rem(count).unwrap_or(0);
            state.watch_cursor = cursor + WATCH_BATCH;
            (state.snapshot.clone(), cursor)
        };
        let mut reopened = false;
        for id in snapshot
            .watching
            .iter()
            .cycle()
            .skip(cursor)
            .take(WATCH_BATCH.min(snapshot.watching.len()))
        {
            reopened |=
                super::read_current(&self.root, id).is_ok_and(|item| item.status == Status::Open);
        }
        let modified = std::fs::metadata(dir(&self.root))
            .and_then(|meta| meta.modified())
            .ok();
        let rebuild = reopened || self.state.lock().unwrap().modified != Some(modified);
        let snapshot = rebuild.then(|| Arc::new(Snapshot::load(&self.root)));
        let mut state = self.state.lock().unwrap();
        if let Some(snapshot) = snapshot {
            state.snapshot = snapshot;
            state.modified = Some(modified);
        }
        let snapshot = state.snapshot.clone();
        state.loading = false;
        drop(state);
        for item in snapshot.pending_media() {
            super::media::schedule(&self.root, item);
        }
    }
}
