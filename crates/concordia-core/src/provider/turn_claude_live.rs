use super::*;
use serde_json::Value;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::atomic::AtomicUsize;
use std::sync::OnceLock;

const LINE_QUEUE: usize = 256;
const IDLE_LINES: usize = 512;

#[derive(Default)]
pub(super) struct Deferred {
    pub(super) tasks: HashSet<String>,
    pub(super) seen: HashSet<String>,
    pub(super) titles: HashMap<String, String>,
    pub(super) tools: HashMap<String, Option<String>>,
}

pub(super) struct Conn {
    pub(super) input: tokio::process::ChildStdin,
    pub(super) lines: mpsc::Receiver<Vec<u8>>,
    pub(super) pending: VecDeque<Vec<u8>>,
    pub(super) initialized: bool,
    pub(super) command_help: HashMap<String, String>,
    pub(super) deferred: Deferred,
    pub(super) last_compaction: Option<String>,
}

impl Conn {
    pub(super) fn new(
        input: tokio::process::ChildStdin,
        output: tokio::process::ChildStdout,
    ) -> Self {
        let (tx, lines) = mpsc::channel(LINE_QUEUE);
        tokio::spawn(async move {
            let mut reader = BufReader::new(output);
            let mut line = Vec::new();
            while let Ok(n) = read_line_bounded(&mut reader, &mut line).await {
                if n == 0 || n > LINE_MAX || tx.send(std::mem::take(&mut line)).await.is_err() {
                    break;
                }
            }
        });
        Conn {
            input,
            lines,
            pending: VecDeque::new(),
            initialized: false,
            command_help: HashMap::new(),
            deferred: Deferred::default(),
            last_compaction: None,
        }
    }

    pub(super) fn keep(&mut self, line: Vec<u8>) {
        if self.pending.len() == IDLE_LINES {
            self.pending.pop_front();
        }
        self.pending.push_back(line);
    }
}

type Key = (Option<PathBuf>, String);

pub(super) struct Live {
    key: Key,
    pub(super) fingerprint: String,
    pub(super) conn: Arc<tokio::sync::Mutex<Option<Conn>>>,
    pub(super) child: std::sync::Mutex<Option<tokio::process::Child>>,
    pub(super) pid: u32,
    pub(super) stderr: std::sync::Mutex<Option<tokio::task::JoinHandle<String>>>,
    pub(super) version: String,
    pub(super) cwd: PathBuf,
    pub(super) model: Option<String>,
    pub(super) standing_context: Option<String>,
    pub(super) turns: AtomicUsize,
    jobs: AtomicUsize,
    activity: AtomicBool,
    busy: AtomicBool,
    dead: AtomicBool,
    stop: std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
    tree: std::sync::Mutex<Option<crate::process_lifetime::ProcessTree>>,
}

pub(super) struct Spawned {
    pub(super) home: Option<PathBuf>,
    pub(super) session: String,
    pub(super) fingerprint: String,
    pub(super) child: tokio::process::Child,
    pub(super) tree: crate::process_lifetime::ProcessTree,
    pub(super) stderr: tokio::task::JoinHandle<String>,
    pub(super) version: String,
    pub(super) cwd: PathBuf,
    pub(super) model: Option<String>,
    pub(super) standing_context: Option<String>,
}

impl Live {
    pub(super) fn new(spawned: Spawned) -> Arc<Live> {
        Arc::new(Live {
            key: key(spawned.home.as_deref(), &spawned.session),
            fingerprint: spawned.fingerprint,
            conn: Arc::new(tokio::sync::Mutex::new(None)),
            pid: spawned.child.id().unwrap_or(0),
            child: std::sync::Mutex::new(Some(spawned.child)),
            stderr: std::sync::Mutex::new(Some(spawned.stderr)),
            version: spawned.version,
            cwd: spawned.cwd,
            model: spawned.model,
            standing_context: spawned.standing_context,
            turns: AtomicUsize::new(0),
            jobs: AtomicUsize::new(0),
            activity: AtomicBool::new(false),
            busy: AtomicBool::new(true),
            dead: AtomicBool::new(false),
            stop: std::sync::Mutex::new(None),
            tree: std::sync::Mutex::new(Some(spawned.tree)),
        })
    }

