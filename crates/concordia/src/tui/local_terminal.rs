use super::*;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::num::NonZeroU16;
use std::sync::mpsc::{self, Receiver, SyncSender, TrySendError};

const QUEUE: usize = 64;
const CHUNK: usize = 8192;
const MAX_PASTE: usize = 64 * 1024;
const SCROLLBACK: usize = 2000;
const MAX_PENDING_INPUT: usize = 256 * 1024;

#[derive(Default, PartialEq, Eq)]
enum View {
    #[default]
    Chat,
    Shell,
}

enum Output {
    Bytes(Vec<u8>),
    Error(String),
}

enum Phase {
    Running,
    Exited(String),
}

struct Replies {
    input: Option<SyncSender<Vec<u8>>>,
    failed: bool,
}

impl vt100::Callbacks for Replies {
    fn unhandled_csi(
        &mut self,
        screen: &mut vt100::Screen,
        first: Option<u8>,
        second: Option<u8>,
        params: &[&[u16]],
        command: char,
    ) {
        let parameter = params
            .first()
            .and_then(|values| values.first())
            .copied()
            .unwrap_or(0);
        let response = match (first, second, command, parameter) {
            (None, None, 'n', 6) => {
                let (row, column) = screen.cursor_position();
                format!("\x1b[{};{}R", row + 1, column + 1).into_bytes()
            }
            (None, None, 'n', 5) => b"\x1b[0n".to_vec(),
            (None, None, 'c', 0) => b"\x1b[?1;2c".to_vec(),
            _ => return,
        };
        self.failed |= self
            .input
            .as_ref()
            .is_none_or(|input| input.try_send(response).is_err());
    }
}

struct Session {
    parser: vt100::Parser<()>,
    reply_size: std::sync::Arc<std::sync::atomic::AtomicU32>,
    closing: std::sync::Arc<std::sync::atomic::AtomicBool>,
    master: Option<Box<dyn MasterPty + Send>>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    tree: Option<crate::process_lifetime::ProcessTree>,
    input: Option<SyncSender<Vec<u8>>>,
    output: Option<Receiver<Output>>,
    phase: Phase,
    pending: std::collections::VecDeque<Vec<u8>>,
    pending_bytes: usize,
    refused_input: bool,
    name: String,
    owner: Option<String>,
    fork: Option<ClaudeFork>,
    size: (u16, u16),
}

struct ClaudeFork {
    root: PathBuf,
    workspace: PathBuf,
    parent: String,
    parent_path: PathBuf,
    name: Option<String>,
    child: crate::native_memory::Binding,
    path: PathBuf,
    lease: Option<super::chat_ownership::Lease>,
    checked_file: Option<(u64, Option<std::time::SystemTime>)>,
    next_check: Instant,
    finished: bool,
}

impl ClaudeFork {
    fn prepare(app: &App, name: &str) -> Result<Self, String> {
        if name.chars().any(char::is_control) {
            return Err("A fork name must be on one line".into());
        }
        let parent = app
            .native_session_id
            .clone()
            .ok_or("Open a saved Claude chat first")?;
        let home = app
            .home_path
            .as_deref()
            .ok_or("The Claude account has no native home")?;
        let binding =
            crate::native_memory::Binding::new(app.provider, &app.account, home, &parent)?;
        let (_, path) = crate::native_memory::verified_claude_session(
            &app.state_root,
            &binding,
            &app.cwd,
            false,
        )?;
        let child_id = uuid::Uuid::new_v4().to_string();
        let key = super::chat_ownership::Key::native(binding.provider, &binding.home, &child_id)?;
        let lease = super::chat_ownership::Lease::acquire(&app.state_root, &key)?;
        Ok(Self {
            root: app.state_root.clone(),
            workspace: app.cwd.clone(),
            parent,
            path: path.with_file_name(format!("{child_id}.jsonl")),
            parent_path: crate::workspace_paths::display_path(&path),
            name: (!name.is_empty()).then(|| name.to_owned()),
            child: crate::native_memory::Binding {
                session_id: child_id,
                ..binding
            },
            lease: Some(lease),
            checked_file: None,
            next_check: Instant::now(),
            finished: false,
        })
    }

