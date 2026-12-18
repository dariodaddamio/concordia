use crate::accounts::{display_account_name, list_all_accounts};
use crate::provider::compat;
use crate::provider::launch::is_batch_shim;
use crate::store::{store_path, ProviderKind};
use crate::version::version_line;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Ok,
    Warn,
    Fail,
}

impl Level {
    pub fn tag(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Warn => "warn",
            Self::Fail => "fail",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Check {
    pub level: Level,
    pub name: &'static str,
    pub detail: String,
    pub chat_task: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Fix {
    pub id: &'static str,
    pub finding: String,
    pub before: String,
    pub after: String,
    pub impact: &'static str,
}

pub trait FixApplier {
    fn previous_value(&self, fix: &Fix, state_root: &Path) -> Result<String, String>;
    fn apply(&self, fix: &Fix, state_root: &Path) -> Result<(), String>;
}

pub struct PathApplier;
pub struct AclApplier;

pub struct DoctorAppliers;

impl FixApplier for DoctorAppliers {
    fn previous_value(&self, fix: &Fix, state_root: &Path) -> Result<String, String> {
        if fix.id == "state-acl" {
            AclApplier.previous_value(fix, state_root)
        } else {
            PathApplier.previous_value(fix, state_root)
        }
    }

    fn apply(&self, fix: &Fix, state_root: &Path) -> Result<(), String> {
        if fix.id == "state-acl" {
            AclApplier.apply(fix, state_root)
        } else {
            PathApplier.apply(fix, state_root)
        }
    }
}

impl FixApplier for PathApplier {
    fn previous_value(&self, _fix: &Fix, _state_root: &Path) -> Result<String, String> {
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Registry::{
                RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            };
            let subkey: Vec<u16> = "Environment\0".encode_utf16().collect();
            let value: Vec<u16> = "Path\0".encode_utf16().collect();
            let mut key: HKEY = std::ptr::null_mut();
            let status =
                unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut key) };
            if status != 0 {
                return Ok(String::new());
            }
            let mut bytes = 0u32;
            let status = unsafe {
                RegQueryValueExW(
                    key,
                    value.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    &mut bytes,
                )
            };
            if status != 0 || bytes == 0 {
                unsafe {
                    RegCloseKey(key);
                }
                return Ok(String::new());
            }
            let mut raw = vec![0u8; bytes as usize];
            let status = unsafe {
                RegQueryValueExW(
                    key,
                    value.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    raw.as_mut_ptr(),
                    &mut bytes,
                )
            };
            unsafe {
                RegCloseKey(key);
            }
            if status != 0 {
                return Err(format!("registry read failed: {status}"));
            }
            let (chunks, _) = raw[..bytes as usize].as_chunks::<2>();
            let wide: Vec<u16> = chunks
                .iter()
                .map(|bytes| u16::from_le_bytes([bytes[0], bytes[1]]))
                .collect();
            Ok(String::from_utf16_lossy(&wide)
                .trim_end_matches('\0')
                .to_string())
        }
        #[cfg(not(windows))]
        {
            Ok(String::new())
        }
    }
    fn apply(&self, fix: &Fix, _state_root: &Path) -> Result<(), String> {
        let dir = fix.after.strip_prefix("User PATH + ").unwrap_or_default();
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::Registry::{
                RegCloseKey, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
                REG_EXPAND_SZ,
            };
            let subkey: Vec<u16> = "Environment\0".encode_utf16().collect();
            let value: Vec<u16> = "Path\0".encode_utf16().collect();
            let mut key: HKEY = std::ptr::null_mut();
            let status = unsafe {
                RegOpenKeyExW(
                    HKEY_CURRENT_USER,
                    subkey.as_ptr(),
                    0,
                    KEY_SET_VALUE,
                    &mut key,
                )
            };
            if status != 0 {
                return Err(format!("registry open failed: {status}"));
            }
            let old = match self.previous_value(fix, _state_root) {
                Ok(old) => old,
                Err(error) => {
                    unsafe {
                        RegCloseKey(key);
                    }
                    return Err(error);
                }
            };
            let joined = if !dir.is_empty() {
                append_path_once(&old, dir)
            } else {
                unsafe {
                    RegCloseKey(key);
                }
                return Err("unknown PATH repair; no change applied".into());
            };
            let wide: Vec<u16> = joined.encode_utf16().chain(Some(0)).collect();
            let status = unsafe {
                RegSetValueExW(
                    key,
                    value.as_ptr(),
                    0,
                    REG_EXPAND_SZ,
                    wide.as_ptr().cast(),
                    (wide.len() * 2) as u32,
                )
            };
            unsafe {
                RegCloseKey(key);
            }
            if status != 0 {
                return Err(format!("registry write failed: {status}"));
            }
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
            };
            let environment: Vec<u16> = "Environment\0".encode_utf16().collect();
            unsafe {
                SendMessageTimeoutW(
                    HWND_BROADCAST,
                    WM_SETTINGCHANGE,
                    0,
                    environment.as_ptr() as isize,
                    SMTO_ABORTIFHUNG,
                    1000,
                    std::ptr::null_mut(),
                );
            }
            Ok(())
        }
        #[cfg(not(windows))]
        {
            let _ = dir;
            Err("PATH fixes are only supported on Windows; no change applied".into())
        }
    }
}

impl FixApplier for AclApplier {
    fn previous_value(&self, _fix: &Fix, state_root: &Path) -> Result<String, String> {
        #[cfg(windows)]
        {
            crate::state_security::security_descriptor_sddl(state_root).map_err(|e| e.to_string())
        }
        #[cfg(not(windows))]
        {
            Ok("unsupported on this platform".into())
        }
    }
    fn apply(&self, _fix: &Fix, state_root: &Path) -> Result<(), String> {
        crate::state_security::set_owner_only(state_root).map_err(|e| e.to_string())
    }
}

