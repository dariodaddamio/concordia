use super::*;
#[path = "file_editor.rs"]
mod file_editor;
#[path = "window_session.rs"]
mod window_session;
pub fn run_file_editor(arguments: &[String]) -> Result<()> {
    file_editor::run(arguments)
}

pub async fn run_chat_tui() -> Result<()> {
    run_chat_ui(false).await
}

#[cfg(windows)]
pub async fn run_chat_window() -> Result<()> {
    run_chat_ui(true).await
}

struct RunTab {
    chat_lease: Option<chat_ownership::Lease>,
    conversation_lease: Option<chat_ownership::Lease>,
    id: uuid::Uuid,
    home_origin: Option<uuid::Uuid>,
    app: App,
    hits: Hits,
    turn_tx: mpsc::UnboundedSender<String>,
    turn_rx: mpsc::UnboundedReceiver<String>,
    done_tx: mpsc::UnboundedSender<TurnOutcome>,
    done_rx: mpsc::UnboundedReceiver<TurnOutcome>,
    pending_done: Option<TurnOutcome>,
    handle_tx: mpsc::UnboundedSender<Arc<RunningTurn>>,
    handle_rx: mpsc::UnboundedReceiver<Arc<RunningTurn>>,
    progress_tx: mpsc::Sender<TurnProgress>,
    progress_rx: mpsc::Receiver<TurnProgress>,
    live_binding: Option<LiveBinding>,
}

#[derive(Clone, PartialEq, Eq)]
struct LiveBinding {
    home: Option<std::path::PathBuf>,
    session: String,
    identity: String,
}

impl LiveBinding {
    fn of(app: &App) -> Option<Self> {
        let session = app
            .native_session_id
            .clone()
            .filter(|_| app.provider == ProviderKind::Claude)?;
        Some(Self {
            home: app.home_path.clone(),
            session,
            identity: format!("{}\n{}\n{}", app.account, app.model, app.cwd.display()),
        })
    }

    fn close(&self) {
        crate::provider::turn::close_claude_live(self.home.as_deref(), &self.session);
    }
}

impl RunTab {
    fn new(app: App) -> Self {
        let mut app = app;
        app.ensure_recovery_lease();
        let (turn_tx, turn_rx) = mpsc::unbounded_channel();
        let (done_tx, done_rx) = mpsc::unbounded_channel();
        let (handle_tx, handle_rx) = mpsc::unbounded_channel();
        let (progress_tx, progress_rx) = mpsc::channel(1024);
        Self {
            chat_lease: None,
            conversation_lease: None,
            id: uuid::Uuid::new_v4(),
            home_origin: None,
            app,
            hits: Hits::default(),
            turn_tx,
            turn_rx,
            done_tx,
            done_rx,
            pending_done: None,
            handle_tx,
            handle_rx,
            progress_tx,
            progress_rx,
            live_binding: None,
        }
    }

    fn shut_down(&mut self) {
        self.app.local_terminal.stop();
        self.app.persist_draft_now();
        self.handle_rx.close();
        while let Ok(handle) = self.handle_rx.try_recv() {
            handle.cancel();
        }
        if let Some(cancel) = self.app.preparing_cancel.take() {
            cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        if let Some(h) = self.app.cancel_handle.take() {
            h.cancel();
        }
        self.app.cancel_all_delegates();
        if let Some(binding) = self
            .live_binding
            .take()
            .or_else(|| LiveBinding::of(&self.app))
        {
            binding.close();
        }
        self.chat_lease = None;
        self.conversation_lease = None;
    }

    fn reopen_handle_receiver(&mut self) {
        let (sender, receiver) = mpsc::unbounded_channel();
        self.handle_tx = sender;
        self.handle_rx = receiver;
    }

    fn acquire_chat_ownership(&mut self) -> Result<(), String> {
        let conversation = chat_ownership::Key::conversation(&self.app);
        let next_conversation =
            if self.conversation_lease.as_ref().map(|lease| lease.key()) != Some(&conversation) {
                Some(chat_ownership::Lease::acquire(
                    &self.app.state_root,
                    &conversation,
                )?)
            } else {
                None
            };
        let key = chat_ownership::Key::for_app(&self.app);
        if self.app.native_session_id.is_some() && key.is_none() {
            return Err("The chat's exact native account/home identity is unavailable.".into());
        }
        let changed = self.chat_lease.as_ref().map(|lease| lease.key()) != key.as_ref();
        let next_native = if changed {
            key.as_ref()
                .map(|key| chat_ownership::Lease::acquire(&self.app.state_root, key))
                .transpose()?
        } else {
            None
        };
        if let Some(lease) = next_conversation {
            self.conversation_lease = Some(lease);
        }
        if changed {
            self.chat_lease = next_native;
        }
        Ok(())
    }

    fn refresh_chat_ownership(&mut self) -> bool {
        let error = self.acquire_chat_ownership().err();
        self.app.inbox_chat_owned = error.is_none() && self.conversation_lease.is_some();
        if error == self.app.chat_ownership_error {
            return false;
        }
        if let Some(message) = &error {
            if self.app.busy
                && (self.app.cancel_handle.is_some() || self.app.preparing_cancel.is_some())
            {
                self.app.request_cancel();
            }
            self.app
                .push_system(format!("{message} Sending is blocked; saved work is kept."));
        }
        self.app.chat_ownership_error = error;
        true
    }
}

fn focus_inbox_chat(tabs: &mut tabs::TabSet<RunTab>, item_id: &str) -> bool {
    let index = tabs
        .tabs
        .iter()
        .position(|tab| tab.app.needs_you.items().any(|item| item.id == item_id));
    if let Some(index) = index {
        tabs.active = index;
        tabs.active_mut().app.focus_needs_you_item(item_id);
    } else {
        tabs.active_mut()
            .app
            .flash("The asking chat is no longer waiting.");
    }
    true
}

fn refresh_inbox_tabs(tabs: &mut tabs::TabSet<RunTab>) {
    let live = tabs
        .tabs
        .iter()
        .filter(|tab| tab.id != tabs.active().id)
        .flat_map(|tab| {
            tab.app
                .needs_you
                .items()
                .filter(|item| item.is_actionable())
                .cloned()
        })
        .collect();
    let paused = tabs
        .tabs
        .iter()
        .filter(|tab| tab.app.queue.paused)
        .flat_map(|tab| &tab.app.queue.items)
        .filter_map(|prompt| crate::inbox::prompt_receipt(prompt).map(str::to_owned))
        .collect();
    let open_chats = tabs
        .tabs
        .iter()
        .map(|tab| tab.app.deleg.d.conversation_id().to_owned())
        .collect();
    let app = &mut tabs.active_mut().app;
    inbox_ui::set_tab_items(app, live, paused, open_chats);
}

impl tabs::TabState for RunTab {
    fn needs_close_confirmation(&self) -> bool {
        tabs::TabState::needs_close_confirmation(&self.app)
    }

