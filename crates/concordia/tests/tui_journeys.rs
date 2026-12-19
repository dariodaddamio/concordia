#![cfg(windows)]

use concordia::store::{save_store, OrchestratorStore, ProviderKind, StoredAccount, UseSelection};
use serde_json::Value;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[cfg(windows)]
use windows_sys::Win32::Foundation::{HWND, LPARAM};
#[cfg(windows)]
use windows_sys::Win32::UI::Input::KeyboardAndMouse::VK_ESCAPE;
#[cfg(windows)]
use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextW, IsIconic, PostMessageW, ShowWindowAsync, SW_MINIMIZE, SW_RESTORE,
    WM_CLOSE, WM_KEYDOWN, WM_KEYUP,
};

const BIN: &str = env!("CARGO_BIN_EXE_concordia");
const FAKE: &str = env!("CARGO_BIN_EXE_concordia-fake-provider");
static JOURNEY_LOCK: Mutex<()> = Mutex::new(());

#[cfg(windows)]
fn artifact_root() -> PathBuf {
    option_env!("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target"))
}

unsafe extern "system" fn collect_window(hwnd: HWND, data: LPARAM) -> i32 {
    let pid = &mut *(data as *mut (u32, Vec<HWND>));
    let mut owner = 0;
    windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId(hwnd, &mut owner);
    if owner == pid.0 {
        pid.1.push(hwnd);
    }
    1
}

#[cfg(windows)]
fn process_windows(pid: u32) -> Vec<HWND> {
    let mut windows = (pid, Vec::new());
    unsafe {
        EnumWindows(
            Some(collect_window),
            (&mut windows as *mut (u32, Vec<HWND>)) as LPARAM,
        );
    }
    windows
        .1
        .into_iter()
        .filter(|hwnd| {
            let mut class = [0u16; 64];
            let len = unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::GetClassNameW(
                    *hwnd,
                    class.as_mut_ptr(),
                    class.len() as i32,
                )
            };
            String::from_utf16_lossy(&class[..len as usize]) == "Concordia.Native.Cells"
        })
        .collect()
}

#[cfg(windows)]
fn close_window(hwnd: HWND) {
    unsafe {
        PostMessageW(hwnd, WM_CLOSE, 0, 0);
    }
}

#[cfg(windows)]
fn escape_window(hwnd: HWND) {
    unsafe {
        PostMessageW(hwnd, WM_KEYDOWN, VK_ESCAPE as usize, 0);
        PostMessageW(hwnd, WM_KEYUP, VK_ESCAPE as usize, 0);
    }
}

#[cfg(windows)]
fn find_detached_window(pid: u32) -> Option<HWND> {
    process_windows(pid).into_iter().find(|hwnd| {
        let mut title = [0u16; 512];
        let len = unsafe { GetWindowTextW(*hwnd, title.as_mut_ptr(), title.len() as i32) };
        String::from_utf16_lossy(&title[..len as usize]).contains("| Concordia")
    })
}