    fn record(&mut self, closing: bool) -> Option<String> {
        if self.finished {
            return None;
        }
        let now = Instant::now();
        if !closing && now < self.next_check {
            return None;
        }
        self.next_check = now + std::time::Duration::from_millis(500);
        let file = self
            .path
            .metadata()
            .ok()
            .map(|info| (info.len(), info.modified().ok()));
        if !closing && (file.is_none() || file == self.checked_file) {
            return None;
        }
        self.checked_file = file;
        let result = if file.is_some() {
            crate::native_memory::verified_claude_session(
                &self.root,
                &self.child,
                &self.workspace,
                true,
            )
            .and_then(|(summary, path)| {
                if path != self.path {
                    return Err("the child transcript moved from its expected workspace".into());
                }
                crate::chat_library::change(
                    &self.root,
                    &self.child,
                    &summary,
                    crate::chat_library::Change::ForkedFrom(self.parent.clone()),
                )
            })
        } else {
            Err("Claude did not write a child transcript".into())
        };
        match result {
            Ok(()) => {
                self.finished = true;
                Some(format!(
                    "Claude fork saved in Home · {}",
                    self.child.session_id
                ))
            }
            Err(error) if closing => {
                self.finished = true;
                Some(format!("Claude fork could not be recorded: {error}"))
            }
            Err(_) => None,
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        crate::logging::info("local_terminal shutdown begin");
        self.closing
            .store(true, std::sync::atomic::Ordering::Release);
        self.input.take();
        self.output.take();
        crate::logging::info("local_terminal shutdown child_kill begin");
        let _ = self.child.kill();
        crate::logging::info("local_terminal shutdown child_kill end; tree_close begin");
        self.tree.take();
        crate::logging::info("local_terminal shutdown tree_close end; master_close begin");
        self.master.take();
        crate::logging::info("local_terminal shutdown master_close end");
    }
}

#[derive(Default)]
pub(super) struct State {
    session: Option<Session>,
    view: View,
    notice: Option<String>,
    fork_update: Option<String>,
}

impl State {
    pub(super) fn visible(&self) -> bool {
        self.view == View::Shell
    }

    pub(super) fn running(&self) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| matches!(session.phase, Phase::Running))
    }

    pub(super) fn owns_fork(&self, key: &super::chat_ownership::Key) -> bool {
        self.session
            .as_ref()
            .and_then(|session| session.fork.as_ref())
            .and_then(|fork| fork.lease.as_ref())
            .is_some_and(|lease| lease.key() == key)
    }

    fn fork_running(&self) -> bool {
        self.running()
            && self
                .session
                .as_ref()
                .is_some_and(|session| session.fork.is_some())
    }

    pub(super) fn stop(&mut self) {
        if let Some(mut session) = self.session.take() {
            let fork = session.fork.take();
            drop(session);
            if let Some(update) = fork.and_then(|mut fork| fork.record(true)) {
                self.fork_update = Some(update);
            }
        }
        self.view = View::Chat;
        self.notice = None;
    }

    fn show(&mut self, cwd: &Path) {
        if self.session.is_none() {
            match Session::start(cwd, None) {
                Ok(session) => self.session = Some(session),
                Err(error) => {
                    self.notice = Some(format!("Could not start local terminal: {error}"))
                }
            }
        }
        self.view = View::Shell;
    }

    pub(super) fn poll(&mut self) -> bool {
        let Some(session) = self.session.as_mut() else {
            return false;
        };
        let mut changed = false;
        session.flush_input();
        for _ in 0..QUEUE {
            match session
                .output
                .as_ref()
                .and_then(|receiver| receiver.try_recv().ok())
            {
                Some(Output::Bytes(bytes)) => {
                    session.parser.process(&bytes);
                    changed = true;
                }
                Some(Output::Error(error)) => {
                    self.notice = Some(error);
                    changed = true;
                }
                None => break,
            }
        }
        if matches!(session.phase, Phase::Running) {
            match session.child.try_wait() {
                Ok(Some(status)) => {
                    session.phase = Phase::Exited(status.to_string());
                    session.input.take();
                    session.pending.clear();
                    session.pending_bytes = 0;
                    session.tree.take();
                    changed = true;
                }
                Err(error) => {
                    self.notice = Some(format!("Terminal status unavailable: {error}"));
                }
                Ok(None) => {}
            }
        }
        if let Some(fork) = session.fork.as_mut() {
            let exited = matches!(session.phase, Phase::Exited(_));
            if exited && fork.lease.is_some() {
                session.name = "Claude Code fork · F11 Back to chat".into();
            }
            if let Some(update) = fork.record(exited) {
                if !exited {
                    session.name = "Claude Code fork · Ctrl+Shift+W Close".into();
                }
                self.notice = Some(update.clone());
                self.fork_update = Some(update);
                changed = true;
            }
            if exited {
                fork.lease = None;
            }
        }
        changed && self.visible()
    }

    pub(super) fn take_fork_update(&mut self) -> Option<String> {
        self.fork_update.take()
    }

    fn write(&mut self, bytes: Vec<u8>) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        if !matches!(session.phase, Phase::Running) {
            return;
        }
        if bytes == b"\x03" {
            session.pending.clear();
            session.pending_bytes = 0;
            session.refused_input = false;
        } else if session.refused_input {
            return;
        }
        if session.pending_bytes.saturating_add(bytes.len()) > MAX_PENDING_INPUT {
            session.refused_input = true;
            self.notice = Some(
                "Terminal input limit reached. Ctrl+C cancels pending input; Enter is blocked."
                    .into(),
            );
            return;
        }
        session.parser.screen_mut().set_scrollback(0);
        for chunk in bytes.chunks(CHUNK) {
            session.pending.push_back(chunk.to_vec());
        }
        session.pending_bytes += bytes.len();
        session.flush_input();
        self.notice = None;
    }

    pub(super) fn paste(&mut self, text: &str) {
        if text.len() > MAX_PASTE {
            self.notice = Some("Terminal paste exceeds 64 KiB; nothing was sent".into());
            return;
        }
        let clean = text
            .replace("\r\n", "\n")
            .replace('\r', "\n")
            .chars()
            .filter(|character| !character.is_control() || matches!(character, '\t' | '\n'))
            .collect::<String>();
        let bracketed = self
            .session
            .as_ref()
            .is_some_and(|session| session.parser.screen().bracketed_paste());
        if bracketed {
            self.write(format!("\x1b[200~{clean}\x1b[201~").into_bytes());
        } else {
            self.write(clean.replace('\n', "\r").into_bytes());
        }
    }

    fn scroll(&mut self, delta: isize) {
        if let Some(session) = self.session.as_mut() {
            let current = session.parser.screen().scrollback();
            session
                .parser
                .screen_mut()
                .set_scrollback(current.saturating_add_signed(delta));
        }
    }
}