    fn can_evict_closed(&self) -> bool {
        self.pending_done.is_none()
            && self.progress_rx.is_empty()
            && self.done_rx.is_empty()
            && self.handle_rx.is_empty()
            && self.turn_rx.is_empty()
            && tabs::TabState::can_evict_closed(&self.app)
    }
}

fn tab_labels(tabs: &tabs::TabSet<RunTab>) -> Vec<TabChip> {
    if tabs.has_multiple() {
        let multiple_homes = tabs.tabs.iter().filter(|tab| tab.app.is_home_tab()).count() > 1;
        let mut home_number = 0;
        tabs.tabs
            .iter()
            .map(|tab| {
                let mut chip = tab.app.tab_chip();
                if multiple_homes && tab.app.is_home_tab() {
                    home_number += 1;
                    let workspace = tab.app.cwd.file_name().and_then(|name| name.to_str());
                    chip.title = match workspace {
                        Some(workspace) => format!("Home {home_number} · {workspace}"),
                        None => format!("Home {home_number}"),
                    };
                }
                chip
            })
            .collect()
    } else {
        Vec::new()
    }
}

fn new_tab_app(state_root: &Path, cwd: &Path, use_window: bool) -> App {
    let cwd = if cfg!(windows) {
        crate::workspace_paths::display_path(cwd)
    } else {
        cwd.to_path_buf()
    };
    let mut app = App::new(state_root.to_path_buf(), cwd);
    app.refresh_binding();
    app.background_update_checks = true;
    app.install_update_on_launch = crate::config::for_root(state_root)
        .updates
        .install_on_launch;
    app.prior_provider = app.provider;
    app.prior_account = app.account.clone();
    app.prior_home = app.continuity_home();
    app.workspace.set_native_windows(use_window);
    app
}

fn navigate_home(tabs: &mut tabs::TabSet<RunTab>, state_root: &Path, cwd: &Path, use_window: bool) {
    let current = &tabs.active().app;
    if landing::can_host_home(current)
        && (current.landing.is_some()
            || (!tabs::TabState::needs_close_confirmation(current)
                && current.composer_images().count() == 0
                && !current.composer_images().importing()))
    {
        landing::open_home_tab(&mut tabs.active_mut().app);
        return;
    }
    let origin = tabs.active().id;
    if let Some(index) = tabs
        .tabs
        .iter()
        .position(|tab| tab.app.landing.is_some() && landing::can_host_home(&tab.app))
    {
        tabs.active = index;
    } else {
        tabs.add(RunTab::new(new_tab_app(state_root, cwd, use_window)));
    }
    landing::open_home_tab(&mut tabs.active_mut().app);
    tabs.active_mut().home_origin = Some(origin);
}

fn return_from_home(tabs: &mut tabs::TabSet<RunTab>) {
    let origin = tabs.active_mut().home_origin.take();
    if let Some(index) = origin.and_then(|id| tabs.tabs.iter().position(|tab| tab.id == id)) {
        tabs.active = index;
    } else {
        landing::close(&mut tabs.active_mut().app);
    }
}

fn matches_resume(app: &App, request: &session_ui::ResumeRequest) -> bool {
    if chat_ownership::Key::for_app(app).as_ref() == Some(&request.key) {
        return true;
    }
    request.task.as_ref().is_some_and(|task| {
        app.task_id.as_ref() == Some(task)
            && app.account == request.account
            && get_account(&app.state_root, &request.account).is_some_and(|account| {
                account.provider == app.provider
                    && account.home_path.as_ref().zip(app.home_path.as_ref()).is_some_and(
                        |(registered, home)| {
                            matches!((std::fs::canonicalize(registered), std::fs::canonicalize(home)),
                                (Ok(left), Ok(right)) if left == right)
                        },
                    )
            })
    })
}

fn show_existing_chat(app: &mut App) {
    if !landing::editing_goal(app) {
        landing::close(app);
    }
    app.show_fork_parent();
    app.flash("This chat is already open; switched to its owning tab.");
}

fn resume_in_tabs(
    tabs: &mut tabs::TabSet<RunTab>,
    request: session_ui::ResumeRequest,
    state_root: &Path,
    native: bool,
) {
    match chat_ownership::Key::for_resume(state_root, &request.account, &request.session) {
        Ok(current) if current == request.key => {}
        _ => {
            tabs.active_mut().app.push_system("resume unavailable: the selected account/home changed; existing chats and drafts were kept");
            return;
        }
    }
    if let Some(index) = tabs
        .tabs
        .iter()
        .position(|tab| matches_resume(&tab.app, &request))
    {
        tabs.active = index;
        show_existing_chat(&mut tabs.active_mut().app);
        return;
    }

    if tabs
        .tabs
        .iter()
        .any(|tab| tab.app.local_terminal.owns_fork(&request.key))
    {
        tabs.active_mut().app.push_system(
            "This chat is open in the Claude fork terminal. In the parent tab, use F11 to show it and Ctrl+Shift+W to close it.",
        );
        return;
    }

    if let Err(error) = chat_ownership::Lease::check_resume_writer(state_root, &request.key) {
        tabs.active_mut().app.push_system(format!(
            "Cannot open this chat yet: {error}. Existing drafts were kept."
        ));
        return;
    }
    if let Some(index) = tabs
        .closed
        .iter()
        .position(|tab| matches_resume(&tab.app, &request))
    {
        if let Err(error) = tabs.closed[index].acquire_chat_ownership() {
            tabs.active_mut().app.push_system(error);
            return;
        }
        let mut tab = tabs.closed.remove(index);
        tab.reopen_handle_receiver();
        show_existing_chat(&mut tab.app);
        tabs.add(tab);
        return;
    }

    let expected_workspace = if let Some(path) = request.workspace.as_deref() {
        let canonical = if path.is_absolute() {
            path.canonicalize().ok().filter(|path| path.is_dir())
        } else {
            None
        };
        let Some(canonical) = canonical else {
            tabs.active_mut()
                .app
                .push_system("Cannot open this chat: its original workspace is unavailable.");
            return;
        };
        Some(canonical)
    } else {
        None
    };

    let native_lease = match chat_ownership::Lease::acquire(state_root, &request.key) {
        Ok(lease) => lease,
        Err(error) => {
            tabs.active_mut().app.push_system(error);
            return;
        }
    };
    let app = &tabs.active().app;
    let has_work = tabs::TabState::needs_close_confirmation(app)
        || app.native_session_id.is_some()
        || !app.native_sources.is_empty()
        || app.task_id.is_some()
        || app.keep.turn_recovery_notice
        || app.continuation.waiting()
        || app.session_ui.loading()
        || app.messages.iter().any(|message| {
            matches!(
                message.role,
                MsgRole::User | MsgRole::Assistant | MsgRole::Card | MsgRole::Thinking
            )
        });
    let current_workspace = app.cwd.canonicalize().unwrap_or_else(|_| app.cwd.clone());
    if has_work
        || expected_workspace
            .as_ref()
            .is_some_and(|workspace| *workspace != current_workspace)
    {
        let cwd = request.workspace.as_deref().unwrap_or(&app.cwd);
        let mut app = new_tab_app(state_root, cwd, native);
        if app.resume_session_in_workspace(&request.account, &request.session, expected_workspace) {
            app.task_id = request.task;
            let mut tab = RunTab::new(app);
            tab.chat_lease = Some(native_lease);
            if let Err(error) = tab.acquire_chat_ownership() {
                tabs.active_mut().app.push_system(error);
                return;
            }
            tabs.add(tab);
        } else {
            tabs.active_mut().app.push_system(
                "Could not open the selected chat; the current conversation and draft were kept.",
            );
        }
    } else {
        let tab = tabs.active_mut();
        if tab.app.resume_session_in_workspace(
            &request.account,
            &request.session,
            expected_workspace,
        ) {
            tab.app.task_id = request.task;
            tab.chat_lease = Some(native_lease);
            if let Err(error) = tab.acquire_chat_ownership() {
                tab.app.chat_ownership_error = Some(error.clone());
                tab.app.push_system(error);
            }
        }
    }
}

#[cfg(test)]
pub(super) fn inspect_requested_resume(mut app: App, inspect: impl FnOnce(&mut App)) {
    let request = app
        .session_ui
        .resume_request
        .take()
        .expect("queued resume request");
    let root = app.state_root.clone();
    let mut tabs = tabs::TabSet::new(RunTab::new(app));
    resume_in_tabs(&mut tabs, request, &root, false);
    inspect(&mut tabs.active_mut().app);
    assert!(
        tabs.tabs
            .iter_mut()
            .all(|tab| tab.turn_rx.try_recv().is_err()),
        "history navigation must not dispatch a model turn"
    );
}

fn confirm_and_close_tab(
    tabs: &mut tabs::TabSet<RunTab>,
    close_armed: &mut Option<(uuid::Uuid, Instant)>,
    prompt: &str,
) {
    let owner = tabs.active().id;
    let confirmed =
        close_armed.is_some_and(|(id, at)| id == owner && at.elapsed() < Duration::from_secs(3));
    if tabs.needs_close_confirmation() && !confirmed {
        *close_armed = Some((owner, Instant::now()));
        tabs.active_mut().app.flash(prompt);
        return;
    }
    tabs.active_mut().shut_down();
    tabs.active_mut().app.flash = None;
    if tabs.tabs.len() > 1 {
        if let Some(lease) = &tabs.active().app.keep.lease {
            let _ = lease.dismiss_current();
        }
    }
    tabs.close(true);
    *close_armed = None;
}

async fn run_chat_ui(use_window: bool) -> Result<()> {
    if use_window {
        theme::set_native_window();
    }
    let state_root = default_store_root();
    let _ = std::thread::Builder::new()
        .name("concordia-shortcut-check".into())
        .spawn(|| {
            if let Err(error) = crate::update::sync_owned_shortcuts() {
                crate::logging::warn(&format!("shortcut check failed: {error:#}"));
            }
        });
    crate::logging::init(&state_root);
    ensure_default_selection(&state_root)?;
    crate::config::loaded();
    let cwd = std::env::current_dir()?;

    let (mut saved_window, mut tabs) = window_session::open(&state_root, &cwd, use_window);
    let install_update_on_launch = crate::config::for_root(&state_root)
        .updates
        .install_on_launch;
    for tab in &mut tabs.tabs {
        tab.app.background_update_checks = true;
        tab.app.install_update_on_launch = install_update_on_launch;
    }
    tabs.active_mut().app.compat_rx = Some(crate::provider::compat::start_real_detection(
        state_root.clone(),
    ));
    let terminal_restore = (!use_window).then(TerminalRestoreGuard::new);
    let (backend, mut terminal_input) = if use_window {
        #[cfg(windows)]
        {
            let (backend, events) = native_window::open_with_state_root(state_root.clone())?;
            let input = input_stream::InputStream::from_native(events)?;
            unsafe {
                windows_sys::Win32::System::Console::FreeConsole();
            }
            (display_backend::DisplayBackend::Window(backend), input)
        }
        #[cfg(not(windows))]
        anyhow::bail!("Native windows are available on Windows")
    } else {
        enable_raw_mode()?;
        let mut output = stdout();
        execute!(output, EnterAlternateScreen)?;
        let _ = execute!(
            output,
            EnableMouseCapture,
            EnableBracketedPaste,
            EnableFocusChange
        );
        let _ = execute!(
            output,
            PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::REPORT_EVENT_TYPES)
        );
        let backend = ratatui::backend::CrosstermBackend::new(output);
        (
            display_backend::DisplayBackend::Terminal(backend),
            input_stream::InputStream::spawn()?,
        )
    };
    let default_hook = std::panic::take_hook();
    let panic_restore = terminal_restore
        .as_ref()
        .map(|restore| restore.0.clone())
        .unwrap_or_else(|| Arc::new(std::sync::atomic::AtomicBool::new(false)));
    std::panic::set_hook(Box::new(move |info| {
        if panic_restore.load(std::sync::atomic::Ordering::Acquire) {
            let _ = execute!(
                std::io::stdout(),
                LeaveAlternateScreen,
                crossterm::cursor::Show
            );
        }
        persist::flush_on_panic();
        crate::logging::error(&format_panic_log_line(info.payload(), info.location()));
        eprintln!(
            "Concordia crashed; details are in {}",
            crate::logging::log_path(&default_store_root()).display()
        );
        default_hook(info);
    }));
    let mut terminal = Terminal::new(backend)?;
    terminal.clear()?;
    let app = &mut tabs.active_mut().app;
    update_ui::show_startup(app);
    crate::logging::info(&format!(
        "start {} exe={}",
        crate::version::version_line(),
        std::env::current_exe()
            .map(|p| p.display().to_string())
            .unwrap_or_default()
    ));
    if install_update_on_launch {
        app.start_background_update();
    } else {
        app.start_job(JobKind::Check);
    }
    #[cfg(windows)]
    let wake_handle = terminal_input.wake_handle();
    #[cfg(windows)]
    let install_watcher =
        crate::install_watch::start(crate::update::install_bin_dir().join("concordia.exe"), {
            let wake_handle = wake_handle.clone();
            move || wake_handle.wake()
        });
    #[cfg(windows)]
    let mut detached_windows =
        use_window.then(|| detached::DetachedWindows::new(terminal_input.wake_handle()));

    let tick_rate = Duration::from_millis(200);
    let mut last_tick = Instant::now();
    let mut last_background_update_check = Instant::now();
    let mut key_burst = input::BurstBuffer::default();
    let mut mouse_pointer = pointer::Pointer::default();
    let mut window_mouse = None;
    let mut dirty = true;
    let mut last_draw = Instant::now() - Duration::from_millis(16);
    let mut diagram_revision = diagrams::revision();
    let redraw_always = std::env::var_os("CONCORDIA_REDRAW_ALWAYS").is_some();

    let mut close_armed: Option<(uuid::Uuid, Instant)> = None;
    let mut previous_labels: Vec<TabChip> = Vec::new();
    let mut tab_click: Option<(usize, u16, u16, Instant)> = None;
    let mut strip_drag: Option<tabs::DragReorder> = None;