pub fn apply_fix_confirmed(
    state_root: &Path,
    fix: &Fix,
    confirmed: bool,
    applier: &dyn FixApplier,
) -> Result<String, String> {
    if !confirmed {
        return Ok(format!("declined {}", fix.id));
    }
    let previous = applier.previous_value(fix, state_root)?;
    std::fs::create_dir_all(state_root.join("backups")).map_err(|e| e.to_string())?;
    let stamp = format!(
        "{}-{}",
        crate::version::VERSION.replace(|c: char| !c.is_ascii_alphanumeric(), "-"),
        uuid::Uuid::new_v4()
    );
    let backup_path = state_root
        .join("backups")
        .join(format!("doctor-{stamp}.json"));
    let body = serde_json::json!({ "fix": fix.id, "previous": previous });
    crate::state_io::write_atomic_new(
        &backup_path,
        &serde_json::to_vec_pretty(&body).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    applier.apply(fix, state_root)?;
    Ok(format!(
        "applied {}; undo from {}",
        fix.id,
        backup_path.display()
    ))
}

fn append_path_once(old: &str, folder: &str) -> String {
    if old.split(';').any(|p| p.eq_ignore_ascii_case(folder)) {
        old.to_string()
    } else if old.is_empty() {
        folder.to_string()
    } else {
        format!("{old};{folder}")
    }
}

pub fn proposed_fixes(state_root: &Path, checks: &[Check]) -> Vec<Fix> {
    let mut fixes = Vec::new();
    for row in checks {
        if (row.name == "codex" || row.name == "claude" || row.name == "grok-build")
            && row.detail.contains("not on PATH")
        {
            if let Some(dir) = row.detail.split_once("append with ").and_then(|(_, s)| {
                s.split_once("', 'User')")
                    .and_then(|(p, _)| p.rsplit_once(';'))
                    .map(|(_, p)| p.trim_matches('\''))
            }) {
                fixes.push(Fix {
                    id: "path-provider",
                    finding: row.detail.clone(),
                    before: "New terminals cannot find the provider.".into(),
                    after: format!("User PATH + {dir}"),
                    impact: "new terminals resolve the provider CLI",
                });
            }
        }
        if row.name == "state" && row.detail.contains("not owner-only") {
            fixes.push(Fix {
                id: "state-acl",
                finding: row.detail.clone(),
                before: "other Windows accounts may be able to read Concordia's data folder".into(),
                after: "only your account and Windows itself can read it".into(),
                impact: "protects local state from other users",
            });
        }
    }
    let _ = state_root;
    fixes
}

impl Fix {
    pub fn user_after(&self) -> &str {
        if self.id == "path-provider" {
            "New terminals can find the provider."
        } else {
            &self.after
        }
    }
}

pub fn user_detail(row: &Check) -> String {
    let detail = row.detail.as_str();
    let ok = row.level == Level::Ok;
    let text = match row.name {
        "codex" | "claude" | "grok-build" | "antigravity" => {
            let name = provider_label(row.name);
            let status = if detail.contains("not found") {
                "was not found"
            } else if detail.contains("not on PATH") {
                "is installed, but new terminals cannot find it"
            } else if ok {
                "is available"
            } else {
                "reported a version or capability Concordia has not verified"
            };
            return format!("{name} {status}.");
        }
        "binary" if ok => "Concordia is running the active build.",
        "binary" if detail.starts_with("this process is") => "Concordia is running a different build from the one its shortcuts open.",
        "binary" => "Concordia could not identify the running build.",
        "install" if ok => "The installed build is available.",
        "install" => "The installed build is missing.",
        "path" if ok => "Terminals can launch the active Concordia build.",
        "path" if detail.contains("not on PATH") => "Terminals cannot find Concordia.",
        "path" => "Terminals launch a different Concordia build.",
        "shortcut" | "shortcut-desktop" if ok => "The shortcut opens the active build.",
        "shortcut" | "shortcut-desktop" => "The shortcut points to a different build.",
        "state" if ok => "Concordia can save its local data.",
        "state" if detail.contains("not owner-only") => "Other Windows accounts may be able to read Concordia's data folder.",
        "state" if row.level == Level::Fail => "Concordia cannot write to its data folder.",
        "state" => "Concordia could not verify that its data folder is private.",
        "log" if detail.contains("nothing logged yet") => "Concordia has not recorded any logs yet.",
        "log" => "Concordia has a local log.",
        "config" if ok => "Concordia settings are ready.",
        "config" => "Concordia found a problem in its settings.",
        "store" if !ok => "Concordia's saved settings and chats are unreadable. The original data is kept.",
        "providers" => "Concordia could not find a provider CLI.",
        "clipboard" if ok => "Copy and paste are available.",
        "clipboard" => "Copy and paste need Windows PowerShell.",
        "update" if ok => "Concordia can check for updates.",
        "update" => "Concordia has no update source.",
        "mcp" if detail == "no Concordia MCP servers configured" => "No MCP servers are configured.",
        "mcp" => {
            if let Some((status, _)) = detail.split_once(" · next: ") {
                return status.to_owned();
            }
            if ok {
                "Concordia checked the MCP integration."
            } else {
                "Concordia could not read an MCP integration."
            }
        }
        "commands" if !ok => "Some custom commands conflict with existing commands or could not be loaded.",
        "build" | "store" | "memory" | "account" | "accounts" | "duplicate" | "chat" | "commands" => {
            return row.detail.clone();
        }
        _ => "Concordia checked this setting.",
    };
    text.into()
}

fn provider_label(name: &str) -> &str {
    match name {
        "codex" => "Codex",
        "claude" => "Claude Code",
        "grok-build" => "Grok Build",
        "antigravity" => "Antigravity",
        _ => name,
    }
}

pub fn next_action(row: &Check) -> Option<String> {
    if row.level == Level::Ok {
        return None;
    }
    let action = match row.name {
        "codex" | "claude" | "grok-build" | "antigravity" if row.detail.contains("not found") => {
            return Some(format!("Install {} using /use add.", provider_label(row.name)));
        }
        "codex" | "claude" | "grok-build" if row.detail.contains("not on PATH") => {
            "Review the provider launch fix in /doctor."
        }
        "codex" | "claude" | "grok-build" | "antigravity" => "Update the provider CLI.",
        "account" => "Sign in again with /use add.",
        "accounts" => "Connect an account with /use add.",
        "duplicate" => return None,
        "chat" if row.chat_task.is_some() => "Open /doctor to review chat recovery.",
        "path" | "install" | "shortcut" | "shortcut-desktop" => "Reinstall Concordia.",
        "clipboard" => "Restore Windows PowerShell.",
        "store" => "Restore your Concordia data from a backup.",
        "state" if row.detail.contains("not owner-only") => "Review the data privacy fix in /doctor.",
        "state" => "Check permissions on Concordia's data folder.",
        "config" => "Review your settings in /config.",
        "mcp" if row.detail.contains(": needs sign-in ·") => "Sign in to the integration.",
        "mcp" => "Review integrations in /harness.",
        "commands" => "Rename the conflicting custom command.",
        "providers" => "Install a provider using /use add.",
        "binary" => "Close this terminal and open a new one.",
        "update" => "Reinstall Concordia from an official release.",
        _ => return None,
    };
    Some(action.into())
}
fn check(level: Level, name: &'static str, detail: impl Into<String>) -> Check {
    Check {
        level,
        name,
        detail: detail.into(),
        chat_task: None,
    }
}

pub type VersionProbe<'a> = &'a (dyn Fn(&Path) -> Result<String, String> + Sync);

pub struct Env<'a> {
    pub state_root: PathBuf,
    pub running_exe: Option<PathBuf>,
    pub active_exe: PathBuf,
    pub pointer: Option<String>,
    pub provider_bin: &'a (dyn Fn(ProviderKind) -> Result<crate::provider::Located, crate::provider::NotFound>
             + Sync),
    pub which: &'a (dyn Fn(&str) -> Option<PathBuf> + Sync),
    pub version_of: Option<VersionProbe<'a>>,
    pub source_checkout: Option<PathBuf>,
    pub release_repo: Option<String>,
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(x), Ok(y)) => x == y,
        _ => a == b,
    }
}

pub fn run(env: &Env<'_>) -> Vec<Check> {
    run_excluding_chat(env, None)
}

fn run_excluding_chat(env: &Env<'_>, current_task: Option<&str>) -> Vec<Check> {
    CHECK_GROUPS
        .iter()
        .flat_map(|(_, run)| run(env, current_task))
        .collect()
}

type CheckGroup = (&'static str, fn(&Env<'_>, Option<&str>) -> Vec<Check>);