    pub(super) fn observe(&self, value: &Value) {
        if value["type"] == "system" && value["subtype"] == "background_tasks_changed" {
            if let Some(tasks) = value["tasks"].as_array() {
                self.jobs.store(tasks.len().min(999), Ordering::SeqCst);
            }
        }
    }

    pub(super) fn take_child(&self) -> Option<tokio::process::Child> {
        self.child.lock().ok().and_then(|mut slot| slot.take())
    }

    pub(super) fn return_child(&self, child: Option<tokio::process::Child>) {
        if let Ok(mut slot) = self.child.lock() {
            *slot = child;
        }
    }

    pub(super) fn take_stderr(&self) -> Option<tokio::task::JoinHandle<String>> {
        self.stderr.lock().ok().and_then(|mut slot| slot.take())
    }

    pub(super) fn release_tree(&self) {
        if let Ok(mut slot) = self.tree.lock() {
            slot.take();
        }
    }

    fn stop_watcher(&self) {
        if let Some(stop) = self.stop.lock().ok().and_then(|mut slot| slot.take()) {
            let _ = stop.send(());
        }
    }

    fn close(&self) {
        self.dead.store(true, Ordering::SeqCst);
        self.stop_watcher();
        kill_process_tree(self.pid);
        if let Some(mut child) = self.take_child() {
            let _ = child.start_kill();
            if let Ok(runtime) = tokio::runtime::Handle::try_current() {
                runtime.spawn(async move {
                    let _ = tokio::time::timeout(REAP_TIMEOUT, child.wait()).await;
                });
            }
        }
        if let Some(stderr) = self.take_stderr() {
            stderr.abort();
        }
        self.release_tree();
    }
}

fn registry() -> &'static std::sync::Mutex<HashMap<Key, Arc<Live>>> {
    static REGISTRY: OnceLock<std::sync::Mutex<HashMap<Key, Arc<Live>>>> = OnceLock::new();
    REGISTRY.get_or_init(Default::default)
}

fn key(home: Option<&Path>, session: &str) -> Key {
    (
        home.map(crate::workspace_paths::display_path),
        session.to_owned(),
    )
}

pub(super) fn fingerprint(launch: &crate::provider::launch::Launch, plan: &PlannedTurn) -> String {
    use sha2::{Digest, Sha256};
    let mut args = Vec::new();
    let mut iter = launch.args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--resume" || arg == "--session-id" {
            iter.next();
        } else {
            args.push(arg);
        }
    }
    let env: Vec<_> = plan
        .env
        .iter()
        .chain(&launch.env)
        .filter(|(name, _)| name != "CONCORDIA_PARENT_RUN" && name != "CONCORDIA_PARENT_ATTEMPT")
        .collect();
    let identity = serde_json::json!([launch.program, args, env, plan.cwd]).to_string();
    format!("{:x}", Sha256::digest(identity.as_bytes()))
}

pub(super) fn register(live: &Arc<Live>) {
    let previous = registry()
        .lock()
        .ok()
        .and_then(|mut map| map.insert(live.key.clone(), live.clone()));
    if let Some(previous) = previous.filter(|previous| !Arc::ptr_eq(previous, live)) {
        previous.close();
    }
}

pub(super) fn forget(live: &Arc<Live>) {
    if let Ok(mut map) = registry().lock() {
        if map
            .get(&live.key)
            .is_some_and(|known| Arc::ptr_eq(known, live))
        {
            map.remove(&live.key);
        }
    }
}

fn starts_turn(value: &Value) -> bool {
    match value["type"].as_str() {
        Some("system") => {
            value["subtype"] == "session_state_changed" && value["state"] == "running"
        }
        Some("assistant" | "stream_event" | "result" | "control_request") => true,
        _ => false,
    }
}