#[cfg(windows)]
fn detached_window(pid: u32, step: &str) -> HWND {
    let start = Instant::now();
    loop {
        let windows = process_windows(pid);
        if let Some(hwnd) = find_detached_window(pid) {
            return hwnd;
        }
        if start.elapsed() >= Duration::from_secs(60) {
            let titles = windows
                .iter()
                .map(|hwnd| {
                    let mut title = [0u16; 512];
                    let len =
                        unsafe { GetWindowTextW(*hwnd, title.as_mut_ptr(), title.len() as i32) };
                    String::from_utf16_lossy(&title[..len as usize])
                })
                .collect::<Vec<_>>();
            panic!(
                "{step}: detached window not found among {} windows: {titles:?}",
                windows.len(),
            );
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

fn setup(root: &Path, provider: ProviderKind) {
    let profile = root.join("profile");
    for (name, marker, body) in [
        (".codex", "auth.json", "{}"),
        (
            ".claude",
            ".credentials.json",
            "synthetic-login-existence-marker",
        ),
        (
            ".cursor",
            "cli-config.json",
            "{\"authInfo\":{\"email\":\"fake@example.invalid\"}}",
        ),
        (".grok", "auth.json", "synthetic-login-existence-marker"),
        (".grok", "config.toml", "default_model = 'synthetic-model'"),
        (".opencode", "auth.json", "synthetic-login-existence-marker"),
    ] {
        std::fs::create_dir_all(profile.join(name)).unwrap();
        std::fs::write(profile.join(name).join(marker), body).unwrap();
    }
    std::fs::write(
        profile.join(".cursor/concordia-api-key"),
        "synthetic-cursor-api-key",
    )
    .unwrap();
    std::fs::create_dir_all(root.join("workspace")).unwrap();
    std::fs::write(
        root.join("config.toml"),
        "[threads]\nlogging = 'on'\n[ui]\ntips = false\n",
    )
    .unwrap();
    let account = if provider == ProviderKind::GrokBuild {
        "cursor"
    } else {
        provider.as_str()
    };
    let store = OrchestratorStore {
        selection: Some(UseSelection {
            provider,
            account: account.into(),
            home_path: Some(
                profile
                    .join(format!(".{account}"))
                    .to_string_lossy()
                    .into_owned(),
            ),
            model: Some("synthetic-model".into()),
            effort: None,
            fast: false,
            updated_at: "0".into(),
        }),
        accounts: [
            ("codex", ProviderKind::Codex),
            ("claude", ProviderKind::Claude),
            ("cursor", ProviderKind::GrokBuild),
            ("grok", ProviderKind::GrokBuild),
            ("opencode", ProviderKind::Opencode),
        ]
        .into_iter()
        .map(|(id, provider)| StoredAccount {
            id: id.into(),
            provider,
            home_path: Some(
                profile
                    .join(format!(".{id}"))
                    .to_string_lossy()
                    .into_owned(),
            ),
            label: provider.as_str().into(),
            created_at: "0".into(),
        })
        .collect(),
        ..Default::default()
    };
    save_store(root, &store).unwrap();
    concordia::native_input::command(root, "cursor", "off").unwrap();
    concordia::native_input::command(root, "claude", "off").unwrap();
}

impl Session {
    fn launch(root: &Path) -> Self {
        Self::launch_at(root, &root.join("workspace"))
    }

    fn launch_at(root: &Path, workspace: &Path) -> Self {
        Self::launch_args(root, workspace, &[])
    }

    fn launch_args(root: &Path, workspace: &Path, args: &[&str]) -> Self {
        Self::launch_mode(root, workspace, args)
    }

    fn launch_mode(root: &Path, workspace: &Path, args: &[&str]) -> Self {
        Self::launch_env(root, workspace, args, &[])
    }

    fn launch_env(root: &Path, workspace: &Path, args: &[&str], envs: &[(&str, &str)]) -> Self {
        let binary = std::env::var_os("CONCORDIA_JOURNEY_EXE")
            .unwrap_or_else(|| std::ffi::OsString::from(BIN));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        drop(listener);
        let token = format!("journey-{}", uuid::Uuid::new_v4());
        let mut cmd = Command::new(binary);
        for (key, value) in envs {
            cmd.env(key, value);
        }
        for arg in args {
            cmd.arg(arg);
        }
        cmd.current_dir(workspace);
        if workspace.join("appserver-fixture.json").is_file() {
            cmd.env("FAKE_PROVIDER_NATIVE_CODEX", "1");
        }
        for key in [
            "NO_COLOR",
            "CONCORDIA_CONFIG",
            "AO_CODEX_HOME",
            "AO_CODEX_HOME_A",
            "AO_CODEX_HOME_2",
            "AO_CODEX_HOME_B",
            "AO_CLAUDE_CONFIG_DIR",
            "AO_CURSOR_HOME",
            "CONCORDIA_GROK_BIN",
            "CONCORDIA_OPENCODE_BIN",
        ] {
            cmd.env_remove(key);
        }
        for key in [
            "CONCORDIA_CODEX_BIN",
            "CONCORDIA_CLAUDE_BIN",
            "CONCORDIA_AGENT_BIN",
            "CONCORDIA_GROK_BIN",
            "CONCORDIA_OPENCODE_BIN",
        ] {
            cmd.env(key, FAKE);
        }
        cmd.env("CONCORDIA_STATE_DIR", root);
        cmd.env("FAKE_FILE_LAUNCH_JOURNAL", root.join("file-launch.json"));
        cmd.env("CONCORDIA_CODEX_HOME_BASE", root.join("profile"));
        cmd.env("FAKE_PROVIDER_MODE", "interaction");
        cmd.env("FAKE_PROVIDER_JOURNAL", root.join("received.jsonl"));
        cmd.env("FAKE_PROVIDER_GATE", root.join("gate"));
        cmd.env("CONCORDIA_TEST_CONTROL", format!("{};{}", address, token));
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        let child = cmd.spawn().unwrap();
        let started = Instant::now();
        let control = loop {
            match TcpStream::connect(address) {
                Ok(stream) => break stream,
                Err(error) if started.elapsed() < Duration::from_secs(60) => {
                    let _ = error;
                    std::thread::sleep(Duration::from_millis(25));
                }
                Err(error) => panic!("native test control did not start: {error}"),
            }
        };
        control
            .set_read_timeout(Some(Duration::from_secs(60)))
            .unwrap();
        let session = Self {
            child,
            control,
            token,
            root: root.into(),
        };
        session.until("startup", |s| {
            let screen = s.screen();
            screen.to_ascii_lowercase().contains("concordia")
                || screen.contains("\u{2190} Home")
                || screen.contains("\u{2192} Chat")
        });
        session
    }

    fn send(&mut self, text: &str) {
        if text.chars().count() > 1
            && !text.contains('\x1b')
            && (text.contains('\r') || text.contains('\n'))
        {
            self.request(serde_json::json!({"op":"text","text":text}));
            std::thread::sleep(Duration::from_millis(90));
            return;
        }
        let mut chars = text.chars().peekable();
        while let Some(character) = chars.next() {
            if character == '\x1b' {
                if chars.next_if_eq(&'[').is_some() {
                    let mut sequence = String::new();
                    for next in chars.by_ref() {
                        sequence.push(next);
                        if ('@'..='~').contains(&next) {
                            break;
                        }
                    }
                    self.send_escape(&sequence);
                } else if let Some(next) = chars.next() {
                    self.request(serde_json::json!({
                        "op":"key",
                        "code":next.to_string(),
                        "modifiers":["ALT"]
                    }));
                } else {
                    self.request(serde_json::json!({"op":"key","code":"Esc"}));
                }
            } else if character == '\r' || character == '\n' {
                self.request(serde_json::json!({"op":"key","code":"Enter"}));
            } else if character == '\t' {
                self.request(serde_json::json!({"op":"key","code":"Tab"}));
            } else if character == '\u{8}' {
                self.request(serde_json::json!({
                    "op":"key","code":"Backspace","modifiers":["CTRL"]
                }));
            } else if character == '\u{7f}' {
                self.request(serde_json::json!({"op":"key","code":"Backspace"}));
            } else if character.is_control() {
                let code = ((character as u32) + b'a' as u32 - 1) as u8 as char;
                self.request(
                    serde_json::json!({"op":"key","code":code.to_string(),"modifiers":["CTRL"]}),
                );
            } else {
                self.request(serde_json::json!({
                    "op":"key",
                    "code":character.to_string()
                }));
            }
        }
        std::thread::sleep(Duration::from_millis(90));
    }

    fn send_escape(&mut self, sequence: &str) {
        if let Some(mouse) = sequence.strip_prefix('<') {
            let kind = mouse.chars().last().unwrap_or_default();
            let fields: Vec<_> = mouse[..mouse.len().saturating_sub(kind.len_utf8())]
                .split(';')
                .collect();
            if fields.len() == 3 {
                if let (Ok(button), Ok(x), Ok(y)) = (
                    fields[0].parse::<u16>(),
                    fields[1].parse::<u16>(),
                    fields[2].parse::<u16>(),
                ) {
                    let kind = match (button, kind) {
                        (0, 'M') => "down",
                        (0, 'm') => "up",
                        (64, 'M') => "scroll_up",
                        (65, 'M') => "scroll_down",
                        _ => return,
                    };
                    self.request(serde_json::json!({
                        "op":"mouse",
                        "kind":kind,
                        "x":x.saturating_sub(1),
                        "y":y.saturating_sub(1)
                    }));
                }
            }
            return;
        }
        let (code, modifiers) = match sequence {
            "A" => ("Up", Vec::new()),
            "B" => ("Down", Vec::new()),
            "C" => ("Right", Vec::new()),
            "D" => ("Left", Vec::new()),
            "H" => ("Home", Vec::new()),
            "F" => ("End", Vec::new()),
            "1;2A" => ("Up", vec!["SHIFT"]),
            "1;2B" => ("Down", vec!["SHIFT"]),
            "1;2C" => ("Right", vec!["SHIFT"]),
            "1;2D" => ("Left", vec!["SHIFT"]),
            "1;3A" => ("Up", vec!["ALT"]),
            "1;3B" => ("Down", vec!["ALT"]),
            "1;3C" => ("Right", vec!["ALT"]),
            "1;3D" => ("Left", vec!["ALT"]),
            "1;5A" => ("Up", vec!["CTRL"]),
            "1;5B" => ("Down", vec!["CTRL"]),
            "1;5C" => ("Right", vec!["CTRL"]),
            "1;5D" => ("Left", vec!["CTRL"]),
            "5~" => ("PageUp", Vec::new()),
            "6~" => ("PageDown", Vec::new()),
            "3~" => ("Delete", Vec::new()),
            "14~" => ("F4", Vec::new()),
            "17~" => ("F6", Vec::new()),
            "18~" => ("F7", Vec::new()),
            "19~" => ("F8", Vec::new()),
            "20~" => ("F9", Vec::new()),
            "21~" => ("F10", Vec::new()),
            _ => return,
        };
        self.request(serde_json::json!({"op":"key","code":code,"modifiers":modifiers}));
    }

    fn request(&self, value: Value) -> Value {
        let op = value["op"].clone();
        self.try_request(value).unwrap_or_else(|error| {
            panic!("the window did not answer the {op} request on its control connection: {error}")
        })
    }

    fn try_request(&self, mut value: Value) -> std::io::Result<Value> {
        value["token"] = Value::String(self.token.clone());
        let mut stream = &self.control;
        writeln!(stream, "{value}")?;
        stream.flush()?;
        let mut response = String::new();
        BufReader::new(stream).read_line(&mut response)?;
        serde_json::from_str(response.trim()).map_err(std::io::Error::other)
    }

    fn paste(&mut self, text: &str) {
        self.request(serde_json::json!({"op":"text","text":text}));
        std::thread::sleep(Duration::from_millis(90));
    }
    fn enter(&mut self) {
        self.send("\r");
    }
    fn submit(&mut self, text: &str) {
        self.paste(text);
        self.until("typed prompt ready", |s| s.draft() == text);
        self.enter();
    }

    fn queue_current_draft(&mut self, text: &str) {
        self.until("draft ready to queue", |s| s.draft() == text);
        self.send("\t");
        self.until("queued item persisted after Tab", |s| {
            s.queue().iter().any(|item| item == text) && s.draft().is_empty()
        });
    }

    fn focus_queue(&mut self) {
        self.send("\x1b[1;5A");
        self.until("queue focus acknowledged", |s| {
            s.screen().contains("Ctrl+Down: draft; Ctrl+Up: queue")
        });
    }

    fn enter_queue_editor(&mut self) {
        self.enter();
        self.until("upper editor active", |s| {
            let screen = s.screen();
            (1..=s.queue().len()).any(|n| screen.contains(&format!("edit {n}:")))
        });
    }

    fn journal(&self) -> Vec<Value> {
        std::fs::read_to_string(self.root.join("received.jsonl"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }

    fn prompts(&self) -> Vec<String> {
        self.journal()
            .iter()
            .filter(|e| e["kind"] == "start")
            .map(|e| visible_prompt(e["prompt"].as_str().unwrap()))
            .collect()
    }

    fn recovery_data(&self) -> Value {
        let pid = self.child.id();
        let mut records = Vec::new();
        if let Ok(workspaces) = std::fs::read_dir(self.root.join("pane-recovery")) {
            for workspace in workspaces.flatten() {
                if let Ok(panes) = std::fs::read_dir(workspace.path()) {
                    for pane in panes.flatten() {
                        if let Ok(bytes) = std::fs::read(pane.path().join("recovery.json")) {
                            if let Ok(record) = serde_json::from_slice::<Value>(&bytes) {
                                if record["owner_pid"].as_u64() == Some(u64::from(pid)) {
                                    records.push(record);
                                }
                            }
                        }
                    }
                }
            }
        }
        records
            .into_iter()
            .max_by_key(|r| r["updated_unix_ms"].as_u64().unwrap_or(0))
            .unwrap_or(Value::Null)
    }

    fn draft(&self) -> String {
        self.recovery_data()["draft"]
            .as_str()
            .unwrap_or_default()
            .to_string()
    }

    fn queue(&self) -> Vec<String> {
        self.recovery_data()["queue"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect()
    }

    fn screen(&self) -> String {
        let response = self.request(serde_json::json!({"op":"snapshot"}));
        response["grid"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| format!("{}\n", row.as_str().unwrap()))
            .collect()
    }

    fn status_dot(&self) -> String {
        self.request(serde_json::json!({"op":"snapshot"}))["status_dot"]
            .as_str()
            .unwrap_or_default()
            .into()
    }

    fn focused_tab(&self) -> String {
        self.request(serde_json::json!({"op":"snapshot"}))["focused_tab"]
            .as_str()
            .unwrap_or_default()
            .into()
    }

    fn notification_count(&self) -> u64 {
        self.request(serde_json::json!({"op":"snapshot"}))["notification_count"]
            .as_u64()
            .unwrap_or_default()
    }

    fn notification_texts(&self) -> Vec<String> {
        self.request(serde_json::json!({"op":"snapshot"}))["notification_texts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    }

    fn save_check(&self, check: u8) {
        let target = std::env::var_os("CARGO_TARGET_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from("target"));
        let folder = target.join("preview/q7-notifications");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(format!("check-{check}.txt")), self.screen()).unwrap();
    }

    fn save_y3_check(&self, check: u8) {
        let target = std::env::var_os("CARGO_TARGET_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from("target"));
        let folder = target.join("preview/y3-continue-after-limit");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(format!("check-{check}.txt")), self.screen()).unwrap();
    }

    fn save_y2_panel(&self, name: &str) {
        let target = std::env::var_os("CARGO_TARGET_DIR")
            .map(std::path::PathBuf::from)
            .unwrap_or_else(|| std::path::PathBuf::from("target"));
        let folder = target.join("preview/y2-guided-commands");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(format!("{name}.txt")), self.screen()).unwrap();
    }

    fn until(&self, label: &str, check: impl Fn(&Self) -> bool) {
        self.until_with_timeout(label, Duration::from_secs(60), check);
    }

    fn until_with_timeout(&self, label: &str, timeout: Duration, check: impl Fn(&Self) -> bool) {
        let start = Instant::now();
        while start.elapsed() < timeout {
            if check(self) {
                return;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
        panic!(
            "timed out: {label}\nscreen:\n{}\nprompts: {:?}\nqueue: {:?}\ndraft: {:?}",
            format_args!("{}", self.screen()),
            self.prompts(),
            self.queue(),
            self.draft()
        );
    }

    fn release(&self) {
        std::fs::write(self.root.join("gate"), "continue").unwrap();
    }

    fn exit(&mut self) {
        self.send("\x01");
        self.send("\x08");
        let start = Instant::now();
        let mut control_open = true;
        loop {
            if self.child.try_wait().unwrap().is_some() {
                break;
            }
            if control_open {
                assert!(
                    start.elapsed() < Duration::from_secs(60),
                    "TUI would not exit; draft={:?}, screen={}",
                    self.draft(),
                    self.screen()
                );
                control_open = self
                    .try_request(serde_json::json!({"op":"key","code":"c","modifiers":["CTRL"]}))
                    .is_ok();
            } else {
                assert!(
                    start.elapsed() < Duration::from_secs(60),
                    "TUI closed its control connection but did not exit"
                );
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if self.child.try_wait().ok().flatten().is_none() {
            let pid = self.child.id();
            if pid != 0 {
                let _ = std::process::Command::new("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status();
            }
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

fn visible_prompt(prompt: &str) -> String {
    let (_, prompt) = concordia::provider::standing_context::extract(Some(prompt));
    let prompt = prompt
        .strip_prefix("You run inside Concordia, ")
        .and_then(|rest| rest.find("\n[").map(|index| &rest[index + 1..]))
        .unwrap_or(&prompt);
    concordia::prompt_time::strip_header(prompt).to_owned()
}

#[test]
fn needs_attention_question_journey_uses_the_codex_app_server_fixture() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    concordia::native_input::command(dir.path(), "codex", "on").unwrap();
    std::fs::write(
        dir.path().join("workspace/appserver-fixture.json"),
        serde_json::json!({
            "question": true,
            "question_then_approval": true,
            "native_history": true,
            "finish_wait_for": "../gate"
        })
        .to_string(),
    )
    .unwrap();

    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":180,"rows":30}));
    s.submit("Inspect the synthetic app-server request");
    s.until("turn shows working status before the request", |s| {
        s.status_dot() == "working"
    });
    s.until("native question needs attention", |s| {
        s.status_dot() == "needs_attention"
    });
    s.until("one question produces one notification", |s| {
        s.notification_count() == 1
    });
    assert!(
        s.notification_texts()[0].contains("Inspect the synthetic app-server request"),
        "notification text: {:?}",
        s.notification_texts()
    );
    assert!(s.notification_texts()[0].contains("has a question for you"));

    s.request(serde_json::json!({"op":"notification_click"}));
    s.until("notification click opens the waiting item", |s| {
        s.screen().contains("Choose the route") && s.screen().contains("Direct")
    });
    s.resize_to((80, 24));
    let question = s.screen();
    assert!(question.contains("↑↓ choose · Enter answer · Esc cancel"), "{question}");
    assert!(question.contains("message · paused"), "{question}");
    assert!(!question.contains("Welcome to Concordia"), "{question}");
    s.save_check(3);
    s.resize_to((180, 30));

    s.request(serde_json::json!({"op":"deactivate"}));
    s.request(serde_json::json!({"op":"activate"}));
    s.until("needs attention survives focus changes", |s| {
        s.status_dot() == "needs_attention"
    });
    assert_eq!(s.notification_count(), 1);
    s.request(serde_json::json!({"op":"deactivate"}));
    s.request(serde_json::json!({"op":"activate"}));
    s.request(serde_json::json!({"op":"deactivate"}));
    s.request(serde_json::json!({"op":"activate"}));
    assert_eq!(s.notification_count(), 1);
    s.save_check(1);

    s.send("\x0e");
    s.until("the inbox lists the waiting question", |s| {
        let screen = s.screen();
        screen.contains("Inbox")
            && screen.contains("workspace")
            && screen.contains("BLOCKING")
            && screen.contains("question")
    });
    s.save_check(2);
    assert_eq!(s.status_dot(), "needs_attention");
    s.enter();
    s.until("the inbox item shows the question details", |s| {
        let screen = s.screen();
        screen.contains("Inspect the synthetic app-server request")
            && screen.contains("codex")
            && screen.contains("Enter to go there")
    });
    s.save_check(5);
    s.enter();
    s.request(serde_json::json!({"op":"key","code":"1"}));
    s.request(serde_json::json!({"op":"key","code":"Enter"}));
    s.request(serde_json::json!({"op":"deactivate"}));
    s.until("second item produces its notification", |s| {
        s.notification_count() == 2
    });
    assert!(s.notification_texts()[1].contains("is waiting for approval"));
    std::thread::sleep(Duration::from_millis(120));
    s.request(serde_json::json!({"op":"key","code":"Esc"}));
    std::thread::sleep(Duration::from_millis(120));
    s.request(serde_json::json!({"op":"key","code":"F8"}));
    std::thread::sleep(Duration::from_millis(120));
    s.request(serde_json::json!({"op":"key","code":"1"}));
    s.request(serde_json::json!({"op":"key","code":"Enter"}));
    s.release();
    s.until("question answer resolves in the chat", |s| {
        s.screen().contains("Native approval handled")
    });
    s.until("app-server turn is idle", |s| s.status_dot() == "idle");
    s.save_check(4);
    s.save_check(6);
    std::thread::sleep(Duration::from_millis(1200));
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("resolved attention stays idle after restart", |s| {
        s.status_dot() == "idle"
    });
    s.exit();
}

#[test]
fn outstanding_attention_is_not_notified_again_after_restart() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    concordia::native_input::command(dir.path(), "codex", "on").unwrap();
    std::fs::write(
        dir.path().join("workspace/appserver-fixture.json"),
        serde_json::json!({
            "question": true,
            "finish_wait_for": "../gate"
        })
        .to_string(),
    )
    .unwrap();

    let mut first = Session::launch(dir.path());
    first.submit("Restart with this question outstanding");
    first.until("first process delivers one notification", |s| {
        s.notification_count() == 1
    });
    assert!(
        first.notification_texts()[0].contains("has a question for you"),
        "notification text: {:?}",
        first.notification_texts()
    );
    drop(first);

    let mut restarted = Session::launch(dir.path());
    restarted.until("restart restores the outstanding conversation", |s| {
        s.screen().contains("Saved conversation kept")
    });
    restarted.until("restart restores outstanding attention", |s| {
        s.status_dot() == "needs_attention"
    });
    assert_eq!(restarted.notification_count(), 0);
    restarted.save_check(1);
    restarted.exit();
}

#[test]
fn notifications_can_be_disabled_from_config_without_changing_idle_status() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("/config");
    for _ in 0..4 {
        s.request(serde_json::json!({"op":"key","code":"Down"}));
    }
    s.request(serde_json::json!({"op":"key","code":"Enter"}));
    s.until("notifications setting is saved", |s| {
        s.screen().contains("Appearance saved")
    });
    assert_eq!(s.status_dot(), "idle");
    s.exit();
}

#[test]
#[ignore = "isolated slash-command and shared skill lifecycle; no provider turns"]
fn shared_setup_commands_are_discoverable_and_work_through_the_terminal_ui() {
    let _guard = JOURNEY_LOCK
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let source = dir.path().join("workspace/shared-skills");
    std::fs::create_dir_all(source.join("ui-review-fixture")).unwrap();
    std::fs::write(source.join("ui-review-fixture/SKILL.md"), "---\nname: ui-review-fixture\ndescription: Synthetic command journey\n---\nInspect only.\n").unwrap();
    let mut session = Session::launch(dir.path());
    session.send("/sk");
    session.until("skills root completion", |session| {
        session.screen().contains("/skills")
    });
    session.send("\x1b");
    session.until("completion dismissed", |session| {
        !session
            .screen()
            .contains("inspect skills and connect shared setup")
    });
    session.send("\x01\x7f");
    session.until("completion draft cleared", |session| {
        session.draft().is_empty()
    });
    session.submit(&format!("/skills install \"{}\"", source.display()));
    session.until_with_timeout(
        "shared source installed and recorded",
        Duration::from_secs(30),
        |_| {
            concordia::harness::connections::shared_skill_sources(dir.path())
                .is_ok_and(|sources| sources.len() == 1)
        },
    );
    for provider in [".codex", ".claude", ".cursor"] {
        assert!(
            dir.path()
                .join("profile")
                .join(provider)
                .join("skills/ui-review-fixture/SKILL.md")
                .is_file(),
            "{provider}"
        );
    }
    session.submit("/skills list");
    session.until("installed linked skill visible in catalog", |session| {
        session.screen().contains("ui-review-fixture")
    });
    session.send("\x1b");
    session.submit("/hooks list");
    session.until("native hook inventory and trust boundary", |session| {
        session.screen().contains("Native Codex exposure")
    });
    session.send("\x1b");
    session.submit("/skills");
    session.until("shared source status", |session| {
        session.screen().contains("Skills · codex · evidence")
    });
    session.send("\x1b");
    session.submit("/hooks list extra");
    session.until("invalid command arguments rejected", |session| {
        session.screen().contains("unsupported arguments")
    });
    session.submit(&format!("/skills remove \"{}\"", source.display()));
    session.until_with_timeout(
        "source unshared and links removed",
        Duration::from_secs(30),
        |_| {
            concordia::harness::connections::shared_skill_sources(dir.path())
                .is_ok_and(|sources| sources.is_empty())
                && !dir
                    .path()
                    .join("profile/.codex/skills/ui-review-fixture")
                    .exists()
        },
    );
    session.until("removal result published", |session| {
        session.screen().contains("stopped sharing skill source")
    });
    for provider in [".codex", ".claude", ".cursor"] {
        assert!(
            !dir.path()
                .join("profile")
                .join(provider)
                .join("skills/ui-review-fixture")
                .exists(),
            "{provider}"
        );
    }
    assert!(source.join("ui-review-fixture/SKILL.md").is_file());
    assert!(
        session.journal().is_empty(),
        "setup must not start a model turn"
    );
    let artifact =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/09g-command-journey.txt");
    std::fs::write(artifact, session.screen()).unwrap();
    session.exit();
}

#[test]
#[ignore = "ACP compaction wire journey; synthetic providers only"]
fn acp_standing_context_is_sent_once_and_resent_once_after_compaction() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [ProviderKind::GrokBuild, ProviderKind::Opencode] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        if provider == ProviderKind::GrokBuild {
            concordia::native_input::command(dir.path(), "cursor", "on").unwrap();
        }
        std::fs::write(
            dir.path().join("workspace/acp-fixture.json"),
            serde_json::json!({"compaction": true, "reply": "ACP context verified"}).to_string(),
        )
        .unwrap();
        let mut session = Session::launch(dir.path());
        session.submit("verify standing context");
        session.until("ACP reply after compaction", |s| {
            s.screen().contains("ACP context verified")
        });

        let calls = std::fs::read_to_string(dir.path().join("workspace/acp-calls.jsonl")).unwrap();
        let messages: Vec<Value> = calls
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let context_prompts: Vec<&Value> = messages
            .iter()
            .filter(|call| {
                call["method"] == "session/prompt"
                    && call["params"]["prompt"].as_array().is_some_and(|prompt| {
                        prompt.iter().any(|part| {
                            part["text"].as_str().is_some_and(|text| {
                                text.contains("inside Concordia") && text.contains("ask_user")
                            })
                        })
                    })
            })
            .collect();
        assert_eq!(context_prompts.len(), 2, "{provider:?}: {calls}");
        let mode = match provider {
            ProviderKind::GrokBuild => concordia::native_input::Mode::GrokBuildAcp,
            ProviderKind::Opencode => concordia::native_input::Mode::OpencodeAcp,
            _ => unreachable!("ACP journey only uses ACP providers"),
        };
        let expected_tools =
            concordia::provider::standing_context::tools_for_transport(provider, mode);
        for tool in expected_tools {
            assert!(
                context_prompts
                    .iter()
                    .all(|call| call["params"]["prompt"].to_string().contains(&tool)),
                "{provider:?}: ACP standing context omitted registered tool {tool}: {calls}"
            );
        }
        assert!(messages.windows(2).all(|pair| {
            !(pair[0]["method"] == "session/prompt"
                && pair[1]["method"] == "session/prompt"
                && pair[0]["params"]["prompt"]
                    .to_string()
                    .contains("inside Concordia")
                && pair[1]["params"]["prompt"]
                    .to_string()
                    .contains("inside Concordia"))
        }));
        assert_eq!(
            messages
                .iter()
                .filter(|call| call["params"]["update"]["sessionUpdate"] == "compaction_update")
                .count(),
            2,
            "{provider:?}: duplicate compaction event fixture was not observed"
        );
        let artifact = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/preview/y6-context")
            .join(format!("check-1-{}.txt", provider.as_str()));
        std::fs::create_dir_all(artifact.parent().unwrap()).unwrap();
        std::fs::write(artifact, session.screen()).unwrap();
        session.exit();
    }
}

#[test]
#[ignore = "provider compaction boundary journey; synthetic providers only"]
fn cli_standing_context_is_sent_again_after_compaction() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [ProviderKind::Claude, ProviderKind::Codex] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        std::fs::write(
            dir.path().join("workspace/provider-compaction.json"),
            "{\"event\":\"completed\",\"id\":\"fixture-compaction\",\"duplicate\":true}",
        )
        .unwrap();
        let mut session = Session::launch(dir.path());
        session.submit("first context check");
        session.until("first provider turn", |s| {
            s.journal().iter().any(|event| event["kind"] == "done")
        });
        session.submit("second context check");
        session.until("second provider turn", |s| {
            s.journal()
                .iter()
                .filter(|event| event["kind"] == "done")
                .count()
                == 2
        });

        let journal = session.journal();
        let starts: Vec<&Value> = journal
            .iter()
            .filter(|event| event["kind"] == "start")
            .collect();
        assert_eq!(starts.len(), 2, "{provider:?}: {journal:?}");
        assert!(!journal.iter().any(|event| event["kind"] == "compaction"));
        assert!(
            journal
                .iter()
                .any(|event| event["kind"] == "provider_compaction"),
            "{provider:?}: the fixture must emit a provider-shaped compaction event: {journal:?}"
        );
        assert_eq!(
            journal
                .iter()
                .filter(|event| event["kind"] == "provider_compaction")
                .count(),
            4,
            "{provider:?}: each of two turns must emit the duplicated provider boundary"
        );
        let second_start = journal
            .iter()
            .position(|event| event["kind"] == "start")
            .and_then(|first| {
                journal[first + 1..]
                    .iter()
                    .position(|event| event["kind"] == "start")
                    .map(|next| first + 1 + next)
            })
            .expect("two provider starts");
        let first_compaction = journal
            .iter()
            .position(|event| event["kind"] == "provider_compaction")
            .expect("provider compaction event");
        assert!(
            first_compaction < second_start,
            "{provider:?}: second standing-context delivery was not after the provider event: {journal:?}"
        );
        for start in starts {
            let prompt = start["prompt"].as_str().unwrap_or_default();
            let args = start["args"].to_string();
            assert!(
                prompt.contains("inside Concordia") || args.contains("inside Concordia"),
                "{provider:?} launch did not carry standing context: {start}"
            );
            assert!(prompt.contains("Tools:") || args.contains("Tools:"));
            assert!(
                prompt.contains("agents") || args.contains("agents"),
                "{provider:?} launch did not carry the registered agents tool: {start}"
            );
            for tool in concordia::mcp::registered_tool_names() {
                assert!(
                    prompt.contains(&tool) || args.contains(&tool),
                    "{provider:?} launch did not carry registered tool {tool}: {start}"
                );
            }
        }
        let artifact = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../target/preview/y6-context")
            .join(format!("check-1-{}.txt", provider.as_str()));
        std::fs::create_dir_all(artifact.parent().unwrap()).unwrap();
        std::fs::write(artifact, session.screen()).unwrap();
        session.exit();
    }
}

#[test]
#[ignore = "isolated Mermaid, native images and Cursor native permission journey; fake providers only"]
fn mermaid_and_all_provider_image_inputs_work_in_the_installed_ui() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
    ] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        let work = dir.path().join("workspace");
        let image = work.join("diagram.png");
        image::RgbaImage::from_pixel(12, 8, image::Rgba([200, 40, 90, 255]))
            .save(&image)
            .unwrap();
        std::fs::write(
            work.join("acp-fixture.json"),
            "{\"image\":true,\"permission\":true}",
        )
        .unwrap();
        let mut s = Session::launch(dir.path());
        if provider == ProviderKind::Codex {
            s.submit("[mermaid]");
            s.until("Mermaid boxes rendered in chat", |s| {
                let screen = s.screen();
                screen.contains("Prompt")
                    && screen.contains("Provider")
                    && screen.contains('\u{2500}')
                    && !screen.contains("flowchart LR")
            });
        }
        let dropped = format!("\"{}\"", image.display());
        s.paste(&dropped);
        s.until("attached image chip", |s| {
            s.screen().contains("Image 1: diagram.png")
        });
        let preview_draft = s.draft();
        s.until("automatic image preview without a click", |s| {
            let screen = s.screen();
            screen.contains("Image 1: diagram.png") && screen.contains('\u{2580}')
        });
        assert!(!s.screen().contains("Credits: not reported"));
        let screen = s.screen();
        let (y, row) = screen
            .lines()
            .enumerate()
            .find(|(_, row)| row.contains("Image 1: diagram.png"))
            .unwrap();
        let x = row.find("Image 1: diagram.png").unwrap();
        s.send(&format!(
            "\x1b[<0;{};{}M\x1b[<0;{};{}m",
            x + 1,
            y + 1,
            x + 1,
            y + 1
        ));
        s.until("inline raster snapshot", |s| {
            s.screen().contains("File preview") && s.screen().contains("12 × 8")
        });
        s.paste("preview must preserve draft");
        s.send("\x1b");
        s.until("raster close preserves composer", |s| {
            !s.screen().contains("File preview") && s.draft() == preview_draft
        });
        s.send("\x01\x7f");
        s.paste("Inspect image pixels");
        s.enter();
        if provider == ProviderKind::GrokBuild {
            s.until("native permission options", |s| {
                s.screen().contains("Allow once")
            });
            let screen = s.screen();
            let (y, line) = screen
                .lines()
                .enumerate()
                .find(|(_, l)| l.contains("1. Allow once"))
                .unwrap();
            let x = line.find("1. Allow once").unwrap();
            s.send(&format!(
                "\x1b[<0;{};{}M\x1b[<0;{};{}m",
                x + 1,
                y + 1,
                x + 1,
                y + 1
            ));
            s.until("native image turn completed", |s| {
                s.screen().contains("Native image received") && s.screen().contains("Worked for")
            });
            let calls = std::fs::read_to_string(work.join("acp-calls.jsonl")).unwrap();
            assert_eq!(
                calls
                    .lines()
                    .filter(|l| l.contains("\"method\":\"session/prompt\""))
                    .count(),
                1
            );
        } else {
            s.until("image reply completed", |s| {
                s.screen().contains("FAKE REPLY: Inspect image pixels")
                    && s.screen().contains("Worked for")
            });
            assert!(s
                .journal()
                .iter()
                .any(|e| e["kind"] == "start" && e["image_count"] == 1));
        }
        assert!(!s.screen().contains("concordia-message-v1"));
        let document = work.join("notes.md");
        std::fs::write(
            &document,
            "DOCUMENT_SNAPSHOT_FIRST\r\nExact document bytes\r\n",
        )
        .unwrap();
        let before = s.prompts().len();
        s.submit("/attach notes.md");
        s.until("document attached with exact preview", |s| {
            s.screen().contains("Document 1: notes.md")
                && s.screen().contains("DOCUMENT_SNAPSHOT_FIRST")
        });
        std::fs::write(&document, "CHANGED_AFTER_IMPORT\r\n").unwrap();
        s.send("\x1b");
        s.paste("Review document bytes");
        s.enter();
        s.until("document snapshot dispatched", |s| {
            s.prompts().len() == before + 1 && s.screen().contains("Worked for")
        });
        let prompt = s.prompts().last().unwrap().clone();
        assert!(
            prompt.contains("DOCUMENT_SNAPSHOT_FIRST") && !prompt.contains("CHANGED_AFTER_IMPORT")
        );
        assert!(!s.screen().contains("concordia-message-v2"));
        let pdf = work.join("fixture.pdf");
        std::fs::write(&pdf, b"%PDF-1.7\nsynthetic TUI PDF\n%%EOF\n").unwrap();
        let pdf_before = s.prompts().len();
        s.submit("/attach fixture.pdf");
        s.until("PDF descriptor chip visible", |s| {
            s.screen().contains("PDF 1: fixture.pdf") && s.screen().contains("PDF document")
        });
        if provider != ProviderKind::Claude {
            s.paste("Review this PDF");
            s.enter();
            s.until("unsupported PDF send retains draft", |s| {
                s.screen().contains("Native PDF attachments require Claude")
            });
            assert_eq!(s.prompts().len(), pdf_before);
            assert_eq!(
                concordia::attachments::Message::decode(&s.draft())
                    .attachments
                    .len(),
                1
            );
        }
        if provider != ProviderKind::Claude {
            s.send("\x01\x08");
        }
        s.paste("/attach clear");
        s.until("PDF clear command ready", |s| {
            concordia::attachments::Message::decode(&s.draft()).text == "/attach clear"
        });
        s.enter();
        s.until("PDF draft cleared", |s| s.draft().is_empty());
        let blobs = std::fs::read_dir(dir.path().join("attachments"))
            .unwrap()
            .count();
        let pasted = format!("\"{}\"", document.display());
        s.paste(&pasted);
        s.until("pasted paths stay text until explicit attach", |s| {
            s.draft() == pasted && s.screen().contains("pasted file(s)")
        });
        assert_eq!(
            std::fs::read_dir(dir.path().join("attachments"))
                .unwrap()
                .count(),
            blobs
        );
        s.send("\x1b[20~");
        s.until("explicit pasted-file attachment", |s| {
            s.screen().contains("Document 1: notes.md")
                && concordia::attachments::Message::decode(&s.draft()).text == pasted
        });
        assert_eq!(s.prompts().len(), before + 1);
        let screen = s.screen();
        let (y, row) = screen
            .lines()
            .enumerate()
            .find(|(_, row)| row.contains("Document 1: notes.md"))
            .unwrap();
        let at = row.rfind('X').unwrap();
        let x = row[..at].chars().count();
        s.send(&format!(
            "\x1b[<0;{};{}M\x1b[<0;{};{}m",
            x + 1,
            y + 1,
            x + 1,
            y + 1
        ));
        s.until("remove attachment preserves pasted text", |s| {
            !s.screen().contains("Document 1: notes.md") && s.draft() == pasted
        });
        s.exit();
    }
}

#[test]
#[ignore = "isolated conversational focus and exact free-reply journey; fake providers only"]
fn question_choices_do_not_swallow_an_unattended_work_instruction() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [ProviderKind::Codex, ProviderKind::Claude] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        let mut s = Session::launch(dir.path());
        s.submit("[choices]");
        s.until("completed reply with optional choices", |s| {
            let screen = s.screen();
            screen.contains("2. Full refactor") && screen.contains("Worked for")
        });
        s.send("2");
        s.until("digit is a draft, not an answer", |s| s.draft() == "2");
        assert_eq!(s.prompts().len(), 1);
        s.paste(" tasks:\n  commit and push for review\n  test while I sleep");
        let instruction = "2 tasks:\n  commit and push for review\n  test while I sleep";
        s.until("complete work instruction preserved", |s| {
            s.draft() == instruction
        });
        s.enter();
        s.until("exact instruction dispatched", |s| s.prompts().len() == 2);
        assert_eq!(s.prompts()[1], instruction);
        s.until("free reply completes", |s| {
            s.screen().contains("Worked for")
                && s.journal().iter().filter(|e| e["kind"] == "done").count() == 2
        });
        s.exit();
    }
}

#[test]
#[ignore = "isolated selectable question reply journey; fake provider only"]
fn question_choices_select_a_reply_without_losing_the_unsent_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[choices]");
    s.until("selectable provider options", |s| {
        s.screen().contains("2. Full refactor")
    });
    s.paste("keep my unsent draft");
    s.until("draft is safe", |s| s.draft() == "keep my unsent draft");
    s.send("\x1b[19~\x1b[B\r");
    s.until("answer dispatched once", |s| s.prompts().len() == 2);
    assert!(s.prompts()[1].contains("Full refactor"));
    s.until("answer reply completes", |s| {
        s.screen().contains("FAKE REPLY:") && s.screen().contains("Worked for")
    });
    assert_eq!(s.draft(), "keep my unsent draft");
    assert!(!s.screen().contains("[ Bottom ]"));
    s.exit();
}

#[test]
#[ignore = "isolated workspace completion and explicit queue send journey; fake provider only"]
fn workspace_files_complete_without_mentions_and_send_now_interrupts_then_sends_once() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for refused in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), ProviderKind::Codex);
        concordia::native_input::command(dir.path(), "codex", "on").unwrap();
        let workspace = dir.path().join("workspace");
        std::fs::write(
            workspace.join("appserver-fixture.json"),
            serde_json::json!({
                "steer":true,"steer_refused":refused,"finish_wait_for":"../gate"
            })
            .to_string(),
        )
        .unwrap();
        let mut s = Session::launch(dir.path());
        s.submit("Original native turn");
        s.paste("queued instead");
        s.until("live steering is offered", |s| {
            s.screen().contains("Enter choose steer")
        });
        s.send("\t");
        s.until("Tab explicitly queues", |s| s.queue() == ["queued instead"]);
        s.paste("Synthetic steering message");
        s.until("steering draft ready", |s| {
            s.draft() == "Synthetic steering message"
        });
        s.enter();
        s.until("Enter arms steering", |s| {
            s.screen().contains("Enter again steer")
        });
        assert_eq!(s.draft(), "Synthetic steering message");
        let calls = || {
            std::fs::read_to_string(workspace.join("appserver-calls.jsonl"))
                .unwrap_or_default()
                .lines()
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .collect::<Vec<_>>()
        };
        assert!(!calls().iter().any(|call| call["method"] == "turn/steer"));
        s.enter();
        if refused {
            s.until("native refusal keeps the draft", |s| {
                s.screen().contains("Codex refused steering")
                    && s.draft() == "Synthetic steering message"
            });
        } else {
            s.until("accepted steering clears only its draft", |s| {
                s.draft().is_empty() && s.screen().contains("Synthetic steering message")
            });
        }
        let calls = calls();
        assert_eq!(
            calls
                .iter()
                .filter(|call| call["method"] == "turn/steer")
                .count(),
            1
        );
        assert_eq!(
            calls
                .iter()
                .filter(|call| call["method"] == "turn/start")
                .count(),
            1
        );
        assert_eq!(s.queue(), ["queued instead"]);
        s.exit();
    }
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::create_dir(dir.path().join("workspace/src")).unwrap();
    std::fs::write(dir.path().join("workspace/Cargo.toml"), "[workspace]").unwrap();
    std::fs::write(
        dir.path().join("workspace/src/main.c"),
        "int WORKSPACE_CODE_MARKER = 1;\n",
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.paste("/open src/mai");
    s.until("workspace suggestion without a chat mention", |s| {
        s.screen().contains("src/main.c")
    });
    s.enter();
    s.until("file opened", |s| {
        s.screen().contains("WORKSPACE_CODE_MARKER")
    });
    assert!(s.prompts().is_empty());
    s.send("q");
    s.until("file closed", |s| {
        !s.screen().contains("WORKSPACE_CODE_MARKER")
    });
    s.submit("[wait] active turn");
    s.until("provider is gated", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("Run command") && row.contains("Expand"))
            && s.journal().iter().all(|e| e["kind"] != "done")
    });
    for text in ["urgent queued message", "later queued message"] {
        s.paste(text);
        s.until("queue draft ready", |s| s.draft() == text);
        s.send("\t");
        s.until("message queued", |s| s.queue().iter().any(|q| q == text));
    }
    s.paste("draft stays here");
    s.until("new draft preserved", |s| s.draft() == "draft stays here");
    let screen = s.screen();
    let (y, line) = screen
        .lines()
        .enumerate()
        .find(|(_, line)| line.contains("queued 1:") && line.contains("[ Send now ]"))
        .unwrap();
    let x = line.find("[ Send now ]").unwrap();
    s.send(&format!(
        "\x1b[<0;{};{}M\x1b[<0;{};{}m",
        x + 1,
        y + 1,
        x + 1,
        y + 1
    ));
    s.until("selected queue entry sent after stop", |s| {
        s.screen().contains("FAKE REPLY: urgent queued message")
    });
    assert_eq!(s.prompts(), ["[wait] active turn", "urgent queued message"]);
    assert_eq!(s.queue(), ["later queued message"]);
    assert_eq!(s.draft(), "draft stays here");
    s.exit();
}