    macro_rules! draw_if_needed {
        ($app:ident, $hits:ident, $force:expr) => {
            if $force
                || (dirty
                    && (!(*$app).busy || last_draw.elapsed() >= Duration::from_millis(250))
                    && (!key_burst.active() || !terminal_input.poll(Duration::ZERO)?))
            {
                let app = &mut *$app;
                if !use_window {
                    execute!(terminal.backend_mut(), BeginSynchronizedUpdate)?;
                }
                app.raster.native = use_window;
                let draw_started = Instant::now();
                #[cfg(windows)]
                let mut image = Vec::new();
                let drawn = terminal
                    .draw(|f| {
                        raster::begin_frame($hits);
                        prepare(f, app, $hits);
                        draw_ui(f, &*app, $hits);
                        #[cfg(windows)]
                        {
                            image = raster::native_images(f, $hits);
                        }
                    })
                    .map(|_| ());
                if drawn.is_ok() {
                    apply_draw_state(app, $hits);
                }
                #[cfg(windows)]
                if drawn.is_ok() {
                    terminal.backend_mut().image(image)?;
                }
                terminal.backend_mut().note_draw(draw_started.elapsed());
                last_draw = Instant::now();
                let ended = if use_window {
                    Ok(())
                } else {
                    execute!(terminal.backend_mut(), EndSynchronizedUpdate)
                };
                drawn?;
                ended?;
                dirty = false;
                if use_window {
                    if let Some((x, y)) = window_mouse {
                        terminal
                            .backend_mut()
                            .pointer(pointer::shape(&app, $hits, x, y))?;
                    }
                } else {
                    mouse_pointer.refresh(&app, $hits)?;
                }
            }
        };
    }