impl Session {
    fn flush_input(&mut self) {
        let Some(sender) = self.input.as_ref() else {
            return;
        };
        while let Some(bytes) = self.pending.pop_front() {
            let length = bytes.len();
            match sender.try_send(bytes) {
                Ok(()) => self.pending_bytes -= length,
                Err(TrySendError::Full(bytes)) => {
                    self.pending.push_front(bytes);
                    break;
                }
                Err(TrySendError::Disconnected(bytes)) => {
                    self.pending.push_front(bytes);
                    break;
                }
            }
        }
    }
    fn start(cwd: &Path, command: Option<CommandBuilder>) -> anyhow::Result<Self> {
        let size = (24, 80);
        let reply_size = std::sync::Arc::new(std::sync::atomic::AtomicU32::new((24 << 16) | 80));
        let reader_size = reply_size.clone();
        let closing = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let writer_closing = closing.clone();
        let (out_tx, output) = mpsc::sync_channel(QUEUE);
        let errors = out_tx.clone();
        let (input, in_rx) = mpsc::sync_channel::<Vec<u8>>(QUEUE);
        let (reply_tx, reply_rx) = mpsc::sync_channel::<Vec<u8>>(QUEUE);
        let (reader_init, reader_ready) = mpsc::sync_channel::<Box<dyn Read + Send>>(1);
        let (writer_init, writer_ready) = mpsc::sync_channel::<Box<dyn Write + Send>>(1);
        std::thread::Builder::new()
            .name("concordia-terminal-output".into())
            .spawn(move || {
                let Ok(mut reader) = reader_ready.recv() else {
                    return;
                };
                let mut parser = vt100::Parser::new_with_callbacks(
                    NonZeroU16::new(24).unwrap(),
                    NonZeroU16::new(80).unwrap(),
                    0,
                    Replies {
                        input: Some(reply_tx),
                        failed: false,
                    },
                );
                let mut size = (24, 80);
                let mut connected = true;
                let mut buffer = [0; CHUNK];
                loop {
                    match reader.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(length) => {
                            let packed = reader_size.load(std::sync::atomic::Ordering::Relaxed);
                            let next = ((packed >> 16) as u16, packed as u16);
                            if next != size {
                                parser.set_size(
                                    NonZeroU16::new(next.0).unwrap(),
                                    NonZeroU16::new(next.1).unwrap(),
                                );
                                size = next;
                            }
                            parser.process(&buffer[..length]);
                            if parser.callbacks().failed && connected {
                                connected = out_tx
                                    .send(Output::Error(
                                        "Terminal status reply queue overflowed".into(),
                                    ))
                                    .is_ok();
                                parser.callbacks_mut().failed = false;
                            }
                            if connected {
                                connected = out_tx
                                    .send(Output::Bytes(buffer[..length].to_vec()))
                                    .is_ok();
                            }
                        }
                        Err(error) => {
                            if connected {
                                let _ =
                                    out_tx.send(Output::Error(format!("Terminal output: {error}")));
                            }
                            break;
                        }
                    }
                }
            })?;
        std::thread::Builder::new()
            .name("concordia-terminal-input".into())
            .spawn(move || {
                let Ok(mut writer) = writer_ready.recv() else {
                    return;
                };
                let mut input_open = true;
                let mut cursor_ready = !cfg!(windows);
                let mut shutdown_started: Option<Instant> = None;
                loop {
                    if writer_closing.load(std::sync::atomic::Ordering::Acquire) {
                        let since = shutdown_started.get_or_insert_with(Instant::now);
                        if cursor_ready || since.elapsed() >= Duration::from_secs(1) {
                            if !cursor_ready {
                                crate::logging::info(
                                    "local_terminal Grok Build shutdown deadline; closing input",
                                );
                            }
                            break;
                        }
                    }
                    let bytes = match reply_rx.try_recv() {
                        Ok(bytes) => bytes,
                        Err(mpsc::TryRecvError::Empty) if input_open => {
                            match in_rx.recv_timeout(Duration::from_millis(10)) {
                                Ok(bytes) => bytes,
                                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                                Err(mpsc::RecvTimeoutError::Disconnected) => {
                                    input_open = false;
                                    continue;
                                }
                            }
                        }
                        Err(mpsc::TryRecvError::Empty) => {
                            match reply_rx.recv_timeout(Duration::from_millis(10)) {
                                Ok(bytes) => bytes,
                                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                            }
                        }
                        Err(mpsc::TryRecvError::Disconnected) if input_open => {
                            match in_rx.recv_timeout(Duration::from_millis(10)) {
                                Ok(bytes) => bytes,
                                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                                Err(mpsc::RecvTimeoutError::Disconnected) => break,
                            }
                        }
                        Err(mpsc::TryRecvError::Disconnected) => break,
                    };
                    if let Err(error) = writer.write_all(&bytes).and_then(|_| writer.flush()) {
                        let _ = errors.send(Output::Error(format!("Terminal input: {error}")));
                        break;
                    }
                    if bytes.starts_with(b"\x1b[") && bytes.ends_with(b"R") {
                        cursor_ready = true;
                        crate::logging::info("local_terminal inherited_cursor reply written");
                    }
                }
                drop(writer);
                crate::logging::info("local_terminal input worker closed");
            })?;
        let mut command = if let Some(command) = command {
            command
        } else {
            #[cfg(windows)]
            let program = which::which("pwsh.exe").or_else(|_| which::which("powershell.exe"))?;
            #[cfg(not(windows))]
            let program = std::env::var_os("SHELL")
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("/bin/sh"));
            let mut command = CommandBuilder::new(&program);
            #[cfg(windows)]
            command.args(["-NoLogo", "-NoProfile"]);
            command
        };
        let name = command
            .get_argv()
            .first()
            .map(|arg| arg.to_string_lossy().into_owned())
            .unwrap_or_default();
        command.cwd(cwd);
        command.env("TERM", "xterm-256color");
        let pair = native_pty_system().openpty(PtySize {
            rows: size.0,
            cols: size.1,
            pixel_width: 0,
            pixel_height: 0,
        })?;
        let reader = pair.master.try_clone_reader()?;
        let writer = pair.master.take_writer()?;
        writer_init
            .send(writer)
            .map_err(|_| anyhow::anyhow!("Terminal input worker stopped"))?;
        reader_init
            .send(reader)
            .map_err(|_| anyhow::anyhow!("Terminal output worker stopped"))?;
        let mut child = match pair.slave.spawn_command(command) {
            Ok(child) => child,
            Err(error) => {
                closing.store(true, std::sync::atomic::Ordering::Release);
                drop(output);
                drop(input);
                drop(pair);
                return Err(error);
            }
        };
        drop(pair.slave);
        let tree = match crate::process_lifetime::own_pty_process(child.as_ref()) {
            Ok(tree) => tree,
            Err(error) => {
                let _ = child.kill();
                closing.store(true, std::sync::atomic::Ordering::Release);
                drop(output);
                drop(input);
                drop(pair.master);
                anyhow::bail!(error);
            }
        };
        Ok(Self {
            parser: vt100::Parser::new(
                NonZeroU16::new(size.0).unwrap(),
                NonZeroU16::new(size.1).unwrap(),
                SCROLLBACK,
            ),
            reply_size,
            closing,
            master: Some(pair.master),
            child,
            tree: Some(tree),
            input: Some(input),
            output: Some(output),
            phase: Phase::Running,
            pending: Default::default(),
            pending_bytes: 0,
            refused_input: false,
            name,
            owner: None,
            fork: None,
            size,
        })
    }
}