#[test]
#[ignore = "30-second isolated idle/input soak; no provider turns"]
fn idle_focus_and_caret_soak_preserves_draft_and_has_bounded_memory_growth() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.paste("persistent idle draft");
    s.until("draft persisted", |s| s.draft() == "persistent idle draft");
    let pid = s.child.id();
    let mut sampler = concordia::sysstats::Sampler::new();
    let first = sampler.sample(&[pid]);
    let mut peak_mem = first.agents_mem;
    let mut peak_cpu = 0.0f64;
    for i in 0..60 {
        std::thread::sleep(Duration::from_millis(500));
        s.send("\x1b[D\x1b[C");
        if i % 10 == 0 {
            s.send("\x1b[O\x1b[I");
        }
        let stats = sampler.sample(&[pid]);
        peak_mem = peak_mem.max(stats.agents_mem);
        peak_cpu = peak_cpu.max(stats.agents_cpu);
        assert!(s.prompts().is_empty());
    }
    eprintln!(
        "IDLE_SOAK start_bytes={} peak_bytes={} peak_cpu_machine_pct={peak_cpu:.3}",
        first.agents_mem, peak_mem
    );
    assert!(peak_mem.saturating_sub(first.agents_mem) < 64 * 1024 * 1024);
    assert!(
        peak_cpu < 20.0,
        "idle process tree unexpectedly busy: {peak_cpu}"
    );
    s.paste(" after idle");
    s.until("still responsive", |s| {
        s.draft() == "persistent idle draft after idle"
    });
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("recovery after idle", |s| {
        s.draft() == "persistent idle draft after idle"
    });
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; uses isolated state and no real providers"]
fn fresh_drafts_and_bottom_button_work_in_the_windows_terminal() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit(&format!("/synthetic {}", "scroll fixture ".repeat(400)));
    s.until("long transcript visible", |s| {
        s.screen().contains("fixture scroll fixture")
    });
    s.paste("unfinished primary");
    s.until("primary draft saved", |s| s.draft() == "unfinished primary");
    s.request(serde_json::json!({"op":"key","code":"Down"}));
    s.until("fresh prompt", |s| {
        !s.screen().contains("unfinished primary")
    });
    s.paste("secondary draft");
    s.until("both drafts saved", |s| {
        s.draft() == "secondary draft"
            && s.recovery_data()["alternate_draft"] == "unfinished primary"
    });
    s.request(serde_json::json!({"op":"key","code":"Up"}));
    s.until("primary restored", |s| s.draft() == "unfinished primary");
    s.send("\x1b[5~");
    s.until("transcript scrolled", |s| s.screen().contains("rows up"));
    let screen = s.screen();
    let (x, y) = screen
        .lines()
        .enumerate()
        .find_map(|(y, line)| {
            line.find("[ Bottom ]")
                .map(|offset| (line[..offset].chars().count() + 4, y))
        })
        .expect("centered bottom button");
    s.send(&format!(
        "\x1b[<0;{};{}M\x1b[<0;{};{}m",
        x + 1,
        y + 1,
        x + 1,
        y + 1
    ));
    s.until("following latest output", |s| {
        !s.screen().contains("rows up")
    });
    assert_eq!(s.draft(), "unfinished primary");
    assert_eq!(s.prompts().len(), 1);
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("active draft restored after restart", |s| {
        s.draft() == "unfinished primary"
    });
    s.send("\x1b[B");
    s.until("alternate draft restored after restart", |s| {
        s.draft() == "secondary draft"
    });
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn terminal_word_deletion_usage_and_focus_repaint() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let usage = dir.path().join("profile/.codex/tmp");
    std::fs::create_dir_all(&usage).unwrap();
    std::fs::write(
        usage.join("rate_limits.json"),
        serde_json::json!({
            "primary": {"used_percent": 23, "window_minutes": 300},
            "secondary": {"used_percent": 61, "window_minutes": 10080}
        })
        .to_string(),
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.paste("alpha beta");
    s.until("draft ready", |s| s.draft() == "alpha beta");
    s.send("\x08");
    s.until("Ctrl+Backspace deletes a word", |s| s.draft() == "alpha ");
    s.paste("gamma");
    s.send("\x08");
    s.until("Ctrl+W encoding deletes a word", |s| s.draft() == "alpha ");
    s.send("\x7f");
    s.until("Backspace deletes one character", |s| s.draft() == "alpha");
    s.send("\x01");
    s.send("\x7f");
    s.submit("/use");
    s.until("account picker", |s| s.screen().contains("77% left"));
    s.send("\x1b");
    s.send("\x1b[O\x1b[I");
    s.until("focus repaints the full screen", |s| {
        let screen = s.screen();
        screen.contains("\u{2190} Home")
            && screen.contains("77% left")
            && screen.contains("Message Concordia")
    });
    assert!(
        s.prompts().is_empty(),
        "UI commands must not spend provider turns"
    );
    s.exit();
}

#[test]
#[ignore = "Home screen journey through the native control channel"]
fn home_intro_and_connected_usage_keep_the_requested_details_visible() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let usage = dir.path().join("profile/.codex/tmp");
    std::fs::create_dir_all(&usage).unwrap();
    std::fs::write(
        usage.join("rate_limits.json"),
        serde_json::json!({
            "primary": {"used_percent": 23, "window_minutes": 300},
            "secondary": {"used_percent": 61, "window_minutes": 10080}
        })
        .to_string(),
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":113,"rows":30}));
    s.until("startup Chat before opening Home", |s| {
        s.find("\u{2190} Home").is_some()
    });
    s.send("\x1b[D");
    s.until("Home usage rows", |s| {
        let screen = s.screen();
        screen.contains("Documentation")
            && screen.contains("F1  Shortcuts")
            && screen.contains("What's new")
            && !screen.contains("Fixed (")
            && screen.contains("5h")
            && screen.contains("reset time unavailable")
            && screen.contains("Codex")
            && screen.contains("Claude")
            && screen.contains("Grok Build")
    });
    let screen = s.screen();
    assert!(!screen.contains("Continue a chat or start a new one."));
    assert!(
        !screen.lines().any(|line| {
            let trimmed = line.trim();
            trimmed == "+" || trimmed.starts_with("+ New") || trimmed.starts_with("+New")
        }),
        "Home must not show the old + new-chat control: {screen}"
    );
    let (documentation_y, documentation_line) = screen
        .lines()
        .enumerate()
        .find(|(_, line)| line.contains("Documentation"))
        .expect("Documentation link is visible");
    let documentation_x = documentation_line
        .chars()
        .position(|character| character == 'D')
        .expect("Documentation link has a start")
        + 1;
    s.send(&format!(
        "\x1b[<0;{};{}M\x1b[<0;{};{}m",
        documentation_x,
        documentation_y + 1,
        documentation_x,
        documentation_y + 1
    ));
    std::thread::sleep(Duration::from_millis(250));
    let after_documentation = s.screen();
    assert!(!after_documentation.contains("opener exited"));
    let artifact_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/preview/X1")
        .canonicalize()
        .unwrap_or_else(|_| {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/preview/X1")
        });
    std::fs::create_dir_all(&artifact_dir).unwrap();
    std::fs::write(artifact_dir.join("check-1.txt"), &after_documentation).unwrap();
    std::fs::write(artifact_dir.join("check-2.txt"), &screen).unwrap();
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn usage_limit_automatically_continues_on_configured_provider_without_foreign_session() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(dir.path().join("config.toml"), "[threads]\nlogging='on'\n[ui]\ntips=false\n[continuation]\nmode='automatic'\naccounts=['claude']\n").unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("Fix graph [quota] [coded-limit]");
    s.until("handoff reply completed", |s| {
        s.journal()
            .iter()
            .any(|e| e["kind"] == "done" && e["provider"] == "claude")
    });
    let events = s.journal();
    let starts: Vec<_> = events.iter().filter(|e| e["kind"] == "start").collect();
    assert_eq!(starts.len(), 2);
    assert_eq!(starts[0]["provider"], "codex");
    assert_eq!(starts[1]["provider"], "claude");
    let prompt = starts[1]["prompt"].as_str().unwrap();
    assert!(prompt.contains("[concordia map]"));
    assert!(prompt.contains("Original request:\nFix graph [quota] [coded-limit]"));
    assert!(!starts[1]["args"]
        .as_array()
        .unwrap()
        .iter()
        .any(|arg| arg == "quota-source-session" || arg == "--resume"));
    assert!(starts[1]["home"].as_str().unwrap().ends_with(".claude"));
    s.until("idle after continuation", |s| {
        s.screen().contains("123 input tokens")
    });
    s.save_y3_check(3);
    s.exit();
}

struct Session {
    child: Child,
    control: TcpStream,
    token: String,
    root: PathBuf,
}

fn seed_library_chat(
    root: &Path,
    id: &str,
    workspace: &Path,
    title: &str,
    content: &str,
) -> PathBuf {
    let folder = root.join("profile/.codex/sessions");
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join(format!("rollout-{id}.jsonl"));
    let rows = [
        serde_json::json!({"type":"session_meta","payload":{"id":id,"cwd":workspace}}),
        serde_json::json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":title}]}}),
        serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":content}]}}),
    ];
    std::fs::write(&path, rows.map(|row| row.to_string()).join("\n") + "\n").unwrap();
    path
}

fn library_key(s: &Session, code: &str, modifiers: &[&str]) {
    s.request(serde_json::json!({"op":"key","code":code,"modifiers":modifiers}));
}

fn library_search(s: &mut Session, query: &str, expected: &str) {
    s.until("Home's search control is visible", |s| {
        let screen = s.screen();
        screen.contains("[Ctrl+F Search]") || screen.contains("[Ctrl+F]")
    });
    library_key(s, "f", &["CTRL"]);
    s.until("search is ready", |s| s.screen().contains("Find:"));
    library_key(s, "u", &["CTRL"]);
    s.paste(query);
    s.enter();
    s.until_with_timeout(
        "search returned the requested results",
        Duration::from_secs(30),
        |s| s.screen().contains(expected),
    );
}

#[test]
fn chat_list_cli_limits_output_without_warning() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    let workspace = root.join("workspace");
    let list = |options: &[&str]| {
        Command::new(BIN)
            .args(["chat", "list", "--provider", "codex", "--account", "codex"])
            .args(options)
            .env("CONCORDIA_STATE_DIR", root)
            .current_dir(&workspace)
            .output()
            .unwrap()
    };
    let json_rows = |options: &[&str]| {
        let result = list(options);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        serde_json::from_slice::<Vec<Value>>(&result.stdout).unwrap()
    };
    assert!(json_rows(&["--json"]).is_empty());
    let title = "Grzegorz Brzęczyszczykiewicz-Szczebrzeszyńska [*odd*] 界";
    let id = "00000000-0000-4000-8000-000000000001";
    let first = seed_library_chat(root, id, &workspace, title, "First transcript.");
    std::fs::File::options()
        .write(true)
        .open(first)
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH + Duration::from_secs(1_750_000_000))
        .unwrap();
    let rows = json_rows(&["--json", "--limit", "1"]);
    assert_eq!(rows[0]["session_id"], id);
    assert_eq!(rows[0]["preview"], title);
    for index in 2..=33 {
        let id = format!("00000000-0000-4000-8000-{index:012}");
        seed_library_chat(
            root,
            &id,
            &workspace,
            "Another saved chat",
            "Other transcript.",
        );
    }
    assert_eq!(json_rows(&["--json"]).len(), 30);
    assert_eq!(json_rows(&["--json", "--limit", "3"]).len(), 3);
    let plain = list(&["--limit", "3"]);
    assert!(plain.status.success());
    let text = String::from_utf8(plain.stdout).unwrap();
    assert_eq!(
        text.lines()
            .filter(|row| row.contains("Another saved chat"))
            .count(),
        3,
        "{text}"
    );
    assert!(!text.contains("scan bound reached"), "{text}");
    let bad = list(&["--limit", "invalid"]);
    assert!(!bad.status.success());
    assert!(String::from_utf8_lossy(&bad.stderr).contains("--limit"));
}

#[test]
#[ignore = "native-window keyboard and clipboard journey"]
fn home_search_keeps_keyboard_paste_and_caret_in_find() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    let workspace = root.join("workspace");
    let path = seed_library_chat(
        root,
        "00000000-0000-4000-8000-000000000097",
        &workspace,
        "Case notes [*odd*] 界",
        "Distinct message.",
    );
    let mut sealed = std::fs::OpenOptions::new().append(true).open(path).unwrap();
    writeln!(sealed, "{}", serde_json::json!({"type":"response_item","payload":{
        "type":"message","role":"user","content":[{"type":"input_text","text":
            "<concordia_standing_context>hiddenfixturephrase</concordia_standing_context>Visible\nreply marker."}]
    }})).unwrap();
    drop(sealed);
    let mut s = Session::launch(root);
    library_key(&s, "Esc", &[]);
    s.paste("[*odd*]");
    s.until("composer has the synthetic text to copy", |s| {
        s.draft() == "[*odd*]"
    });
    library_key(&s, "a", &["CTRL"]);
    library_key(&s, "c", &["CTRL"]);
    library_key(&s, "Left", &["ALT"]);
    s.until("Home is open without clearing the draft", |s| {
        s.screen().contains("[Ctrl+F Search]")
    });
    for (size, key, modifier) in [((80, 24), "v", "CTRL"), ((160, 40), "Insert", "SHIFT")] {
        s.resize_to(size);
        library_key(&s, "f", &["CTRL"]);
        library_key(&s, key, &[modifier]);
        s.until("clipboard text is visible in Find", |s| {
            s.screen().contains("Find: [*odd*]")
        });
        let caret = |s: &Session, offset: usize| {
            let snapshot = s.request(serde_json::json!({"op":"snapshot"}));
            snapshot["grid"]
                .as_array()
                .unwrap()
                .iter()
                .enumerate()
                .any(|(y, row)| {
                    let row = row.as_str().unwrap();
                    row.find("Find: ").is_some_and(|start| {
                        let x =
                            unicode_width::UnicodeWidthStr::width(&row[..start]) + "Find: ".len();
                        snapshot["caret"] == serde_json::json!({"x": x + offset, "y": y})
                    })
                })
        };
        s.until("caret is at the end of pasted text", |s| caret(s, 7));
        library_key(&s, "Home", &[]);
        s.until("caret moved to the start of the query", |s| caret(s, 0));
        library_key(&s, "Right", &[]);
        s.until("caret moved one cell", |s| caret(s, 1));
        s.enter();
        s.until("pasted search located the exact title", |s| {
            let screen = s.screen();
            screen.contains("1 match") && screen.contains("Case notes [*odd*] 界")
        });
        library_key(&s, "f", &["CTRL"]);
        s.until("refocusing Find keeps the query, results and caret", |s| {
            let screen = s.screen();
            screen.contains("Find: [*odd*]") && screen.contains("1 match") && caret(s, 1)
        });
        library_key(&s, "F7", &[]);
        s.until("Actions owns the screen without a composer caret", |s| {
            let snapshot = s.request(serde_json::json!({"op":"snapshot"}));
            s.screen().contains("Chat actions") && snapshot["caret"].is_null()
        });
        library_key(&s, "End", &[]);
        s.until("End selects the final action", |s| {
            s.screen().contains("> Move to workspace group")
        });
        library_key(&s, "Home", &[]);
        s.until("Home returns to the first action", |s| {
            s.screen().contains("> Pin")
        });
        library_key(&s, key, &[modifier]);
        assert!(s.screen().contains("Message Concordia…"));
        library_key(&s, "Esc", &[]);
        s.until("closing Actions restores the Find caret", |s| caret(s, 1));
        s.save_ui_batch(if size.0 == 80 {
            "pr255-find-caret-80x24"
        } else {
            "pr255-find-caret-160x40"
        });
        library_search(&mut s, "hiddenfixturephrase", "No matching chats.");
        library_search(&mut s, "visible\nreply", "1 match");
        s.until("the result shows the visible multiline text", |s| {
            s.screen()
                .lines()
                .any(|row| row.contains("Visible reply") && row.contains("Message"))
        });
        library_key(&s, "Esc", &[]);
    }
    library_key(&s, "1", &["CTRL"]);
    s.until("the original tab keeps its draft", |s| {
        s.screen().lines().any(|row| row.contains("> [*odd*]"))
    });
    s.exit();
}

#[test]
#[ignore = "native-window search pagination journey"]
fn home_search_pages_through_saved_chats() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for count in [0, 1, 40, 41, 500, 1_001] {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        setup(root, ProviderKind::Codex);
        let workspace = root.join("workspace");
        for index in 0..count {
            let id = format!("00000000-0000-4000-8000-{index:012}");
            let title = if index == 0 {
                "Grzegorz Brzęczyszczykiewicz-Szczebrzeszyńska [*odd*] 界"
            } else {
                "Another saved chat"
            };
            let content = if index == 0 {
                "After a long introduction, the message contains cobalt-sunbird."
            } else {
                "A separate message."
            };
            let path = seed_library_chat(root, &id, &workspace, title, content);
            std::fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(std::time::UNIX_EPOCH + Duration::from_secs(1_750_000_000 + index))
                .unwrap();
        }

        let mut s = Session::launch(root);
        s.open_home();
        s.resize_to((80, 24));
        if count == 1_001 {
            library_key(&s, "f", &["CTRL"]);
            s.until("Find opens even while Home is loading chats", |s| {
                s.screen().contains("Find:")
            });
            s.paste("slow previous query");
            s.enter();
            s.until("the previous query is still searching", |s| {
                s.screen().contains("Searching recent chats")
            });
            library_key(&s, "u", &["CTRL"]);
            s.until(
                "editing cancels the previous search without closing Find",
                |s| {
                    let screen = s.screen();
                    screen.contains("Find:") && screen.contains("Type a title or message")
                },
            );
            assert!(s.draft().is_empty(), "the query belongs to Find");
            s.save_ui_batch("pr255-find-edited-while-searching");
        }
        let total = format!(" of {count} chats");
        let progress = |s: &Session| {
            s.screen().lines().find_map(|row| {
                let (_, coverage) = row.split_once("Searched ")?;
                let (searched, _) = coverage.split_once(&total)?;
                searched.parse::<u64>().ok()
            })
        };
        library_search(&mut s, "cobalt-sunbird", &total);
        let mut searched = progress(&s).unwrap();
        if count <= 41 {
            assert_eq!(searched, count.min(40));
        } else {
            assert!((1..=40).contains(&searched));
        }
        let screen = s.screen();
        if count > 40 {
            assert!(
                screen.contains("No matching chats.") && screen.contains("Partial history"),
                "{screen}"
            );
            assert!(screen.contains("[Ctrl+O Search older history]"), "{screen}");
        }
        let first = searched;
        while searched < count {
            if searched == first {
                s.click_text("[Ctrl+O Search older history]", 0);
            } else {
                library_key(&s, "o", &["CTRL"]);
            }
            s.until_with_timeout(
                "older page advances the chat count",
                Duration::from_secs(12),
                |s| progress(s).is_some_and(|visible| visible > searched),
            );
            let previous = searched;
            searched = progress(&s).unwrap();
            assert!(searched <= count && searched - previous <= 40);
            let screen = s.screen();
            assert_eq!(
                screen.contains("[Ctrl+O Search older history]"),
                searched < count,
                "{screen}"
            );
            assert_eq!(
                screen.contains("Partial history"),
                searched < count,
                "{screen}"
            );
        }
        let screen = s.screen();
        assert!(
            !screen.contains("[Ctrl+O Search older history]"),
            "{screen}"
        );
        if count > 0 {
            assert!(
                screen
                    .lines()
                    .any(|row| row.contains("cobalt-sunbird") && row.contains("Message")),
                "{screen}"
            );
            assert!(
                screen.contains("1 match") && screen.contains("[F7 Actions]"),
                "{screen}"
            );
        } else {
            assert!(screen.contains("No matching chats."), "{screen}");
        }
        if count == 500 {
            s.save_ui_batch("review-255-search-500-80x24");
        } else if count == 1_001 {
            s.save_ui_batch("review-255-search-1001-80x24");
        } else if count == 1 {
            library_key(&s, "Esc", &[]);
            library_search(&mut s, "[*odd*]", "1 match");
            assert!(s
                .screen()
                .lines()
                .any(|row| row.contains("[*odd*]") && row.contains("Title")));
        }
        s.exit();
    }
}

#[test]
#[ignore = "native-window chat library journey"]
fn home_library_searches_and_reorganizes_exact_native_chats() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    let mut s = Session::launch(root);
    s.open_home();
    s.until("empty connected Home", |s| {
        s.screen().contains("No chats yet.")
    });
    library_search(&mut s, "nothing here", "No matching chats.");
    s.exit();

    let workspace = root.join("workspace");
    let other = root.join("second-workspace");
    std::fs::create_dir(&other).unwrap();
    let id = "00000000-0000-4000-8000-000000000091";
    let title = "Grzegorz Brzęczyszczykiewicz-Szczebrzeszyńska [*odd*] 界";
    let source = seed_library_chat(
        root,
        id,
        &workspace,
        title,
        "Answer contains cobalt-sunbird.",
    );
    let mut s = Session::launch(root);
    s.open_home();
    s.resize_to((64, 24));
    library_search(&mut s, "[*odd*]", "1 match");
    assert!(
        s.screen()
            .contains("Grzegorz Brzęczyszczykiewicz-Szczebrzeszyńska"),
        "{}",
        s.screen()
    );
    s.save_ui_batch("lane-b-title-search-64x24");
    library_key(&s, "Esc", &[]);
    s.exit();

    let stale = seed_library_chat(
        root,
        "00000000-0000-4000-8000-000000000092",
        &other,
        "Second workspace chat",
        "Independent message.",
    );
    let second_chat = concordia::sessions::list_recent_sessions(root, 40)
        .into_iter()
        .find(|chat| chat.preview.as_deref() == Some("Second workspace chat"))
        .unwrap();
    let second_binding = concordia::chat_library::binding(root, &second_chat).unwrap();
    concordia::chat_library::change(
        root,
        &second_binding,
        &second_chat,
        concordia::chat_library::Change::Pin(true),
    )
    .unwrap();
    let mut s = Session::launch(root);
    s.open_home();
    s.resize_to((160, 40));
    library_search(&mut s, "cobalt-sunbird", "1 match");
    s.until("message match shows the excerpt", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("cobalt-sunbird") && row.contains("Message"))
    });
    let draft = s.draft();
    library_key(&s, "u", &["CTRL"]);
    s.paste("xcobalt-sunbird remove");
    library_key(&s, "Backspace", &["CTRL"]);
    library_key(&s, "Home", &[]);
    library_key(&s, "Delete", &[]);
    library_key(&s, "Left", &[]);
    library_key(&s, "Right", &[]);
    library_key(&s, "End", &[]);
    library_key(&s, "Tab", &[]);
    library_key(&s, "BackTab", &[]);
    library_key(&s, "o", &["CTRL", "SHIFT"]);
    s.until("the search edit keys stay in Find", |s| {
        let screen = s.screen();
        screen.contains("Find: cobalt-sunbird")
            && !screen.contains("remove")
            && !screen.contains("Nothing to expand")
    });
    assert_eq!(s.draft(), draft);
    s.enter();
    s.until("the edited query finds the message", |s| {
        s.screen().contains("1 match")
    });
    s.save_ui_batch("lane-b-content-search");
    library_key(&s, "F7", &[]);
    s.until("chat menu shows its target and actions", |s| {
        s.screen().contains("Snooze for 1 hour") && s.screen().contains("Move to workspace group")
    });
    library_key(&s, "z", &[]);
    library_key(&s, "Tab", &[]);
    assert_eq!(s.draft(), draft);
    s.enter();
    s.until("pin is visible on the search result", |s| {
        s.screen().contains("Pinned")
    });
    library_key(&s, "F7", &[]);
    s.until("pinned chat can be unpinned", |s| {
        s.screen().contains("Unpin")
    });
    s.click_text("Move to workspace group", 0);
    s.until("workspace picker shows both destinations", |s| {
        s.screen().contains("Original workspace") && s.screen().contains("second-workspace")
    });
    s.click_text("second-workspace", 0);
    s.until("move confirmation", |s| {
        s.screen().contains("Moved to second-workspace")
    });
    library_key(&s, "Esc", &[]);
    s.until("moved group is displayed", |s| {
        s.screen().contains("second-workspace")
    });
    library_search(&mut s, "[*odd*]", "1 match");
    library_key(&s, "F7", &[]);
    s.until("snooze choice", |s| {
        s.screen().contains("Snooze for 1 hour")
    });
    s.click_text("Snooze for 1 hour", 0);
    s.until("search labels a snoozed chat", |s| {
        s.screen().contains("Snoozed ·")
    });
    library_key(&s, "l", &["CTRL"]);
    s.until(
        "snoozed view contains the chat under the new workspace",
        |s| s.screen().contains("second-workspace") && s.screen().contains("Grzegorz"),
    );
    library_key(&s, "Down", &[]);
    s.until("snoozed chat is selected", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("> ") && row.contains("Grzegorz"))
    });
    library_key(&s, "F7", &[]);
    s.until("snoozed chat actions", |s| {
        s.screen().contains("Wake now") && s.screen().contains("Archive")
    });
    s.click_text("Archive", 0);
    s.until("archive removes the chat from snoozed", |s| {
        s.screen().contains("No snoozed chats.")
    });
    s.exit();

    let mut s = Session::launch(root);
    s.open_home();
    s.until("active Home loaded", |s| {
        s.screen().contains("[Ctrl+F Search]")
    });
    library_key(&s, "l", &["CTRL"]);
    s.until("snoozed view opened", |s| {
        s.screen().contains("No snoozed chats.")
    });
    library_key(&s, "l", &["CTRL"]);
    s.until("archived chat survives restart with pin and group", |s| {
        s.screen().contains("second-workspace") && s.screen().contains("Pinned · Grzegorz")
    });
    s.save_ui_batch("lane-b-archive-restored-window");
    library_key(&s, "Down", &[]);
    s.until("archived chat is selected", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("> ") && row.contains("Grzegorz"))
    });
    library_key(&s, "F7", &[]);
    s.until("restore appears in archive", |s| {
        s.screen().contains("Restore")
    });
    s.click_text("Restore", 0);
    s.until("restore removes chat from archive", |s| {
        s.screen().contains("No archived chats.")
    });
    let older = seed_library_chat(
        root,
        "00000000-0000-4000-8000-000000000094",
        &workspace,
        "Older [*notes*] 界",
        "Earlier message contains cobalt-sunbird.",
    );
    let mut transcript = std::fs::read_to_string(&older).unwrap();
    for line in 0..130 {
        let row = serde_json::json!({"type":"response_item","payload":{
            "type":"message","role":"assistant",
            "content":[{"type":"output_text","text":format!("Recent detail {line}")}]
        }});
        transcript.push_str(&format!("{row}\n"));
    }
    std::fs::write(&older, transcript).unwrap();
    s.resize_to((80, 24));
    library_search(&mut s, "cobalt-sunbird", "[Ctrl+O Search older history]");
    assert!(
        s.screen().contains("1 match") && !s.screen().contains("Older ["),
        "{}",
        s.screen()
    );
    assert!(s.screen().contains(id), "{}", s.screen());
    let result_row = s
        .screen()
        .lines()
        .position(|row| row.contains("cobalt-sunbird") && row.contains("Message"))
        .unwrap();
    s.save_ui_batch("review-255-recent-before-older-80x24");
    library_key(&s, "o", &["CTRL"]);
    s.until("the older match follows the recent one", |s| {
        let screen = s.screen();
        screen.contains("2 matches")
            && screen.contains("1 from older history")
            && screen
                .lines()
                .nth(result_row)
                .is_some_and(|row| row.contains("Pinned") && row.contains("cobalt-sunbird"))
            && screen
                .lines()
                .nth(result_row + 1)
                .is_some_and(|row| row.contains("Older [") && row.contains("cobalt-sunbird"))
    });
    assert_eq!(
        s.screen()
            .lines()
            .position(|row| row.contains("cobalt-sunbird") && row.contains("Message")),
        Some(result_row)
    );
    s.save_ui_batch("review-255-older-results-80x24");
    library_key(&s, "F7", &[]);
    s.until(
        "the first action occupies the same row as the first match",
        |s| {
            s.screen()
                .lines()
                .nth(result_row)
                .is_some_and(|row| row.contains("> Unpin"))
        },
    );
    s.save_ui_batch("review-255-search-actions-80x24");
    library_key(&s, "Esc", &[]);
    library_key(&s, "Esc", &[]);
    s.resize_to((160, 40));
    library_search(&mut s, "Earlier message", "[Ctrl+O Search older history]");
    assert!(s.screen().contains("No matching chats."), "{}", s.screen());
    s.click_text("[Ctrl+O Search older history]", 0);
    s.until(
        "the older pass found the exact chat from an empty first pass",
        |s| s.screen().contains("1 from older history") && s.screen().contains("Older [*notes*]"),
    );
    s.save_ui_batch("lane-b-older-only-result-160x40");
    library_key(&s, "Esc", &[]);
    std::fs::remove_file(stale).unwrap();
    library_search(&mut s, "cobalt-sunbird", "unreadable");
    s.enter();
    s.until("opened the exact session and restored its message", |s| {
        s.screen().contains("Answer contains cobalt-sunbird.")
    });
    assert!(std::fs::read_to_string(source)
        .unwrap()
        .contains("cobalt-sunbird"));
    s.exit();
}