    let mut previous_title = String::new();
    let input_result = (|| -> Result<()> {
        loop {
            let mut force_attention_save = false;
            #[cfg(windows)]
            if let Some(path) = install_watcher
                .as_ref()
                .and_then(|watcher| watcher.try_take())
            {
                let work_active = tabs
                    .tabs
                    .iter()
                    .any(|tab| tab.app.restart_blocked_by_work());
                tabs.active_mut().app.queue_update_restart(path);
                if work_active && !tabs.active().app.restart_blocked_by_work() {
                    tabs.active_mut().app.push_system(
                        "Update installed; it will load when the current work finishes.",
                    );
                }
                dirty = true;
            }
            for tab in tabs.tabs.iter_mut() {
                dirty |= tab.refresh_chat_ownership();
            }
            let revision = diagrams::revision();
            dirty |= revision != diagram_revision;
            diagram_revision = revision;
            let account_changes_blocked = tabs.tabs.iter().chain(&tabs.closed).any(|tab| {
                tab.app.busy
                    || tab.app.preparing_cancel.is_some()
                    || tab.app.cancel_handle.is_some()
                    || tab.app.deleg.d.any_active()
                    || tab.pending_done.is_some()
                    || !tab.turn_rx.is_empty()
                    || !tab.handle_rx.is_empty()
                    || !tab.done_rx.is_empty()
            });
            for tab in &mut tabs.tabs {
                tab.app.account_changes_blocked = account_changes_blocked;
            }
            #[cfg(windows)]
            if let Some(windows) = &mut detached_windows {
                let owners: Vec<_> = tabs.tabs.iter().map(|tab| tab.id).collect();
                windows.retain_tabs(&owners);
                dirty |= windows.drain(|owner, id, event| {
                    let Some(tab) = tabs.tabs.iter_mut().find(|tab| tab.id == owner) else {
                        return;
                    };
                    if !tab.app.workspace.detached_ids().contains(&id) {
                        return;
                    }
                    if let Some(event) = event {
                        workspace::handle_window_event(&mut tab.app, &mut tab.hits, id, event);
                    } else {
                        tab.app.workspace.request_dock(id);
                    }
                });
                for tab in &mut tabs.tabs {
                    windows.sync(tab.id, &mut tab.app);
                    for (id, error) in windows.draw(tab.id, &mut tab.app) {
                        tab.app.workspace.request_dock(id);
                        tab.app.flash(format!("File window closed: {error}"));
                    }
                }
            }
            let active = tabs.active;
            #[cfg(windows)]
            if use_window {
                let mut needs_attention = false;
                let mut working = false;
                let mut notification = None;
                let notifications_enabled = super::appearance::notifications_enabled(&state_root);
                terminal
                    .backend_mut()
                    .notifications_enabled(notifications_enabled);
                for tab in &mut tabs.tabs {
                    tab.app.sync_needs_you();
                    needs_attention |= tab.app.needs_you.items().any(|item| item.is_actionable());
                    working |= tab.app.busy || tab.app.deleg.d.any_active();
                    if notification.is_none() && notifications_enabled {
                        notification = tab
                            .app
                            .needs_you
                            .items()
                            .filter(|item| item.is_actionable())
                            .find(|item| {
                                !crate::store::attention_notification_seen(&state_root, &item.id)
                                    && !(matches!(
                                        item.kind,
                                        crate::needs_you::ItemKind::InterruptedRequest
                                            | crate::needs_you::ItemKind::Question
                                    ) && crate::store::turn_attention_notification_seen(
                                        &state_root,
                                        &item.id,
                                    ))
                            })
                            .map(|item| (item.id.clone(), item.notification_text()));
                    }
                }
                terminal.backend_mut().status_dot(if needs_attention {
                    super::native_window::StatusDot::NeedsAttention
                } else if working {
                    super::native_window::StatusDot::Working
                } else {
                    super::native_window::StatusDot::Idle
                });
                if let Some((item_id, text)) = notification {
                    terminal.backend_mut().attention_notification(item_id, text);
                    force_attention_save = true;
                }
            }
            let labels = tab_labels(&tabs);
            if labels != previous_labels {
                dirty = true;
                previous_labels = labels.clone();
            }
            let mut tab_action = tabs::TabAction::Unhandled;
            let mut rename_tab = None;
            let mut notification_item = None;
            let active_owner = tabs.tabs[active].id;
            let any_tab_needs_close_confirmation = tabs
                .tabs
                .iter()
                .any(|tab| tabs::TabState::needs_close_confirmation(&tab.app));
            refresh_inbox_tabs(&mut tabs);
            {
                let RunTab {
                    app, hits, turn_tx, ..
                } = &mut tabs.tabs[active];
                app.tab_strip = labels;
                app.tab_index = active;
                hits.tab_drag = strip_drag
                    .filter(tabs::DragReorder::dragging)
                    .map(|drag| (drag.source, drag.slot(&hits.tab_hits)));
                draw_if_needed!(app, hits, redraw_always);
                let title = app.window_title();
                if use_window {
                    let overlays = app
                        .picker
                        .as_ref()
                        .map(|picker| picker.title.clone())
                        .into_iter()
                        .chain(
                            app.workspace
                                .focused
                                .as_ref()
                                .map(|id| format!("workspace:{id}")),
                        )
                        .collect();
                    terminal.backend_mut().test_state(app.tab_label(), overlays);
                }
                if title != previous_title {
                    terminal.backend_mut().title(&title)?;
                    previous_title = title;
                }

                let mut timeout = tick_rate.saturating_sub(last_tick.elapsed());
                if let Some(frame) = inbox_ui::frame_due(app) {
                    timeout = timeout.min(frame);
                }
                if app.busy || app.deleg.d.any_active() {
                    timeout = timeout.min(Duration::from_millis(33));
                } else if app.job.is_some() {
                    timeout = timeout.min(Duration::from_millis(50));
                }
                if terminal_input.poll(timeout)? {
                    let mut quit = false;
                    for _ in 0..256 {
                        let (event, captured_at, quiet_before) = terminal_input.read()?;
                        if quiet_before {
                            if let Some(burst) = key_burst.take_quiet() {
                                if dispatch_key_burst(&mut *app, hits, burst, turn_tx) {
                                    quit = true;
                                    break;
                                }
                            }
                        }
                        let Some(event) = event else {
                            if !terminal_input.poll(Duration::ZERO)? {
                                break;
                            }
                            continue;
                        };
                        #[cfg(windows)]
                        if let Some(item_id) = terminal_input.take_notification_target() {
                            notification_item = Some(item_id);
                            break;
                        }
                        dirty = true;
                        if let Event::Key(key) = &event {
                            tab_click = None;
                            let action = tabs::action_for(*key);
                            let pane_close =
                                action == tabs::TabAction::Close && app.workspace.focused.is_some();
                            if action != tabs::TabAction::Unhandled && !pane_close {
                                if let Some(burst) = key_burst.take_pending() {
                                    dispatch_key_burst(app, hits, burst, turn_tx);
                                }
                                tab_action = action;
                                break;
                            }
                        }
                        if let Event::Mouse(m) = &event {
                            if use_window {
                                window_mouse = Some((m.column, m.row));
                            }
                            if let Some(drag) = strip_drag.as_mut() {
                                match m.kind {
                                    MouseEventKind::Drag(MouseButton::Left) => {
                                        drag.hover(m.column);
                                        if drag.dragging() {
                                            tab_click = None;
                                            break;
                                        }
                                        continue;
                                    }
                                    MouseEventKind::Up(MouseButton::Left) => {
                                        drag.hover(m.column);
                                        let dragged = drag.dragging();
                                        if let Some(to) = drag.target(&hits.tab_hits) {
                                            tab_action = tabs::TabAction::Move(drag.source, to);
                                        }
                                        strip_drag = None;
                                        if dragged {
                                            break;
                                        }
                                        continue;
                                    }
                                    _ => strip_drag = None,
                                }
                            }
                            let in_rename = hits.tab_rename_hit.is_some_and(|r| {
                                r.contains(ratatui::layout::Position::new(m.column, m.row))
                            });
                            if m.kind == MouseEventKind::Down(MouseButton::Left) && !in_rename {
                                if let Some(index) = hits.tab_hits.iter().position(|r| {
                                    r.contains(ratatui::layout::Position::new(m.column, m.row))
                                }) {
                                    app.end_tab_rename();
                                    if hits.tab_close_hits.get(index).is_some_and(|r| {
                                        r.contains(ratatui::layout::Position::new(m.column, m.row))
                                    }) {
                                        tab_click = None;
                                        tab_action = tabs::TabAction::CloseAt(index);
                                    } else {
                                        #[cfg(windows)]
                                        let interval = Duration::from_millis(u64::from(unsafe {
                                            windows_sys::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime()
                                        }));
                                        #[cfg(not(windows))]
                                        let interval = MULTI_CLICK;
                                        if tab_click.is_some_and(|(previous, x, y, at)| {
                                            previous == index
                                                && x.abs_diff(m.column) <= 1
                                                && y == m.row
                                                && captured_at.saturating_duration_since(at)
                                                    <= interval
                                        }) {
                                            rename_tab = Some(index);
                                            tab_click = None;
                                        } else {
                                            tab_click = Some((index, m.column, m.row, captured_at));
                                        }
                                        tab_action = tabs::TabAction::Select(index + 1);
                                        strip_drag =
                                            Some(tabs::DragReorder::press(index, m.column));
                                    }
                                    break;
                                }
                                tab_click = None;
                            }
                        }
                        match event {
                            Event::Key(key)
                                if use_window
                                    && key.code == KeyCode::F(12)
                                    && key.modifiers.contains(KeyModifiers::CONTROL) =>
                            {
                                let confirmed = close_armed.is_some_and(|(id, at)| {
                                    id == active_owner && at.elapsed() < Duration::from_secs(3)
                                });
                                if any_tab_needs_close_confirmation && !confirmed {
                                    close_armed = Some((active_owner, Instant::now()));
                                    app.flash(
                                        "Close again to exit \u{b7} a turn is running or work is unsent",
                                    );
                                } else {
                                    quit = true;
                                }
                                break;
                            }
                            Event::Key(key) if use_window => {
                                if handle_key(&mut *app, hits, key, turn_tx) {
                                    quit = true;
                                    break;
                                }
                            }
                            Event::Key(key) => {
                                if dispatch_key_event(
                                    &mut *app,
                                    hits,
                                    key,
                                    &mut key_burst,
                                    turn_tx,
                                    captured_at,
                                ) {
                                    quit = true;
                                    break;
                                }
                            }
                            Event::Mouse(m) => {
                                if let Some(burst) = key_burst.take_pending() {
                                    dispatch_key_burst(&mut *app, hits, burst, turn_tx);
                                }
                                if use_window {
                                    window_mouse = Some((m.column, m.row));
                                    terminal
                                        .backend_mut()
                                        .pointer(pointer::shape(app, hits, m.column, m.row))?;
                                } else {
                                    mouse_pointer.update(app, hits, m.column, m.row)?;
                                }
                                #[cfg(windows)]
                                if let Some((x, y)) = terminal_input.take_native_mouse_up() {
                                    if workspace::finish_tab_drag(&mut *app, x, y) {
                                        continue;
                                    }
                                }
                                handle_mouse(&mut *app, hits, m);
                            }
                            Event::Paste(s) => {
                                if let Some(burst) = key_burst.take_pending() {
                                    dispatch_key_burst(&mut *app, hits, burst, turn_tx);
                                }
                                if app.local_terminal.visible() {
                                    app.local_terminal.paste(&s);
                                } else if app.rename_editor.is_some() {
                                    app.paste_text(&s);
                                } else if !inbox_ui::paste(&mut *app, &s)
                                    && !questions::paste(&mut *app, &s)
                                {
                                    if s.is_empty() && clipboard::has_attachment() {
                                        app.paste_clipboard();
                                    } else {
                                        app.paste_text(&s)
                                    }
                                }
                            }
                            Event::Resize(..) => {
                                terminal.autoresize()?;
                            }
                            Event::FocusLost => app.end_tab_rename(),
                            _ => {}
                        }
                        if app.tab_request.is_some()
                            || app.inbox_chat_jump.is_some()
                            || app.session_ui.resume_request.is_some()
                            || !terminal_input.poll(Duration::ZERO)?
                        {
                            break;
                        }
                    }
                    if quit {
                        break;
                    }
                }
            }

            if let Some(request) = tabs.active_mut().app.tab_request.take() {
                tab_action = request;
            }
            let resume_request = tabs.active_mut().app.session_ui.resume_request.take();
            if !matches!(
                tab_action,
                tabs::TabAction::Select(_) | tabs::TabAction::Unhandled
            ) {
                tab_click = None;
            }
            match tab_action {
                tabs::TabAction::Unhandled => {}
                tabs::TabAction::New => {
                    let mut app = new_tab_app(&state_root, &cwd, use_window);
                    landing::open_home_tab(&mut app);
                    tabs.add(RunTab::new(app));
                    close_armed = None;
                    dirty = true;
                }
                tabs::TabAction::Home => {
                    navigate_home(&mut tabs, &state_root, &cwd, use_window);
                    close_armed = None;
                    dirty = true;
                }
                tabs::TabAction::BackToChat => {
                    return_from_home(&mut tabs);
                    close_armed = None;
                    dirty = true;
                }
                tabs::TabAction::Close if tabs.has_multiple() => {
                    confirm_and_close_tab(
                        &mut tabs,
                        &mut close_armed,
                        "This tab has a running turn or an unsent draft. Ctrl+W again closes it.",
                    );
                    dirty = true;
                }
                tabs::TabAction::Close => {
                    tabs.active_mut().app.flash("This is the last tab.");
                    dirty = true;
                }
                tabs::TabAction::CloseAt(index) if tabs.has_multiple() => {
                    tabs.select_number(index + 1);
                    confirm_and_close_tab(
                        &mut tabs,
                        &mut close_armed,
                        "This tab has a running turn or unsent draft. Click \u{00d7} again to close.",
                    );
                    dirty = true;
                }
                tabs::TabAction::CloseAt(_) => {
                    tabs.active_mut().app.flash("This is the last tab.");
                    dirty = true;
                }
                tabs::TabAction::Reopen => {
                    let existing = tabs.closed.last().and_then(|closed| {
                        let key = chat_ownership::Key::for_app(&closed.app);
                        tabs.tabs.iter().position(|open| {
                            open.app.deleg.d.conversation_id()
                                == closed.app.deleg.d.conversation_id()
                                || key.as_ref().is_some_and(|key| {
                                    chat_ownership::Key::for_app(&open.app).as_ref() == Some(key)
                                })
                        })
                    });
                    if let Some(index) = existing {
                        tabs.active = index;
                        show_existing_chat(&mut tabs.active_mut().app);
                    } else if let Some(error) = tabs
                        .closed
                        .last_mut()
                        .and_then(|tab| tab.acquire_chat_ownership().err())
                    {
                        tabs.active_mut().app.push_system(error);
                    } else if tabs.reopen() {
                        tabs.active_mut().reopen_handle_receiver();
                    } else {
                        tabs.active_mut().app.flash("No closed tab to reopen.");
                    }
                    dirty = true;
                }
                tabs::TabAction::Next => tabs.next(false),
                tabs::TabAction::Previous => tabs.next(true),
                tabs::TabAction::Select(n) => tabs.select_number(n),
                tabs::TabAction::MoveLeft | tabs::TabAction::MoveRight => {
                    tabs.move_active(tab_action == tabs::TabAction::MoveRight);
                    dirty = true;
                }
                tabs::TabAction::Move(from, to) => {
                    tabs.move_tab(from, to);
                    dirty = true;
                }
            }
            let jump = tabs
                .active_mut()
                .app
                .inbox_chat_jump
                .take()
                .or(notification_item);
            if let Some(item_id) = jump {
                dirty |= focus_inbox_chat(&mut tabs, &item_id);
            }
            if let Some(request) = resume_request {
                resume_in_tabs(&mut tabs, request, &state_root, use_window);
                close_armed = None;
                tab_click = None;
                dirty = true;
            }
            if rename_tab == Some(tabs.active) {
                let RunTab {
                    app, hits, turn_tx, ..
                } = tabs.active_mut();
                local_terminal::command(app, "hide");
                handle_key(
                    app,
                    hits,
                    KeyEvent::new(KeyCode::F(2), KeyModifiers::NONE),
                    turn_tx,
                );
                dirty = true;
            }
            if tabs.active != active {
                for (index, tab) in tabs.tabs.iter_mut().enumerate() {
                    if index != tabs.active {
                        tab.app.end_tab_rename();
                    }
                }
                if close_armed.is_some_and(|(owner, _)| owner != tabs.active().id) {
                    close_armed = None;
                }
                dirty = true;
            }

            let tick_due = last_tick.elapsed() >= tick_rate;
            for tab in tabs.tabs.iter_mut() {
                dirty |= tab.refresh_chat_ownership();
                let RunTab {
                    app,
                    hits,
                    turn_tx,
                    turn_rx,
                    done_tx,
                    done_rx,
                    pending_done,
                    handle_tx,
                    handle_rx,
                    progress_tx,
                    progress_rx,
                    live_binding,
                    ..
                } = tab;
                let binding = LiveBinding::of(app);
                if *live_binding != binding {
                    if let Some(previous) = live_binding.take() {
                        previous.close();
                    }
                    *live_binding = binding;
                }
                if app.inbox_view.is_some() {
                    dirty |= app.raster.poll();
                    dirty |= inbox_ui::sync(app);
                }
                if app.worker_panel_explicit.is_none() && app.deleg.d.any_active() {
                    app.worker_panel_open = true;
                }
                while let Ok(h) = handle_rx.try_recv() {
                    app.accept_cancel_handle(h);
                    app.pending_repair_map = None;
                    app.need_context_pack = false;
                    dirty = true;
                }

                app.queue_advance(turn_tx);
                while let Ok(prompt) = turn_rx.try_recv() {
                    dirty = true;
                    let inbox_route = inbox_ui::queued_route(app, &prompt).transpose();
                    let dispatch_error = app
                        .chat_ownership_error
                        .clone()
                        .or_else(|| inbox_route.as_ref().err().cloned());
                    if let Some(error) = dispatch_error {
                        app.queue.items.insert(0, prompt);
                        app.pause_queue();
                        app.queue_changed();
                        app.submitted_prompt = None;
                        app.busy = false;
                        app.keep.turn_recovery_notice = true;
                        app.push_system(format!("Request kept in the paused queue: {error}"));
                        continue;
                    }
                    let inbox_route = inbox_route.ok().flatten();
                    let incoming = crate::attachments::Message::decode(&prompt);
                    let image_inputs = incoming.images();
                    if app.discard_cancelled_pending_turn() {
                        continue;
                    }
                    let state_root = app.state_root.clone();
                    let cwd = app.cwd.clone();
                    let provider = app.provider;
                    let account = app.account.clone();
                    let model = app.model.clone();
                    let preferred = get_use_selection(&state_root)
                        .and_then(|sel| sel.effort)
                        .or_else(|| app.effort.clone());
                    let effort = crate::models::effort_for_turn(
                        &state_root,
                        provider,
                        &account,
                        &model,
                        preferred.as_deref(),
                    );
                    let fast = app.fast;
                    let trust = app.trust;
                    let owner = crate::provider::interaction::InteractionOwner {
                        conversation_id: app.deleg.d.conversation_id().to_owned(),
                        workspace: cwd.clone(),
                        execution_cwd: cwd.clone(),
                        run_id: app.continuation.run_id().to_owned(),
                        attempt_id: uuid::Uuid::new_v4().to_string(),
                        provider,
                        account: account.clone(),
                        home: app.home_path.clone(),
                    };
                    let owner = match owner.validate_for(provider, &cwd, app.home_path.as_deref()) {
                        Ok(owner) => owner,
                        Err(error) => {
                            app.on_turn_done(
                                TurnOutcome {
                                    failed: true,
                                    stderr_tail: format!("native interaction owner: {error}"),
                                    ..Default::default()
                                },
                                turn_tx,
                            );
                            continue;
                        }
                    };
                    if let Err(error) = app.reserve_main_scope(&owner) {
                        app.on_turn_done(
                            TurnOutcome {
                                failed: true,
                                stderr_tail: format!("Workspace admission: {error}"),
                                ..Default::default()
                            },
                            turn_tx,
                        );
                        continue;
                    }
                    let cwd = owner.execution_cwd.clone();
                    let launch_home = owner.home.clone();
                    app.questions.cancel_native();
                    app.provider_commands = None;
                    app.native_owner = Some(owner.clone());
                    app.native_accounting_owner = Some(owner.clone());
                    let original_reference_prompt =
                        app.last_sent.clone().unwrap_or_else(|| prompt.clone());
                    app.reference_journal.begin(
                        &owner,
                        &original_reference_prompt,
                        app.keep.history,
                    );
                    let reference_sender = app.reference_journal.sender();
                    let scope_invoked = app.scope_invocation_flag();
                    let scope_intent = app
                        .scopes
                        .snapshot(&owner.run_id)
                        .filter(|request| !request.whole_workspace_write())
                        .map(|request| request.describe());
                    app.native_usage_model =
                        (!model.is_empty() && model != "?").then(|| model.clone());
                    app.native_usage_session = app.native_session_id.clone();
                    let session = app.native_session_id.clone();
                    let prior_prov = app.prior_provider;
                    let prior_account = app.prior_account.clone();
                    let prior_home = app.prior_home.clone();
                    app.prior_provider = app.provider;
                    app.prior_account = app.account.clone();
                    app.prior_home = owner
                        .home
                        .as_ref()
                        .map(|home| home.to_string_lossy().into_owned());
                    let pack_msgs = app.pack_messages();
                    let pack_msgs: Vec<_> = if pack_msgs
                        .last()
                        .map(|m| matches!(m.role, PackRole::User) && m.text == prompt)
                        .unwrap_or(false)
                    {
                        pack_msgs[..pack_msgs.len().saturating_sub(1)].to_vec()
                    } else {
                        pack_msgs
                    };
                    let native_sources = app.native_sources.clone();
                    let repair_map = app.pending_repair_map.clone();
                    let preparing_cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
                    app.preparing_cancel = Some(preparing_cancel.clone());
                    let need_pack_hint = app.need_context_pack;
                    let pending_questions = if need_pack_hint
                        || session.is_none()
                        || prior_prov != app.provider
                        || prior_account != app.account
                    {
                        app.questions.handoff_context()
                    } else {
                        None
                    };
                    let thread_id = app.thread_id().map(str::to_string);
                    let done_tx = done_tx.clone();
                    let handle_tx = handle_tx.clone();
                    let progress_tx = progress_tx.clone();
                    #[cfg(windows)]
                    let wake_handle = wake_handle.clone();
                    app.live_cards.clear();
                    app.live_text.clear();
                    app.live_thinking.clear();
                    app.phase = Phase::Waiting;
                    tokio::spawn(async move {
                        let reference_root = state_root.clone();
                        let prepared = tokio::task::spawn_blocking(move || {
                            let mut incoming = incoming;
                            let ex = chatref::expand(
                                &reference_root,
                                &incoming.text,
                                crate::config::for_root(&reference_root).threads.map_chars,
                            );
                            incoming.text = ex.sent;
                            let prompt = if incoming.has_pdfs() {
                                incoming.validate().map(|()| incoming.encode())
                            } else {
                                incoming.prompt_text()
                            }?;
                            Ok::<_, String>((incoming, prompt, ex.maps, ex.notices))
                        })
                        .await
                        .map_err(|_| "chat reference preparation worker stopped".to_owned())
                        .and_then(|prepared| prepared);
                        let (incoming, prompt, maps, notices) = match prepared {
                            Ok(prepared) => prepared,
                            Err(error) => {
                                let _ = done_tx.send(TurnOutcome {
                                    failed: true,
                                    stderr_tail: error,
                                    ..Default::default()
                                });
                                return;
                            }
                        };
                        if !maps.is_empty() || !notices.is_empty() {
                            let _ = progress_tx
                                .send(TurnProgress::ChatReferences { maps, notices })
                                .await;
                        }
                        let home = launch_home;
                        let home_str = home.as_ref().map(|p| p.to_string_lossy().into_owned());
                        let binding = home.as_ref().and_then(|h| {
                            crate::native_memory::Binding::new(
                                provider,
                                &account,
                                h,
                                session.as_deref().unwrap_or("context-policy"),
                            )
                            .ok()
                        });
                        let mut policy = match binding
                            .as_ref()
                            .map(|b| crate::capacity::load(&state_root, b))
                            .transpose()
                        {
                            Ok(p) => p.unwrap_or_default(),
                            Err(error) => {
                                let _ = done_tx.send(TurnOutcome {
                                    failed: true,
                                    stderr_tail: format!("invalid context policy: {error}"),
                                    ..Default::default()
                                });
                                return;
                            }
                        };
                        if crate::config::for_root(&state_root)
                            .continuation
                            .proactive_rollover
                            && provider == crate::store::ProviderKind::Codex
                        {
                            policy.rollover_percent = Some(85);
                        }
                        let native_input = match crate::native_input::for_home(
                            &state_root,
                            provider,
                            &owner.account,
                            owner.home.as_deref(),
                        ) {
                            Ok(mode) => mode,
                            Err(error) => {
                                let _ = done_tx.send(TurnOutcome {
                                    failed: true,
                                    stderr_tail: format!(
                                        "invalid native-input preference: {error}"
                                    ),
                                    ..Default::default()
                                });
                                return;
                            }
                        };
                        let mut rollover = false;
                        if inbox_route.is_none()
                            && !(provider == crate::store::ProviderKind::Codex
                                && crate::provider::turn::is_fork_command(&prompt))
                            && policy.rollover_percent.is_some()
                            && session.is_some()
                        {
                            if let Some(binding) = binding {
                                let root = state_root.clone();
                                let selected_model = model.clone();
                                let measured = tokio::task::spawn_blocking(move || {
                                    crate::native_memory::context_observation(
                                        &root,
                                        &binding,
                                        &selected_model,
                                    )
                                })
                                .await;
                                match measured {
                                    Ok(Ok(observation)) => {
                                        rollover = policy.rollover(observation.measurement);
                                        let _ = progress_tx
                                            .send(TurnProgress::Notice(
                                                observation.notice(rollover),
                                            ))
                                            .await;
                                    }
                                    _ => {
                                        let _ = progress_tx.send(TurnProgress::Notice("native context measurement unavailable; proactive rollover skipped".into())).await;
                                    }
                                }
                            }
                        }
                        let need_pack_hint = need_pack_hint || rollover;
                        if rollover && native_sources.is_empty() {
                            let _ = done_tx.send(TurnOutcome { failed: true, stderr_tail: "proactive rollover stopped: no original source binding is available".into(), ..Default::default() });
                            return;
                        }
                        let decision = plan_continuity(&ContinuityRequest {
                            from_provider: prior_prov,
                            to_provider: provider,
                            from_home: prior_home.as_deref().or(home_str.as_deref()),
                            to_home: home_str.as_deref(),
                            session_id: if rollover { None } else { session.as_deref() },
                            messages: &pack_msgs,
                            thread_id: thread_id.as_deref(),
                            include_pack_if_needed: need_pack_hint,
                        });
                        let session_out = if let Some(route) = inbox_route {
                            Some(route.session)
                        } else if decision.native_resume {
                            decision.session_id.clone().or_else(|| {
                                if rollover {
                                    None
                                } else {
                                    session.clone()
                                }
                            })
                        } else {
                            None
                        };
                        let mut prefix = if need_pack_hint {
                            decision.pack.as_ref().map(|p| p.text.clone())
                        } else {
                            None
                        };
                        if let Some(questions) = pending_questions {
                            prefix
                                .get_or_insert_with(String::new)
                                .push_str(&format!("\n{questions}\n"));
                        }
                        if let Some(map) = repair_map {
                            prefix = Some(match prefix {
                                Some(prefix) => format!("{prefix}\n\n[repair handoff map]\n{map}"),
                                None => format!("[repair handoff map]\n{map}"),
                            });
                        }
                        if need_pack_hint && !decision.native_resume && !native_sources.is_empty() {
                            let memory_root = state_root.clone();
                            let indexed = tokio::task::spawn_blocking(move || {
                                crate::native_memory::handoff_prefix(&memory_root, &native_sources)
                            })
                            .await;
                            match indexed {
                                Ok((sources, notices)) => {
                                    if rollover && (sources.is_empty() || !notices.is_empty()) {
                                        let _ = done_tx.send(TurnOutcome { failed: true, stderr_tail: "proactive rollover stopped: original native sources could not all be verified".into(), ..Default::default() });
                                        return;
                                    }
                                    for notice in notices {
                                        let _ =
                                            progress_tx.send(TurnProgress::Notice(notice)).await;
                                    }
                                    if !sources.is_empty() {
                                        prefix
                                            .get_or_insert_with(String::new)
                                            .push_str(&format!("\n{sources}"));
                                    }
                                }
                                Err(error) => {
                                    if rollover {
                                        let _ = done_tx.send(TurnOutcome {
                                            failed: true,
                                            stderr_tail: format!(
                                                "proactive source preparation failed: {error}"
                                            ),
                                            ..Default::default()
                                        });
                                        return;
                                    }
                                    let _ = progress_tx
                                        .send(TurnProgress::Notice(format!(
                                            "native source indexing unavailable: {error}"
                                        )))
                                        .await;
                                }
                            }
                        }
                        if preparing_cancel.load(std::sync::atomic::Ordering::SeqCst) {
                            let _ = done_tx.send(TurnOutcome {
                                cancelled: true,
                                ..Default::default()
                            });
                            return;
                        }
                        if let Some(scope) = scope_intent {
                            prefix.get_or_insert_with(String::new).push_str(&format!("\n[User-declared cooperative workspace scope]\n{scope}\nFollow these declared paths. Scheduler reservations grant no additional native permissions."));
                        }
                        if need_pack_hint && !decision.native_resume {
                            if let Some(detail) =
                                prefix.as_deref().filter(|text| !text.trim().is_empty())
                            {
                                let pointer_count = crate::threads::handoff_pointer_count(detail);
                                let card = crate::provider::StreamCard {
                                    id: format!(
                                        "handoff:{}:{}",
                                        prior_prov.as_str(),
                                        provider.as_str()
                                    ),
                                    title: format!(
                                        "Handoff {prior_account} → {account} · {pointer_count} pointers · ~{} tokens",
                                        crate::context::estimate_tokens(detail.chars().count())
                                    ),
                                    detail: Some(
                                        detail
                                            .lines()
                                            .filter(|line| !line.starts_with("[concordia map]"))
                                            .collect::<Vec<_>>()
                                            .join("\n"),
                                    ),
                                    status: crate::provider::CardStatus::Done,
                                };
                                let _ = progress_tx.send(TurnProgress::Card(card)).await;
                            }
                        }
                        let standing_tools = crate::provider::standing_context::tools_for_transport(
                            provider,
                            native_input,
                        );
                        let standing = crate::provider::standing_context::render(
                            &crate::provider::standing_context::State {
                                provider,
                                account: &account,
                                role: "orchestrator",
                                tools: &standing_tools,
                                handoff_map: prefix.as_deref(),
                            },
                        );
                        prefix
                            .get_or_insert_with(String::new)
                            .insert_str(0, &crate::provider::standing_context::tag(&standing));
                        let req = ProviderTurnRequest {
                            images: &image_inputs,
                            provider,
                            prompt: &prompt,
                            cwd: &cwd,
                            home_path: home.as_deref(),
                            model: if model == "?" {
                                None
                            } else {
                                Some(model.as_str())
                            },
                            effort: effort.as_deref(),
                            fast,
                            native_session_id: session_out.as_deref(),
                            trust,
                            context_prefix: prefix.as_deref(),
                            local_time: crate::config::for_root(&state_root)
                                .ui
                                .time_header
                                .then(crate::prompt_time::now),
                            compaction: Default::default(),
                        };
                        let checked_plan = match plan_provider_turn(&req) {
                            Ok(plan) => plan,
                            Err(e) => {
                                let _ = done_tx.send(TurnOutcome {
                                    failed: true,
                                    stderr_tail: format!("{e:#}"),
                                    ..Default::default()
                                });
                                return;
                            }
                        };
                        if let Some(session) = session_out.as_deref() {
                            if let Err(error) =
                                inbox_ui::save_chat_run(&state_root, &owner, session)
                            {
                                let _ = progress_tx
                                    .send(TurnProgress::Notice(format!(
                                        "Could not save inbox destination: {error}"
                                    )))
                                    .await;
                            }
                        }
                        let original =
                            crate::attachments::Message::decode(&original_reference_prompt);
                        let raw_reference_prompt = if incoming.has_pdfs() {
                            crate::attachments::Message::decode(&prompt).text
                        } else {
                            prompt.clone()
                        };
                        let original_range = reference_journal::original_range(
                            &checked_plan.prompt,
                            &raw_reference_prompt,
                            &original.text,
                        );
                        let capture_root = state_root.clone();
                        let capture_account = account.clone();
                        let capture_home = home.clone();
                        let capture_session = session_out.clone();
                        let capture_scope = tokio::task::spawn_blocking(move || {
                            let Some(session) = capture_session else {
                                return Ok(None);
                            };
                            let home = capture_home
                                .as_deref()
                                .ok_or("native history home unavailable")?;
                            let binding = crate::native_memory::Binding::new(
                                provider,
                                &capture_account,
                                home,
                                &session,
                            )?;
                            crate::native_memory::references::begin_scope(&capture_root, &binding)
                                .map(Some)
                        })
                        .await
                        .unwrap_or_else(|_| Err("native history capture worker stopped".into()));
                        let reference_run = owner.run_id.clone();
                        let _ = reference_sender.send(reference_journal::Started {
                            run: reference_run.clone(),
                            scope: capture_scope.clone(),
                            input: checked_plan.prompt.clone(),
                            original: original_range.clone(),
                        });
                        let (started_tx, mut started_rx) = mpsc::unbounded_channel();
                        let forward_started = |handle: Arc<RunningTurn>| {
                            scope_invoked.store(true, std::sync::atomic::Ordering::SeqCst);
                            if handle_tx.send(handle.clone()).is_err() {
                                handle.cancel();
                            }
                        };
                        let conversation_id = owner.conversation_id.clone();
                        let turn = run_provider_turn_with_live_transport(
                            &req,
                            owner,
                            native_input,
                            Some(started_tx),
                            Some(progress_tx),
                        );
                        tokio::pin!(turn);
                        let start_deadline = tokio::time::sleep(Duration::from_secs(45));
                        tokio::pin!(start_deadline);
                        let mut started = false;
                        let result = loop {
                            tokio::select! {
                                biased;
                                Some(handle) = started_rx.recv() => {
                                    started = true;
                                    forward_started(handle);
                                }
                                result = &mut turn => {
                                    while let Ok(handle) = started_rx.try_recv() {
                                        forward_started(handle);
                                    }
                                    break result;
                                }
                                _ = &mut start_deadline, if !started => {
                                    while let Ok(handle) = started_rx.try_recv() {
                                        handle.cancel();
                                    }
                                    break Err(anyhow::anyhow!(
                                        "{} session {} did not start within 45 seconds",
                                        provider.as_str(),
                                        conversation_id
                                    ));
                                }
                            }
                        };
                        match result {
                            Ok(outcome) => {
                                let seal_root = state_root.clone();
                                let seal_home = home.clone();
                                let seal_account = account.clone();
                                let seal_session = outcome.session_id.clone();
                                let sealed = tokio::time::timeout(
                                    Duration::from_secs(10),
                                    tokio::task::spawn_blocking(move || {
                                        let scope = match capture_scope {
                                            Ok(Some(scope)) => scope,
                                            Ok(None) => {
                                                let home = seal_home
                                                    .as_deref()
                                                    .ok_or("native history home unavailable")?;
                                                let session = seal_session
                                                    .as_deref()
                                                    .ok_or("native history session unavailable")?;
                                                let binding = crate::native_memory::Binding::new(
                                                    provider,
                                                    &seal_account,
                                                    home,
                                                    session,
                                                )?;
                                                crate::native_memory::references::fresh_scope(
                                                    &seal_root, &binding,
                                                )?
                                            }
                                            Err(error) => return Err(error),
                                        };
                                        crate::native_memory::references::seal_scope(
                                            &seal_root, &scope,
                                        )
                                        .map(Some)
                                    }),
                                )
                                .await
                                .map_err(|_| "native history sealing timed out".to_string())
                                .and_then(|result| {
                                    result.unwrap_or_else(|_| {
                                        Err("native history sealing worker stopped".into())
                                    })
                                });
                                let _ = reference_sender.send(reference_journal::Started {
                                    run: reference_run,
                                    scope: sealed,
                                    input: checked_plan.prompt,
                                    original: original_range,
                                });
                                let _ = done_tx.send(outcome);
                                #[cfg(windows)]
                                wake_handle.wake();
                            }
                            Err(e) => {
                                let _ = done_tx.send(TurnOutcome {
                                    failed: true,
                                    stderr_tail: format!("{e:#}"),
                                    ..Default::default()
                                });
                                #[cfg(windows)]
                                wake_handle.wake();
                            }
                        }
                    });
                }

                let live = live_binding.as_ref().and_then(|binding| {
                    crate::provider::turn::claude_live_status(
                        binding.home.as_deref(),
                        &binding.session,
                    )
                    .map(|status| (binding.clone(), status))
                });
                let jobs = live
                    .as_ref()
                    .map_or(0, |(_, status)| status.background_jobs);
                if app.background_jobs != jobs {
                    app.background_jobs = jobs;
                    dirty = true;
                }
                if let Some((binding, _)) = live.filter(|(_, status)| {
                    status.started_by_provider
                        && !app.busy
                        && pending_done.is_none()
                        && app.chat_ownership_error.is_none()
                }) {
                    if let Some(owner) = app.start_live_turn() {
                        dirty = true;
                        let done_tx = done_tx.clone();
                        let handle_tx = handle_tx.clone();
                        let progress_tx = progress_tx.clone();
                        let invoked = app.scope_invocation_flag();
                        #[cfg(windows)]
                        let wake_handle = wake_handle.clone();
                        tokio::spawn(async move {
                            invoked.store(true, std::sync::atomic::Ordering::SeqCst);
                            let outcome = crate::provider::turn::attach_claude_live(
                                binding.home.as_deref(),
                                &binding.session,
                                owner,
                                Some(handle_tx),
                                Some(progress_tx),
                            )
                            .await
                            .unwrap_or_else(|error| TurnOutcome {
                                failed: true,
                                stderr_tail: format!("{error:#}"),
                                ..Default::default()
                            });
                            let _ = done_tx.send(outcome);
                            #[cfg(windows)]
                            wake_handle.wake();
                        });
                    }
                }
                dirty |= app.poll_delegates();
                app.flush_delegate_prompt(turn_tx);
                let drain_started = Instant::now();
                for _ in 0..256 {
                    let Ok(ev) = progress_rx.try_recv() else {
                        break;
                    };
                    app.apply_progress(ev);
                    dirty = true;
                    if drain_started.elapsed() >= Duration::from_millis(8) {
                        break;
                    }
                }

                if pending_done.is_none() {
                    *pending_done = done_rx.try_recv().ok();
                }
                if pending_done.is_some() && progress_rx.is_empty() {
                    app.on_turn_done(pending_done.take().unwrap(), turn_tx);
                    dirty = true;
                }

                if tick_due {
                    dirty |= app.on_tick(hits.card_header_pressed.is_some());
                }
            }
            if tick_due {
                last_tick = Instant::now();
            }
            if last_background_update_check.elapsed() >= Duration::from_secs(4 * 60 * 60) {
                let app = &mut tabs.active_mut().app;
                if app.job.is_none() {
                    app.start_job(JobKind::Check);
                }
                last_background_update_check = Instant::now();
            }

            if let Some(saved) = &mut saved_window {
                if let Err(error) = saved.save(&tabs, force_attention_save) {
                    tabs.active_mut()
                        .app
                        .flash(format!("Could not save open tabs: {error}"));
                }
            }

            if !tabs.tabs.iter().any(|t| t.app.restart_blocked_by_work()) {
                for tab in &mut tabs.tabs {
                    if tab.app.restart_when_idle {
                        tab.app.restart_when_idle = false;
                        if let Some(path) = tab.app.ready_update_path.take() {
                            tab.app.reexec_path = Some(path);
                            tab.app.should_quit = true;
                        }
                    }
                }
            }

            if tabs
                .tabs
                .iter()
                .any(|t| t.app.should_quit || t.app.reexec_path.is_some())
            {
                if tabs.tabs.iter().any(|t| t.app.reexec_path.is_some())
                    && tabs.tabs.iter().any(|t| {
                        t.app.busy || t.app.deleg.d.any_active() || t.app.deleg.has_pending_prompt()
                    })
                {
                    continue;
                }
                break;
            }

            if !redraw_always {
                let labels = tab_labels(&tabs);
                let active = tabs.active;
                let RunTab { app, hits, .. } = &mut tabs.tabs[active];
                app.tab_strip = labels;
                app.tab_index = active;
                draw_if_needed!(app, hits, false);
            }
        }
        Ok(())
    })();