pub(super) fn command(app: &mut App, args: &str) {
    match args.trim() {
        "" | "open" => app.local_terminal.show(&app.cwd),
        "native" => native_controls(app),
        "help" => app.flash(
            "/terminal open shows the local shell; native opens the selected provider's own interface on this chat's exact session when available; hide keeps it running; close stops it",
        ),
        "hide" => hide_terminal(app),
        "close" => app.local_terminal.stop(),
        _ => app.flash("usage: /terminal [open|native|help|hide|close]"),
    }
}

pub(super) fn native_controls(app: &mut App) {
    open_native(app, None, None);
}

pub(super) fn native_command(app: &mut App, command_line: &str) {
    open_native(app, Some(command_line), None);
}

pub(super) fn fork_claude(app: &mut App, name: &str) {
    if app.session_ui.loading() {
        app.flash("Wait for the selected chat to finish loading before forking");
        return;
    }
    if app.busy {
        app.flash("Finish the active turn before forking");
        return;
    }
    if app.local_terminal.running() {
        app.flash("Close the running terminal before forking. Open it with F11 and close it with Ctrl+Shift+W.");
        return;
    }
    match ClaudeFork::prepare(app, name) {
        Ok(fork) => open_native(app, None, Some(fork)),
        Err(error) => app.flash(format!("Claude fork could not open: {error}")),
    }
}