#[test]
#[ignore = "native-window search limits and missing workspace journey"]
fn home_search_reports_bounded_history_and_missing_workspace() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    let workspace = root.join("unavailable-workspace");
    let path = seed_library_chat(
        root,
        "00000000-0000-4000-8000-000000000096",
        &workspace,
        "Work from a missing folder",
        "Answer outside the bounded window.",
    );
    let mut source = std::fs::OpenOptions::new().append(true).open(path).unwrap();
    for index in 0..1_200 {
        writeln!(source, "{}", serde_json::json!({"type":"response_item","payload":{
            "type":"message","role":"assistant","content":[{"type":"output_text","text":format!("More detail {index}")}]
        }})).unwrap();
    }
    drop(source);

    let mut s = Session::launch(root);
    s.open_home();
    s.resize_to((80, 24));
    library_search(
        &mut s,
        "outside the bounded window",
        "[Ctrl+O Search older history]",
    );
    library_key(&s, "o", &["CTRL"]);
    s.until("transcript limit stays visible after the last page", |s| {
        let screen = s.screen();
        screen.contains("Searched 1 of 1 chats")
            && screen.contains("Partial history")
            && screen.contains("No matching chats.")
            && !screen.contains("[Ctrl+O Search older history]")
    });
    s.save_ui_batch("review-255-transcript-limit-80x24");
    library_search(&mut s, "Work from a missing folder", "1 match");
    s.enter();
    s.until("Home preserves the original workspace requirement", |s| {
        let screen = s.screen();
        screen.contains("Original workspace unavailable.")
            && screen.contains("Find: Work from a missing folder")
            && screen.contains("Work from a missing folder")
    });
    s.save_ui_batch("pr255-open-missing-workspace");
    seed_library_chat(
        root,
        "00000000-0000-4000-8000-000000000095",
        &root.join("workspace"),
        "Stale account chat",
        "This chat stays visible if its account is removed.",
    );
    library_search(&mut s, "Stale account chat", "1 match");
    concordia::store::hide_account(root, "codex").unwrap();
    s.enter();
    s.until(
        "Home shows the stale account error beside the selected chat",
        |s| {
            let screen = s.screen();
            screen.contains("chat account is no longer registered")
                && screen.contains("Find: Stale account chat")
                && screen
                    .lines()
                    .any(|row| row.contains("Stale account chat") && row.contains("Title"))
        },
    );
    s.save_ui_batch("pr255-open-stale-account");
    s.exit();
}

#[test]
#[ignore = "native-window search coverage journey"]
fn home_search_shows_inventory_limit_and_unreadable_chat_together() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    let workspace = root.join("workspace");
    let id = "00000000-0000-4000-8000-000000000098";
    let path = seed_library_chat(root, id, &workspace, "Removed chat", "Removed message.");
    let mut store = concordia::store::load_store(root);
    for index in 0..33 {
        let account = format!("zz-library-fixture-{index:02}");
        let home = root.join(&account);
        std::fs::create_dir(&home).unwrap();
        store.accounts.push(StoredAccount {
            label: account.clone(),
            id: account,
            provider: ProviderKind::Opencode,
            home_path: Some(home.to_string_lossy().into_owned()),
            created_at: "0".into(),
        });
    }
    save_store(root, &store).unwrap();
    let chat = concordia::sessions::list_recent_sessions(root, 40)
        .into_iter()
        .find(|chat| chat.session_id == id)
        .unwrap();
    let binding = concordia::chat_library::binding(root, &chat).unwrap();
    concordia::chat_library::change(
        root,
        &binding,
        &chat,
        concordia::chat_library::Change::Pin(true),
    )
    .unwrap();
    std::fs::remove_file(path).unwrap();

    let mut s = Session::launch(root);
    s.open_home();
    for size in [(80, 24), (160, 40)] {
        s.resize_to(size);
        library_search(&mut s, "a phrase absent from titles", "Inventory limit");
        let screen = s.screen();
        assert!(
            screen.contains("1 unreadable")
                && screen.contains("Searched 1 of 1 chats")
                && screen.contains("No matching chats."),
            "{screen}"
        );
        s.save_ui_batch(if size.0 == 80 {
            "pr255-search-both-limits-80x24"
        } else {
            "pr255-search-both-limits-160x40"
        });
        library_key(&s, "Esc", &[]);
    }
    s.exit();
}

#[test]
#[ignore = "native-window legacy Claude workspace journey"]
fn home_opens_legacy_claude_chat_in_its_unique_hyphenated_workspace() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::Builder::new()
        .prefix("concordia-library-")
        .tempdir()
        .unwrap();
    let root = dir.path();
    let workspace = root.join("workspace-with-hyphen");
    setup(root, ProviderKind::Claude);
    std::fs::create_dir(&workspace).unwrap();
    let project = workspace
        .to_str()
        .unwrap()
        .replace(|ch: char| !ch.is_ascii_alphanumeric(), "-");
    let project = root.join("profile/.claude/projects").join(project);
    std::fs::create_dir_all(&project).unwrap();
    let id = "00000000-0000-4000-8000-000000000099";
    std::fs::write(project.join(format!("{id}.jsonl")), format!("{}\n", serde_json::json!({
        "type": "user", "sessionId": id, "message": {"role":"user", "content":"Legacy Claude chat [*notes*]."}
    }))).unwrap();

    let mut s = Session::launch(root);
    s.open_home();
    s.resize_to((80, 24));
    library_search(&mut s, "Legacy Claude chat", "1 match");
    s.enter();
    s.until("the legacy transcript opens", |s| {
        s.screen().contains("You › Legacy Claude chat [*notes*].")
    });
    s.paste("Check the reopened workspace.");
    s.enter();
    s.until("the resumed chat starts a new turn", |s| {
        s.screen().contains("You › Check the reopened workspace.")
            && s.journal().iter().any(|event| event["kind"] == "start")
    });
    let turn = s
        .journal()
        .into_iter()
        .find(|event| event["kind"] == "start")
        .unwrap();
    let directory = turn["cwd"].as_str().unwrap();
    assert_eq!(
        Path::new(directory).canonicalize().unwrap(),
        workspace.canonicalize().unwrap()
    );
    s.save_ui_batch("pr255-claude-legacy-workspace");
    s.exit();

    std::fs::create_dir_all(root.join("workspace/with-hyphen")).unwrap();
    let mut s = Session::launch(root);
    s.open_home();
    s.resize_to((160, 40));
    library_search(&mut s, "Legacy Claude chat", "1 match");
    s.enter();
    s.until(
        "an ambiguous legacy workspace keeps Home open and explains the error",
        |s| {
            let screen = s.screen();
            screen.contains("Find: Legacy Claude chat")
                && screen.contains("Original workspace unavailable.")
        },
    );
    s.exit();
}

#[test]
#[ignore = "native-window fork journey"]
fn home_fork_keeps_the_original_and_shows_its_exact_source_after_restart() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Codex);
    concordia::native_input::command(root, "codex", "on").unwrap();
    let workspace = root.join("workspace");
    std::fs::write(
        workspace.join("appserver-fixture.json"),
        r#"{"native_history":true}"#,
    )
    .unwrap();
    let parent = "00000000-0000-4000-8000-000000000093";
    let original = seed_library_chat(
        root,
        parent,
        &workspace,
        "Original work",
        "Parent-only response.",
    );
    let other_workspace = root.join("another-workspace");
    std::fs::create_dir(&other_workspace).unwrap();
    let mut s = Session::launch_env(
        root,
        &other_workspace,
        &[],
        &[("FAKE_PROVIDER_NATIVE_CODEX", "1")],
    );
    s.submit("/fork");
    s.until("Codex shows the failed command", |s| {
        s.screen().contains("Could not start the turn")
    });
    library_key(&s, "Esc", &[]);
    s.click_text("Could not start the turn", 0);
    s.until("Codex requires a saved chat", |s| {
        s.screen().contains("Open an existing chat before forking")
    });
    library_key(&s, "Esc", &[]);
    s.send("\x01");
    s.send("\x08");
    s.open_home();
    library_search(&mut s, "Original work", "1 match");
    s.enter();
    s.until("original selected", |s| {
        s.screen().contains("Parent-only response.")
    });
    library_key(&s, "t", &["CTRL"]);
    s.open_home();
    s.until("the second tab has the parent's folder in Home", |s| {
        s.screen().contains("workspace (1)")
    });
    if s.screen().contains("▸ workspace (1)") {
        s.enter();
    }
    s.until("the folder shows the parent before the fork", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains('│') && row.contains("Original work"))
    });
    library_key(&s, "Tab", &["CTRL", "SHIFT"]);
    s.paste("/FoRk");
    s.until(
        "the mixed-case command is visible in the parent composer",
        |s| {
            let screen = s.screen();
            screen.contains("Parent-only response.") && screen.contains("> /FoRk")
        },
    );
    library_key(&s, "Esc", &[]);
    s.enter();
    s.until("source id is shown in the forked chat", |s| {
        s.screen().contains(&format!("Forked from {parent}"))
    });
    s.until("the accepted fork finishes before closing", |s| {
        s.status_dot() == "idle"
    });
    library_key(&s, "Tab", &["CTRL"]);
    s.until(
        "the already-open Home tab shows the new fork automatically",
        |s| s.screen().contains("Fork · Original work"),
    );
    library_key(&s, "Down", &[]);
    s.until(
        "the updated Home tab shows the parent ID for the new child",
        |s| s.screen().contains(&format!("Forked from {parent}")),
    );
    s.exit();

    let mut s = Session::launch(root);
    s.open_home();
    library_search(&mut s, "Original work", "2 matches");
    s.until("the search labels the child fork", |s| {
        s.screen().contains("Fork · Original work")
    });
    assert!(
        s.screen()
            .lines()
            .any(|line| line.contains("Original work") && !line.contains("Fork ·")),
        "{}",
        s.screen()
    );
    s.save_ui_batch("lane-b-fork-lineage");
    s.resize_to((70, 24));
    s.click_text("Fork · Original work", 0);
    for (size, evidence) in [
        ((70, 24), "pr255-parent-id-70x24"),
        ((80, 24), "review-255-parent-id-80x24"),
        ((160, 40), "pr255-parent-id-160x40"),
    ] {
        s.resize_to(size);
        s.until("Home shows actions and the full parent id", |s| {
            let screen = s.screen();
            screen.contains(parent) && screen.contains("[F7 Actions]")
        });
        s.save_ui_batch(evidence);
    }
    s.enter();
    s.until("the fork reopens with its exact source link", |s| {
        s.screen().contains("(forked)") && s.screen().contains(&format!("Forked from {parent}"))
    });
    assert!(std::fs::read_to_string(original)
        .unwrap()
        .contains("Parent-only response."));
    std::fs::write(
        workspace.join("appserver-fixture.json"),
        r#"{"unavailable":true}"#,
    )
    .unwrap();
    s.submit("/fork");
    s.until("Codex shows the failed fork", |s| {
        s.screen().contains("Expand")
    });
    library_key(&s, "Esc", &[]);
    library_key(&s, "o", &["CTRL"]);
    s.until(
        "an unavailable app-server is reported without changing the fork",
        |s| {
            let screen = s.screen();
            screen.contains("Codex native protocol unavailable")
        },
    );
    assert_eq!(concordia::chat_library::entries(root).len(), 1);
    s.exit();
}