    for tab in &mut tabs.tabs {
        tab.app.persist_draft_now();
    }
    if let Some(saved) = &mut saved_window {
        if let Err(error) = saved.save(&tabs, true) {
            crate::logging::error(&format!("Could not save open tabs on exit: {error}"));
        }
    }
    let mut reexec = None;
    for tab in tabs.tabs.iter_mut() {
        tab.shut_down();
        let _ = tab.app.workspace.flush_file_recovery();
        reexec = reexec.or(tab.app.reexec_path.take());
    }
    let cwd = tabs.active().app.cwd.clone();
    let _ = std::panic::take_hook();
    drop(terminal_input);
    if !use_window {
        let _ = terminal.clear();
        let _ = execute!(terminal.backend_mut(), crossterm::cursor::MoveTo(0, 0));
        if let Some(restore) = &terminal_restore {
            restore.restore();
        }
        terminal.show_cursor()?;
    }
    drop(terminal);
    // The replacement must be able to claim this window and each pane's recovery lease.
    // reexec waits for its child, so keeping these owners alive would lock out restoration.
    drop(tabs);
    drop(saved_window);
    input_result?;
    crate::logging::info("quit");
    if let Some(path) = reexec {
        if let Some(code) = crate::update::restart_after_install(&path, &cwd, use_window)? {
            std::process::exit(code);
        }
    }
    Ok(())
}