fn open_native(app: &mut App, initial_input: Option<&str>, fork: Option<ClaudeFork>) {
    if app.session_ui.loading() {
        app.flash("Wait for the selected chat to finish loading before opening its terminal");
        return;
    }
    app.provider_commands = None;
    let expected_owner = format!(
        "{}\0{}\0{}\0{}\0{}\0{}",
        app.deleg.d.conversation_id(),
        app.cwd.display(),
        app.provider.as_str(),
        app.account,
        app.home_path
            .as_deref()
            .map(|p| p.to_string_lossy())
            .unwrap_or_default(),
        app.native_session_id.as_deref().unwrap_or_default()
    );
    if let Some(session) = app.local_terminal.session.as_ref().filter(|session| {
        session.owner.as_deref() == Some(expected_owner.as_str())
            && matches!(session.phase, Phase::Running)
    }) {
        if session.fork.is_some() {
            app.flash(
                "Close the fork terminal first. Open it with F11 and close it with Ctrl+Shift+W.",
            );
            return;
        }
        app.local_terminal.view = View::Shell;
        app.local_terminal.notice = None;
        if let Some(command_line) = initial_input {
            app.local_terminal
                .write(format!("{command_line}\r").into_bytes());
        }
        return;
    }
    if app.local_terminal.session.is_some() {
        app.local_terminal.stop();
    }
    let launch = || -> anyhow::Result<Session> {
        let (mut program, grok_cli) = if app.provider == ProviderKind::GrokBuild {
            let (located, cli) = crate::provider::grok::locate_for_home(app.home_path.as_deref())
                .map_err(anyhow::Error::msg)?;
            (located.path, Some(cli))
        } else if app.provider == ProviderKind::Antigravity {
            (crate::provider::antigravity::binary()?, None)
        } else {
            (
                crate::provider::locate_real(app.provider)
                    .map_err(|e| anyhow::anyhow!("{e:?}"))?
                    .path,
                None,
            )
        };
        let mut args: Vec<std::ffi::OsString> = Vec::new();
        let mut env = Vec::new();
        if app.provider == ProviderKind::Antigravity {
            args.extend(
                crate::provider::antigravity::conversation_args(app.native_session_id.as_deref())?
                    .into_iter()
                    .map(std::ffi::OsString::from),
            );
            env = crate::provider::antigravity::account_env(app.home_path.as_deref());
        }
        if app.provider == ProviderKind::Codex {
            if let Some(native) = crate::provider::npm::codex(&program.to_string_lossy()) {
                program = native.program;
                env = native.env;
            }
            if let Some(session) = app
                .native_session_id
                .as_deref()
                .filter(|session| !session.trim().is_empty())
            {
                args.extend(["resume".into(), session.to_owned().into()]);
            }
        }
        if grok_cli == Some(crate::provider::grok::Cli::CursorAgent) {
            if let Some(session) = app
                .native_session_id
                .as_deref()
                .filter(|session| !session.trim().is_empty())
            {
                args.extend(["--resume".into(), session.to_owned().into()]);
            }
            let provider_args = std::mem::take(&mut args);
            let (interactive_program, interactive_args, interactive_env) =
                crate::cursor_usage::interactive_launch(&program.to_string_lossy());
            program = std::path::PathBuf::from(interactive_program);
            args.extend(interactive_args.into_iter().map(std::ffi::OsString::from));
            args.extend(provider_args);
            env.extend(interactive_env);
        } else if crate::provider::launch::is_batch_shim(&program.to_string_lossy()) {
            if let Some((node, script)) =
                crate::provider::npm::node_bridge(&program.to_string_lossy(), app.provider)
            {
                let provider_args = std::mem::take(&mut args);
                program = node;
                args.push(script.into_os_string());
                args.extend(provider_args);
            } else {
                anyhow::ensure!(
                    fork.is_none(),
                    "Select the Claude Code executable or its supported npm launcher to fork"
                );
                let shim = program;
                let provider_args = std::mem::take(&mut args);
                program = which::which("cmd.exe")?;
                args.extend(["/d".into(), "/c".into(), shim.into_os_string()]);
                args.extend(provider_args);
            }
        }
        if app.provider == ProviderKind::Claude {
            if let Some(fork) = &fork {
                args.extend([
                    "--resume".into(),
                    fork.parent_path.clone().into_os_string(),
                    "--fork-session".into(),
                    "--session-id".into(),
                    fork.child.session_id.clone().into(),
                ]);
                if let Some(name) = &fork.name {
                    args.push(format!("--name={name}").into());
                }
            } else if let Some(session) = app
                .native_session_id
                .as_deref()
                .filter(|session| !session.trim().is_empty())
            {
                args.extend(["--resume".into(), session.to_owned().into()]);
            }
        }
        let mut command = CommandBuilder::new(program);
        command.args(args);
        match app.provider {
            ProviderKind::Antigravity => {
                for key in
                    crate::provider::antigravity::account_env_remove(app.home_path.as_deref())
                {
                    command.env_remove(key);
                }
            }
            ProviderKind::Codex | ProviderKind::Claude => {
                if let Some(home) = &app.home_path {
                    let key = match app.provider {
                        ProviderKind::Codex => "CODEX_HOME",
                        _ => "CLAUDE_CONFIG_DIR",
                    };
                    command.env(key, home);
                }
            }
            ProviderKind::Opencode => {
                if let Some(home) = &app.home_path {
                    command.env("OPENCODE_HOME", home);
                }
            }
            ProviderKind::GrokBuild => {
                let auth = if grok_cli == Some(crate::provider::grok::Cli::Grok) {
                    crate::provider::grok::auth(app.home_path.as_deref())
                } else {
                    crate::provider::cursor::account_auth(app.home_path.as_deref())?
                };
                for key in auth.env_remove {
                    command.env_remove(key);
                }
                env.extend(auth.env);
            }
        }
        for (key, value) in env {
            command.env(key, value);
        }
        let mut session = Session::start(&app.cwd, Some(command))?;
        session.owner = Some(expected_owner.clone());
        let provider = crate::accounts::display_provider_name(app.provider);
        let account = app.account_heading();
        session.name = if account.eq_ignore_ascii_case(provider) {
            format!("{provider}'s own interface")
        } else {
            format!("{provider}'s own interface · {account}")
        };
        Ok(session)
    };
    match launch() {
        Ok(mut session) => {
            if fork.is_some() {
                session.name = "Claude Code fork · Send a message to save it in Home".into();
            }
            session.fork = fork;
            app.local_terminal.session = Some(session);
            if let Some(command_line) = initial_input {
                app.local_terminal
                    .write(format!("{command_line}\r").into_bytes());
            }
            app.local_terminal.view = View::Shell;
            app.local_terminal.notice = None;
        }
        Err(error) => app.flash(format!("Native controls could not open: {error}")),
    }
}