#[test]
#[ignore = "native-window Claude fork journey"]
fn home_claude_fork_records_only_the_verified_child() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::Claude);
    let workspace = root.join("workspace");
    let folder = root.join("profile/.claude/projects/fixture");
    std::fs::create_dir_all(&folder).unwrap();
    let parent = "00000000-0000-4000-8000-000000000095";
    let source = folder.join(format!("{parent}.jsonl"));
    let transcript = format!(
        "{}\n",
        serde_json::json!({
            "type":"user", "sessionId":parent, "cwd":workspace,
            "message":{"role":"user","content":"Original Claude session [notes]."}
        })
    );
    std::fs::write(&source, &transcript).unwrap();

    let mut s = Session::launch(root);
    s.submit("/fork");
    s.until("Claude requires a saved chat", |s| {
        s.screen().contains("Open a saved Claude chat first")
    });
    s.open_home();
    library_search(&mut s, "Original Claude session", "1 match");
    s.enter();
    s.until("the parent is open", |s| {
        s.screen().contains("Original Claude session [notes].")
    });
    s.submit("/fork");
    s.until("the native window is waiting for a user message", |s| {
        s.screen().contains("Native fork ready")
    });
    s.paste("metadata-only");
    s.enter();
    s.until(
        "matching metadata without a user message is not saved",
        |s| s.screen().contains("did not record a user message"),
    );
    assert!(concordia::chat_library::entries(root).is_empty());
    library_key(&s, "F11", &[]);
    s.submit("/fork");
    s.until("the native window is waiting for a user message", |s| {
        s.screen().contains("Native fork ready")
    });
    assert!(concordia::chat_library::entries(root).is_empty());
    s.save_ui_batch("lane-b-claude-fork-native");
    s.paste("mismatch");
    s.until("the native terminal received the message", |s| {
        s.screen().contains("mismatch")
    });
    s.enter();
    s.until("an unverified child is reported", |s| {
        s.screen().contains("fork could not be recorded")
    });
    assert!(concordia::chat_library::entries(root).is_empty());
    s.save_ui_batch("lane-b-claude-fork-unverified");
    library_key(&s, "F11", &[]);
    s.until("the parent is still open", |s| {
        s.screen().contains("Original Claude session [notes].")
    });
    s.submit("/FoRk Grzegorz [*branch*] 界");
    s.until("the requested branch name reaches the native CLI", |s| {
        let screen = s.screen();
        screen.contains("Native fork ready") && screen.contains("Fork name: Grzegorz [*branch*] 界")
    });
    s.paste("Verified Claude child [*notes*].");
    s.until("the native terminal received the child message", |s| {
        s.screen().contains("Verified Claude child [*notes*].")
    });
    s.enter();
    s.until(
        "the fork stays pending through slow transcript writes",
        |s| {
            let screen = s.screen();
            screen.contains("Writing child transcript")
                && screen.contains("Send a message to save it in Home")
                && !screen.contains("Claude fork saved in Home")
        },
    );
    s.until("Claude's exact child is recorded", |s| {
        s.screen().contains("Claude fork saved in Home")
    });
    let entry = concordia::chat_library::entries(root)
        .into_iter()
        .next()
        .unwrap();
    let child = entry.binding.session_id;
    assert_ne!(child, parent);
    assert_eq!(entry.forked_from.as_deref(), Some(parent));
    assert_eq!(std::fs::read_to_string(source).unwrap(), transcript);
    s.save_ui_batch("lane-b-claude-fork-verified");
    library_key(&s, "F11", &[]);
    s.until("the original chat can still be used after the fork", |s| {
        s.screen().contains("Original Claude session [notes].")
    });
    s.submit("/fork");
    s.until("a running terminal explains how to close it", |s| {
        s.screen()
            .contains("Close the running terminal before forking")
    });
    s.open_home();
    library_search(&mut s, "Verified Claude child", "1 match");
    s.until("the child result carries a fork marker", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("Fork ·") && row.contains("Verified Claude child"))
    });
    s.enter();
    s.until("the fork terminal prevents a second owner", |s| {
        s.screen()
            .contains("This chat is open in the Claude fork terminal.")
    });
    s.click_text("Original Claude", 0);
    library_key(&s, "F11", &[]);
    s.until("the fork terminal is still open", |s| {
        s.screen().contains("Ctrl+Shift+W Close")
    });
    s.paste("/exit");
    s.enter();
    s.until("clean exit updates the saved fork banner", |s| {
        let screen = s.screen();
        screen.contains("Claude Code fork · F11 Back to chat")
            && !screen.contains("Ctrl+Shift+W Close")
            && !screen.contains("reset shell")
    });
    s.save_ui_batch("pr255-claude-fork-clean-exit");
    library_key(&s, "F11", &[]);
    s.open_home();
    library_search(&mut s, "Verified Claude child", "1 match");
    s.until("Home shows the exact parent", |s| {
        s.screen().contains(&format!("Forked from {parent}"))
    });
    s.save_ui_batch("lane-b-claude-fork-home");
    s.enter();
    s.until("the child reopens with its message and source", |s| {
        let screen = s.screen();
        screen.contains("Verified Claude child [*notes*].")
            && screen.contains(&format!("Forked from {parent}"))
    });
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn multiline_paste_and_expand_work_through_the_real_terminal_for_each_provider() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
    ] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        let mut s = Session::launch(dir.path());
        let prompt = "first line\n\nsecond line with quotes ' and \" and Unicode café 界 🦀";
        s.paste(prompt);
        s.until("multiline draft saved", |s| s.draft() == prompt);
        assert!(s.prompts().is_empty(), "paste submitted before Enter");
        s.enter();
        s.until("one complete prompt", |s| s.prompts() == [prompt]);
        s.until("reply visible", |s| s.screen().contains("FAKE REPLY:"));
        s.request(serde_json::json!({
            "op": "key",
            "code": "o",
            "modifiers": ["CTRL", "SHIFT"]
        }));
        s.until("full command visible", |s| {
            s.screen().contains("command-tail")
        });
        s.until("full tool output visible", |s| {
            s.screen().contains("tool-output-end")
        });
        if provider == ProviderKind::Codex {
            eprintln!("EXPANDED ACTIVITY SCREEN:\n{}", s.screen());
        }
        s.exit();
        eprintln!("PASS {provider:?}: multiline paste, explicit send, tool activity expansion");
    }
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn queue_can_be_edited_reordered_and_automatically_sent_with_a_draft_in_progress() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("first started", |s| s.prompts().len() == 1);
    for prompt in ["second", "third"] {
        s.paste(prompt);
        s.queue_current_draft(prompt);
    }
    s.until("two queued", |s| s.queue() == ["second", "third"]);
    s.send("\x1b[A");
    s.enter_queue_editor();
    s.paste(" revised");
    s.enter();
    s.until("queue edit saved", |s| {
        s.queue() == ["second", "third revised"]
    });
    s.send("\x1b[1;3A");
    s.until("queue reordered", |s| {
        s.queue() == ["third revised", "second"]
    });
    s.send("\x1b");
    s.paste("unfinished draft");
    s.until("draft saved", |s| s.draft() == "unfinished draft");
    s.release();
    s.until("all three sent in order", |s| {
        s.prompts() == ["[wait] first", "third revised", "second"]
    });
    s.until("last reply", |s| s.screen().contains("FAKE REPLY: second"));
    assert_eq!(s.draft(), "unfinished draft");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn cancellation_pauses_queued_work_and_restart_restores_both_queue_and_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for provider in [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
    ] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), provider);
        let mut s = Session::launch(dir.path());
        s.submit("[wait] cancel this");
        s.until("turn started", |s| s.prompts().len() == 1);
        s.until("running command visible before provider completion", |s| {
            s.screen()
                .lines()
                .any(|row| row.contains("Run command") && row.contains("Expand"))
        });
        assert!(
            !dir.path().join("gate").exists(),
            "the command must render while provider completion is gated"
        );
        assert!(
            s.journal().iter().all(|event| event["kind"] != "done"),
            "provider must still be running when its command is visible"
        );
        s.request(serde_json::json!({
            "op": "key",
            "code": "o",
            "modifiers": ["CTRL", "SHIFT"]
        }));
        s.until("full running command visible before completion", |s| {
            s.screen().contains("command-tail")
        });
        s.paste("queued followup");
        s.queue_current_draft("queued followup");
        s.paste("preserve this draft");
        s.send("\x1b");
        s.until("cancel and pause", |s| {
            s.screen().contains("queue paused") && s.screen().contains("Cancelled.")
        });
        let cancelled = s.screen();
        assert!(
            cancelled.contains("| !") && cancelled.contains("Cancelled."),
            "native cancellation snapshot:\n{cancelled}"
        );
        assert!(!cancelled.contains("cancelled - queued work paused"));
        s.until("draft preserved", |s| s.draft() == "preserve this draft");
        assert_eq!(s.prompts().len(), 1);
        drop(s);
        let mut s = Session::launch(dir.path());
        s.until("restored draft", |s| {
            s.screen().contains("preserve this draft")
        });
        s.until("restored paused queue", |s| {
            s.screen().contains("queue paused")
        });
        assert_eq!(s.queue(), ["queued followup"]);
        assert_eq!(s.prompts().len(), 1);
        assert!(
            s.journal().iter().all(|event| event["kind"] != "done"),
            "cancellation and restart must not complete or replay the gated turn"
        );
        s.exit();
    }
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn completing_a_turn_while_a_queued_item_is_being_edited_does_not_send_stale_text() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("queued original");
    s.queue_current_draft("queued original");
    s.send("\x1b[A");
    s.enter_queue_editor();
    s.paste(" edited");
    s.release();
    s.until("first completed", |s| {
        s.screen().contains("FAKE REPLY: [wait] first")
    });
    assert_eq!(
        s.prompts().len(),
        1,
        "queued text must not be sent while the user is editing it"
    );
    s.enter();
    s.until("edited prompt sent", |s| {
        s.prompts() == ["[wait] first", "queued original edited"]
    });
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn unbracketed_crlf_paste_keeps_blank_lines_and_trailing_newline_until_send() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.send("alpha\r\n\r\nbeta\r\n");
    s.until("CRLF paste normalized in draft", |s| {
        s.draft() == "alpha\n\nbeta\n"
    });
    assert!(s.prompts().is_empty());
    s.enter();
    s.until("CRLF paste submitted once", |s| {
        s.prompts() == ["alpha\n\nbeta\n"]
    });
    s.until("reply", |s| s.screen().contains("FAKE REPLY:"));
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn undo_redo_and_resize_preserve_a_long_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    let draft = format!(
        "long draft\n{}\nend of draft",
        "a quoted argument 'x' \"y\"\n".repeat(120)
    );
    s.paste(&draft);
    s.until("long paste persisted intact", |s| s.draft() == draft);
    assert!(s.prompts().is_empty());
    s.send("\x1a");
    s.until("undo entire paste", |s| s.draft().is_empty());
    s.send("\x19");
    s.until("redo entire paste", |s| s.draft() == draft);
    s.request(serde_json::json!({"op":"resize","columns":60,"rows":18}));
    s.paste(" after resize");
    s.until("resized draft intact", |s| {
        s.draft() == format!("{draft} after resize")
    });
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn cancelling_after_slash_commands_does_not_restore_the_submitted_prompt() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] original prompt");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.submit("/stats");
    s.send("\x1b");
    s.until("cancellation completed with empty draft", |s| {
        s.draft().is_empty() && s.screen().contains("Cancelled")
    });
    assert_eq!(s.prompts(), ["[wait] original prompt"]);
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn provider_failure_pauses_queue_and_preserves_a_newer_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Claude);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] [fail] deliberate failure");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("next prompt");
    s.queue_current_draft("next prompt");
    s.paste("newer draft");
    s.release();
    s.until("failure reported and queue paused", |s| {
        s.screen().contains("queue paused") && s.screen().contains("Turn failed.")
    });
    s.until("newer draft preserved", |s| s.draft() == "newer draft");
    assert_eq!(s.prompts().len(), 1);
    assert_eq!(s.queue(), ["next prompt"]);
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn ctrl_up_edits_multiline_queue_without_replacing_a_nonempty_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("queued original");
    s.send("\t");
    s.paste("main draft\nstays here");
    s.until("main draft persisted", |s| {
        s.draft() == "main draft\nstays here"
    });
    s.focus_queue();
    s.enter_queue_editor();
    s.paste("\nsecond line\nthird line");
    s.until("multiline edit visible", |s| {
        s.screen().contains("third line")
    });
    assert_eq!(s.draft(), "main draft\nstays here");
    s.enter();
    s.until("multiline queue edit saved", |s| {
        s.queue() == ["queued original\nsecond line\nthird line"]
    });
    s.send("\x1b[1;5B");
    s.paste(" plus");
    s.until("draft resumes unchanged", |s| {
        s.draft() == "main draft\nstays here plus"
    });
    s.release();
    s.until("edited queued prompt sent once", |s| {
        s.prompts() == ["[wait] first", "queued original\nsecond line\nthird line"]
    });
    assert_eq!(s.draft(), "main draft\nstays here plus");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn framed_pastes_and_tab_stay_separate_in_a_single_terminal_write() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.request(serde_json::json!({"op":"text","text":"queued\tcode\r\nfirst"}));
    s.request(serde_json::json!({"op":"key","code":"Tab"}));
    s.request(serde_json::json!({"op":"text","text":"draft\r\n/exit\r\nsecond"}));
    s.until("framed paste and action identities preserved", |s| {
        s.queue() == ["queued    code\nfirst"] && s.draft() == "draft\n/exit\nsecond"
    });
    assert_eq!(s.prompts(), ["[wait] first"]);
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn explicit_queue_resume_preserves_the_recovered_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("queued followup");
    s.queue_current_draft("queued followup");
    s.paste("separate draft");
    s.until("draft saved", |s| s.draft() == "separate draft");
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("queue restored paused", |s| {
        s.screen().contains("Ctrl+R resume")
    });
    assert_eq!(s.prompts().len(), 1);
    s.send("\x12");
    s.until("one resumed prompt", |s| s.prompts().len() == 2);
    s.until("followup complete", |s| {
        s.screen().contains("FAKE REPLY: queued followup")
    });
    assert_eq!(s.prompts(), ["[wait] first", "queued followup"]);
    assert_eq!(s.draft(), "separate draft");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn activity_detail_search_and_navigation_leave_the_draft_untouched() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("show activity");
    s.until("reply ready", |s| s.screen().contains("FAKE REPLY:"));
    s.paste("draft must survive");
    s.until("draft saved", |s| s.draft() == "draft must survive");
    s.send("\x05");
    s.until("full activity detail", |s| {
        s.screen().contains("tool-output-end")
    });
    s.paste("tool-output");
    s.until("query visible", |s| s.screen().contains("tool-output"));
    s.enter();
    s.send("\x1b[6~");
    s.send("\x1a");
    s.send("\x12");
    s.send("\x1b");
    s.paste(" plus");
    s.until("draft retained", |s| s.draft() == "draft must survive plus");
    assert_eq!(s.prompts(), ["show activity"]);
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn crash_restores_the_unsaved_upper_editor_separately_and_holds_dispatch() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] first");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("saved queued item");
    s.queue_current_draft("saved queued item");
    s.paste("independent draft");
    s.until("independent draft persisted", |s| {
        s.draft() == "independent draft"
    });
    s.send("\x1b[1;5A");
    s.until("queue focus acknowledged", |s| {
        s.screen().contains("Ctrl+Down: draft; Ctrl+Up: queue")
    });
    s.enter_queue_editor();
    s.paste("\nunsaved upper edit");
    s.until("pending upper edit persisted", |s| {
        s.recovery_data()["pending_edit"]["text"] == "saved queued item\nunsaved upper edit"
    });
    assert_eq!(s.queue(), ["saved queued item"]);
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("upper edit restored", |s| {
        s.screen().contains("unsaved upper edit")
    });
    assert_eq!(s.draft(), "independent draft");
    assert_eq!(s.queue(), ["saved queued item"]);
    s.send("\x12");
    assert_eq!(
        s.prompts().len(),
        1,
        "resume cannot send an unresolved edit"
    );
    s.enter();
    s.until("edit committed", |s| {
        s.queue() == ["saved queued item\nunsaved upper edit"]
    });
    s.send("\x12");
    s.until("recovered edited item sent", |s| {
        s.prompts() == ["[wait] first", "saved queued item\nunsaved upper edit"]
    });
    assert_eq!(s.draft(), "independent draft");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn modal_crlf_and_overflow_paste_cannot_modify_a_draft_or_upper_edit() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[wait] show activity");
    s.until("turn started", |s| s.prompts().len() == 1);
    s.paste("queued item");
    s.queue_current_draft("queued item");
    s.paste("underlying draft");
    s.until("underlying draft persisted", |s| {
        s.draft() == "underlying draft"
    });
    s.focus_queue();
    s.enter_queue_editor();
    s.paste(" plus upper edit");
    s.until("upper edit persisted", |s| {
        s.recovery_data()["pending_edit"]["text"] == "queued item plus upper edit"
    });
    s.send("\x05");
    s.until("detail opened", |s| s.screen().contains("Activity"));
    s.send("query\r\nsecond query\r\n");
    s.paste(&"overflow query ".repeat(160));
    s.send("\x15");
    s.send("\x1b");
    s.until("upper edit still visible", |s| {
        s.screen().contains("plus upper edit")
    });
    assert_eq!(s.draft(), "underlying draft");
    assert_eq!(s.queue(), ["queued item"]);
    assert_eq!(
        s.recovery_data()["pending_edit"]["text"],
        "queued item plus upper edit"
    );
    assert_eq!(s.prompts().len(), 1);
    s.send("\x1b");
    s.until("upper edit explicitly cancelled", |s| {
        s.recovery_data()["pending_edit"].is_null()
    });
    s.send("\x1b[1;5B");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn internal_file_panes_split_focus_close_and_never_dispatch_provider_work() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(dir.path().join("workspace/first.txt"), "FIRST_PANE_CONTENT").unwrap();
    std::fs::write(
        dir.path().join("workspace/second.txt"),
        "SECOND_PANE_CONTENT",
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("/open first.txt");
    s.until("internal first pane", |s| {
        s.screen().contains("FIRST_PANE_CONTENT")
    });
    s.paste("do not send this from a preview");
    s.send("\r");
    s.send("\x1b");
    s.submit("/open second.txt");
    s.until("two internal panes", |s| {
        let screen = s.screen();
        screen.contains("FIRST_PANE_CONTENT") && screen.contains("SECOND_PANE_CONTENT")
    });
    s.send("\x1b");
    s.submit("/close 1");
    s.until("dirty file close requires a decision", |s| {
        s.screen().contains("Unsaved")
    });
    s.send("d");
    s.until("first pane closed", |s| {
        let screen = s.screen();
        !screen.contains("FIRST_PANE_CONTENT") && screen.contains("SECOND_PANE_CONTENT")
    });
    assert!(!s.root.join("file-launch.json").exists());
    assert!(s.prompts().is_empty());
    s.paste("draft after internal preview");
    s.until("chat remains usable", |s| {
        s.draft() == "draft after internal preview"
    });
    s.exit();
}

#[test]
#[ignore = "detached native-window lifecycle journey; fake provider only"]
fn detached_file_windows_close_locally_and_can_be_reopened() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    for (name, marker) in [
        ("first.txt", "DETACHED_FIRST"),
        ("second.txt", "DETACHED_SECOND"),
        ("third.txt", "DETACHED_THIRD"),
    ] {
        std::fs::write(
            dir.path().join("workspace").join(name),
            format!("{marker}\n"),
        )
        .unwrap();
    }
    let artifact = artifact_root().join("preview/detached-window-close");
    std::fs::create_dir_all(&artifact).unwrap();
    let mut s = Session::launch(dir.path());
    let root_windows = process_windows(s.child.id());
    assert_eq!(root_windows.len(), 1, "expected one root native window");

    s.submit("/open first.txt");
    s.until("first detached file", |s| {
        s.screen().contains("DETACHED_FIRST")
    });
    s.request(serde_json::json!({
        "op": "key",
        "code": "d",
        "modifiers": ["CTRL", "SHIFT"]
    }));
    s.until("first detached window", |s| {
        process_windows(s.child.id()).len() == 2
    });
    close_window(detached_window(s.child.id(), "first close"));
    s.until("title-bar close keeps Concordia alive", |s| {
        process_windows(s.child.id()).len() == 1 && s.screen().contains("Message Concordia")
    });
    std::fs::write(artifact.join("check-1.txt"), s.screen()).unwrap();

    s.submit("/open first.txt");
    s.until("file can be reopened", |s| {
        s.screen().contains("DETACHED_FIRST")
    });
    s.request(serde_json::json!({
        "op": "key",
        "code": "d",
        "modifiers": ["CTRL", "SHIFT"]
    }));
    s.until("file can be detached again", |s| {
        process_windows(s.child.id()).len() == 2
    });
    close_window(detached_window(s.child.id(), "reopened close"));
    s.until("reopened detached file closes cleanly", |s| {
        process_windows(s.child.id()).len() == 1
    });
    std::fs::write(artifact.join("check-4.txt"), s.screen()).unwrap();

    for name in ["first.txt", "second.txt", "third.txt"] {
        s.submit(&format!("/open {name}"));
        s.until("file opened for multi-window close", |s| {
            s.screen().contains("DETACHED_")
        });
        s.request(serde_json::json!({
            "op": "key",
            "code": "d",
            "modifiers": ["CTRL", "SHIFT"]
        }));
        s.until("multi-window detach", |s| {
            process_windows(s.child.id()).len() >= 2
        });
    }
    s.until("three detached windows", |s| {
        process_windows(s.child.id()).len() == 4
    });
    while process_windows(s.child.id()).len() > 1 {
        let before = process_windows(s.child.id()).len();
        if let Some(hwnd) = find_detached_window(s.child.id()) {
            close_window(hwnd);
            s.until("one detached window closes", |s| {
                process_windows(s.child.id()).len() < before
            });
        } else {
            std::thread::sleep(Duration::from_millis(25));
        }
    }
    assert_eq!(process_windows(s.child.id()).len(), 1);
    std::fs::write(artifact.join("check-3.txt"), s.screen()).unwrap();

    s.submit("/open second.txt");
    s.until("unsaved file opened", |s| {
        s.screen().contains("DETACHED_SECOND")
    });
    s.send("x");
    s.until("unsaved edit visible", |s| {
        s.screen().contains("xDETACHED_SECOND")
    });
    s.request(serde_json::json!({
        "op": "key",
        "code": "d",
        "modifiers": ["CTRL", "SHIFT"]
    }));
    s.until("unsaved file detached", |s| {
        process_windows(s.child.id()).len() == 2
    });
    close_window(detached_window(s.child.id(), "unsaved close"));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        process_windows(s.child.id()).len(),
        2,
        "save question must keep window open"
    );
    std::fs::write(artifact.join("check-2.txt"), s.screen()).unwrap();

    escape_window(detached_window(s.child.id(), "unsaved cancel"));
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(
        process_windows(s.child.id()).len(),
        2,
        "cancel must keep window open"
    );
    std::fs::write(artifact.join("check-5.txt"), s.screen()).unwrap();
    drop(s);
}

#[test]
#[ignore = "native-window close guard journey; fake provider only"]
fn main_window_close_checks_a_running_non_active_tab() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let artifact = artifact_root().join("preview/main-window-close-guard");
    std::fs::create_dir_all(&artifact).unwrap();
    let mut s = Session::launch(dir.path());
    s.until("startup Chat before opening a second tab", |s| {
        s.find("\u{2190} Home").is_some()
    });

    s.request(serde_json::json!({
        "op": "key",
        "code": "t",
        "modifiers": ["CTRL"]
    }));
    s.until("second tab is active", |s| s.focused_tab() == "Home");
    s.submit("[wait] keep running while another tab is selected");
    s.until("second tab is running", |s| {
        s.prompts().len() == 1
            && s.screen()
                .lines()
                .any(|row| row.contains("Run command") && row.contains("Expand"))
    });
    s.request(serde_json::json!({
        "op": "key",
        "code": "1",
        "modifiers": ["CTRL"]
    }));
    s.until("idle first tab is selected", |s| {
        s.focused_tab() == "New chat"
    });
    s.request(serde_json::json!({
        "op": "key",
        "code": "F12",
        "modifiers": ["CTRL"]
    }));
    std::thread::sleep(Duration::from_millis(300));
    assert!(
        s.child.try_wait().unwrap().is_none(),
        "main close exited while a non-active tab was running"
    );
    let screen = s.screen();
    assert!(
        screen.contains("a turn is running"),
        "close guard screen:\n{screen}"
    );
    std::fs::write(artifact.join("check-5.txt"), screen).unwrap();
    s.release();
    s.until("gated turn completes", |s| {
        s.journal().iter().any(|event| {
            event["kind"] == "done"
                && event["prompt"].as_str().is_some_and(|prompt| {
                    prompt.contains("keep running while another tab is selected")
                })
        })
    });
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn internal_preview_remains_responsive_during_gated_stream() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("workspace/stream-preview.txt"),
        "STREAM_PREVIEW_CONTENT",
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("[wait] keep streaming");
    s.until("running command visible before preview", |s| {
        s.screen()
            .lines()
            .any(|row| row.contains("Run command") && row.contains("Expand"))
    });
    assert!(!dir.path().join("gate").exists());
    assert!(s.journal().iter().all(|event| event["kind"] != "done"));

    s.paste("/open stream-preview.txt");
    s.until("open command ready", |s| {
        s.draft() == "/open stream-preview.txt"
    });
    s.enter();
    s.until("preview opens during stream", |s| {
        s.screen().contains("STREAM_PREVIEW_CONTENT")
    });
    s.paste("preview input must not become a prompt");
    s.send("\r");
    s.send("\x1b");
    s.until(
        "preview editing leaves the persisted chat draft empty",
        |s| s.draft().is_empty(),
    );
    assert_eq!(s.prompts(), ["[wait] keep streaming"]);
    assert!(s.journal().iter().all(|event| event["kind"] != "done"));

    s.paste("draft while preview is open");
    s.until("chat draft remains responsive during stream", |s| {
        s.draft() == "draft while preview is open"
    });
    assert_eq!(s.prompts(), ["[wait] keep streaming"]);
    assert!(s.journal().iter().all(|event| event["kind"] != "done"));
    s.release();
    s.until("gated stream completes", |s| {
        s.screen().contains("FAKE REPLY: [wait] keep streaming")
    });
    assert_eq!(s.draft(), "draft while preview is open");
    assert!(s.screen().contains("STREAM_PREVIEW_CONTENT"));
    s.send("\x1b[17~");
    s.send("\x1b");
    s.send("\x01\x08");
    s.submit("/close 1");
    s.until("unsaved streaming edit retained", |s| {
        s.screen().contains("Unsaved")
    });
    s.send("d");
    s.until("streaming file closes", |s| {
        !s.screen().contains("STREAM_PREVIEW_CONTENT")
    });
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn native_subagents_can_be_inspected_live_and_after_completion() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.send("\x07");
    s.until("empty Agents view from Home", |s| {
        let screen = s.screen();
        screen.contains("Agents")
            && screen.contains("No agents yet.")
            && screen.contains("Esc close")
            && !screen.contains("Enter inspect")
    });
    s.send("\x1b");
    s.submit("[wait] [agents] inspect children");
    s.until("agent badge visible while provider waits", |s| {
        s.screen().contains("Ctrl+G agents 1")
    });
    s.send("\x07");
    s.until("agent browser", |s| s.screen().contains("Enter inspect"));
    s.enter();
    s.until("child task details", |s| {
        s.screen().contains("Inspect the graph parser")
    });
    s.send("\x1b");
    s.release();
    s.until("main reply", |s| s.screen().contains("FAKE REPLY:"));
    s.send("\x07");
    s.enter();
    s.until("reported child result retained", |s| {
        s.screen().contains("GRAPH_REVIEW_FINISHED")
    });
    assert_eq!(s.prompts().len(), 1);
    s.send("\x1b");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn agents_reference_layout_supports_columns_selection_and_long_lists() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("[agents] [agents-forty]");
    s.until("forty synthetic agents reported", |s| {
        s.screen().contains("Ctrl+G agents 39")
    });
    s.submit("[agents] [agents-forty]");
    s.until("same agent identities refreshed", |s| {
        s.screen().contains("Ctrl+G agents 39")
    });
    s.send("\x07");
    s.until("reference rows visible", |s| {
        let screen = s.screen();
        screen.contains("Orchestrator")
            && screen.contains("Claude Sonnet 5.5")
            && screen.contains("633,883 / 1,000,000 tokens")
            && screen.contains("65.5% toward auto-compact")
            && screen.contains("366,117 tokens remaining")
    });
    let out = artifact_root().join("preview/x2-agents");
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("check-1.txt"), s.screen()).unwrap();
    let first = s.screen();
    assert!(first
        .lines()
        .any(|line| line.chars().filter(|c| matches!(c, '▮' | '▯')).count() >= 6));
    std::fs::write(out.join("check-2.txt"), &first).unwrap();
    assert!(first.contains("#0 Orchestrator") && first.contains("finished"));
    assert!(first.contains("#1 · From Orchestrator") && first.contains("Completed"));
    std::fs::write(out.join("check-4.txt"), &first).unwrap();
    std::fs::write(out.join("check-5.txt"), &first).unwrap();
    assert!(s.screen().lines().any(|line| line.contains("▮▮▮▮▮▮")));
    s.send("\x1b[<0;70;8M\x1b[<0;70;8m");
    s.until("mouse selects a row", |s| {
        s.screen()
            .lines()
            .any(|line| line.contains(" 1 ") && line.contains("agent-01"))
    });
    std::fs::write(out.join("check-3.txt"), s.screen()).unwrap();
    std::fs::write(out.join("check-7.txt"), s.screen()).unwrap();
    s.send("\x1b");
    s.exit();
}

#[test]
#[ignore = "slow PTY journey; run with: cargo test -p concordia --test tui_journeys -- --ignored"]
fn resuming_a_native_session_restores_recent_messages_without_dispatching_a_provider() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let sessions = dir.path().join("profile/.codex/sessions");
    std::fs::create_dir_all(&sessions).unwrap();
    let mut lines = vec![
        serde_json::json!({"type":"session_meta","payload":{"id":"restore-session"}}).to_string(),
    ];
    for i in 0..60 {
        lines.push(serde_json::json!({"type":"response_item","payload":{"type":"message","role":if i%2==0 {"user"} else {"assistant"},"content":[{"type":"output_text","text":format!("RESTORED_HISTORY_{i}")}]}}).to_string());
    }
    std::fs::write(sessions.join("restore.jsonl"), lines.join("\n") + "\n").unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("/resume");
    s.until("resume list finished loading", |s| {
        let screen = s.screen();
        !screen.contains("Loading chats") && screen.contains("Codex chat")
    });
    s.enter();
    s.until("last restored reply", |s| {
        s.screen().contains("RESTORED_HISTORY_59")
    });
    s.send("\x1b[5~");
    s.until("earlier messages after scroll", |s| {
        !s.screen().contains("RESTORED_HISTORY_59") && s.screen().contains("RESTORED_HISTORY_")
    });
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "isolated sticky tool-header journey with fake providers"]
fn pinned_expanded_tool_header_collapses_through_real_mouse_input() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("inspect [long-tool]");
    s.until("reply completed", |s| s.screen().contains("FAKE REPLY:"));
    s.request(serde_json::json!({
        "op": "key",
        "code": "o",
        "modifiers": ["CTRL", "SHIFT"]
    }));
    s.until("sticky expanded header", |s| {
        s.screen()
            .lines()
            .any(|line| line.contains("Ran command") && line.contains("Collapse"))
    });
    let y = s
        .screen()
        .lines()
        .position(|line| line.contains("Ran command") && line.contains("Collapse"))
        .unwrap()
        + 1;
    s.send(&format!("\x1b[<0;8;{y}M\x1b[<0;8;{y}m"));
    s.until("pinned header collapsed its card", |s| {
        s.screen()
            .lines()
            .any(|line| line.contains("Ran command") && line.contains("Expand"))
            && !s.screen().contains("synthetic output line")
    });
    assert_eq!(s.prompts(), ["inspect [long-tool]"]);
    assert!(s.draft().is_empty());
    s.exit();
}