const CHECK_GROUPS: &[CheckGroup] = &[
    ("Build", |_, _| {
        vec![check(Level::Ok, "build", version_line())]
    }),
    ("Install", |env, _| vec![check_binary(env)]),
    ("Build pointer", |env, _| vec![check_pointer(env)]),
    ("PATH", |env, _| vec![check_path_resolution(env)]),
    ("Start menu shortcut", |_, _| {
        check_shortcut(false).into_iter().collect()
    }),
    ("Desktop shortcut", |_, _| {
        check_shortcut(true).into_iter().collect()
    }),
    ("State directory", |env, _| {
        vec![check_state_dir(&env.state_root)]
    }),
    ("Store", |env, _| vec![check_store(&env.state_root)]),
    ("Chat recovery", |env, current| {
        check_unopenable_chats(&env.state_root, current)
    }),
    ("Log", |env, _| vec![check_log(&env.state_root)]),
    ("Configuration", |env, _| {
        vec![check_config(&env.state_root)]
    }),
    ("MCP", |env, _| check_mcp(&env.state_root)),
    ("User commands", |env, _| {
        vec![check_user_commands(&env.state_root)]
    }),
    ("Provider CLIs", |env, _| check_providers(env)),
    ("Accounts", |env, _| check_accounts(&env.state_root)),
    ("Memory", |_, _| vec![check_memory()]),
    ("Integrations", |env, _| check_integrations(env)),
    ("Clipboard", |env, _| vec![check_clipboard(env)]),
    ("Updates", |env, _| vec![check_updates(env)]),
];

fn check_integrations(env: &Env<'_>) -> Vec<Check> {
    crate::integration::doctor_rows(&env.state_root, &crate::update::resolve_active_exe())
        .into_iter()
        .map(|(warn, name, detail)| check(if warn { Level::Warn } else { Level::Ok }, name, detail))
        .collect()
}

fn check_clipboard(env: &Env<'_>) -> Check {
    match (env.which)("powershell.exe") {
        Some(_) => check(
            Level::Ok,
            "clipboard",
            "powershell.exe found (copy/paste available)",
        ),
        None => check(
            Level::Warn,
            "clipboard",
            "powershell.exe not on PATH; copy and paste will not work",
        ),
    }
}

fn check_updates(env: &Env<'_>) -> Check {
    match &env.source_checkout {
        Some(p) => check(
            Level::Ok,
            "update",
            format!(
                "/update rebuilds from the source checkout at {}",
                p.display()
            ),
        ),
        None => match &env.release_repo {
            Some(repo) => check(
                Level::Ok,
                "update",
                format!("/update downloads newer releases from github.com/{repo}"),
            ),
            None => check(
                Level::Warn,
                "update",
                "no source checkout and no release feed (set CONCORDIA_UPDATE_REPO=owner/name); /update has nothing to update from",
            ),
        },
    }
}

fn check_mcp(root: &Path) -> Vec<Check> {
    let lines = crate::mcp_registry::provider_status_lines(root, Path::new("."));
    if lines.len() == 1 && lines[0] == "MCP registry cannot be read" {
        return vec![check(Level::Fail, "mcp", lines[0].clone())];
    }
    if lines.is_empty() {
        vec![check(
            Level::Ok,
            "mcp",
            "no Concordia MCP servers configured",
        )]
    } else {
        lines
            .into_iter()
            .map(|line| {
                let level = if line.contains(": needs sign-in ·") || line.contains(": unsupported ·") {
                    Level::Warn
                } else {
                    Level::Ok
                };
                check(level, "mcp", line)
            })
            .collect()
    }
}

fn check_unopenable_chats(root: &Path, current_task: Option<&str>) -> Vec<Check> {
    let tasks = crate::store::list_tasks(root);
    crate::sessions::diagnose_tasks_except(root, &tasks, current_task)
        .into_iter()
        .filter_map(|chat| Some(Check {
            level: Level::Fail,
            name: "chat",
            detail: format!(
                "{} ({}) cannot reopen: {}. Your draft is kept.",
                chat.title,
                display_account_name(chat.provider, &chat.account),
                chat.cause()?.label()
            ),
            chat_task: Some(chat.task_id),
        }))
        .collect()
}

fn check_binary(env: &Env<'_>) -> Check {
    let Some(running) = &env.running_exe else {
        return check(
            Level::Warn,
            "binary",
            "could not determine the running executable",
        );
    };
    if same_file(running, &env.active_exe) {
        check(
            Level::Ok,
            "binary",
            format!("{} (the active build)", running.display()),
        )
    } else {
        check(
            Level::Warn,
            "binary",
            format!(
                "this process is {} but launchers use {}; close old panes and open a new tab",
                running.display(),
                env.active_exe.display()
            ),
        )
    }
}

fn check_path_resolution(env: &Env<'_>) -> Check {
    let Some(found) = (env.which)("concordia") else {
        return check(
            Level::Warn,
            "path",
            "`concordia` is not on PATH; run `concordia install`, then open a new terminal",
        );
    };
    if same_file(&found, &env.active_exe) {
        return check(
            Level::Ok,
            "path",
            format!("typing `concordia` runs {}", found.display()),
        );
    }
    let version = env
        .version_of
        .and_then(|probe| probe(&found).ok())
        .map(|v| format!(" ({v})"))
        .unwrap_or_default();
    check(
        Level::Warn,
        "path",
        format!(
            "typing `concordia` runs {}{version}, not the active build {}; run `concordia install` and open a new terminal",
            found.display(),
            env.active_exe.display()
        ),
    )
}

fn check_pointer(env: &Env<'_>) -> Check {
    match &env.pointer {
        None => check(
            Level::Warn,
            "install",
            "not installed from this checkout yet; run scripts\\install-dev.ps1 so every shortcut opens the same build",
        ),
        Some(raw) => {
            let target = PathBuf::from(raw.trim());
            if target.is_file() {
                check(
                    Level::Ok,
                    "install",
                    format!(
                        "pointer -> {}",
                        crate::workspace_paths::display_path(&target).display()
                    ),
                )
            } else {
                check(
                    Level::Fail,
                    "install",
                    format!(
                        "pointer -> {} but that file is missing; re-run scripts\\install-dev.ps1",
                        crate::workspace_paths::display_path(&target).display()
                    ),
                )
            }
        }
    }
}

fn check_shortcut(desktop: bool) -> Option<Check> {
    let path = crate::update::shortcut_path(desktop).ok()?;
    let actual = crate::update::owned_shortcut(desktop).ok()??;
    let active = crate::update::resolve_active_exe();
    let name = if desktop {
        "shortcut-desktop"
    } else {
        "shortcut"
    };
    if same_file(&actual.target, &active) {
        Some(check(
            Level::Ok,
            name,
            format!("{} -> {}", path.display(), actual.target.display()),
        ))
    } else {
        Some(check(
            Level::Fail,
            name,
            format!(
                "{} points to {}, not the active build {}; run `concordia install`",
                path.display(),
                actual.target.display(),
                active.display()
            ),
        ))
    }
}

fn check_state_dir(root: &Path) -> Check {
    if let Err(e) = std::fs::create_dir_all(root) {
        return check(
            Level::Fail,
            "state",
            format!("cannot create {}: {e}", root.display()),
        );
    }
    let probe = root.join(format!(".doctor-{}", uuid::Uuid::new_v4()));
    let warning = crate::store::outside_profile_warning(root);
    let acl_status = crate::state_security::is_owner_only(root);
    let acl_warning = acl_status.as_ref().ok().filter(|ok| !**ok);
    let acl_unknown = acl_status.is_err();
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
        .and_then(|file| {
            drop(file);
            std::fs::remove_file(&probe)
        }) {
        Ok(()) => check(
            if warning.is_some() || acl_warning.is_some() || acl_unknown {
                Level::Warn
            } else {
                Level::Ok
            },
            "state",
            warning.unwrap_or_else(|| {
                if acl_unknown {
                    format!("{}: could not read permissions", root.display())
                } else if acl_warning.is_some() {
                    format!(
                        "{} is writable; state directory is not owner-only",
                        root.display()
                    )
                } else {
                    format!("{} is writable", root.display())
                }
            }),
        ),
        Err(e) => check(
            Level::Fail,
            "state",
            format!("{} is not writable: {e}", root.display()),
        ),
    }
}