fn hide_terminal(app: &mut App) {
    app.local_terminal.view = View::Chat;
    if app.local_terminal.fork_running() {
        app.flash("Fork terminal still running. F11 opens it. Ctrl+Shift+W closes it.");
    }
}

pub(super) fn key(app: &mut App, key: &KeyEvent) -> bool {
    if key.kind == KeyEventKind::Release {
        return app.local_terminal.visible();
    }
    let ctrl =
        key.modifiers.contains(KeyModifiers::CONTROL) && !key.modifiers.contains(KeyModifiers::ALT);
    let alt =
        key.modifiers.contains(KeyModifiers::ALT) && !key.modifiers.contains(KeyModifiers::CONTROL);
    if key.code == KeyCode::F(11) && key.modifiers.is_empty()
        || ctrl && matches!(key.code, KeyCode::Char('`'))
    {
        if app.local_terminal.visible() {
            hide_terminal(app);
            if let Some(session) = app.native_session_id.clone() {
                app.reload_restored_history(&session);
            }
        } else if app.rename_editor.is_none() && !worker_input::active(app) && !app.raster.active()
        {
            app.local_terminal.show(&app.cwd);
        }
        return true;
    }
    if !app.local_terminal.visible() {
        return false;
    }
    if ctrl
        && key.modifiers.contains(KeyModifiers::SHIFT)
        && matches!(key.code, KeyCode::Char('w' | 'W'))
    {
        app.local_terminal.stop();
        return true;
    }
    if key.code == KeyCode::F(6) && key.modifiers.is_empty() {
        hide_terminal(app);
        return true;
    }
    if key.code == KeyCode::PageUp && key.modifiers.contains(KeyModifiers::SHIFT) {
        app.local_terminal.scroll(10);
        return true;
    }
    if key.code == KeyCode::PageDown && key.modifiers.contains(KeyModifiers::SHIFT) {
        app.local_terminal.scroll(-10);
        return true;
    }
    if (matches!(key.code, KeyCode::Char('v' | 'V')) && ctrl)
        || key.code == KeyCode::Insert && key.modifiers.contains(KeyModifiers::SHIFT)
    {
        match clipboard::get_text() {
            Ok(text) => app.local_terminal.paste(&text),
            Err(error) => app.local_terminal.notice = Some(format!("Paste failed: {error}")),
        }
        return true;
    }
    let application = app
        .local_terminal
        .session
        .as_ref()
        .is_some_and(|session| session.parser.screen().application_cursor());
    let modifier = 1
        + u8::from(key.modifiers.contains(KeyModifiers::SHIFT))
        + 2 * u8::from(key.modifiers.contains(KeyModifiers::ALT))
        + 4 * u8::from(key.modifiers.contains(KeyModifiers::CONTROL));
    let navigation = |suffix: char| {
        if modifier > 1 {
            format!("\x1b[1;{modifier}{suffix}").into_bytes()
        } else if application {
            format!("\x1bO{suffix}").into_bytes()
        } else {
            format!("\x1b[{suffix}").into_bytes()
        }
    };
    let tilde = |number| {
        if modifier > 1 {
            format!("\x1b[{number};{modifier}~").into_bytes()
        } else {
            format!("\x1b[{number}~").into_bytes()
        }
    };
    let bytes = match key.code {
        KeyCode::Char(character) if ctrl && character.is_ascii() => {
            let code = character.to_ascii_uppercase() as u8;
            if code == b' ' {
                vec![0]
            } else if (b'@'..=b'_').contains(&code) {
                vec![code & 0x1f]
            } else {
                Vec::new()
            }
        }
        KeyCode::Char(character) => {
            let mut bytes = character.to_string().into_bytes();
            if alt {
                bytes.insert(0, 0x1b);
            }
            bytes
        }
        KeyCode::Enter => b"\r".to_vec(),
        KeyCode::Backspace if ctrl => vec![0x17],
        KeyCode::Backspace if alt => b"\x1b\x7f".to_vec(),
        KeyCode::Backspace => vec![0x7f],
        KeyCode::Tab => b"\t".to_vec(),
        KeyCode::BackTab => b"\x1b[Z".to_vec(),
        KeyCode::Esc => vec![0x1b],
        KeyCode::Up => navigation('A'),
        KeyCode::Down => navigation('B'),
        KeyCode::Right => navigation('C'),
        KeyCode::Left => navigation('D'),
        KeyCode::Home => navigation('H'),
        KeyCode::End => navigation('F'),
        KeyCode::Insert => tilde(2),
        KeyCode::Delete => tilde(3),
        KeyCode::PageUp => tilde(5),
        KeyCode::PageDown => tilde(6),
        KeyCode::F(number @ 1..=4) => {
            let suffix = char::from(b'P' + number - 1);
            if modifier > 1 {
                format!("\x1b[1;{modifier}{suffix}").into_bytes()
            } else {
                format!("\x1bO{suffix}").into_bytes()
            }
        }
        KeyCode::F(number @ 5..=12) => {
            tilde([15, 17, 18, 19, 20, 21, 23, 24][usize::from(number - 5)])
        }
        _ => Vec::new(),
    };
    if !bytes.is_empty() {
        app.local_terminal.write(bytes);
    }
    true
}