#[test]
#[ignore = "isolated account-profile and slash-argument journey; no model turns"]
fn usage_profiles_and_account_model_completion_work_in_the_real_terminal() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let home = dir.path().join("profile/.codex");
    std::fs::write(home.join("auth.json"), serde_json::json!({"tokens":{"id_token":"e30.eyJlbWFpbCI6ICJtZW1iZXJAZXhhbXBsZS5pbnZhbGlkIiwgImh0dHBzOi8vYXBpLm9wZW5haS5jb20vYXV0aCI6IHsiY2hhdGdwdF9wbGFuX3R5cGUiOiAicGx1cyJ9fQ.fixture"}}).to_string()).unwrap();
    std::fs::write(
        home.join("models_cache.json"),
        r#"{"models":[{"slug":"synthetic-model","display_name":"synthetic-model","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]},{"slug":"fixture-model","display_name":"fixture-model","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]}]}"#,
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.until("header keeps account identity private", |s| {
        let screen = s.screen();
        let header = screen.lines().next().unwrap_or_default();
        header.contains("synthetic-model") && !header.contains("member@example.invalid")
    });
    s.paste("/use");
    s.until("complete command reveals actions", |s| {
        s.screen().contains("/use options") && s.screen().contains("/use add")
    });
    s.send("\x1b[B\t");
    s.until("subcommand completes without running login", |s| {
        s.draft() == "/use add"
    });
    s.send("\x01\x7f");
    s.until("command draft cleared", |s| s.draft().is_empty());
    s.paste("/model fix");
    s.send("\t");
    s.until("model argument completed", |s| {
        s.draft() == "/model fixture-model"
    });
    s.enter();
    s.until("model selection opens effort", |s| {
        s.screen().contains("Choose effort")
    });
    let evidence = artifact_root().join("preview/model-effort-update");
    std::fs::create_dir_all(&evidence).unwrap();
    std::fs::write(evidence.join("model-then-effort.txt"), s.screen()).unwrap();
    assert_eq!(
        concordia::store::get_use_selection(dir.path())
            .unwrap()
            .model
            .as_deref(),
        Some("synthetic-model")
    );
    s.send("\x1b");
    assert_eq!(
        concordia::store::get_use_selection(dir.path())
            .unwrap()
            .model
            .as_deref(),
        Some("synthetic-model")
    );
    s.submit("/model fixture-model");
    s.until("effort can be chosen after model", |s| {
        s.screen().contains("Choose effort")
    });
    s.send("\x1b[B\r");
    s.until("model and high effort commit together", |_| {
        let selected = concordia::store::get_use_selection(dir.path()).unwrap();
        selected.model.as_deref() == Some("fixture-model")
            && selected.effort.as_deref() == Some("high")
    });
    s.until("header reflects effort", |s| {
        s.screen()
            .lines()
            .next()
            .unwrap_or_default()
            .contains("Effort high")
    });
    let header = s.screen().lines().next().unwrap().to_owned();
    let x = header[..header.find("Effort").unwrap()].chars().count();
    s.request(serde_json::json!({"op":"mouse","kind":"move","x":x,"y":0}));
    s.until("effort control uses hand pointer", |s| {
        s.request(serde_json::json!({"op":"snapshot"}))["pointer"] == "pointer"
    });
    s.submit("/effort");
    s.until("effort command opens current model choices", |s| {
        s.screen().contains("Choose effort")
    });
    s.send("\x1b[A\r");
    s.until("keyboard selects low effort", |_| {
        concordia::store::get_use_selection(dir.path())
            .unwrap()
            .effort
            .as_deref()
            == Some("low")
    });
    s.submit("/effort high");
    s.until("direct effort command applies", |_| {
        concordia::store::get_use_selection(dir.path())
            .unwrap()
            .effort
            .as_deref()
            == Some("high")
    });
    s.submit("/effort unsupported");
    s.until("unsupported effort is explained", |s| {
        s.screen().contains("Unsupported effort")
    });
    assert_eq!(
        concordia::store::get_use_selection(dir.path())
            .unwrap()
            .effort
            .as_deref(),
        Some("high")
    );
    assert!(
        s.prompts().is_empty(),
        "selection must not send a provider prompt"
    );
    std::fs::write(evidence.join("applied-effort.txt"), s.screen()).unwrap();
    s.submit("/usage");
    if s.screen().contains("choose who runs it") {
        s.enter();
    }
    s.until("account metadata shown", |s| {
        let screen = s.screen();
        !screen.contains("member@example.invalid") && screen.contains("Plan: Plus")
    });
    s.send("\x1b");
    s.paste("/use cu");
    s.send("\t");
    s.until("account argument completed", |s| s.draft() == "/use cursor");
    s.enter();
    s.until("account switched", |s| {
        s.screen().contains("using Grok Build") && s.draft().is_empty()
    });
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "X3 screen evidence; fake providers only"]
fn x3_usage_model_and_limit_bucket_screen_evidence() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let home = dir.path().join("profile/.codex");
    std::fs::write(
        home.join("models_cache.json"),
        r#"{"models":[{"slug":"fixture-model-high","display_name":"fixture-model High","visibility":"list"},{"slug":"fixture-model-low","display_name":"fixture-model Low","visibility":"list"}]}"#,
    )
    .unwrap();
    let tmp = home.join("tmp");
    std::fs::create_dir_all(&tmp).unwrap();
    std::fs::write(
        tmp.join("rate_limits.json"),
        serde_json::json!({
            "primary": {"used_percent": 23, "window_minutes": 300},
            "secondary": {"used_percent": 61, "window_minutes": 10080},
            "extra": (0..20).map(|i| serde_json::json!({
                "limit_name": format!("bucket-{i}"),
                "primary": {"used_percent": i, "window_minutes": 60}
            })).collect::<Vec<_>>()
        })
        .to_string(),
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    let evidence =
        PathBuf::from(option_env!("CARGO_TARGET_DIR").unwrap_or("target")).join("preview/X3");
    std::fs::create_dir_all(&evidence).unwrap();
    s.paste("/model");
    s.enter();
    s.until("provider model list", |s| {
        s.screen().contains("fixture-model") && s.screen().contains("Effort: low, high")
    });
    assert!(s.screen().lines().any(|line| line.contains("fixture-model")
        && line.contains("Effort: low, high")
        && !line.contains("fixture-model · fixture-model")));
    std::fs::write(evidence.join("check-1.txt"), s.screen()).unwrap();
    s.enter();
    s.until("effort picker opens for the grouped model", |s| {
        s.screen().contains("fixture-model · Choose effort") && s.screen().contains("low")
    });
    s.enter();
    s.until("variant selection uses a reported model id", |s| {
        s.screen().contains("using ")
            && s.screen().contains("fixture-model")
            && s.screen().contains("effort low")
    });
    assert_eq!(
        concordia::store::get_use_selection(dir.path()).and_then(|selection| selection.model),
        Some("fixture-model-low".into())
    );
    s.send("\x1b");
    s.request(serde_json::json!({"op":"resize","columns":160,"rows":45}));
    s.submit("/usage");
    s.until("wide usage cards", |s| {
        let screen = s.screen();
        screen.contains("bucket-0")
            && screen
                .lines()
                .any(|line| line.contains("┌ Codex") && line.contains("┌ Claude"))
    });
    std::fs::write(evidence.join("check-2.txt"), s.screen()).unwrap();
    std::fs::write(evidence.join("check-3.txt"), s.screen()).unwrap();
    std::fs::write(evidence.join("check-4.txt"), s.screen()).unwrap();
    s.request(serde_json::json!({"op":"key","code":"End"}));
    s.until("wide usage cards page to last bucket", |s| {
        s.screen().contains("bucket-19")
    });
    std::fs::write(evidence.join("check-5.txt"), s.screen()).unwrap();
    s.request(serde_json::json!({"op":"key","code":"PageUp"}));
    s.until("page up moves back through usage details", |s| {
        let screen = s.screen();
        screen.contains("bucket-") && !screen.contains("bucket-19")
    });
    std::fs::write(evidence.join("check-5-page-up.txt"), s.screen()).unwrap();
    s.request(serde_json::json!({"op":"resize","columns":80,"rows":45}));
    s.request(serde_json::json!({"op":"key","code":"End"}));
    s.until("narrow usage cards page to last row", |s| {
        s.screen().contains("bucket-19")
    });
    std::fs::write(evidence.join("check-6.txt"), s.screen()).unwrap();
    s.exit();
}

#[test]
#[ignore = "Y2 real-window guided command journey; fake provider only"]
fn every_argument_command_opens_a_guided_panel_and_saves_screen_text() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":180,"rows":34}));

    for (name, command, marker) in [
        ("terminal", "/terminal", "/terminal · This panel"),
        ("native", "/native", "/native · This panel"),
        ("use", "/use", "accounts"),
        ("model", "/model", "model"),
        ("rename", "/rename", "/rename · This panel"),
        ("config", "/config", "Appearance"),
        ("mode", "/mode", "permissions"),
        ("usage", "/usage", "usage"),
        ("help", "/help", "/help · This panel"),
        ("harness", "/harness", "integrations"),
        ("skills", "/skills", "Skills · codex · evidence"),
        ("hooks", "/hooks", "Hooks · codex · evidence"),
        ("mcp", "/mcp", "/mcp · choose who runs it"),
        ("open", "/open", "Open"),
        (
            "resume",
            "/resume",
            "continue an explicit recorded conversation",
        ),
        ("queue", "/queue", "/queue · This panel"),
        ("close", "/close", "/close · This panel"),
    ] {
        s.submit(command);
        s.until(name, |s| s.screen().contains(marker));
        s.save_y2_panel(name);
        s.send("\x1b");
        s.until("guided panel cancelled", |s| {
            s.screen().contains("Message Concordia")
        });
    }
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "native integrations window journey; fake harness only"]
fn grok_build_connects_verifies_and_disconnects_a_harness() {
    grok_build_harness_journey("cursor", false);
}

#[test]
#[ignore = "native integrations window journey; fake harness only"]
fn grok_build_reconnects_verifies_and_disconnects_a_saved_cursor_binding() {
    grok_build_harness_journey("cursor", true);
}

#[test]
#[ignore = "native integrations window journey; fake harness only"]
fn grok_cli_home_opens_and_closes_the_edit_gate_from_integrations() {
    grok_build_harness_journey("grok", false);
}

fn grok_build_harness_journey(provider_key: &str, saved_binding: bool) {
    use concordia::harness::{command, connections};
    use concordia::provider::enforcement::{gate_in, Gate};

    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path();
    setup(root, ProviderKind::GrokBuild);
    let project = root.join("workspace");
    let home = root.join("profile").join(format!(".{provider_key}"));
    let mut store = concordia::store::load_store(root);
    let selection = store.selection.as_mut().unwrap();
    selection.account = provider_key.into();
    selection.home_path = Some(home.to_string_lossy().into_owned());
    save_store(root, &store).unwrap();
    let policy_dir = project.join("docs/quality");
    std::fs::create_dir_all(&policy_dir).unwrap();
    std::fs::write(policy_dir.join("locked-code.json"), r#"{"controls":[]}"#).unwrap();
    std::fs::write(
        project.join("harness.json"),
        serde_json::json!({
            "name": "synthetic-harness",
            "providers": {
                (provider_key): {
                    "connect": [env!("CARGO_BIN_EXE_concordia-fake-harness"), "connect", "{provider}", "{home}", "{project}"],
                    "verify": [env!("CARGO_BIN_EXE_concordia-fake-harness"), "verify", "{provider}", "{home}", "{project}"]
                }
            }
        })
        .to_string(),
    )
    .unwrap();
    if saved_binding {
        let (manifest, sha, path) =
            command::load_local_manifest_for_action("harness.json", &project).unwrap();
        connections::record(
            root,
            &connections::Identity {
                name: &manifest.name,
                version: None,
                manifest_path: &path,
                manifest_sha256: &sha,
                skill: None,
            },
            connections::Entry {
                provider: provider_key.into(),
                home: Some(home.to_string_lossy().into_owned()),
                project: project.to_string_lossy().into_owned(),
                connect_ok: true,
                connect_note: "ok".into(),
                verify: "unverified".into(),
                verify_note: String::new(),
                at: 0,
            },
        )
        .unwrap();
    }

    let mut s = Session::launch_env(root, &project, &[], &[("FAKE_HARNESS_VERIFY", "denied")]);
    s.resize_to((180, 42));
    s.submit("/harness");
    if saved_binding {
        s.until("saved binding in integrations", |s| {
            s.screen().contains("synthetic-harness")
        });
        s.send("c");
    } else {
        s.until("empty integrations catalog", |s| {
            s.screen().contains("No integrations connected yet.")
        });
        s.send("n");
        s.paste("harness.json");
        s.enter();
    }
    s.until_with_timeout("connect review", Duration::from_secs(10), |s| {
        s.screen().contains("Review integration action")
    });
    s.enter();
    s.until_with_timeout("connect result", Duration::from_secs(10), |s| {
        s.screen()
            .contains("Connected grok-build and recorded its receipt")
    });
    assert_eq!(
        connections::load(root).unwrap()[0].entries[0].provider,
        provider_key
    );
    assert!(std::fs::read_to_string(home.join("harness-connected"))
        .unwrap()
        .starts_with(&format!("{provider_key}|")));

    s.send("r");
    s.until("connected binding in integrations", |s| {
        s.screen().contains("synthetic-harness")
    });
    s.send("v");
    s.until("verification review", |s| {
        s.screen().contains("verification probe")
    });
    s.enter();
    s.until("verification result", |s| {
        s.screen().contains("verify grok-build: Verified")
    });
    assert_eq!(
        gate_in(root, &project, ProviderKind::GrokBuild, Some(&home)),
        Gate::Open
    );

    let evidence = artifact_root().join("preview/grok-build-harness");
    std::fs::create_dir_all(&evidence).unwrap();
    let case = if saved_binding {
        "saved-cursor".into()
    } else {
        format!("new-{provider_key}")
    };
    std::fs::write(evidence.join(format!("{case}-verified.txt")), s.screen()).unwrap();
    s.send("d");
    s.until("disconnect review", |s| {
        s.screen().contains("withdraw Concordia receipts")
    });
    s.enter();
    s.until("disconnect result", |s| {
        s.screen()
            .contains("disconnected synthetic-harness; withdrew 1 receipt(s)")
    });
    assert!(connections::load(root).unwrap().is_empty());
    assert!(matches!(
        gate_in(root, &project, ProviderKind::GrokBuild, Some(&home)),
        Gate::ReadOnly(_)
    ));
    std::fs::write(
        evidence.join(format!("{case}-disconnected.txt")),
        s.screen(),
    )
    .unwrap();
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "Y5 MCP screen journey; fake providers only"]
fn mcp_panel_and_doctor_show_provider_delivery_status_without_secret_values() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("profile/.claude/mcp.json"),
        r#"{"mcpServers":{"imported":{"command":"synthetic-mcp","args":["--stdio"]}}}"#,
    )
    .unwrap();
    std::fs::write(
        dir.path().join("profile/.claude.json"),
        r#"{"mcpServers":{"claude-native":{"command":"synthetic-mcp","args":["--stdio"]}}}"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("profile/.codex/config.toml"), "[mcp_servers.codex-remote]\nurl=\"https://example.invalid/mcp\"\nbearer_token_env_var=\"Y5_MISSING\"\n").unwrap();
    std::fs::create_dir_all(dir.path().join("profile/.opencode")).unwrap();
    std::fs::write(
        dir.path().join("profile/.opencode/opencode.json"),
        r#"{"mcp":{"open-native":{"type":"local","command":["synthetic-mcp","--stdio"]}}}"#,
    )
    .unwrap();
    std::fs::write(dir.path().join("mcp.toml"), "[servers.synthetic]\nenabled=true\n[servers.synthetic.transport]\ntype=\"stdio\"\ncommand=\"synthetic-mcp\"\n[servers.needs-login]\nenabled=true\n[servers.needs-login.transport]\ntype=\"remote\"\nurl=\"https://example.invalid/mcp\"\n[servers.needs-login.transport.headers]\nAuthorization={env=\"Y5_MISSING\"}\n").unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("/mcp import");
    s.until("shared MCP command chooser", |s| {
        s.screen().contains("/mcp · choose who runs it") && s.screen().contains("Concordia")
    });
    s.enter();
    s.until("guided MCP import panel", |s| {
        s.screen().contains("/mcp import") && s.screen().contains("Add imported from claude")
    });
    let target = std::env::var_os("CARGO_TARGET_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from("target"));
    let out = target.join("preview/y5-mcp");
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("check-2.txt"), s.screen()).unwrap();
    s.send("\x1b");
    s.until("import panel closed", |s| {
        s.screen().contains("Message Concordia")
    });
    s.submit("/mcp");
    s.until("shared MCP status chooser", |s| {
        s.screen().contains("/mcp · choose who runs it") && s.screen().contains("Concordia")
    });
    s.enter();
    s.until("per-provider MCP status", |s| {
        let screen = s.screen();
        screen.contains("Claude Code")
            && screen.contains("Codex")
            && screen.contains("Grok Build")
            && screen.contains("delivered")
            && screen.contains("needs sign-in")
            && screen.contains("next: sign in")
    });
    let screen = s.screen();
    assert_eq!(screen.matches("· Grok Build:").count(), 2);
    assert!(!screen.contains("· Cursor:"));
    std::fs::write(out.join("check-1.txt"), s.screen()).unwrap();
    std::fs::write(out.join("check-3.txt"), s.screen()).unwrap();
    s.send("\x1b");
    s.resize_to((220, 45));
    s.submit("/doctor");
    s.until("doctor command opened", |s| s.overlays().contains("doctor"));
    if s.overlays().contains("choose who runs it") {
        s.enter();
    }
    s.until("doctor shows the sign-in issue and action", |s| {
        let screen = s.screen();
        screen.contains("needs-login · Grok Build: needs sign-in")
            && screen.contains("Sign in to the integration.")
    });
    let warning = s.screen();
    s.request(serde_json::json!({"op":"key","code":"PageDown"}));
    s.request(serde_json::json!({"op":"key","code":"PageDown"}));
    s.until("doctor shows the delivered integration", |s| {
        s.screen().contains("synthetic · Grok Build: delivered")
    });
    let evidence = format!("{warning}\n\n{}", s.screen());
    std::fs::write(out.join("check-5.txt"), &evidence).unwrap();
    assert!(!evidence.contains("· Cursor:"));
    assert!(!evidence.contains("SECRET_CANARY"));
    assert!(!evidence.contains("Y5_MISSING"));
    std::fs::write(out.join("check-4.txt"), "Synthetic stdio and HTTP proxy coverage is exercised by the MCP unit journey; live OAuth and provider delivery remain pending.").unwrap();
    s.exit();
}

#[test]
#[ignore = "isolated modal close/cancel input journey; fake providers only"]
fn usage_screen_shows_paused_input_and_mouse_x_returns_to_chat_without_sending() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("/usage");
    s.until("paused message box and exit cue", |s| {
        let screen = s.screen();
        screen.contains("Chat input is paused.")
            && screen.contains("Esc")
            && screen.lines().any(|line| line.contains('X'))
    });
    s.paste("fixture filter");
    s.until("paste does not escape paused usage", |s| {
        s.screen().contains("Chat input is paused.")
            && s.draft().is_empty()
            && s.prompts().is_empty()
    });
    assert!(s.draft().is_empty());
    assert!(s.prompts().is_empty());
    let screen = s.screen();
    let (y, line) = screen
        .lines()
        .enumerate()
        .filter(|(_, line)| {
            line.contains('X')
                && line
                    .rfind('X')
                    .is_some_and(|at| at + 1 >= line.trim_end().chars().count().saturating_sub(3))
        })
        .last()
        .expect("usage close X is visible on a card edge");
    let x = line
        .char_indices()
        .filter(|(_, c)| *c == 'X')
        .map(|(index, _)| line[..index].chars().count())
        .next_back()
        .expect("close X column");
    s.send(&format!(
        "\x1b[<0;{};{}M\x1b[<0;{};{}m",
        x + 1,
        y + 1,
        x + 1,
        y + 1
    ));
    s.until("X returned to editable chat", |s| {
        !s.screen().contains("Chat input is paused.") && s.screen().contains("Message Concordia")
    });
    assert!(s.prompts().is_empty());
    s.exit();
}

#[test]
#[ignore = "isolated current-chat file completion and preview journey; fake provider only"]
fn current_chat_file_suggestions_preview_and_toggle_without_sending_the_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("workspace/current-note.md"),
        "# RELATED_PREVIEW\n**FORMATTED_TEXT**\n\n| Area | Proof |\n| --- | --- |\n| Memory | TABLE_PREVIEW |\n| Queue | TABLE_SECOND_ROW |\n",
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("Inspect current-note.md");
    s.until("fake reply mentions current file", |s| {
        s.screen().contains("FAKE REPLY: Inspect current-note.md")
    });
    s.paste("review @current-");
    s.until("current-chat file suggestion", |s| {
        s.screen().contains("Ctrl+P preview") && s.draft() == "review @current-"
    });
    s.send("\x10");
    s.until("formatted file preview", |s| {
        s.screen().contains("RELATED_PREVIEW")
            && s.screen().contains("FORMATTED_TEXT")
            && !s.screen().contains("**FORMATTED_TEXT**")
            && s.screen().contains("TABLE_PREVIEW")
            && s.screen().contains("TABLE_SECOND_ROW")
            && s.screen().contains("├")
            && !s.screen().contains("| --- |")
    });
    assert_eq!(s.draft(), "review @current-");
    s.send("\x1bv");
    s.until("raw view", |s| s.screen().contains("**FORMATTED_TEXT**"));
    s.send("\x1b");
    s.send("\t");
    s.until("file reference inserted without sending", |s| {
        s.draft() == "review @current-note.md "
    });
    assert_eq!(s.prompts(), ["Inspect current-note.md"]);
    s.send("\x01\x08");
    s.until("draft cleared", |s| s.draft().is_empty());
    s.submit("/open");
    s.until("related file chooser", |s| {
        s.screen().contains("Open ·")
            && s.screen().contains("workspace")
            && s.screen().contains("current-note.md")
    });
    s.enter();
    s.until("existing file pane reused", |s| {
        s.screen().contains("RELATED_PREVIEW") && s.draft().is_empty()
    });
    assert_eq!(s.prompts(), ["Inspect current-note.md"]);
    s.send("\x1b");
    s.exit();
}

fn seed_native_quota_source(root: &Path) -> Vec<u8> {
    concordia::store::upsert_stored_account(
        root,
        concordia::store::StoredAccount {
            id: "codex".into(),
            provider: ProviderKind::Codex,
            home_path: Some(root.join("profile/.codex").to_string_lossy().into_owned()),
            label: "Codex".into(),
            created_at: "0".into(),
        },
    )
    .unwrap();
    let folder = root.join("profile/.codex/sessions");
    std::fs::create_dir_all(&folder).unwrap();
    let body = format!(
        "{}\n{}\n",
        serde_json::json!({"type":"session_meta","payload":{"id":"quota-source-session","cwd":root.join("workspace").to_string_lossy()}}),
        serde_json::json!({"type":"response_item","payload":{"role":"user","content":[{"type":"input_text","text":"Finish important task [quota]"}]}})
    );
    std::fs::write(folder.join("quota-source-session.jsonl"), &body).unwrap();
    body.into_bytes()
}

#[test]
#[ignore = "isolated native-pointer handoff journey; fake providers only"]
fn quota_handoff_supplies_native_source_pointers_with_concordia_recording_off() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(dir.path().join("config.toml"), "[threads]\nlogging='off'\n[ui]\ntips=false\n[continuation]\nmode='automatic'\naccounts=['claude']\n").unwrap();
    let original = seed_native_quota_source(dir.path());
    let mut s = Session::launch(dir.path());
    s.submit("Finish important task [quota]");
    s.until("native pointer handoff reaches fake Claude", |s| {
        s.journal()
            .iter()
            .any(|event| event["kind"] == "start" && event["provider"] == "claude")
    });
    let journal = s.journal();
    let sent = journal
        .iter()
        .find(|event| event["kind"] == "start" && event["provider"] == "claude")
        .unwrap()["prompt"]
        .as_str()
        .unwrap();
    assert!(
        sent.contains("src=") && sent.contains("read_native="),
        "{sent}"
    );
    assert!(
        sent.contains("chat excerpt")
            && sent.contains("Original request:\nFinish important task [quota]")
    );
    let native = dir
        .path()
        .join("profile/.codex/sessions/quota-source-session.jsonl");
    assert_eq!(std::fs::read(native).unwrap(), original);
    assert!(
        !dir.path().join("threads").exists(),
        "native pointer handoff does not require copied Concordia transcripts"
    );
    let index_file = std::fs::read_dir(dir.path().join(".ao/native-memory"))
        .unwrap()
        .flatten()
        .find(|e| e.path().extension().is_some_and(|e| e == "json"))
        .unwrap();
    let id = index_file
        .path()
        .file_stem()
        .unwrap()
        .to_string_lossy()
        .into_owned();
    let excerpt = concordia::native_memory::read(dir.path(), &id, 1, 0, 4096).unwrap();
    assert!(excerpt.raw.contains("Finish important task [quota]"));
    s.until("continuation finishes", |s| {
        s.journal()
            .iter()
            .any(|event| event["kind"] == "done" && event["provider"] == "claude")
    });
    s.exit();
}