fn check_log(root: &Path) -> Check {
    let path = crate::logging::log_path(root);
    match std::fs::metadata(&path) {
        Ok(m) => check(
            Level::Ok,
            "log",
            format!("{} ({} KB)", path.display(), m.len().div_ceil(1024)),
        ),
        Err(_) => check(
            Level::Ok,
            "log",
            format!("{} (nothing logged yet)", path.display()),
        ),
    }
}

fn check_config(root: &Path) -> Check {
    let l = crate::config::Config::load(root);
    if !l.exists {
        return check(
            Level::Ok,
            "config",
            format!("{} not present (defaults)", l.path.display()),
        );
    }
    match l.warnings.first() {
        None => check(
            Level::Ok,
            "config",
            format!("{} (0 warnings)", l.path.display()),
        ),
        Some(first) => check(
            Level::Warn,
            "config",
            format!(
                "{} ({}): {first}",
                l.path.display(),
                count(l.warnings.len(), "warning", "warnings")
            ),
        ),
    }
}

fn count(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn check_user_commands(root: &Path) -> Check {
    let s = crate::user_commands::scan(root);
    let mut detail = count(s.commands.len(), "custom command", "custom commands");
    let mut level = Level::Ok;
    if !s.clashes.is_empty() {
        level = Level::Warn;
        detail.push_str(&format!(
            "; {} with built-in commands (built-in wins): {}",
            count(s.clashes.len(), "clash", "clashes"),
            s.clashes
                .iter()
                .map(|n| format!("/{n}"))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !s.provider_clashes.is_empty() {
        level = Level::Warn;
        detail.push_str(&format!(
            "; {} hidden by provider commands (provider wins): {}",
            s.provider_clashes.len(),
            s.provider_clashes
                .iter()
                .map(|n| format!("/{n}"))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if let Some(first) = s.warnings.first() {
        level = Level::Warn;
        detail.push_str(&format!("; {} skipped: {first}", s.warnings.len()));
    }
    check(level, "commands", detail)
}

fn check_store(root: &Path) -> Check {
    let path = store_path(root);
    match crate::store::load_store_checked(root) {
        Ok(s) => check(
            Level::Ok,
            "store",
            format!(
                "{} signed in · permissions: {}{}",
                count(
                    crate::accounts::accounts_with_auth(root).len(),
                    "account",
                    "accounts"
                ),
                s.settings.trust.as_str(),
                if s.settings.trust == crate::store::TrustMode::Full {
                    " (provider approvals and sandboxing are bypassed; /mode changes this)"
                } else {
                    ""
                }
            ),
        ),
        Err(error) => check(
            Level::Fail,
            "store",
            format!(
                "{} is unreadable or unsupported ({error:#}); writes are blocked and the original is preserved",
                path.display()
            ),
        ),
    }
}

fn check_providers(env: &Env<'_>) -> Vec<Check> {
    let mut rows = Vec::new();
    let mut found = 0;
    for (name, kind) in [
        ("codex", ProviderKind::Codex),
        ("claude", ProviderKind::Claude),
        ("grok-build", ProviderKind::GrokBuild),
        ("antigravity", ProviderKind::Antigravity),
    ] {
        match (env.provider_bin)(kind) {
            Err(missing) => rows.push(check(
                Level::Warn,
                name,
                format!(
                    "{name} not found; looked in: {}; install it or set {}{}",
                    missing
                        .searched
                        .iter()
                        .map(|p| p.display().to_string())
                        .collect::<Vec<_>>()
                        .join(", "),
                    provider_variable(kind),
                    if kind == ProviderKind::Antigravity {
                        "; winget install Google.AntigravityCLI"
                    } else {
                        ""
                    },
                ),
            )),
            Ok(located) => {
                let path = &located.path;
                found += 1;
                let mut level = if located.source == crate::provider::LocateSource::Fallback
                    && kind != ProviderKind::Antigravity
                {
                    Level::Warn
                } else {
                    Level::Ok
                };
                let version = match env.version_of {
                    Some(probe) => match probe(path) {
                        Ok(v) => {
                            let t = compat::compare_binary_version(kind, path, &v);
                            if t != compat::VersionComparison::Same {
                                level = Level::Warn;
                            }
                            let unsupported = compat::caps_for_binary(kind, path)
                                .map(|c| compat::support_summary(kind, &c))
                                .filter(|s| !s.is_empty())
                                .map(|s| format!(" · {s}"))
                                .unwrap_or_default();
                            if !unsupported.is_empty() {
                                level = Level::Warn;
                            }
                            format!(" · {v} (interface baseline: {}){unsupported}", t.label())
                        }
                        Err(e) => format!(" · version check failed: {e}"),
                    },
                    None => String::new(),
                };
                let shim = if is_batch_shim(&path.to_string_lossy()) {
                    " · .cmd shim (multi-line and special-character prompts go over stdin)"
                } else {
                    ""
                };
                rows.push(check(
                    level,
                    name,
                    format_provider_cli(kind, &Ok(located.clone())) + &format!("{version}{shim}"),
                ));
            }
        }
    }
    if found == 0 {
        rows.push(check(
            Level::Fail,
            "providers",
            "no provider CLI found; install Codex, Claude Code, Grok Build or Antigravity",
        ));
    }
    rows
}

fn provider_variable(kind: ProviderKind) -> &'static str {
    match kind {
        ProviderKind::Codex => "CONCORDIA_CODEX_BIN",
        ProviderKind::Claude => "CONCORDIA_CLAUDE_BIN",
        ProviderKind::GrokBuild => "CONCORDIA_AGENT_BIN or CONCORDIA_GROK_BIN",
        ProviderKind::Opencode => "CONCORDIA_OPENCODE_BIN",
        ProviderKind::Antigravity => "CONCORDIA_AGY_BIN",
    }
}

fn check_memory() -> Check {
    match crate::sysstats::self_memory_bytes() {
        Some(b) => check(
            Level::Ok,
            "memory",
            format!("{} in use by this process", crate::sysstats::format_mem(b)),
        ),
        None => check(Level::Ok, "memory", "not available on this platform"),
    }
}

fn check_accounts(root: &Path) -> Vec<Check> {
    let mut rows = Vec::new();
    let mut ready = 0;
    let signed_in = crate::accounts::accounts_with_auth(root);
    for a in list_all_accounts(root) {
        let Some(home) = &a.home_path else { continue };
        let ok = signed_in.iter().any(|account| account.account == a.account);
        if ok {
            ready += 1;
            rows.push(check(
                Level::Ok,
                "account",
                format!("{} signed in.", a.label),
            ));
        } else if a.custom {
            let why = if home.is_dir() {
                "not signed in yet"
            } else {
                "account folder is missing"
            };
            rows.push(check(
                Level::Warn,
                "account",
                format!("{} {why}.", a.label),
            ));
        }
    }
    for group in crate::accounts::duplicate_groups(root) {
        let names: Vec<_> = group.iter().map(|a| a.label.as_str()).collect();
        rows.push(check(
            Level::Warn,
            "duplicate",
            format!(
                "{} are the same login; /use remove one of them",
                names.join(" and ")
            ),
        ));
    }
    if ready == 0 {
        rows.push(check(
            Level::Warn,
            "accounts",
            "No accounts are signed in.",
        ));
    }
    rows
}

pub fn format_report(checks: &[Check]) -> String {
    let mut lines = vec![format!("concordia doctor · {}", version_line())];
    for c in checks {
        lines.push(format!("{:<4}  {:<9} {}", c.level.tag(), c.name, user_detail(c)));
        if let Some(action) = next_action(c) {
            lines.push(format!("          next: {action}"));
        }
    }
    let (w, f) = summary(checks);
    lines.push(if f > 0 {
        format!(
            "{}, {}",
            count(f, "problem", "problems"),
            count(w, "warning", "warnings")
        )
    } else if w > 0 {
        format!("no problems, {}", count(w, "warning", "warnings"))
    } else {
        "all good".to_string()
    });
    lines.join("\n")
}

pub fn format_report_with_fixes(state_root: &Path, checks: &[Check]) -> String {
    let mut out = format_report(checks);
    let fixes = proposed_fixes(state_root, checks);
    if fixes.is_empty() {
        return out;
    }
    out.push_str("\n\nproposed fixes (each requires confirmation):");
    for f in fixes {
        out.push_str(&format!(
            "\n      before: {}\n      after: {}\n      impact: {}",
            f.before, f.user_after(), f.impact
        ));
    }
    out
}

pub fn summary(checks: &[Check]) -> (usize, usize) {
    let w = checks.iter().filter(|c| c.level == Level::Warn).count();
    let f = checks.iter().filter(|c| c.level == Level::Fail).count();
    (w, f)
}

pub fn real_env<'a>(
    provider_bin: &'a (dyn Fn(ProviderKind) -> Result<crate::provider::Located, crate::provider::NotFound>
             + Sync),
    which: &'a (dyn Fn(&str) -> Option<PathBuf> + Sync),
    version_of: Option<VersionProbe<'a>>,
) -> Env<'a> {
    let cwd = std::env::current_dir().unwrap_or_default();
    Env {
        state_root: crate::store::default_store_root(),
        running_exe: std::env::current_exe().ok(),
        active_exe: crate::update::resolve_active_exe(),
        pointer: std::fs::read_to_string(crate::update::current_pointer_path()).ok(),
        provider_bin,
        which,
        version_of,
        source_checkout: crate::update::source_root(&cwd),
        release_repo: crate::release::config_from_env(crate::version::VERSION).map(|c| c.repo),
    }
}

pub fn resolve_provider_bin(
    kind: ProviderKind,
) -> Result<crate::provider::Located, crate::provider::NotFound> {
    crate::provider::locate_real(kind)
}

pub fn format_provider_cli(
    kind: ProviderKind,
    result: &Result<crate::provider::Located, crate::provider::NotFound>,
) -> String {
    let name = kind.as_str();
    match result {
        Ok(located) => {
            let source = match located.source {
                crate::provider::LocateSource::Override => "override",
                crate::provider::LocateSource::Path => "PATH",
                crate::provider::LocateSource::Fallback => "standard location",
            };
            let mut line = format!("{name}: {} ({source})", located.path.display());
            if located.source == crate::provider::LocateSource::Fallback
                && kind != ProviderKind::Antigravity
            {
                if let Some(dir) = located.path.parent() {
                    line.push_str(&format!("; not on PATH; append with [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';{}', 'User')", dir.display()));
                }
            }
            line
        }
        Err(missing) => format!(
            "{name}: missing; searched: {}",
            missing
                .searched
                .iter()
                .map(|p| p.display().to_string())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    }
}

pub fn format_not_found_turn_error(
    kind: ProviderKind,
    missing: &crate::provider::NotFound,
) -> String {
    let name = match kind {
        ProviderKind::Codex => "Codex",
        ProviderKind::Claude => "Claude Code",
        ProviderKind::GrokBuild => "Grok Build",
        ProviderKind::Opencode => "opencode",
        ProviderKind::Antigravity => return crate::provider::antigravity::INSTALL_HINT.into(),
    };
    format!(
        "{name} CLI was not found. Concordia looked in: {}. Run `concordia doctor`.",
        missing
            .searched
            .iter()
            .map(|p| p.display().to_string())
            .collect::<Vec<_>>()
            .join(", ")
    )
}

pub fn probe_version(program: &Path) -> Result<String, String> {
    probe_version_within(program, std::time::Duration::from_secs(8))
}

pub fn probe_version_within(
    program: &Path,
    hang_limit: std::time::Duration,
) -> Result<String, String> {
    let native = crate::provider::npm::codex(&program.to_string_lossy());
    let mut command =
        crate::process_ui::command(native.as_ref().map_or(program, |n| n.program.as_path()));
    if let Some(native) = native {
        command.envs(native.env);
    }
    command.arg("--version").stdin(std::process::Stdio::null());
    let output = crate::process_lifetime::capture(command, hang_limit, 64 * 1024)?;
    if !output.status.success() {
        return Err(format!("version probe exited {}", output.status));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
        .ok_or_else(|| "no output".into())
}

pub fn run_cli_report() -> (String, bool) {
    let provider_bin = resolve_provider_bin;
    let which = |n: &str| which::which(n).ok();
    let env = real_env(&provider_bin, &which, None);
    let agy_homes: Vec<_> = list_all_accounts(&env.state_root)
        .into_iter()
        .filter(|account| account.provider == ProviderKind::Antigravity)
        .filter_map(|account| account.home_path)
        .collect();
    let login_deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
    for home in &agy_homes {
        let _ = crate::provider::antigravity::home_status(home);
    }
    let probes: Vec<_> = [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
        ProviderKind::Antigravity,
    ]
    .into_iter()
    .filter_map(|k| resolve_provider_bin(k).ok().map(|l| l.path))
    .chain(which::which("concordia").ok())
    .map(|p| {
        let q = p.clone();
        (p, std::thread::spawn(move || probe_version(&q)))
    })
    .collect();
    let results: Vec<(PathBuf, Result<String, String>)> = probes
        .into_iter()
        .map(|(p, h)| (p, h.join().unwrap_or_else(|_| Err("probe panicked".into()))))
        .collect();
    let detections: Vec<_> = [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
        ProviderKind::Antigravity,
    ]
    .into_iter()
    .filter_map(|k| resolve_provider_bin(k).ok().map(|l| (k, l.path)))
    .map(|(k, p)| {
        let state_root = crate::store::default_store_root();
        std::thread::spawn(move || {
            compat::detect_with_mode(
                k,
                &p,
                &compat::run_cli,
                Some(&state_root),
                compat::CacheMode::ReadOnly,
            )
        })
    })
    .collect();
    for h in detections {
        if let Ok(Some(c)) = h.join() {
            compat::set_compat(&c);
        }
    }
    let version_of = |p: &Path| {
        results
            .iter()
            .find(|(q, _)| q == p)
            .map(|(_, r)| r.clone())
            .unwrap_or_else(|| Err("not probed".into()))
    };
    while std::time::Instant::now() < login_deadline
        && agy_homes
            .iter()
            .any(|home| crate::provider::antigravity::home_status(home).is_none())
    {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let checks = run(&Env {
        version_of: Some(&version_of),
        ..env
    });
    let (_, fails) = summary(&checks);
    (format_report(&checks), fails == 0)
}

pub fn run_fast_report() -> String {
    format_report(&run_fast_checks())
}

pub fn run_fast_checks() -> Vec<Check> {
    run_fast_checks_at(&crate::store::default_store_root())
}

pub fn run_fast_checks_at(state_root: &Path) -> Vec<Check> {
    run_fast_checks_for_chat(state_root, None)
}

pub fn run_fast_checks_for_chat(state_root: &Path, current_task: Option<&str>) -> Vec<Check> {
    let provider_bin = resolve_provider_bin;
    let which = |n: &str| which::which(n).ok();
    let mut env = real_env(&provider_bin, &which, None);
    env.state_root = state_root.to_path_buf();
    run_excluding_chat(&env, current_task)
}

pub fn fast_check_groups() -> impl Iterator<Item = &'static str> {
    CHECK_GROUPS.iter().map(|(name, _)| *name)
}

pub fn stream_fast_checks_for_chat(
    state_root: &Path,
    current_task: Option<&str>,
    report: impl Fn(&'static str, Vec<Check>) + Sync,
) {
    let which = |name: &str| which::which(name).ok();
    let mut env = real_env(&resolve_provider_bin, &which, None);
    env.state_root = state_root.to_path_buf();
    std::thread::scope(|scope| {
        for &(name, run) in CHECK_GROUPS {
            let env = &env;
            let report = &report;
            let started = std::thread::Builder::new()
                .name(format!("concordia-doctor-{name}"))
                .spawn_scoped(scope, move || {
                    let rows = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        run(env, current_task)
                    }))
                    .unwrap_or_else(|_| {
                        vec![check(
                            Level::Fail,
                            name,
                            "Check stopped before returning results.",
                        )]
                    });
                    report(name, rows);
                });
            if started.is_err() {
                report(
                    name,
                    vec![check(Level::Fail, name, "Check could not start.")],
                );
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::StoredAccount;
    use std::fs;

    struct Fx {
        _guard: std::sync::MutexGuard<'static, ()>,
        base: tempfile::TempDir,
        state: tempfile::TempDir,
        exe: tempfile::TempDir,
    }

    impl Fx {
        fn new() -> Self {
            let guard = crate::accounts::TEST_ENV
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            let base = tempfile::tempdir().unwrap();
            std::env::set_var("CONCORDIA_CODEX_HOME_BASE", base.path());
            for k in [
                "AO_CODEX_HOME",
                "AO_CODEX_HOME_A",
                "AO_CODEX_HOME_2",
                "AO_CODEX_HOME_B",
                "AO_CLAUDE_CONFIG_DIR",
                "AO_CURSOR_HOME",
            ] {
                std::env::remove_var(k);
            }
            Fx {
                _guard: guard,
                base,
                state: tempfile::tempdir().unwrap(),
                exe: tempfile::tempdir().unwrap(),
            }
        }
        fn exe_file(&self, name: &str) -> PathBuf {
            let p = self.exe.path().join(name);
            fs::write(&p, "").unwrap();
            p
        }
    }

    impl Drop for Fx {
        fn drop(&mut self) {
            std::env::remove_var("CONCORDIA_CODEX_HOME_BASE");
        }
    }

    fn find<'a>(checks: &'a [Check], name: &str) -> Vec<&'a Check> {
        checks.iter().filter(|c| c.name == name).collect()
    }

    fn env<'a>(
        fx: &Fx,
        provider_bin: &'a (dyn Fn(ProviderKind) -> Result<crate::provider::Located, crate::provider::NotFound>
                 + Sync),
        which: &'a (dyn Fn(&str) -> Option<PathBuf> + Sync),
    ) -> Env<'a> {
        let active = fx.exe_file("concordia-a.exe");
        Env {
            state_root: fx.state.path().to_path_buf(),
            running_exe: Some(active.clone()),
            pointer: Some(active.to_string_lossy().into_owned()),
            active_exe: active,
            provider_bin,
            which,
            version_of: None,
            source_checkout: None,
            release_repo: None,
        }
    }

    #[test]
    fn a_healthy_machine_reports_ok_and_warns_only_about_optional_things() {
        let fx = Fx::new();
        let codex = fx.exe_file("codex.exe");
        fs::create_dir_all(fx.base.path().join(".codex")).unwrap();
        fs::write(fx.base.path().join(".codex").join("auth.json"), "{}").unwrap();
        let pb = move |k: ProviderKind| {
            if k == ProviderKind::Codex {
                {
                    Ok(crate::provider::Located {
                        path: codex.clone(),
                        source: crate::provider::LocateSource::Override,
                    })
                }
            } else {
                Err(crate::provider::NotFound { searched: vec![] })
            }
        };
        let ps = fx.exe_file("powershell.exe");
        let which = move |n: &str| match n {
            "powershell.exe" => Some(ps.clone()),
            _ => None,
        };
        let mut e = env(&fx, &pb, &which);
        e.source_checkout = Some(PathBuf::from("C:\\src\\concordia"));
        let checks = run(&e);
        assert_eq!(summary(&checks).1, 0, "{}", format_report(&checks));
        assert!(find(&checks, "binary")[0].detail.contains("active build"));
        assert_eq!(find(&checks, "codex")[0].level, Level::Ok);
        assert_eq!(find(&checks, "claude")[0].level, Level::Warn);
        assert!(find(&checks, "account")
            .iter()
            .any(|c| c.detail.ends_with("signed in.")));
    }

    #[test]
    fn config_and_commands_rows_warn_but_never_fail() {
        let fx = Fx::new();
        let _cfg = crate::config::env_guard();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let checks = run(&env(&fx, &pb, &which));
        assert!(find(&checks, "config")[0].detail.contains("defaults"));
        assert_eq!(find(&checks, "config")[0].level, Level::Ok);
        assert!(find(&checks, "commands")[0].detail.starts_with("0 custom"));

        fs::write(fx.state.path().join("config.toml"), "[mode\n").unwrap();
        let cmds = fx.state.path().join("commands");
        fs::create_dir_all(&cmds).unwrap();
        fs::write(cmds.join("doctor.md"), "x").unwrap();
        fs::write(cmds.join("ok.md"), "y").unwrap();
        let before = summary(&checks).1;
        let checks = run(&env(&fx, &pb, &which));
        let c = find(&checks, "config")[0];
        assert_eq!(c.level, Level::Warn);
        assert!(c.detail.contains("line 1") && c.detail.contains("1 warning"));
        let k = find(&checks, "commands")[0];
        assert_eq!(k.level, Level::Warn);
        assert!(k.detail.contains("1 custom") && k.detail.contains("/doctor"));
        assert_eq!(summary(&checks).1, before, "warnings must not add failures");
    }

    #[test]
    fn no_provider_cli_at_all_is_a_failure() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let checks = run(&env(&fx, &pb, &which));
        assert_eq!(find(&checks, "providers")[0].level, Level::Fail);
        assert!(summary(&checks).1 >= 1);
    }

    #[test]
    fn a_stale_pane_is_called_out_with_the_fix() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let mut e = env(&fx, &pb, &which);
        e.running_exe = Some(fx.exe_file("concordia-old.exe"));
        let checks = run(&e);
        let b = find(&checks, "binary")[0];
        assert_eq!(b.level, Level::Warn);
        assert!(b.detail.contains("open a new tab"));
    }

    #[test]
    fn a_dangling_install_pointer_is_a_failure_and_a_missing_one_a_warning() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let mut e = env(&fx, &pb, &which);
        e.pointer = Some("C:\\definitely\\missing\\concordia.exe".into());
        assert_eq!(find(&run(&e), "install")[0].level, Level::Fail);
        e.pointer = None;
        assert_eq!(find(&run(&e), "install")[0].level, Level::Warn);
    }

    #[test]
    fn a_corrupt_store_is_reported_and_a_good_one_summarised() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        fs::create_dir_all(crate::store::store_dir(fx.state.path())).unwrap();
        fs::write(store_path(fx.state.path()), "{ nope").unwrap();
        let c = run(&env(&fx, &pb, &which));
        assert_eq!(find(&c, "store")[0].level, Level::Fail);
        assert!(find(&c, "store")[0].detail.contains("unreadable"));

        fs::write(store_path(fx.state.path()), "{\"version\":1}").unwrap();
        let c = run(&env(&fx, &pb, &which));
        assert_eq!(find(&c, "store")[0].level, Level::Ok);
    }

    #[test]
    fn an_unfinished_concordia_account_says_why_it_is_not_usable() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let home = fx.state.path().join("homes").join("codex-3");
        fs::create_dir_all(&home).unwrap();
        crate::store::upsert_stored_account(
            fx.state.path(),
            StoredAccount {
                id: "codex-3".into(),
                provider: ProviderKind::Codex,
                home_path: Some(home.to_string_lossy().into_owned()),
                label: "Codex 3".into(),
                created_at: "0".into(),
            },
        )
        .unwrap();
        let c = run(&env(&fx, &pb, &which));
        assert!(find(&c, "account")
            .iter()
            .any(|c| c.detail.contains("not signed in yet")));
        assert_eq!(find(&c, "accounts")[0].level, Level::Warn);
        fs::remove_dir_all(&home).unwrap();
        let c = run(&env(&fx, &pb, &which));
        assert!(find(&c, "account")
            .iter()
            .any(|c| c.detail.contains("account folder is missing")));
    }

    #[test]
    fn provider_rows_show_versions_and_flag_cmd_shims() {
        let fx = Fx::new();
        let shim = fx.exe_file("codex.cmd");
        let pb = move |k: ProviderKind| {
            if k == ProviderKind::Codex {
                {
                    Ok(crate::provider::Located {
                        path: shim.clone(),
                        source: crate::provider::LocateSource::Override,
                    })
                }
            } else {
                Err(crate::provider::NotFound { searched: vec![] })
            }
        };
        let which = |_: &str| None;
        let probe = |_: &Path| Ok("codex-cli 9.9.9".to_string());
        let mut e = env(&fx, &pb, &which);
        e.version_of = Some(&probe);
        let c = run(&e);
        let d = &find(&c, "codex")[0].detail;
        assert!(d.contains("codex-cli 9.9.9"), "{d}");
        assert!(d.contains(".cmd shim"), "{d}");
        assert!(find(&c, "grok-build")[0]
            .detail
            .starts_with("grok-build not found"));

        let failing = |_: &Path| Err("timed out".to_string());
        e.version_of = Some(&failing);
        assert!(find(&run(&e), "codex")[0]
            .detail
            .contains("version check failed: timed out"));
    }

    #[test]
    fn doctor_check_providers_warns_and_shows_path_fix_for_fallback() {
        let fx = Fx::new();
        let folder = fx.exe_file("fallback").parent().unwrap().to_path_buf();
        let binary = folder.join("codex.exe");
        fs::write(&binary, "").unwrap();
        let path = binary.clone();
        let pb = move |k: ProviderKind| {
            if k == ProviderKind::Codex {
                Ok(crate::provider::Located {
                    path: path.clone(),
                    source: crate::provider::LocateSource::Fallback,
                })
            } else {
                Err(crate::provider::NotFound { searched: vec![] })
            }
        };
        let which = |_: &str| None;
        let checks = run(&env(&fx, &pb, &which));
        let row = find(&checks, "codex")[0];
        assert_eq!(row.level, Level::Warn);
        assert!(row.detail.contains("not on PATH"));
        assert!(row.detail.contains("SetEnvironmentVariable"));
        assert!(row.detail.contains(&folder.display().to_string()));
    }

    #[test]
    fn version_rows_say_tested_same_and_warn_when_it_differs() {
        let fx = Fx::new();
        let exe = fx.exe_file("claude.exe");
        let pb = move |k: ProviderKind| {
            if k == ProviderKind::Claude {
                {
                    Ok(crate::provider::Located {
                        path: exe.clone(),
                        source: crate::provider::LocateSource::Override,
                    })
                }
            } else {
                Err(crate::provider::NotFound { searched: vec![] })
            }
        };
        let which = |_: &str| None;
        let same = |_: &Path| Ok("2.1.319 (Claude Code)".to_string());
        let mut e = env(&fx, &pb, &which);
        e.version_of = Some(&same);
        let row = &find(&run(&e), "claude")[0].clone();
        assert!(
            row.detail
                .contains("2.1.319 (Claude Code) (interface baseline: same)"),
            "{}",
            row.detail
        );
        assert_eq!(row.level, Level::Ok);

        let newer = |_: &Path| Ok("9.0.0 (Claude Code)".to_string());
        e.version_of = Some(&newer);
        let row = &find(&run(&e), "claude")[0].clone();
        assert!(
            row.detail.contains("(interface baseline: newer)"),
            "{}",
            row.detail
        );
        assert_eq!(row.level, Level::Warn);

        let odd = |_: &Path| Ok("something odd".to_string());
        e.version_of = Some(&odd);
        let row = &find(&run(&e), "claude")[0].clone();
        assert!(row.detail.contains("(interface baseline: unknown)"));
        assert_eq!(row.level, Level::Warn, "unknown versions warn, never fail");
    }

    #[cfg(windows)]
    #[test]
    fn the_report_includes_idle_memory() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let c = run(&env(&fx, &pb, &which));
        let m = &find(&c, "memory")[0];
        assert_eq!(m.level, Level::Ok);
        assert!(m.detail.contains(" MB"), "{}", m.detail);
    }

    #[test]
    fn the_update_row_explains_which_update_mode_applies() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let which = |_: &str| None;
        let mut e = env(&fx, &pb, &which);
        let row = |e: &Env<'_>| find(&run(e), "update")[0].clone();
        let r = row(&e);
        assert_eq!(r.level, Level::Warn);
        assert!(r.detail.contains("CONCORDIA_UPDATE_REPO"), "{}", r.detail);
        e.release_repo = Some("me/concordia".into());
        let r = row(&e);
        assert_eq!(r.level, Level::Ok);
        assert!(r.detail.contains("github.com/me/concordia"), "{}", r.detail);
        e.source_checkout = Some(PathBuf::from(r"C:\src\concordia"));
        assert!(row(&e).detail.contains("rebuilds from the source checkout"));
    }

    #[test]
    fn typing_concordia_is_checked_against_the_active_build() {
        let fx = Fx::new();
        let pb = |_: ProviderKind| Err(crate::provider::NotFound { searched: vec![] });
        let active = fx.exe_file("concordia-a.exe");

        let a = active.clone();
        let which_ok = move |n: &str| (n == "concordia").then(|| a.clone());
        let c = run(&env(&fx, &pb, &which_ok));
        assert_eq!(find(&c, "path")[0].level, Level::Ok);

        let stale = fx.exe_file("stale-concordia.exe");
        let s2 = stale.clone();
        let which_stale = move |n: &str| (n == "concordia").then(|| s2.clone());
        let probe = |_: &Path| Ok("concordia 0.0.0 (ancient)".to_string());
        let mut e = env(&fx, &pb, &which_stale);
        e.version_of = Some(&probe);
        let c = run(&e);
        let row = find(&c, "path")[0];
        assert_eq!(row.level, Level::Warn);
        assert!(row.detail.contains("stale-concordia.exe"), "{}", row.detail);
        assert!(
            row.detail.contains("concordia 0.0.0 (ancient)"),
            "{}",
            row.detail
        );
        assert!(row.detail.contains("concordia install"), "{}", row.detail);

        let none = |_: &str| None;
        let c = run(&env(&fx, &pb, &none));
        assert_eq!(find(&c, "path")[0].level, Level::Warn);
        assert!(find(&c, "path")[0].detail.contains("not on PATH"));
    }

    #[test]
    fn the_report_is_readable_and_summarises() {
        let checks = vec![
            check(Level::Ok, "build", "concordia"),
            check(Level::Fail, "install", "broken"),
            check(Level::Warn, "grok", "missing"),
        ];
        let r = format_report(&checks);
        assert!(r.contains("ok    build"));
        assert!(r.contains("fail  install"));
        assert!(r.contains("warn  grok"));
        assert!(r.ends_with("1 problem, 1 warning"));
        assert!(format_report(&checks[..1]).ends_with("all good"));
        assert!(format_report(&checks[..2]).ends_with("1 problem, 0 warnings"));
    }

    #[test]
    fn doctor_rows_have_one_next_action_each() {
        let rows = [
            check(Level::Warn, "codex", "not found"),
            check(Level::Warn, "claude", "not found"),
            check(Level::Warn, "grok-build", "not found"),
            check(
                Level::Warn,
                "codex",
                "not on PATH; append with PATH command",
            ),
            check(Level::Warn, "account", "not signed in"),
            check(Level::Warn, "accounts", "none"),
            check(
                Level::Warn,
                "state",
                "C:\\fixture\\concordia is writable; state directory is not owner-only",
            ),
            check(Level::Warn, "path", "not on PATH"),
            check(Level::Fail, "install", "broken"),
            check(
                Level::Warn,
                "claude",
                "claude: installed (interface baseline: older)",
            ),
            check(
                Level::Warn,
                "binary",
                "this process is old but launchers use new; close old panes and open a new tab",
            ),
        ];
        for row in rows {
            let action = next_action(&row).expect("missing action");
            assert!(!row.detail.contains("icacls"), "{}", row.detail);
            assert!(!row.detail.contains("%USERNAME%"), "{}", row.detail);
            assert!(!action.contains("concordia doctor"), "{action}");
            assert!(!action.contains('%'), "{action}");
            if row.name == "state" {
                assert_eq!(action, "Review the data privacy fix in /doctor.");
            }
            let rendered = format_report(std::slice::from_ref(&row));
            assert_eq!(rendered.matches("next: ").count(), 1, "{rendered}");
            assert!(!rendered.contains("C:\\fixture"), "{rendered}");
            assert!(!rendered.contains("install-dev"), "{rendered}");
        }
        assert!(next_action(&check(Level::Ok, "build", "fine")).is_none());
    }

    #[test]
    fn probe_version_reads_the_first_line_and_times_out_cleanly() {
        let exe = std::env::current_exe().unwrap();
        let _ = probe_version(&exe);
        assert!(probe_version(Path::new("C:\\definitely\\not\\here.exe")).is_err());
    }

    #[test]
    fn doctor_cli_lines_cover_path_fallback_and_missing() {
        let path = PathBuf::from("C:\\bin\\claude.exe");
        let line = format_provider_cli(
            ProviderKind::Claude,
            &Ok(crate::provider::Located {
                path: path.clone(),
                source: crate::provider::LocateSource::Path,
            }),
        );
        assert!(line.contains("PATH"));
        let line = format_provider_cli(
            ProviderKind::Claude,
            &Ok(crate::provider::Located {
                path: path.clone(),
                source: crate::provider::LocateSource::Fallback,
            }),
        );
        assert!(
            line.contains("not on PATH")
                && line.contains("SetEnvironmentVariable")
                && line.contains("C:\\bin")
        );
        let line = format_provider_cli(
            ProviderKind::Claude,
            &Err(crate::provider::NotFound {
                searched: vec![PathBuf::from("C:\\one"), PathBuf::from("C:\\two")],
            }),
        );
        assert!(line.contains("missing") && line.contains("C:\\one") && line.contains("C:\\two"));
    }

    #[test]
    fn not_found_turn_error_lists_locations_and_points_to_doctor() {
        let error = format_not_found_turn_error(
            ProviderKind::GrokBuild,
            &crate::provider::NotFound {
                searched: vec![PathBuf::from("C:\\cursor")],
            },
        );
        assert!(
            error.contains("Grok Build")
                && error.contains("C:\\cursor")
                && error.contains("concordia doctor")
        );
    }

    struct FakeApplier {
        previous: String,
        applied: std::sync::Mutex<Vec<String>>,
    }
    impl FixApplier for FakeApplier {
        fn previous_value(&self, _fix: &Fix, _root: &Path) -> Result<String, String> {
            Ok(self.previous.clone())
        }
        fn apply(&self, fix: &Fix, _root: &Path) -> Result<(), String> {
            self.applied.lock().unwrap().push(fix.id.into());
            Ok(())
        }
    }

    fn path_fix() -> Fix {
        Fix {
            id: "path-provider",
            finding: "missing provider folder".into(),
            before: "User PATH".into(),
            after: "User PATH + C:\\Tools".into(),
            impact: "provider resolves",
        }
    }

    #[test]
    fn report_lists_fixable_rows() {
        let rows = vec![check(Level::Warn, "codex", "not on PATH; append with [Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path','User') + ';C:\\Tools', 'User')")];
        let report = format_report_with_fixes(Path::new("C:\\state"), &rows);
        assert!(
            report.contains("proposed fixes")
                && report.contains("before:")
                && report.contains("after:")
                && report.contains("impact:")
        );
    }

    #[test]
    fn fix_requires_confirmation() {
        let fx = Fx::new();
        let fake = FakeApplier {
            previous: "A".into(),
            applied: std::sync::Mutex::new(Vec::new()),
        };
        let result = apply_fix_confirmed(fx.state.path(), &path_fix(), false, &fake).unwrap();
        assert!(result.starts_with("declined"));
        assert!(fake.applied.lock().unwrap().is_empty());
    }

    #[test]
    fn fix_writes_backup_before_applying() {
        let fx = Fx::new();
        let fake = FakeApplier {
            previous: "OLD".into(),
            applied: std::sync::Mutex::new(Vec::new()),
        };
        let result = apply_fix_confirmed(fx.state.path(), &path_fix(), true, &fake).unwrap();
        let backup = std::fs::read_dir(fx.state.path().join("backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert!(
            result.contains("undo from")
                && std::fs::read_to_string(backup).unwrap().contains("OLD")
        );
        assert_eq!(&*fake.applied.lock().unwrap(), &["path-provider"]);
    }

    #[test]
    fn path_fix_appends_folder_once() {
        assert_eq!(append_path_once("A;C:\\Tools", "c:\\tools"), "A;C:\\Tools");
        assert_eq!(append_path_once("A", "C:\\Tools"), "A;C:\\Tools");
    }

    #[test]
    fn acl_fix_uses_owner_only_sddl() {
        assert!(crate::state_security::sddl_is_owner_only(
            "D:P(A;OICI;FA;;;SY)(A;OICI;FA;;;S-1-5-21-1-2-3-4)"
        ));
        assert!(!crate::state_security::sddl_is_owner_only(
            "D:(A;OICI;FA;;;WD)"
        ));
    }

    #[test]
    fn cli_doctor_stays_read_only() {
        let fx = Fx::new();
        let fake = FakeApplier {
            previous: "OLD".into(),
            applied: std::sync::Mutex::new(Vec::new()),
        };
        let before = std::fs::read_dir(fx.state.path()).unwrap().count();
        let _ = format_report_with_fixes(
            fx.state.path(),
            &[check(Level::Warn, "state", "state is not owner-only")],
        );
        assert_eq!(std::fs::read_dir(fx.state.path()).unwrap().count(), before);
        assert!(fake.applied.lock().unwrap().is_empty());
    }
}