pub(super) enum Checkout {
    Ready(Arc<Live>, Conn),
    Busy,
    Missing,
}

pub(super) async fn checkout(
    home: Option<&Path>,
    session: &str,
    fingerprint: Option<&str>,
) -> Checkout {
    let key = key(home, session);
    let Some(live) = registry()
        .lock()
        .ok()
        .and_then(|map| map.get(&key).cloned())
    else {
        return Checkout::Missing;
    };
    if live.dead.load(Ordering::SeqCst)
        || fingerprint.is_some_and(|wanted| wanted != live.fingerprint)
    {
        forget(&live);
        live.close();
        return Checkout::Missing;
    }
    if live.busy.swap(true, Ordering::SeqCst) {
        return Checkout::Busy;
    }
    live.stop_watcher();
    let conn = live.conn.lock().await.take();
    match conn {
        Some(conn) if !live.dead.load(Ordering::SeqCst) => {
            live.activity.store(false, Ordering::SeqCst);
            Checkout::Ready(live, conn)
        }
        _ => {
            forget(&live);
            live.close();
            Checkout::Missing
        }
    }
}

pub(super) async fn checkin(live: Arc<Live>, conn: Conn) {
    live.turns.fetch_add(1, Ordering::SeqCst);
    let waiting = conn.pending.iter().any(|line| {
        serde_json::from_slice::<Value>(line).is_ok_and(|value| {
            live.observe(&value);
            starts_turn(&value)
        })
    });
    if waiting {
        *live.conn.lock().await = Some(conn);
        live.activity.store(true, Ordering::SeqCst);
        live.busy.store(false, Ordering::SeqCst);
        return;
    }
    let (stop, mut stopped) = tokio::sync::oneshot::channel();
    if let Ok(mut slot) = live.stop.lock() {
        *slot = Some(stop);
    }
    let mut guard = live.conn.clone().lock_owned().await;
    *guard = Some(conn);
    live.busy.store(false, Ordering::SeqCst);
    let watcher = live.clone();
    tokio::spawn(async move {
        let mut guard = guard;
        let ended = {
            let Some(conn) = guard.as_mut() else {
                return;
            };
            loop {
                tokio::select! {
                    biased;
                    _ = &mut stopped => break false,
                    line = conn.lines.recv() => match line {
                        None => break true,
                        Some(line) => {
                            let started = match serde_json::from_slice::<Value>(&line) {
                                Ok(value) => {
                                    watcher.observe(&value);
                                    starts_turn(&value)
                                }
                                Err(_) => false,
                            };
                            conn.keep(line);
                            if started {
                                watcher.activity.store(true, Ordering::SeqCst);
                                break false;
                            }
                        }
                    }
                }
            }
        };
        if ended {
            guard.take();
            drop(guard);
            forget(&watcher);
            watcher.close();
        }
    });
}

pub(super) fn discard(live: &Arc<Live>) {
    forget(live);
    live.dead.store(true, Ordering::SeqCst);
    live.busy.store(false, Ordering::SeqCst);
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LiveStatus {
    pub background_jobs: usize,
    pub started_by_provider: bool,
}

pub fn status(home: Option<&Path>, session: &str) -> Option<LiveStatus> {
    let live = registry()
        .lock()
        .ok()
        .and_then(|map| map.get(&key(home, session)).cloned())?;
    (!live.dead.load(Ordering::SeqCst)).then(|| LiveStatus {
        background_jobs: live.jobs.load(Ordering::SeqCst),
        started_by_provider: live.activity.load(Ordering::SeqCst)
            && !live.busy.load(Ordering::SeqCst),
    })
}

pub fn close(home: Option<&Path>, session: &str) {
    let live = registry()
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&key(home, session)));
    if let Some(live) = live {
        live.close();
    }
}

pub fn close_all() {
    let all: Vec<_> = registry()
        .lock()
        .map(|mut map| map.drain().map(|(_, live)| live).collect())
        .unwrap_or_default();
    for live in all {
        live.close();
    }
}