#[test]
#[ignore = "isolated unfinished-request restart journey; no automatic replay"]
fn usage_limited_request_survives_restart_separately_from_the_newer_draft() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("config.toml"),
        "[threads]\nlogging='off'\n[ui]\ntips=false\n[continuation]\nmode='manual'\n",
    )
    .unwrap();
    seed_native_quota_source(dir.path());
    let mut s = Session::launch(dir.path());
    s.submit("Finish important task [quota]");
    s.until("quota request paused", |s| {
        s.screen().contains("usage limit reached")
    });
    s.send("\x1b");
    s.send("\x01\x08");
    s.until("restored retry draft cleared", |s| s.draft().is_empty());
    s.paste("newer draft after failure");
    s.until("new draft saved", |s| {
        s.draft() == "newer draft after failure"
    });
    drop(s);
    let mut s = Session::launch(dir.path());
    s.until("original request restored without sending", |s| {
        s.screen().contains("was recovered and paused") && s.draft() == "newer draft after failure"
    });
    assert_eq!(s.prompts().len(), 1);
    let records: Vec<_> = std::fs::read_dir(dir.path().join("pane-recovery"))
        .unwrap()
        .flatten()
        .flat_map(|workspace| std::fs::read_dir(workspace.path()).unwrap().flatten())
        .filter_map(|record| std::fs::read_to_string(record.path().join("turn.json")).ok())
        .collect();
    assert!(records
        .iter()
        .any(|record| record.contains("Finish important task [quota]")
            && record.contains("quota-source-session")));
    s.exit();
}

#[test]
#[ignore = "isolated explicit-capacity rollover journey; fake provider only"]
fn reported_context_capacity_starts_one_new_native_session_with_original_source_pointers() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(dir.path().join("config.toml"), "[threads]\nlogging='off'\n[ui]\ntips=false\n[continuation]\nmode='automatic'\naccounts=['claude']\n").unwrap();
    seed_native_quota_source(dir.path());
    let folder = dir.path().join("profile/.codex/sessions");
    let body = format!(
        "{}\n{}\n",
        serde_json::json!({"type":"session_meta","payload":{"id":"capacity-source-session"}}),
        serde_json::json!({"type":"response_item","payload":{"role":"user","content":[{"type":"input_text","text":"Finish task [context]"}]}})
    );
    std::fs::write(folder.join("capacity-source-session.jsonl"), body).unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("Finish task [context]");
    s.until("capacity recovery completed", |s| {
        s.journal().iter().any(|event| event["kind"] == "done")
    });
    let journal = s.journal();
    let starts: Vec<_> = journal
        .iter()
        .filter(|event| event["kind"] == "start")
        .collect();
    assert_eq!(starts.len(), 2);
    assert!(starts.iter().all(|event| event["provider"] == "codex"));
    assert!(
        starts[1]["prompt"].as_str().unwrap().contains("src=")
            && starts[1]["prompt"]
                .as_str()
                .unwrap()
                .contains("read_native=")
    );
    assert!(starts[1]["prompt"]
        .as_str()
        .unwrap()
        .contains("capacity-source-session"));
    assert!(starts[1]["args"]
        .as_array()
        .unwrap()
        .iter()
        .all(|arg| arg.as_str() != Some("resume")));
    s.exit();
}

#[test]
#[ignore = "isolated exact Harness pin delivery; fake provider only"]
fn connected_harness_pins_are_sent_once_per_new_native_session_and_not_on_resume() {
    use sha2::{Digest, Sha256};
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let home = dir.path().join("profile/.codex");
    let project = dir.path().join("workspace");
    let path = dir.path().join("harness.json");
    let manifest = serde_json::json!({"name":"fixture-pins","providers":{"codex":{"connect":["fake-provider"]}},"pinned_decisions":["Preserve these exact  spaces.","Keep original logs."]}).to_string();
    std::fs::write(&path, &manifest).unwrap();
    let digest = format!("{:x}", Sha256::digest(manifest.as_bytes()));
    concordia::harness::connections::record_with_pins(
        dir.path(),
        &concordia::harness::connections::Identity {
            name: "fixture-pins",
            version: None,
            manifest_path: path.to_str().unwrap(),
            manifest_sha256: &digest,
            skill: None,
        },
        concordia::harness::connections::Entry {
            provider: "codex".into(),
            home: Some(home.to_string_lossy().into_owned()),
            project: project.to_string_lossy().into_owned(),
            connect_ok: true,
            connect_note: "synthetic explicit connection".into(),
            verify: "not-run".into(),
            verify_note: String::new(),
            at: 0,
        },
        true,
    )
    .unwrap();
    let mut s = Session::launch(dir.path());
    s.submit("Inspect first request");
    s.until("first pinned session complete", |s| {
        s.journal()
            .iter()
            .filter(|event| event["kind"] == "done")
            .count()
            == 1
    });
    let first = s
        .journal()
        .into_iter()
        .find(|event| event["kind"] == "start")
        .unwrap()["prompt"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(first.matches("Preserve these exact  spaces.").count(), 1);
    assert!(first.contains("Preserve these exact  spaces.\nKeep original logs."));
    s.submit("Inspect second request");
    s.until("native resume complete", |s| {
        s.journal()
            .iter()
            .filter(|event| event["kind"] == "done")
            .count()
            == 2
    });
    let starts: Vec<_> = s
        .journal()
        .into_iter()
        .filter(|event| event["kind"] == "start")
        .collect();
    assert!(!starts[1]["prompt"]
        .as_str()
        .unwrap()
        .contains("[pinned decisions from connected harness]"));
    s.exit();
}

#[test]
#[ignore = "isolated paste formatting and exact native payload journey; fake provider only"]
fn pasted_spacing_blank_lines_and_line_endings_reach_the_provider_unchanged() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    for (index, newline) in ["\n", "\r\n", "\r"].into_iter().enumerate() {
        let raw = format!("    first{index}  {newline}{newline}      second{index}{newline}");
        let expected = format!("    first{index}  \n\n      second{index}\n");
        s.paste(&raw);
        s.until("multiline draft retains distinct lines", |s| {
            let draft = s.draft();
            draft.contains(&format!("first{index}")) && draft.contains(&format!("second{index}"))
        });
        s.enter();
        s.until("formatted payload received", |s| {
            s.journal().iter().filter(|e| e["kind"] == "start").count() == index + 1
        });
        let journal = s.journal();
        let start = journal.iter().rfind(|e| e["kind"] == "start").unwrap();
        assert!(
            start["prompt"].as_str().unwrap().ends_with(&expected),
            "native payload lost whitespace: {:?}",
            start["prompt"]
        );
        s.until("paste turn completed", |s| {
            s.journal().iter().filter(|e| e["kind"] == "done").count() == index + 1
        });
    }
    s.exit();
}

struct Timing {
    ms: f64,
    blank_paints: usize,
    draws: Vec<f64>,
}

impl Session {
    fn measured(&self, label: &str, mut request: Value) -> Timing {
        self.request(serde_json::json!({"op":"timing"}));
        request["measure"] = Value::String(label.into());
        self.request(request);
        let started = Instant::now();
        let mut draws = Vec::new();
        loop {
            let timing = self.request(serde_json::json!({"op":"timing"}));
            draws.extend(
                timing["draws"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(Value::as_f64),
            );
            let start_seq = timing["start_seq"].as_u64().unwrap();
            let paints = timing["paints"].as_array().unwrap();
            let blank_paints = paints
                .iter()
                .filter(|paint| paint["filled"].as_u64() == Some(0))
                .count();
            if let Some(paint) = paints.iter().find(|paint| {
                paint["seq"].as_u64().unwrap() > start_seq && paint["filled"].as_u64() != Some(0)
            }) {
                return Timing {
                    ms: paint["ms"].as_f64().unwrap(),
                    blank_paints,
                    draws,
                };
            }
            assert!(
                started.elapsed() < Duration::from_secs(60),
                "no frame painted after {label}: {timing}"
            );
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    fn measured_activation(&self) -> Timing {
        self.request(serde_json::json!({"op":"deactivate"}));
        std::thread::sleep(Duration::from_millis(150));
        self.request(serde_json::json!({"op":"timing"}));
        self.request(serde_json::json!({"op":"activate","measure":"activate"}));
        let started = Instant::now();
        let mut first = None;
        loop {
            let timing = self.request(serde_json::json!({"op":"timing"}));
            let paints = timing["paints"].as_array().unwrap().clone();
            if first.is_none() {
                first = paints.first().map(|paint| paint["ms"].as_f64().unwrap());
            }
            if started.elapsed() >= Duration::from_millis(600) {
                let Some(ms) = first else {
                    continue;
                };
                return Timing {
                    ms,
                    blank_paints: paints
                        .iter()
                        .filter(|paint| paint["filled"].as_u64() == Some(0))
                        .count(),
                    draws: Vec::new(),
                };
            }
            assert!(
                started.elapsed() < Duration::from_secs(60),
                "no paint after activation"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}

fn timing_summary(samples: &[Timing]) -> Value {
    let mut ms: Vec<f64> = samples.iter().map(|t| t.ms).collect();
    ms.sort_by(f64::total_cmp);
    let mut draws: Vec<f64> = samples.iter().flat_map(|t| t.draws.clone()).collect();
    draws.sort_by(f64::total_cmp);
    serde_json::json!({
        "samples": ms.len(),
        "median_ms": ms[ms.len() / 2],
        "worst_ms": ms[ms.len() - 1],
        "draw_median_ms": draws.get(draws.len() / 2),
        "draw_worst_ms": draws.last(),
        "blank_paints": samples.iter().map(|t| t.blank_paints).sum::<usize>(),
    })
}

#[test]
#[ignore = "native-window render timing journey with a fake provider"]
fn render_timing_with_a_long_transcript_in_two_tabs() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":120,"rows":40}));
    s.submit("[bulk 500]");
    s.until_with_timeout("first long transcript", Duration::from_secs(90), |s| {
        s.screen().contains("BULK_DONE_500")
    });
    s.send("\x14");
    std::thread::sleep(Duration::from_millis(300));
    s.submit("[bulk 500]");
    s.until_with_timeout("second long transcript", Duration::from_secs(90), |s| {
        s.screen().contains("BULK_DONE_500")
    });
    std::thread::sleep(Duration::from_millis(500));

    let mut report = serde_json::Map::new();
    let typing: Vec<_> = "the quick brown fox jumps over"
        .chars()
        .map(|c| {
            let t = s.measured("type", serde_json::json!({"op":"key","code":c.to_string()}));
            std::thread::sleep(Duration::from_millis(30));
            t
        })
        .collect();
    report.insert("typing".into(), timing_summary(&typing));
    let mut scroll = Vec::new();
    for kind in ["scroll_up", "scroll_down"] {
        for _ in 0..15 {
            scroll.push(s.measured(
                "scroll",
                serde_json::json!({"op":"mouse","kind":kind,"x":60,"y":15}),
            ));
            std::thread::sleep(Duration::from_millis(30));
        }
    }
    report.insert("scroll".into(), timing_summary(&scroll));
    let tabs: Vec<_> = (0..12)
        .map(|_| {
            let t = s.measured(
                "tab",
                serde_json::json!({"op":"key","code":"Tab","modifiers":["CTRL"]}),
            );
            std::thread::sleep(Duration::from_millis(60));
            t
        })
        .collect();
    report.insert("tab_switch".into(), timing_summary(&tabs));
    let evidence = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/preview/X5");
    std::fs::create_dir_all(&evidence).unwrap();
    std::fs::write(evidence.join("check-6.txt"), s.screen()).unwrap();
    let resize: Vec<_> = (0..30)
        .map(|i| {
            let (columns, rows) = if i % 2 == 0 { (100, 34) } else { (120, 40) };
            let t = s.measured(
                "resize",
                serde_json::json!({"op":"resize","columns":columns,"rows":rows}),
            );
            std::thread::sleep(Duration::from_millis(120));
            t
        })
        .collect();
    report.insert("resize".into(), timing_summary(&resize));
    std::fs::write(evidence.join("check-5.txt"), s.screen()).unwrap();
    let activation: Vec<_> = (0..5).map(|_| s.measured_activation()).collect();
    report.insert("activation".into(), timing_summary(&activation));
    std::fs::write(evidence.join("check-7.txt"), s.screen()).unwrap();

    let report = Value::Object(report);
    let artifact = std::env::temp_dir().join("concordia-render-timing.json");
    std::fs::write(&artifact, serde_json::to_string_pretty(&report).unwrap()).unwrap();
    eprintln!("render timing ({}):\n{:#}", artifact.display(), report);
    s.exit();
}

#[test]
#[ignore = "X4 screen evidence; fake provider only"]
fn x4_tabs_icons_expansion_timers_and_shortcuts_are_visible_in_the_window() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let evidence = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/preview/X4");
    std::fs::create_dir_all(&evidence).unwrap();
    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":140,"rows":45}));

    s.submit("inspect fixture");
    s.until("synthetic reply and tool card", |s| {
        s.screen().contains("FAKE REPLY:") && s.screen().contains("Expand")
    });
    s.request(serde_json::json!({"op":"key","code":"o","modifiers":["CTRL"]}));
    s.until("last tool item expanded", |s| {
        s.screen().contains("command-tail")
    });
    std::fs::write(evidence.join("check-1.txt"), s.screen()).unwrap();
    s.request(serde_json::json!({"op":"key","code":"o","modifiers":["CTRL","SHIFT"]}));
    s.until("all activity items expanded", |s| {
        s.screen().contains("tool-output-end")
    });
    std::fs::write(evidence.join("check-5.txt"), s.screen()).unwrap();

    for _ in 0..2 {
        s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
        std::thread::sleep(Duration::from_millis(120));
    }
    let tabs = s.screen();
    assert!(
        tabs.lines().next().unwrap_or_default().contains("1"),
        "{tabs}"
    );
    s.request(serde_json::json!({"op":"key","code":"Tab","modifiers":["CTRL"]}));
    s.request(serde_json::json!({"op":"key","code":"Tab","modifiers":["CTRL","SHIFT"]}));
    s.request(serde_json::json!({"op":"key","code":"2","modifiers":["CTRL"]}));
    s.request(serde_json::json!({"op":"key","code":"PageDown","modifiers":["CTRL","SHIFT"]}));
    std::fs::write(evidence.join("check-2.txt"), s.screen()).unwrap();

    let top = s.screen().lines().next().unwrap_or_default().to_string();
    let second_x = top.find("2 ").unwrap_or(20) as u16 + 2;
    s.request(serde_json::json!({"op":"mouse","kind":"down","x":2,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"drag","x":100,"y":0}));
    s.until("tab drop marker", |s| {
        s.screen().lines().next().unwrap_or_default().contains('|')
    });
    let feedback = s.screen();
    assert!(
        feedback.lines().next().unwrap_or_default().contains('|'),
        "{feedback}"
    );
    std::fs::write(evidence.join("check-3.txt"), &feedback).unwrap();
    std::fs::write(evidence.join("check-3-final.txt"), feedback).unwrap();
    s.request(serde_json::json!({"op":"mouse","kind":"up","x":100,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"down","x":20,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"drag","x":1,"y":0}));
    s.until("first tab drop marker", |s| {
        s.screen()
            .lines()
            .next()
            .unwrap_or_default()
            .starts_with('|')
    });
    std::fs::write(evidence.join("check-3-before-first.txt"), s.screen()).unwrap();
    s.request(serde_json::json!({"op":"mouse","kind":"up","x":1,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"down","x":second_x,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"up","x":second_x,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"down","x":second_x,"y":0}));
    s.request(serde_json::json!({"op":"mouse","kind":"up","x":second_x,"y":0}));
    s.paste("Renamed tab");
    s.enter();
    s.until("renamed tab saved", |s| {
        let screen = s.screen();
        screen.contains("Chat title saved") && screen.contains("Renamed tab")
    });
    std::fs::write(evidence.join("check-3-renamed.txt"), s.screen()).unwrap();

    s.submit("[wait]");
    s.until("running tool card", |s| s.screen().contains("Run command"));
    assert!(
        !s.screen()
            .lines()
            .any(|line| line.contains("Run command") && line.contains("· 0:")),
        "a command without a timeout must not show a timer: {}",
        s.screen()
    );
    std::fs::write(evidence.join("check-6.txt"), s.screen()).unwrap();
    std::fs::write(dir.path().join("gate"), "release").unwrap();
    s.until("waiting tool released", |s| {
        s.screen().contains("FAKE REPLY: [wait]")
    });

    s.request(serde_json::json!({"op":"key","code":"Tab","modifiers":["CTRL"]}));
    s.request(serde_json::json!({"op":"key","code":"Tab","modifiers":["CTRL","SHIFT"]}));
    assert!(
        s.screen().contains("Renamed tab"),
        "renamed tab did not persist after switching: {}",
        s.screen()
    );

    s.request(serde_json::json!({"op":"resize","columns":80,"rows":30}));
    s.request(serde_json::json!({"op":"key","code":"F1","modifiers":[]}));
    s.until("shortcut and icon sheet", |s| {
        let screen = s.screen();
        screen.contains("Ctrl+O")
            && screen.contains("Ctrl+Shift+PgUp")
            && screen.contains("↑↓ or PgUp/PgDn scroll")
    });
    let legend_top = s.screen();
    for _ in 0..6 {
        s.request(serde_json::json!({"op":"key","code":"PageDown","modifiers":[]}));
    }
    s.until("scrolled icon legend", |s| {
        let screen = s.screen();
        screen.contains("failed while you were in another tab") && screen.contains("image")
    });
    let legend_bottom = s.screen();
    std::fs::write(evidence.join("check-4.txt"), &legend_top).unwrap();
    std::fs::write(
        evidence.join("check-7.txt"),
        format!("TOP\n{legend_top}\nBOTTOM\n{legend_bottom}"),
    )
    .unwrap();
    s.request(serde_json::json!({"op":"key","code":"F1","modifiers":[]}));
    s.request(serde_json::json!({"op":"key","code":"w","modifiers":["CTRL"]}));
    s.exit();
}

impl Session {
    fn pixels(&self, label: &str, color: &str) -> Value {
        std::thread::sleep(Duration::from_millis(400));
        let check = self.request(serde_json::json!({"op":"pixels","color":color}));
        eprintln!("pixels after {label}: {check}");
        assert_eq!(check["ok"], true, "{label}: window capture failed: {check}");
        check
    }

    fn click_text(&mut self, needle: &str, offset: usize) {
        let screen = self.screen();
        let (y, row) = screen
            .lines()
            .enumerate()
            .find(|(_, row)| row.contains(needle))
            .unwrap_or_else(|| panic!("{needle} not on screen:\n{screen}"));
        let x = row[..row.find(needle).unwrap()].chars().count() + offset;
        self.send(&format!(
            "\x1b[<0;{};{}M\x1b[<0;{};{}m",
            x + 1,
            y + 1,
            x + 1,
            y + 1
        ));
    }
}

fn assert_clean(check: &Value, label: &str) {
    assert_eq!(
        check["differ"], 0,
        "{label}: window differs from a fresh paint: {check}"
    );
    assert_no_stale_images(check, label);
}

fn assert_no_stale_images(check: &Value, label: &str) {
    for image in check["images"].as_array().unwrap() {
        assert_eq!(
            image["stale"], 0,
            "{label}: stale pixels in an image area: {check}"
        );
        assert_eq!(
            image["actual_outside"], 0,
            "{label}: actual pixels outside the thumbnail: {check}"
        );
    }
}

#[test]
fn restore_refills_the_native_client_and_ends_tab_rename() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    let hwnd = process_windows(s.child.id()).into_iter().next().unwrap();
    for (columns, rows) in [(80, 24), (160, 45)] {
        s.request(serde_json::json!({"op":"resize", "columns":columns, "rows":rows}));
        s.until("full grid ready to minimize", |s| {
            let frame = s.request(serde_json::json!({"op":"snapshot"}));
            frame["columns"] == columns
                && frame["rows"] == rows
                && frame["grid"][rows as usize - 1]
                    .as_str()
                    .is_some_and(|row| row.contains("Enter send"))
        });
    }
    s.request(serde_json::json!({"op":"key","code":"F2"}));
    s.until("rename active", |s| s.screen().contains("Enter save title"));
    assert_ne!(unsafe { ShowWindowAsync(hwnd, SW_MINIMIZE) }, 0);
    s.until("window minimized", |_| unsafe { IsIconic(hwnd) != 0 });
    assert_ne!(unsafe { ShowWindowAsync(hwnd, SW_RESTORE) }, 0);
    s.until("window restored", |_| unsafe { IsIconic(hwnd) == 0 });
    s.until("rename ended on restore", |s| {
        let grid = s.request(serde_json::json!({"op":"snapshot"}));
        grid["columns"] == 160
            && grid["rows"] == 45
            && grid["grid"][44]
                .as_str()
                .is_some_and(|row| row.contains("Enter send") && !row.contains("save title"))
    });
    let restored = s.pixels("restore", "");
    assert_clean(&restored, "restore");
    s.exit();
}

#[test]
#[ignore = "native-window image pixel journey with a fake provider"]
fn image_moves_resizes_and_closes_leave_no_stale_pixels() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let image = dir.path().join("workspace").join("wide.png");
    image::RgbaImage::from_pixel(320, 120, image::Rgba([255, 0, 255, 255]))
        .save(&image)
        .unwrap();
    let magenta = "ff00ff";
    let mut s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"resize","columns":120,"rows":40}));
    s.paste(&format!("\"{}\"", image.display()));
    s.until("attached image banner", |s| {
        s.screen().contains("Image 1: wide.png") && s.screen().contains('\u{2580}')
    });
    let banner = s.pixels("banner", magenta);
    assert_clean(&banner, "banner");
    assert!(
        banner["color_count"].as_u64().unwrap() > 0,
        "image not painted: {banner}"
    );

    let second = dir.path().join("workspace").join("second.png");
    let third = dir.path().join("workspace").join("third.png");
    image::RgbaImage::from_pixel(180, 180, image::Rgba([20, 220, 80, 255]))
        .save(&second)
        .unwrap();
    image::RgbaImage::from_pixel(240, 80, image::Rgba([40, 100, 240, 255]))
        .save(&third)
        .unwrap();
    s.paste(&format!("\"{}\" \"{}\"", second.display(), third.display()));
    s.until("three attached image banners", |s| {
        s.screen().contains("Image 2: second.png") && s.screen().contains("Image 3: third.png")
    });
    assert_clean(
        &s.pixels("three image banners", magenta),
        "three image banners",
    );

    s.request(serde_json::json!({"op":"resize","columns":96,"rows":32}));
    assert_clean(&s.pixels("banner resize", magenta), "banner resize");

    s.paste("first line\nsecond line\nthird line\nfourth line");
    assert_clean(&s.pixels("banner move", magenta), "banner move");

    s.click_text("Image 1: wide.png", 0);
    s.until("image modal", |s| s.screen().contains("File preview"));
    assert_clean(&s.pixels("modal", magenta), "modal");
    s.request(serde_json::json!({"op":"resize","columns":120,"rows":40}));
    assert_clean(&s.pixels("modal resize", magenta), "modal resize");
    s.send("\x1b");
    s.until("modal closed", |s| !s.screen().contains("File preview"));
    assert_clean(&s.pixels("modal close", magenta), "modal close");

    let screen = s.screen();
    let row = screen
        .lines()
        .find(|row| row.contains("Image 1: wide.png"))
        .unwrap()
        .to_owned();
    let label = row.find("Image 1: wide.png").unwrap();
    let close = label + row[label..].find(" X ").unwrap();
    let prefix = row[..close].chars().count() - row[..label].chars().count();
    s.click_text("Image 1: wide.png", prefix + 1);
    s.until("image removed", |s| {
        !s.screen().contains("Image 1: wide.png")
    });
    let removed = s.pixels("image removed", magenta);
    assert_clean(&removed, "image removed");
    assert_eq!(
        removed["color_count"], 0,
        "image pixels left after removal: {removed}"
    );
    s.exit();
}