pub(super) fn mouse(app: &mut App, event: MouseEvent) -> bool {
    if !app.local_terminal.visible() {
        return false;
    }
    match event.kind {
        MouseEventKind::ScrollUp => app.local_terminal.scroll(3),
        MouseEventKind::ScrollDown => app.local_terminal.scroll(-3),
        _ => {}
    }
    true
}

fn color(value: vt100::Color) -> Color {
    match value {
        vt100::Color::Default => Color::Reset,
        vt100::Color::Idx(index) => Color::Indexed(index),
        vt100::Color::Rgb(r, g, b) => Color::Rgb(r, g, b),
    }
}

pub(super) fn resize(app: &mut App, area: Rect) {
    let content = Rect::new(
        area.x,
        area.y + 1,
        area.width,
        area.height.saturating_sub(2),
    );
    let Some(session) = app.local_terminal.session.as_mut() else {
        return;
    };
    if session.size == (content.height, content.width) {
        return;
    }
    let size = PtySize {
        rows: content.height,
        cols: content.width,
        pixel_width: 0,
        pixel_height: 0,
    };
    match session.master.as_ref().unwrap().resize(size) {
        Ok(()) => {
            session.parser.set_size(
                NonZeroU16::new(content.height).unwrap(),
                NonZeroU16::new(content.width).unwrap(),
            );
            session.size = (content.height, content.width);
            session.reply_size.store(
                (u32::from(content.height) << 16) | u32::from(content.width),
                std::sync::atomic::Ordering::Relaxed,
            );
        }
        Err(error) => app.local_terminal.notice = Some(format!("Terminal resize: {error}")),
    }
}