pub(crate) fn format_panic_log_line(
    payload_value: &(dyn std::any::Any + Send),
    location_value: Option<&std::panic::Location<'_>>,
) -> String {
    let payload = if payload_value.downcast_ref::<&str>().is_some() {
        ("&str", payload_value.downcast_ref::<&str>().copied())
    } else if let Some(message) = payload_value.downcast_ref::<String>() {
        ("String", Some(message.as_str()))
    } else {
        ("other", None)
    };
    let category = payload.1.map_or("panic", |message| {
        if message.contains("byte index") && message.contains("char boundary") {
            "char-boundary slice"
        } else {
            "panic"
        }
    });
    let location = location_value
        .map(|location| {
            format!(
                "{}:{}:{}",
                location.file(),
                location.line(),
                location.column()
            )
        })
        .unwrap_or_else(|| "<unknown>".into());
    format!(
        "panic location={location} payload_type={} category={category}",
        payload.0
    )
}

struct TerminalRestoreGuard(Arc<std::sync::atomic::AtomicBool>);

impl TerminalRestoreGuard {
    fn new() -> Self {
        Self(Arc::new(std::sync::atomic::AtomicBool::new(true)))
    }

    fn restore(&self) {
        if self.0.swap(false, std::sync::atomic::Ordering::AcqRel) {
            restore_terminal();
        }
    }
}

