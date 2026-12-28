//! One-shot command `file-search`: reads one JSON request from stdin, answers with one line and
//! ends. A program without it greets with `hello` instead, which tells the server it cannot.
//! Only Windows is supported: Spotlight on macOS and the indexers of Linux desktops have other rules.

use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};

pub const COMMAND: &str = "file-search";

/// Handled in this order. Folders are absolute paths with a drive letter.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Request {
    /// Take back the rule for exactly this folder.
    release: Vec<String>,
    /// Add a rule that leaves this folder out, unless it is left out already.
    exclude: Vec<String>,
    read: Vec<String>,
}

#[derive(Debug, Serialize)]
struct Folder {
    path: String,
    searched: bool,
    /// This call made the rule that leaves it out.
    added: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code, reason = "each platform makes only some of these")]
enum Problem {
    /// The Windows Search service does not run.
    Off,
    Refused,
    Unsupported,
}

#[derive(Debug, Default, Serialize)]
struct Answer {
    /// What Windows says about every folder of `exclude` and `read` after the changes.
    folders: Vec<Folder>,
    #[serde(skip_serializing_if = "Option::is_none")]
    problem: Option<Problem>,
    /// The error code of Windows, for the log.
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
}

#[derive(Serialize)]
struct Event {
    #[serde(rename = "type")]
    event_type: &'static str,
    #[serde(flatten)]
    answer: Answer,
}

pub fn run() -> io::Result<()> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let request = serde_json::from_str::<Request>(&input)?;
    let mut writer = io::stdout().lock();
    serde_json::to_writer(
        &mut writer,
        &Event {
            event_type: "fileSearch",
            answer: answer(request),
        },
    )?;
    writer.write_all(b"\n")?;
    writer.flush()
}

#[cfg(not(windows))]
fn answer(request: Request) -> Answer {
    let _ = (request.release, request.exclude, request.read);
    Answer {
        problem: Some(Problem::Unsupported),
        ..Answer::default()
    }
}

#[cfg(any(windows, test))]
fn folder_url(folder: &str) -> String {
    format!(
        "file:///{}\\",
        folder.replace('/', "\\").trim_end_matches('\\')
    )
}

/// Tells a service that is off from one that refuses, by the error of its first call.
#[cfg(any(windows, test))]
fn problem_of(code: u32) -> Problem {
    match code {
        // Service disabled, not started, start failed; server not registered or not started;
        // RPC server unavailable.
        0x8007_0422 | 0x8007_0426 | 0x8007_041D | 0x8004_0154 | 0x8008_0005 | 0x8007_06BA => {
            Problem::Off
        }
        _ => Problem::Refused,
    }
}

#[cfg(windows)]
fn answer(request: Request) -> Answer {
    let mut answer = Answer::default();
    if let Err(error) = windows_search::handle(&request, &mut answer.folders) {
        let code = error.code().0 as u32;
        answer.problem = Some(problem_of(code));
        answer.code = Some(format!("{code:#010X}"));
    }
    answer
}

#[cfg(windows)]
mod windows_search {
    use super::{Folder, Request, folder_url};
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED, CoCreateInstance,
        CoInitializeEx,
    };
    use windows::Win32::System::Search::{
        CSearchManager, ISearchCrawlScopeManager, ISearchManager,
    };
    use windows::core::{HSTRING, Result, w};

    /// Does what it can and returns the first error, so one bad folder does not stop the others.
    pub fn handle(request: &Request, folders: &mut Vec<Folder>) -> Result<()> {
        // SAFETY: COM is initialized for this thread, and the process ends right after.
        let scope = unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
            let manager: ISearchManager = CoCreateInstance(
                &CSearchManager,
                None,
                CLSCTX_INPROC_SERVER | CLSCTX_LOCAL_SERVER,
            )?;
            manager
                .GetCatalog(w!("SystemIndex"))?
                .GetCrawlScopeManager()?
        };
        let mut result = Ok(());
        let mut changed = false;
        for folder in &request.release {
            match release(&scope, folder) {
                Ok(()) => changed = true,
                Err(error) => result = result.and(Err(error)),
            }
        }
        let mut added = Vec::new();
        for folder in &request.exclude {
            match exclude(&scope, folder) {
                Ok(true) => added.push(folder),
                Ok(false) => {}
                Err(error) => result = result.and(Err(error)),
            }
        }
        if changed || !added.is_empty() {
            // SAFETY: a plain call on a live interface.
            result = result.and(unsafe { scope.SaveAll() });
        }
        for folder in request.exclude.iter().chain(&request.read) {
            match searched(&scope, folder) {
                Ok(searched) => folders.push(Folder {
                    path: folder.clone(),
                    searched,
                    added: added.contains(&folder),
                }),
                Err(error) => result = result.and(Err(error)),
            }
        }
        result
    }

    fn searched(scope: &ISearchCrawlScopeManager, folder: &str) -> Result<bool> {
        // SAFETY: the URL outlives the call.
        unsafe { scope.IncludedInCrawlScope(&HSTRING::from(folder_url(folder))) }
            .map(|included| included.as_bool())
    }

    fn release(scope: &ISearchCrawlScopeManager, folder: &str) -> Result<()> {
        let url = HSTRING::from(folder_url(folder));
        // SAFETY: the URL outlives the calls.
        unsafe {
            if scope.RemoveScopeRule(&url).is_ok() {
                return Ok(());
            }
            // A person may have taken the rule away already, which looks like a refusal. A rule
            // that was just made can be removed, unless Windows does refuse.
            scope.AddUserScopeRule(&url, false, false, 0)?;
            scope.RemoveScopeRule(&url)
        }
    }

    fn exclude(scope: &ISearchCrawlScopeManager, folder: &str) -> Result<bool> {
        if !searched(scope, folder)? {
            return Ok(false);
        }
        let url = HSTRING::from(folder_url(folder));
        // SAFETY: the URL outlives the calls.
        unsafe {
            // Overriding would delete the rules a person made for folders inside this one.
            let has_rules_inside = scope.HasChildScopeRule(&url)?.as_bool();
            scope.AddUserScopeRule(&url, false, !has_rules_inside, 0)?;
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_folders_as_windows_search_expects_them() {
        let expected = r"file:///C:\Users\x\dev\project\";
        assert_eq!(folder_url(r"C:\Users\x\dev\project"), expected);
        assert_eq!(folder_url("C:/Users/x/dev/project/"), expected);
    }

    #[test]
    fn tells_a_stopped_service_from_a_refusal() {
        assert_eq!(problem_of(0x8007_0422), Problem::Off);
        assert_eq!(problem_of(0x8007_0005), Problem::Refused);
    }
}
