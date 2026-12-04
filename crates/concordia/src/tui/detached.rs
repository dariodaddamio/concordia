use super::{input_stream::WakeHandle, native_window, workspace, App, Hits};
use crossterm::event::{Event, KeyCode, KeyModifiers};
use ratatui::Terminal;
use std::{
    collections::BTreeMap,
    io,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError},
        Arc,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

type WindowKey = (uuid::Uuid, u32);

enum Message {
    Input(WindowKey, u64, native_window::NativeEvent),
    Closed(WindowKey, u64),
}

struct FileWindow {
    terminal: Terminal<native_window::WindowBackend>,
    stop: Arc<AtomicBool>,
    input: Option<JoinHandle<()>>,
    generation: u64,
}

impl Drop for FileWindow {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(input) = self.input.take() {
            let _ = input.join();
        }
    }
}

pub(super) struct DetachedWindows {
    windows: BTreeMap<WindowKey, FileWindow>,
    sender: SyncSender<Message>,
    receiver: Receiver<Message>,
    wake: WakeHandle,
    next_generation: u64,
}

impl DetachedWindows {
    pub(super) fn new(wake: WakeHandle) -> Self {
        let (sender, receiver) = mpsc::sync_channel(256);
        Self {
            windows: BTreeMap::new(),
            sender,
            receiver,
            wake,
            next_generation: 0,
        }
    }

    fn open(&mut self, key: WindowKey, title: String) -> io::Result<()> {
        self.next_generation = self.next_generation.wrapping_add(1);
        let generation = self.next_generation;
        let (backend, receiver) = native_window::open_named(title)?;
        let mut terminal = Terminal::new(backend)?;
        terminal.clear()?;
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let sender = self.sender.clone();
        let wake = self.wake.clone();
        let input = thread::Builder::new()
            .name(format!("concordia-file-input-{}-{}", key.0, key.1))
            .spawn(move || {
                while !stopped.load(Ordering::Acquire) {
                    let message = match receiver.recv_timeout(Duration::from_millis(25)) {
                        Ok(event) => Message::Input(key, generation, event),
                        Err(RecvTimeoutError::Timeout) => continue,
                        Err(RecvTimeoutError::Disconnected) => {
                            send(&sender, Message::Closed(key, generation), &stopped, &wake);
                            break;
                        }
                    };
                    if !send(&sender, message, &stopped, &wake) {
                        break;
                    }
                }
            })?;
        self.windows.insert(
            key,
            FileWindow {
                terminal,
                stop,
                input: Some(input),
                generation,
            },
        );
        Ok(())
    }

    pub(super) fn sync(&mut self, owner: uuid::Uuid, app: &mut App) {
        let ids = app.workspace.detached_ids();
        self.windows
            .retain(|(tab, id), _| *tab != owner || ids.contains(id));
        for id in ids {
            let key = (owner, id);
            if !self.windows.contains_key(&key) {
                let title = app
                    .workspace
                    .detached_title(id, &app.cwd)
                    .unwrap_or_else(|| "Concordia".into());
                if let Err(error) = self.open(key, title) {
                    app.workspace.request_dock(id);
                    app.flash(format!("Could not open file window: {error}"));
                }
            }
        }
    }

    pub(super) fn retain_tabs(&mut self, owners: &[uuid::Uuid]) {
        self.windows.retain(|(owner, _), _| owners.contains(owner));
    }

    pub(super) fn drain(
        &mut self,
        mut dispatch: impl FnMut(uuid::Uuid, u32, Option<Event>),
    ) -> bool {
        let mut changed = false;
        for _ in 0..1024 {
            let Ok(message) = self.receiver.try_recv() else {
                break;
            };
            let (key, generation, event) = match message {
                Message::Closed(key, generation) => {
                    if self
                        .windows
                        .get(&key)
                        .is_some_and(|window| window.generation == generation)
                    {
                        dispatch(key.0, key.1, None);
                    }
                    changed = true;
                    continue;
                }
                Message::Input(key, generation, native_window::NativeEvent::Close) => (
                    key,
                    generation,
                    Event::Key(crossterm::event::KeyEvent::new(
                        KeyCode::Char('w'),
                        KeyModifiers::CONTROL,
                    )),
                ),
                Message::Input(key, generation, native_window::NativeEvent::Event(event)) => {
                    (key, generation, event)
                }
                Message::Input(
                    key,
                    generation,
                    native_window::NativeEvent::MouseUp { event, .. },
                ) => (key, generation, Event::Mouse(event)),
                Message::Input(_key, _generation, native_window::NativeEvent::Attention(_)) => {
                    continue;
                }
            };
            if !self
                .windows
                .get(&key)
                .is_some_and(|window| window.generation == generation)
            {
                continue;
            }
            dispatch(key.0, key.1, Some(event));
            changed = true;
        }
        changed
    }

    pub(super) fn draw(&mut self, owner: uuid::Uuid, app: &mut App) -> Vec<(u32, String)> {
        let mut failed = Vec::new();
        for (&key, window) in &mut self.windows {
            if key.0 != owner {
                continue;
            }
            let id = key.1;
            let mut hits = Hits::default();
            let result = (|| -> io::Result<()> {
                if let Some(title) = app.workspace.detached_title(id, &app.cwd) {
                    window.terminal.backend_mut().set_title(&title)?;
                }
                window.terminal.autoresize()?;
                window.terminal.draw(|frame| {
                    workspace::draw_window(frame, app, id, &mut hits);
                    super::theme::apply(frame.buffer_mut(), app.no_color, true);
                })?;
                if let Some(pane) = hits.workspace_panes.into_iter().find(|pane| pane.id == id) {
                    if let Some(target) = app.workspace.panes.iter_mut().find(|p| p.id == id) {
                        *target = pane;
                    }
                }
                Ok(())
            })();
            if let Err(error) = result {
                failed.push((key, error));
            }
        }
        let errors = failed
            .iter()
            .map(|(key, error)| (key.1, error.to_string()))
            .collect();
        for (key, _) in failed {
            self.windows.remove(&key);
        }
        errors
    }
}

fn send(
    sender: &SyncSender<Message>,
    mut message: Message,
    stopped: &AtomicBool,
    wake: &WakeHandle,
) -> bool {
    while !stopped.load(Ordering::Acquire) {
        match sender.try_send(message) {
            Ok(()) => {
                wake.wake();
                return true;
            }
            Err(TrySendError::Disconnected(_)) => return false,
            Err(TrySendError::Full(pending)) => message = pending,
        }
        thread::sleep(Duration::from_millis(2));
    }
    false
}