impl Drop for TerminalRestoreGuard {
    fn drop(&mut self) {
        self.restore();
    }
}

fn restore_terminal() {
    let mut out = stdout();
    let _ = execute!(out, EndSynchronizedUpdate);
    let _ = execute!(out, PopKeyboardEnhancementFlags);
    let _ = execute!(out, DisableBracketedPaste);
    let _ = execute!(out, DisableFocusChange);
    let _ = execute!(out, DisableMouseCapture);
    let _ = pointer::reset(&mut out);
    let _ = execute!(out, crossterm::style::ResetColor);
    let _ = execute!(
        out,
        crossterm::style::SetAttribute(crossterm::style::Attribute::Reset)
    );
    let _ = execute!(out, LeaveAlternateScreen);
    let _ = execute!(out, crossterm::cursor::Show);
    let _ = disable_raw_mode();
}

pub(super) fn write_osc_title(title: &str) -> io::Result<()> {
    let clean: String = title.chars().filter(|c| !c.is_control()).collect();
    execute!(stdout(), crossterm::terminal::SetTitle(clean))
}

#[cfg(test)]
mod redraw_tests {
    use super::{
        focus_inbox_chat, handle_key, inbox_ui, refresh_inbox_tabs, tabs, App, KeyCode, KeyEvent,
        KeyModifiers, RunTab, TurnProgress,
    };
    use std::sync::Arc;

    #[derive(Default)]
    struct RedrawHarness {
        dirty: bool,
        draws: usize,
    }

    impl RedrawHarness {
        fn draw_if_dirty(&mut self) {
            if self.dirty {
                self.draws += 1;
                self.dirty = false;
            }
        }
        fn input(&mut self) {
            self.dirty = true;
        }
        fn resize(&mut self) {
            self.dirty = true;
        }
        fn tick(&mut self, running: bool, motion: bool) {
            self.dirty |= running && motion;
        }

        fn handle_event_then_draw(&mut self) {
            self.input();
            self.draw_if_dirty();
        }
    }

    #[test]
    fn idle_screen_does_not_redraw() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        for _ in 0..25 {
            h.draw_if_dirty();
        }
        assert_eq!(h.draws, 1);
    }

    #[test]
    fn input_triggers_exactly_one_redraw() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        h.input();
        h.draw_if_dirty();
        h.draw_if_dirty();
        assert_eq!(h.draws, 2);
    }

    #[test]
    fn handled_event_draws_before_the_next_wait_iteration() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        h.handle_event_then_draw();
        assert_eq!(h.draws, 2);
        assert!(
            !h.dirty,
            "the handled event was painted in its own iteration"
        );
    }

    #[test]
    fn running_turn_redraws_at_spinner_cadence_only() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        for _ in 0..5 {
            h.tick(true, true);
            h.draw_if_dirty();
        }
        assert_eq!(h.draws, 6);
    }

    #[test]
    fn inbox_navigation_selects_the_tab_that_published_the_live_item() {
        let root = tempfile::tempdir().unwrap();
        let mut tabs = tabs::TabSet::new(RunTab::new(App::new(
            root.path().into(),
            root.path().into(),
        )));
        tabs.add(RunTab::new(App::new(
            root.path().into(),
            root.path().into(),
        )));
        tabs.active_mut().app.queue.items.push("waiting".into());
        tabs.active_mut().app.queue.paused = true;
        tabs.active_mut().app.sync_needs_you();
        let item = tabs
            .active()
            .app
            .needs_you
            .items()
            .find(|item| item.kind == crate::needs_you::ItemKind::PausedQueue)
            .unwrap()
            .clone();
        tabs.active = 0;
        refresh_inbox_tabs(&mut tabs);
        inbox_ui::open(&mut tabs.active_mut().app);
        let RunTab {
            app, hits, turn_tx, ..
        } = tabs.active_mut();
        handle_key(
            app,
            hits,
            KeyEvent::new(KeyCode::Enter, KeyModifiers::NONE),
            turn_tx,
        );
        let jump = tabs.active_mut().app.inbox_chat_jump.take().unwrap();
        assert_eq!(jump, item.id);
        assert!(focus_inbox_chat(&mut tabs, &jump));
        assert_eq!(tabs.active, 1);
        crate::needs_you::withdraw(&item.id);
    }

    #[test]
    fn inbox_delivery_requires_ownership_and_recovers_a_saved_receipt() {
        inbox_receipt_journey(false, false, false);
    }

    #[test]
    fn inbox_review_receipt_prevents_delivery_in_a_different_pane() {
        inbox_receipt_journey(true, false, false);
    }

    #[test]
    fn inbox_review_queue_dispatches_around_an_answer_bound_to_another_account() {
        inbox_receipt_journey(false, true, false);
    }

    #[test]
    fn inbox_review_queue_delete_returns_the_answer() {
        inbox_receipt_journey(false, false, true);
    }

    fn inbox_receipt_journey(other_pane: bool, skip_blocked: bool, delete: bool) {
        fn wait_for_answer_index(
            app: &App,
            answer: &crate::inbox::Item,
        ) -> Arc<crate::inbox::Snapshot> {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
            loop {
                let snapshot = app.inbox_index.snapshot();
                if snapshot
                    .answers(&answer.conversation)
                    .iter()
                    .any(|item| item.id == answer.id && item.revision == answer.revision)
                {
                    return snapshot;
                }
                assert!(
                    std::time::Instant::now() < deadline,
                    "answer {} revision {} never appeared in inbox index",
                    answer.id,
                    answer.revision
                );
                app.inbox_index.refresh();
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("state");
        let cwd = dir.path().join("workspace");
        std::fs::create_dir_all(&cwd).unwrap();
        let mut tab = RunTab::new(App::new(root.clone(), cwd.clone()));
        tab.app.home_path = Some(dir.path().to_path_buf());
        tab.app.account = "synthetic-inbox".to_string();
        tab.app.restore_state();
        let session = uuid::Uuid::new_v4().to_string();
        let caller = crate::inbox::Caller {
            conversation: tab.app.deleg.d.conversation_id().into(),
            run: tab.app.continuation.run_id().into(),
            attempt: Some(uuid::Uuid::new_v4().to_string()),
            workspace: cwd.clone(),
        };
        tab.app.native_owner = Some(crate::provider::interaction::InteractionOwner {
            conversation_id: caller.conversation.clone(),
            workspace: cwd.clone(),
            execution_cwd: cwd.clone(),
            run_id: caller.run.clone(),
            attempt_id: caller.attempt.clone().unwrap(),
            provider: tab.app.provider,
            account: tab.app.account.clone(),
            home: tab.app.home_path.clone(),
        });
        tab.app.apply_progress(TurnProgress::Session(session));
        let item = crate::inbox::create(
            &root,
            &caller,
            &serde_json::json!({"title":"Review", "severity":"soon"}),
        )
        .unwrap();
        let answer = crate::inbox::answer(&root, &item.id, "continue", None, vec![]).unwrap();
        wait_for_answer_index(&tab.app, &answer);
        tab.app.on_tick(false);
        assert!(tab.app.queue.items.is_empty());
        tab.refresh_chat_ownership();
        let record = tab.app.keep.lease.as_ref().unwrap().record_id();
        let save = super::recovery::recovery_root(&root, &cwd)
            .unwrap()
            .join(&record)
            .join("recovery.json");
        let backup = save.with_extension("backup");
        std::fs::rename(&save, &backup).unwrap();
        std::fs::create_dir(&save).unwrap();
        tab.app.inbox_polled = None;
        tab.app.on_tick(false);
        assert!(tab.app.queue.items.is_empty());
        assert_eq!(
            crate::inbox::read(&root, &item.id).unwrap().status,
            crate::inbox::Status::Answered
        );
        std::fs::remove_dir(&save).unwrap();
        std::fs::rename(&backup, &save).unwrap();

        let lock = root.join("inbox").join(format!("{}.lock", item.id));
        std::fs::remove_file(&lock).unwrap();
        std::fs::create_dir(&lock).unwrap();
        tab.app.inbox_polled = None;
        tab.app.on_tick(false);
        assert_eq!(tab.app.queue.items.len(), 1);
        assert_eq!(
            crate::inbox::read(&root, &item.id).unwrap().status,
            crate::inbox::Status::Answered
        );
        assert_eq!(
            tab.app
                .keep
                .lease
                .as_ref()
                .unwrap()
                .data()
                .unwrap()
                .inbox_receipts
                .len(),
            1
        );
        std::fs::remove_dir(&lock).unwrap();
        let session = tab.app.native_session_id.clone();
        let provider = tab.app.provider;
        let account = tab.app.account.clone();
        let home = tab.app.home_path.clone();
        tab.app.workspace.flush_file_recovery().unwrap();
        drop(tab);
        if other_pane {
            let mut other = RunTab::new(App::new(root.clone(), cwd.clone()));
            other
                .app
                .deleg
                .d
                .restore_conversation_identity(&caller.conversation)
                .unwrap();
            let recovery = super::recovery::recovery_root(&root, &cwd).unwrap();
            let lease = super::recovery::create(&recovery).unwrap();
            let other_record = lease.record_id();
            drop(lease);
            other.app.restore_state_for_record(Some(&other_record));
            other.app.provider = provider;
            other.app.account = account.clone();
            other.app.home_path = home.clone();
            other.app.native_session_id = session.clone();
            other.refresh_chat_ownership();
            wait_for_answer_index(&other.app, &answer);
            other.app.on_tick(false);
            assert!(
                other.app.queue.items.is_empty(),
                "duplicate inbox answer in another pane"
            );
            assert_eq!(
                crate::inbox::read(&root, &item.id).unwrap().status,
                crate::inbox::Status::Delivered
            );
            let original = super::recovery::claim(&recovery, &record).unwrap();
            assert_eq!(original.data().unwrap().queue.len(), 1);
            return;
        }
        let mut restored = RunTab::new(App::new(root.clone(), cwd));
        restored
            .app
            .deleg
            .d
            .restore_conversation_identity(&caller.conversation)
            .unwrap();
        restored.app.restore_state_for_record(Some(&record));
        assert_eq!(
            restored.app.keep.lease.as_ref().unwrap().record_id(),
            record
        );
        restored.app.provider = provider;
        restored.app.account = account;
        restored.app.home_path = home;
        restored.app.native_session_id = session;
        restored.refresh_chat_ownership();
        wait_for_answer_index(&restored.app, &answer);
        restored.app.on_tick(false);
        assert_eq!(restored.app.queue.items.len(), 1);
        assert!(restored.app.queue.paused);
        assert_eq!(
            crate::inbox::read(&root, &item.id).unwrap().status,
            crate::inbox::Status::Delivered
        );
        let account = std::mem::replace(&mut restored.app.account, "switched-account".into());
        if skip_blocked {
            restored.app.queue.items.push("ordinary prompt".into());
            restored.app.queue.paused = false;
            restored.app.queue.dispatch.set_automatic();
            restored.app.queue_advance(&restored.turn_tx);
            assert_eq!(restored.turn_rx.try_recv().unwrap(), "ordinary prompt");
            assert_eq!(restored.app.queue.items.len(), 1);
            return;
        }
        if delete {
            restored.app.queue.focused = true;
            let key = KeyEvent::new(KeyCode::Delete, KeyModifiers::NONE);
            assert!(super::queue::handle_key(
                &mut restored.app,
                &crate::tui::Hits::default(),
                &key
            ));
            assert!(restored.app.queue.items.is_empty());
            let returned = crate::inbox::read(&root, &item.id).unwrap();
            assert_eq!(returned.status, crate::inbox::Status::Answered);
            assert_eq!(returned.answer.as_ref().unwrap().text, "continue");
            let snapshot = wait_for_answer_index(&restored.app, &returned);
            assert!(snapshot
                .list(false)
                .iter()
                .any(|entry| entry.id == item.id && entry.answer_returned));
            return;
        }
        restored.app.queue.dispatch.set_explicit();
        restored.app.queue_advance(&restored.turn_tx);
        assert!(restored.turn_rx.try_recv().is_err());
        assert_eq!(restored.app.queue.items.len(), 1);
        restored.app.account = account;
        restored.app.queue.dispatch.set_explicit();
        restored.app.queue_advance(&restored.turn_tx);
        let dispatched = restored.turn_rx.try_recv().unwrap();
        assert_eq!(
            crate::inbox::prompt_receipt(&dispatched),
            Some(item.id.as_str())
        );
        assert!(restored.app.queue.items.is_empty());
    }

    #[test]
    fn motion_off_has_no_spinner_redraws() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        for _ in 0..25 {
            h.tick(true, false);
            h.draw_if_dirty();
        }
        assert_eq!(h.draws, 1);
    }

    #[test]
    fn resize_redraws() {
        let mut h = RedrawHarness {
            dirty: true,
            ..Default::default()
        };
        h.draw_if_dirty();
        h.resize();
        h.draw_if_dirty();
        assert_eq!(h.draws, 2);
    }
}