#[test]
#[ignore = "native-window activation journey with a fake provider"]
fn activation_repaints_the_last_frame_without_a_blank_one() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("activation probe");
    s.until("reply", |s| {
        s.screen().contains("FAKE REPLY: activation probe")
    });
    for _ in 0..3 {
        let timing = s.measured_activation();
        assert_eq!(
            timing.blank_paints, 0,
            "a blank frame was painted on activation"
        );
        assert!(
            timing.ms < 16.0,
            "activation took {} ms to repaint",
            timing.ms
        );
        assert!(s.screen().contains("FAKE REPLY: activation probe"));
    }
    s.exit();
}

#[test]
#[ignore = "native-window update settings journey with a fake provider"]
fn update_mode_is_visible_in_config_and_does_not_open_a_modal_notice() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = Session::launch(dir.path());
    s.submit("/config");
    for _ in 0..4 {
        s.request(serde_json::json!({"op":"key","code":"Right"}));
    }
    s.until("update mode setting", |s| {
        let screen = s.screen();
        screen.contains("Updates")
            && screen.contains("New versions")
            && (screen.contains("Install in the background")
                || screen.contains("Install at next launch"))
    });
    assert!(!s.screen().contains("Restart now"));
    s.exit();
}

const SIZES: [(u16, u16); 3] = [(160, 45), (120, 36), (80, 24)];

fn launch_after_update(root: &Path) -> Session {
    let install = root.join("bin");
    std::fs::create_dir_all(&install).unwrap();
    std::fs::write(install.join("channel"), "offline fixture").unwrap();
    for marker in ["shortcut-start-removed", "shortcut-desktop-removed"] {
        std::fs::write(install.join(marker), "removed").unwrap();
    }
    Session::launch_env(
        root,
        &root.join("workspace"),
        &[],
        &[
            ("CONCORDIA_INSTALL_DIR", install.to_str().unwrap()),
            ("CONCORDIA_TEST_GUARD", "1"),
            ("CONCORDIA_TEST_HOME", root.join("profile").to_str().unwrap()),
            ("CONCORDIA_LOG", "off"),
        ],
    )
}

#[test]
fn after_update_shows_changes_once_and_reopens_them() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("concordia.log"),
        "2026-12-14T01:00:00Z INFO  pid=100 start concordia 0.0.4 (2026-12-13a, abc1234) exe=concordia.exe\n",
    )
    .unwrap();
    let revision = concordia::version::BUILD_REV
        .split('+')
        .next()
        .unwrap_or_default();
    let stamp = concordia::version::BUILD_STAMP;
    let title = if revision.is_empty() {
        format!("Updated to {stamp}")
    } else {
        format!("Updated to {stamp} ({revision})")
    };
    let mut s = launch_after_update(dir.path());
    s.resize_to((80, 24));
    let screen = s.screen();
    assert!(screen.contains(&title), "{screen}");
    let note = newest_news_bullet();
    assert!(screen.contains(note), "{screen}");
    assert!(screen.contains("Esc close"), "{screen}");
    assert!(!screen.contains("/whats-new for changes"), "{screen}");
    assert!(!screen.contains("The documentation menu"), "{screen}");
    let evidence = artifact_root().join("preview/after-update");
    std::fs::create_dir_all(&evidence).unwrap();
    std::fs::write(evidence.join("first-start.txt"), screen).unwrap();
    s.send("\x1b");
    s.exit();
    std::fs::remove_file(dir.path().join("concordia.log")).unwrap();

    let mut s = launch_after_update(dir.path());
    assert!(!s.screen().contains("Updated to"));
    s.submit("/whats-new");
    s.resize_to((80, 24));
    let screen = s.screen();
    assert!(screen.contains(note), "{screen}");
    assert!(!screen.contains("Updated to"), "{screen}");
    assert!(screen.contains("Esc close"), "{screen}");
    assert!(!screen.contains("/whats-new for changes"), "{screen}");
    std::fs::write(evidence.join("reopened.txt"), screen).unwrap();
    s.send("\x1b");
    s.exit();
}

#[test]
fn after_update_fresh_start_shows_a_short_welcome() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    let mut s = launch_after_update(dir.path());
    let screen = s.screen();
    assert!(screen.contains("Use /help to get started"), "{screen}");
    assert!(!screen.contains("Updated to"), "{screen}");
    assert!(!screen.contains("Grok Build retains"), "{screen}");
    s.exit();
}

#[test]
fn after_update_reports_previous_failure_or_cancellation_once() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for cancelled in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        setup(dir.path(), ProviderKind::Codex);
        let notice = if cancelled {
            std::fs::write(
                dir.path().join("concordia.log"),
                format!(
                    "2026-12-14T01:00:00Z INFO  pid=100 start {} exe=concordia.exe\n\
                     2026-12-14T01:01:00Z INFO  pid=100 update-cancelled\n",
                    concordia::version::version_line(),
                ),
            )
            .unwrap();
            "Last update was cancelled"
        } else {
            let config = dir.path().join("config.toml");
            let original = std::fs::read_to_string(&config).unwrap();
            std::fs::write(
                &config,
                format!("{original}\n[updates]\ninstall_on_launch = true\n"),
            )
            .unwrap();
            let mut s = launch_after_update(dir.path());
            s.until("the offline update saves its failure", |_| {
                std::fs::read_to_string(dir.path().join("update-notice.json"))
                    .is_ok_and(|state| state.contains("\"pending_problem\":\"Failed\""))
            });
            s.exit();
            std::fs::write(config, original).unwrap();
            "Last update failed"
        };
        let mut s = launch_after_update(dir.path());
        let screen = s.screen();
        assert!(screen.contains(notice), "{screen}");
        assert!(screen.contains("Esc close"), "{screen}");
        assert!(!screen.contains("↑↓ scroll"), "{screen}");
        assert!(!screen.contains("/whats-new for changes"), "{screen}");
        s.send("\x1b");
        s.exit();
        let mut s = launch_after_update(dir.path());
        assert!(!s.screen().contains(notice));
        s.exit();
    }
}

fn ui_batch_session(dir: &Path, envs: &[(&str, &str)]) -> Session {
    setup(dir, ProviderKind::Codex);
    std::fs::write(
        dir.join("profile/.codex/models_cache.json"),
        r#"{"models":[{"slug":"synthetic-model","display_name":"Synthetic Model","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]},{"slug":"fixture-model","display_name":"Fixture model","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"high"}]}]}"#,
    )
    .unwrap();
    let s = Session::launch_env(dir, &dir.join("workspace"), &[], envs);
    s.request(serde_json::json!({"op":"activate"}));
    s.until("startup opens Chat for the connected account", |s| {
        s.find("\u{2190} Home").is_some()
    });
    s
}

impl Session {
    fn snapshot(&self) -> Value {
        self.request(serde_json::json!({"op":"snapshot"}))
    }

    fn grid(&self) -> Vec<String> {
        self.snapshot()["grid"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| row.as_str().unwrap().to_owned())
            .collect()
    }

    fn find(&self, needle: &str) -> Option<(u16, u16)> {
        self.grid().iter().enumerate().find_map(|(y, row)| {
            row.find(needle)
                .map(|byte| (row[..byte].chars().count() as u16, y as u16))
        })
    }

    fn locate(&self, needle: &str) -> (u16, u16) {
        self.find(needle)
            .unwrap_or_else(|| panic!("{needle} not on screen:\n{}", self.screen()))
    }

    fn mouse_at(&self, kind: &str, (x, y): (u16, u16)) {
        self.request(serde_json::json!({"op":"mouse","kind":kind,"x":x,"y":y}));
    }

    fn click_at(&self, at: (u16, u16)) {
        self.mouse_at("down", at);
        self.mouse_at("up", at);
        std::thread::sleep(Duration::from_millis(120));
    }

    fn pointer(&self) -> String {
        self.snapshot()["pointer"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    }

    fn overlays(&self) -> String {
        self.snapshot()["overlays"].to_string()
    }

    fn caret(&self) -> Option<(u16, u16)> {
        let caret = &self.snapshot()["caret"];
        Some((caret["x"].as_u64()? as u16, caret["y"].as_u64()? as u16))
    }

    fn resize_to(&self, (columns, rows): (u16, u16)) {
        self.request(serde_json::json!({"op":"resize","columns":columns,"rows":rows}));
        self.until("grid resized and drawn", |s| {
            let frame = s.snapshot();
            frame["columns"] == columns
                && frame["rows"] == rows
                && frame["grid"].as_array().is_some_and(|grid| {
                    grid.len() == rows as usize
                        && grid
                            .iter()
                            .any(|row| row.as_str().is_some_and(|row| !row.trim().is_empty()))
                })
        });
    }

    fn open_chat(&mut self) {
        if self.find("\u{2192} Chat  Concordia").is_some()
            || self.find("New chat  Concordia").is_some()
        {
            self.send("\x1b[C");
        }
        self.until("Chat is open", |s| s.find("\u{2190} Home").is_some());
    }

    fn open_home(&mut self) {
        self.open_chat();
        self.send("\x1b[D");
        self.until("Home is open", |s| {
            s.find("\u{2192} Chat  Concordia").is_some() || s.find("New chat  Concordia").is_some()
        });
    }

    fn save_ui_batch(&self, name: &str) {
        let folder = artifact_root().join("preview/ui-batch-7");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join(format!("{name}.txt")), self.screen()).unwrap();
        let png = folder.join(format!("{name}.png"));
        let check = self.request(serde_json::json!({"op":"pixels","png":png}));
        assert_eq!(
            check["saved"], true,
            "{name}: screenshot not saved: {check}"
        );
    }
}

#[test]
fn header_account_chip_opens_its_dropdown_under_the_chip_in_chat_home_and_tabs() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    for place in ["chat", "home", "two tabs"] {
        if place == "home" {
            s.open_home();
        }
        if place == "two tabs" {
            s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
            s.until("second Home tab", |s| {
                s.grid()[0].contains("2 \u{2b21} Home")
            });
            assert!(!s.grid()[1].contains("Synthetic Model"));
            s.open_chat();
        }
        for size in SIZES {
            s.resize_to(size);
            let chip = if place == "home" {
                s.submit("/use");
                None
            } else {
                let chip = s.locate(" Codex ");
                s.click_at(chip);
                Some(chip)
            };
            s.until("account picker open", |s| {
                if chip.is_some() {
                    s.overlays().contains("providers and accounts")
                        && s.find("Codex \u{b7} current").is_some()
                } else {
                    s.find("\u{250c} accounts").is_some() && s.find(" > Codex").is_some()
                }
            });
            let grid = s.grid();
            if let Some(chip) = chip {
                let top = &grid[usize::from(chip.1) + 1];
                let corner = top.chars().position(|c| c == '\u{250c}');
                assert!(
                    corner.is_some_and(|x| x <= usize::from(chip.0) + 1),
                    "{place} {size:?}: dropdown is not anchored under the chip:\n{}",
                    grid.join("\n")
                );
                let current = grid
                    .iter()
                    .position(|row| row.contains("Codex \u{b7} current"))
                    .unwrap();
                assert!(
                    current > usize::from(chip.1) && current <= usize::from(chip.1) + 4,
                    "{place} {size:?}: account list opened away from the header:\n{}",
                    grid.join("\n")
                );
            } else {
                assert!(
                    (s.find("\u{2192} Chat  Concordia").is_some()
                        || s.find("New chat  Concordia").is_some())
                        && s.find("\u{250c} chats").is_some(),
                    "{size:?}: Home was replaced while the account picker is open:\n{}",
                    grid.join("\n")
                );
            }
            s.save_ui_batch(&format!(
                "1-account-{}-{}x{}",
                place.replace(' ', "-"),
                size.0,
                size.1
            ));
            s.send("\x1b");
            s.until("account picker closed", |s| s.overlays() == "[]");
        }
    }
    s.exit();
}

#[test]
fn paused_composer_starts_with_the_composer_chevron_even_with_the_home_logo() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.open_home();
    for size in SIZES {
        s.resize_to(size);
        s.submit("/model");
        s.until("paused composer", |s| {
            s.find("message \u{b7} paused").is_some()
        });
        let (border, row) = s.locate("message \u{b7} paused");
        assert_eq!(
            s.locate("> Chat input is paused."),
            (border.saturating_sub(2) + 1, row + 1),
            "{size:?}: paused composer must start with the composer chevron"
        );
        s.save_ui_batch(&format!("2-paused-caret-{}x{}", size.0, size.1));
        let check = s.pixels("paused composer", "");
        if size != (80, 24) {
            assert!(
                !check["images"].as_array().unwrap().is_empty(),
                "{size:?}: Home logo should stay on screen: {check}"
            );
        }
        s.send("\x1b");
        s.until("dropdown closed", |s| !s.overlays().contains("model"));
    }
    s.open_chat();
    s.submit("/usage");
    s.until("usage paused composer", |s| {
        s.find("message \u{b7} paused").is_some()
    });
    let (border, row) = s.locate("message \u{b7} paused");
    assert_eq!(
        s.locate("> Chat input is paused."),
        (border.saturating_sub(2) + 1, row + 1)
    );
    s.send("\x1b");
    s.exit();
}

#[test]
fn home_model_and_effort_dropdowns_open_on_home_and_pointer_follows_clicks() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    for home in [false, true] {
        if home {
            s.open_home();
        }
        for size in SIZES {
            s.resize_to(size);
            for (chip, command, overlay) in [
                ("Synthetic Model", "/model", "model"),
                ("Effort low", "/effort", "effort"),
            ] {
                let at = if home {
                    s.submit(command);
                    None
                } else {
                    let at = s.locate(chip);
                    s.mouse_at("move", at);
                    s.until("hand over the chip", |s| s.pointer() == "pointer");
                    s.click_at(at);
                    Some(at)
                };
                s.until("dropdown open with its footer", |s| {
                    s.overlays().to_lowercase().contains(overlay)
                        && s.grid()
                            .last()
                            .is_some_and(|footer| footer.contains("Esc close"))
                });
                let grid = s.grid();
                if let Some(at) = at {
                    assert!(
                        grid[usize::from(at.1) + 1].contains('\u{250c}'),
                        "{size:?} {chip}: dropdown is not under its chip:\n{}",
                        grid.join("\n")
                    );
                    assert_eq!(
                        s.pointer(),
                        "pointer",
                        "{size:?} {chip}: pointer after click"
                    );
                } else {
                    assert!(
                        (s.find("\u{2192} Chat  Concordia").is_some()
                            || s.find("New chat  Concordia").is_some())
                            && s.find("\u{250c} chats").is_some(),
                        "{size:?} {command}: Home was replaced by a blank chat:\n{}",
                        grid.join("\n")
                    );
                    s.save_ui_batch(&format!("3-home-{overlay}-{}x{}", size.0, size.1));
                    s.send("\x1b");
                    s.until("Home picker closed", |s| {
                        !s.overlays().to_lowercase().contains(overlay)
                    });
                    continue;
                }
                let composer = s.locate("message \u{b7} paused");
                s.click_at((composer.0 + 4, composer.1 + 1));
                s.until("click outside closes the dropdown", |s| {
                    !s.overlays().to_lowercase().contains(overlay)
                });
                s.until("pointer follows the closed dropdown without a move", |s| {
                    s.pointer() == "text"
                });
            }
        }
    }
    s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
    s.until("second tab", |s| s.grid()[0].contains("2 \u{2b21}"));
    let composer = s.locate("Message Concordia");
    s.mouse_at("move", composer);
    s.until("I-beam over the composer", |s| s.pointer() == "text");
    let tab = s.locate(" 1 ");
    s.click_at((tab.0 + 1, tab.1));
    s.until("first tab selected", |s| s.focused_tab().contains("Home"));
    std::thread::sleep(Duration::from_millis(300));
    assert_eq!(
        s.pointer(),
        "pointer",
        "pointer must follow the tab click without a mouse move"
    );
    s.exit();
}

#[test]
fn account_email_preview_is_in_the_header_and_reveals_on_click() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    setup(dir.path(), ProviderKind::Codex);
    std::fs::write(
        dir.path().join("profile/.codex/auth.json"),
        serde_json::json!({"tokens":{"id_token":"e30.eyJlbWFpbCI6ICJtZW1iZXJAZXhhbXBsZS5pbnZhbGlkIiwgImh0dHBzOi8vYXBpLm9wZW5haS5jb20vYXV0aCI6IHsiY2hhdGdwdF9wbGFuX3R5cGUiOiAicGx1cyJ9fQ.fixture"}}).to_string(),
    )
    .unwrap();
    let s = Session::launch(dir.path());
    s.request(serde_json::json!({"op":"activate"}));
    for size in [(160, 45), (120, 36)] {
        s.resize_to(size);
        s.until("email preview control in the header", |s| {
            s.grid()[0].contains("view email")
        });
        assert!(!s.screen().contains("member@example.invalid"));
        let control = s.locate("view email");
        s.mouse_at("move", control);
        s.until("hand over the email preview", |s| s.pointer() == "pointer");
        s.click_at(control);
        s.until("email revealed in the header", |s| {
            s.grid()[0].contains("member@example.invalid")
        });
        s.save_ui_batch(&format!("4-email-{}x{}", size.0, size.1));
        s.click_at(s.locate("member@example.invalid"));
        s.until("email hidden again", |s| s.grid()[0].contains("view email"));
    }
    s.resize_to((80, 24));
    s.until("narrow header keeps an email control", |s| {
        s.grid()[0].contains("email")
    });
    s.save_ui_batch("4-email-80x24");
}

#[test]
fn a_request_the_window_answers_slowly_still_gets_its_reply_on_the_same_connection() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    let started = Instant::now();
    let reply = s.request(serde_json::json!({"op":"stall","ms":6000}));
    assert_eq!(reply["ok"], true, "slow request lost its reply: {reply}");
    assert!(started.elapsed() >= Duration::from_secs(6));
    let screen = s.screen();
    assert!(
        screen.contains("\u{2192} Chat  Concordia") || screen.contains("\u{2190} Home"),
        "the control connection must stay usable after a slow request:\n{screen}"
    );
    s.exit();
}

fn newest_news_bullet() -> &'static str {
    include_str!("../../../NEWS.md")
        .lines()
        .skip_while(|line| !line.starts_with("### "))
        .find_map(|line| line.strip_prefix("- "))
        .expect("a bullet in the newest NEWS.md section")
}

#[test]
fn home_whats_new_shows_concordia_notes_at_each_size() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.open_home();
    for size in [(160, 45), (120, 36)] {
        s.resize_to(size);
        s.until("Concordia release notes on Home", |s| {
            s.find(newest_news_bullet()).is_some()
        });
        let screen = s.screen();
        assert!(!screen.contains("Documentation"), "{screen}");
        assert!(!screen.contains("F1  Shortcuts"), "{screen}");
        s.save_ui_batch(&format!("5-whats-new-{}x{}", size.0, size.1));
    }
    s.exit();
}

#[test]
fn tab_strip_has_no_marker_glyph_and_no_gap_before_the_title() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.open_home();
    s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
    s.until("second tab", |s| s.grid()[0].contains("2 \u{2b21}"));
    for size in SIZES {
        s.resize_to(size);
        let strip = s.grid()[0].clone();
        assert!(
            !strip.contains('>') && !strip.contains('\u{25b8}'),
            "{size:?}: tab strip shows a marker: {strip}"
        );
        assert!(
            strip.starts_with(" 1 \u{2b21} Home") && strip.contains(" 2 \u{2b21} Home"),
            "{size:?}: blank status slot before the title: {strip}"
        );
        s.save_ui_batch(&format!("6-tabs-{}x{}", size.0, size.1));
    }
    s.exit();
}

#[test]
fn double_clicked_tab_renames_inline_with_ibeam_and_a_visible_caret() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
    s.until("second tab", |s| s.grid()[0].contains("2 \u{2b21} Home"));
    let home = s.locate("2 \u{2b21} Home");
    for _ in 0..2 {
        s.click_at((home.0 + 5, home.1));
    }
    s.until("Home rename rejection", |s| {
        s.find("Home tabs can't be renamed").is_some()
    });
    assert!(!s.screen().contains("Enter save title"));
    s.click_at(s.locate("New chat  Concordia"));
    s.until("second tab shows a chat", |s| {
        s.grid()[0].contains("2 \u{2b21} New chat")
    });
    for size in SIZES {
        s.resize_to(size);
        let label = s.locate("2 \u{2b21}");
        let title = (label.0 + 5, label.1);
        for _ in 0..2 {
            s.mouse_at("down", title);
            s.mouse_at("up", title);
        }
        s.until("inline title editor", |s| {
            s.screen().contains("Enter save title")
        });
        let caret = s.caret().expect("caret while renaming");
        assert_eq!(caret.1, 0, "{size:?}: caret is not in the tab field");
        s.mouse_at("move", (caret.0, 0));
        s.until("I-beam over the title field", |s| s.pointer() == "text");
        let check = s.pixels("rename caret", "");
        assert!(
            check["caret_lit"].as_u64().unwrap_or(0) > 0,
            "{size:?}: rename caret is invisible: {check}"
        );
        s.paste("Renamed");
        s.until("typed title in the tab", |s| {
            s.grid()[0].contains("Renamed")
        });
        let typed = s.caret().unwrap();
        assert_eq!(typed.1, 0, "{size:?}: caret left the tab field");
        let text = s.grid()[0].clone();
        let end = text[..text.find("Renamed").unwrap()].chars().count() as u16 + 7;
        assert_eq!(
            typed.0, end,
            "{size:?}: caret is not at the typing position: {text}"
        );
        s.save_ui_batch(&format!("7-rename-{}x{}", size.0, size.1));
        s.enter();
        s.until("Enter saves the title", |s| {
            !s.screen().contains("Enter save title") && s.grid()[0].contains("Renamed")
        });
        let label = s.locate("2 \u{2b21}");
        let title = (label.0 + 5, label.1);
        for _ in 0..2 {
            s.mouse_at("down", title);
            s.mouse_at("up", title);
        }
        s.until("editor reopened", |s| {
            s.screen().contains("Enter save title")
        });
        s.paste("Discarded");
        s.send("\x1b");
        s.until("Esc cancels", |s| {
            let strip = s.grid()[0].clone();
            strip.contains("Renamed") && !strip.contains("Discarded")
        });
    }
    s.exit();
}

#[test]
fn settings_tabs_have_no_marker_or_caret_at_every_size() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
    s.until("second tab", |s| s.grid()[0].contains("2 \u{2b21}"));
    s.submit("/config");
    s.until("settings open", |s| s.find("General").is_some());
    for size in SIZES {
        s.resize_to(size);
        for _ in 0..2 {
            let (_, row) = s.locate("General");
            let grid = s.grid();
            for line in [&grid[0], &grid[usize::from(row)]] {
                assert!(
                    !line.contains('>') && !line.contains('\u{25b8}') && !line.contains('\u{203a}'),
                    "{size:?}: settings top section shows a marker: {line}"
                );
            }
            assert_eq!(
                s.caret(),
                None,
                "{size:?}: caret shown on the settings tab bar"
            );
            assert_eq!(s.pixels("settings", "")["caret_lit"], 0);
            s.save_ui_batch(&format!("8-settings-{}x{}", size.0, size.1));
            s.request(serde_json::json!({"op":"key","code":"Right"}));
            std::thread::sleep(Duration::from_millis(150));
        }
        s.request(serde_json::json!({"op":"key","code":"Left"}));
        s.request(serde_json::json!({"op":"key","code":"Left"}));
    }
    s.send("\x1b");
    s.exit();
}

#[test]
fn walkthrough_home_tabs_keep_distinct_labels_after_resize() {
    let _guard = JOURNEY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = tempfile::tempdir().unwrap();
    let mut s = ui_batch_session(dir.path(), &[]);
    s.open_home();
    s.request(serde_json::json!({"op":"key","code":"t","modifiers":["CTRL"]}));
    for size in SIZES {
        s.resize_to(size);
        s.until("distinct Home titles", |s| {
            s.grid()[0].contains("Home 1") && s.grid()[0].contains("Home 2")
        });
        assert!(s.grid()[1].contains("New chat"));
        assert!(!s.grid()[1].contains("→ Chat"));
    }
    let home = s.locate("Home 2");
    for _ in 0..2 {
        s.click_at(home);
    }
    s.until("Home rename rejection", |s| {
        s.find("Home tabs can't be renamed").is_some()
    });
    assert!(!s.screen().contains("Enter save title"));
    s.save_ui_batch("walkthrough-home-tabs");
    s.exit();
}