pub(super) fn draw(frame: &mut Frame, app: &App, hits: &mut Hits, area: Rect) {
    hits.areas = Areas::default();
    frame.render_widget(Clear, area);
    if area.height < 3 || area.width == 0 {
        return;
    }
    let footer = Rect::new(area.x, area.bottom() - 1, area.width, 1);
    let content = Rect::new(area.x, area.y + 1, area.width, area.height - 2);
    let mut title = " Local terminal".to_string();
    if let Some(session) = app.local_terminal.session.as_ref() {
        title = if session.owner.is_some() {
            format!(" {}", session.name)
        } else {
            let shell = std::path::Path::new(&session.name)
                .file_stem()
                .map(|stem| stem.to_string_lossy().into_owned())
                .unwrap_or_else(|| session.name.clone());
            format!(" {shell} \u{b7} local terminal")
        };
        let screen = session.parser.screen();
        for row in 0..content.height {
            for column in 0..content.width {
                let Some(cell) = screen.cell(row, column) else {
                    continue;
                };
                if cell.is_wide_continuation() {
                    continue;
                }
                let mut style = Style::default()
                    .fg(color(cell.fgcolor()))
                    .bg(color(cell.bgcolor()));
                for (enabled, modifier) in [
                    (cell.bold(), Modifier::BOLD),
                    (cell.dim(), Modifier::DIM),
                    (cell.italic(), Modifier::ITALIC),
                    (cell.underline(), Modifier::UNDERLINED),
                    (cell.inverse(), Modifier::REVERSED),
                ] {
                    if enabled {
                        style = style.add_modifier(modifier);
                    }
                }
                let symbol = if cell.has_contents() {
                    cell.contents()
                } else {
                    " "
                };
                frame
                    .buffer_mut()
                    .set_string(content.x + column, content.y + row, symbol, style);
            }
        }
        if let Phase::Exited(status) = &session.phase {
            title.push_str(&format!(" \u{b7} exited: {status}"));
        }
        if !screen.hide_cursor()
            && screen.scrollback() == 0
            && matches!(session.phase, Phase::Running)
        {
            let (row, column) = screen.cursor_position();
            if row < content.height && column < content.width {
                frame.set_cursor_position((content.x + column, content.y + row));
            }
        }
    }
    frame.render_widget(
        Paragraph::new(title).style(Style::default().fg(Color::Cyan)),
        Rect::new(area.x, area.y, area.width, 1),
    );
    let hint = match app.local_terminal.notice.as_deref() {
        Some(notice) => notice.to_owned(),
        None => {
            let items: &[&str] = match &app.local_terminal.session {
                Some(Session {
                    phase: Phase::Exited(_),
                    fork: Some(_),
                    ..
                }) => &["F11 chat"],
                Some(Session {
                    phase: Phase::Exited(_),
                    ..
                }) => &["F11 chat", "Ctrl+Shift+W reset shell", "/terminal help"],
                Some(Session { fork: Some(_), .. }) => &[
                    "F11 chat",
                    "Ctrl+C interrupt",
                    "Shift+PgUp/PgDn scroll",
                    "Ctrl+Shift+W close fork",
                ],
                _ => &[
                    "F11 chat",
                    "Ctrl+C interrupt",
                    "Shift+PgUp/PgDn scroll",
                    "Ctrl+Shift+W stop shell",
                    "/terminal native provider",
                    "/terminal help",
                ],
            };
            let mut line = String::new();
            for item in items {
                let next = if line.is_empty() {
                    (*item).to_owned()
                } else {
                    format!("{line} \u{b7} {item}")
                };
                if next.chars().count() > footer.width as usize {
                    break;
                }
                line = next;
            }
            line
        }
    };
    frame.render_widget(Paragraph::new(hint), footer);
}