#[cfg(test)]
mod panic_log_tests {
    #[test]
    fn opening_a_saved_chat_in_another_workspace_uses_a_display_cwd() {
        use super::*;

        for (name, prefixed_request) in [
            ("other-workspace", true),
            ("workspace with spaces 日本語", false),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let cwd = root.join(name);
            let home = root.join("fixture-home");
            std::fs::create_dir(&cwd).unwrap();
            std::fs::create_dir_all(home.join("sessions")).unwrap();
            let canonical = cwd.canonicalize().unwrap();
            #[cfg(windows)]
            assert!(canonical.to_string_lossy().starts_with(r"\\?\"));

            let session = "8facabf0-7af5-4701-85bd-76ac30604475";
            let meta = serde_json::json!({
                "type": "session_meta", "payload": {"id": session, "cwd": cwd}
            });
            std::fs::write(home.join("sessions/fixture.jsonl"), format!("{meta}\n")).unwrap();
            crate::store::upsert_stored_account(
                root,
                crate::store::StoredAccount {
                    id: "fixture".into(),
                    provider: ProviderKind::Codex,
                    home_path: Some(home.to_string_lossy().into_owned()),
                    label: "Fixture".into(),
                    created_at: "0".into(),
                },
            )
            .unwrap();

            let mut origin = new_tab_app(root, root, false);
            let requested = if prefixed_request { &canonical } else { &cwd };
            assert!(origin.request_resume_session_in_workspace(
                "fixture",
                session,
                Some(requested)
            ));
            let request = origin.session_ui.resume_request.take().unwrap();
            let mut tabs = tabs::TabSet::new(RunTab::new(origin));
            resume_in_tabs(&mut tabs, request, root, false);
            assert_eq!(tabs.tabs.len(), 2);
            assert_eq!(
                tabs.active().app.cwd,
                crate::workspace_paths::display_path(requested)
            );
            assert_eq!(tabs.active().app.cwd.canonicalize().unwrap(), canonical);
        }
    }

    #[test]
    fn resuming_an_open_chat_focuses_its_busy_owner_and_keeps_both_drafts() {
        use super::*;
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("fixture-home");
        std::fs::create_dir_all(home.join("sessions")).unwrap();
        let session = "8facabf0-7af5-4701-85bd-76ac30604475";
        std::fs::write(
            home.join("sessions/fixture.jsonl"),
            format!("{}\n", serde_json::json!({"type":"session_meta", "payload":{"id":session,"cwd":dir.path()}})),
        ).unwrap();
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
        let mut owner = new_tab_app(dir.path(), dir.path(), false);
        owner.provider = ProviderKind::Codex;
        owner.account = "fixture".into();
        owner.home_path = Some(home);
        owner.native_session_id = Some(session.into());
        owner.editor.set_text("owning tab draft");
        owner.busy = true;
        let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
        owner.preparing_cancel = Some(cancel.clone());
        let conversation = owner.deleg.d.conversation_id().to_owned();
        let mut tabs = tabs::TabSet::new(RunTab::new(owner));
        let mut origin = new_tab_app(dir.path(), dir.path(), false);
        origin.editor.set_text("other tab draft");
        assert!(origin.request_resume_session("fixture", session));
        let request = origin.session_ui.resume_request.take().unwrap();
        tabs.add(RunTab::new(origin));
        resume_in_tabs(&mut tabs, request, dir.path(), false);
        assert_eq!(tabs.tabs.len(), 2);
        assert_eq!(tabs.active, 0);
        assert!(tabs.active().app.busy);
        assert_eq!(
            tabs.active().app.native_session_id.as_deref(),
            Some(session)
        );
        assert_eq!(tabs.active().app.deleg.d.conversation_id(), conversation);
        assert_eq!(tabs.tabs[0].app.editor.text(), "owning tab draft");
        assert_eq!(tabs.tabs[1].app.editor.text(), "other tab draft");
        assert!(!cancel.load(std::sync::atomic::Ordering::SeqCst));
        assert!(!tabs.active().app.session_ui.loading());
        assert!(tabs
            .tabs
            .iter_mut()
            .all(|tab| tab.turn_rx.try_recv().is_err()));
    }

    #[test]
    fn home_tab_keeps_the_previous_chat_draft_and_owns_new_recovery() {
        use super::*;
        let dir = tempfile::tempdir().unwrap();
        let mut original = new_tab_app(dir.path(), dir.path(), false);
        original.editor.set_text("draft belongs to previous chat");
        original.queue.items.push("queued in previous chat".into());
        let mut tabs = tabs::TabSet::new(RunTab::new(original));
        landing::open_home(&mut tabs.active_mut().app);
        assert_eq!(
            tabs.active_mut().app.tab_request.take(),
            Some(tabs::TabAction::Home)
        );
        let mut home = new_tab_app(dir.path(), dir.path(), false);
        landing::open_home_tab(&mut home);
        assert!(home.editor.is_empty());
        assert!(home.queue.items.is_empty());
        tabs.add(RunTab::new(home));
        assert!(landing::visible(&tabs.active().app));
        tabs.next(true);
        assert_eq!(
            tabs.active().app.editor.text(),
            "draft belongs to previous chat"
        );
        assert_eq!(tabs.active().app.queue.items[0], "queued in previous chat");
    }

    #[test]
    fn creating_a_new_tab_does_not_retry_recovery_persistence_synchronously() {
        use super::*;
        let dir = tempfile::tempdir().unwrap();
        let _tab = new_tab_app(dir.path(), dir.path(), false);
        assert!(
            !dir.path().join("pane-recovery").exists(),
            "Ctrl+T setup must leave recovery persistence to the normal tick"
        );
    }

    #[test]
    fn panic_log_line_never_contains_payload_text() {
        let secret = "SECRET-PANIC-PAYLOAD";
        let payload = secret.to_string();
        let line = super::format_panic_log_line(&payload, Some(std::panic::Location::caller()));
        assert!(!line.contains(secret));
        assert!(line.contains("location="));
    }
}
