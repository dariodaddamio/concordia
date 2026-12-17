use super::{
    changelog_sections, changes_between, compare_stamps, grouped, valid_stamp, PreviewLine,
};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::Path;

#[derive(Clone, Copy, Deserialize, Serialize)]
pub enum Problem {
    Failed,
    Cancelled,
}

impl Problem {
    pub fn from_error(error: &anyhow::Error, cancelled: bool) -> Self {
        if cancelled || error.to_string() == "cancelled" {
            Self::Cancelled
        } else {
            Self::Failed
        }
    }

    fn title(self) -> &'static str {
        match self {
            Self::Failed => "Last update failed",
            Self::Cancelled => "Last update was cancelled",
        }
    }
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
struct Build {
    stamp: String,
    revision: String,
}

impl Build {
    fn current() -> Self {
        Self {
            stamp: crate::version::BUILD_STAMP.into(),
            revision: crate::version::BUILD_REV.into(),
        }
    }

    fn label(&self) -> String {
        let revision = self.revision.split('+').next().unwrap_or_default();
        if revision.is_empty() {
            self.stamp.clone()
        } else {
            format!("{} ({revision})", self.stamp)
        }
    }
}

#[derive(Deserialize, Serialize)]
struct State {
    last_started: Build,
    previous_stamp: Option<String>,
    pending_problem: Option<Problem>,
}

impl State {
    fn read(root: &Path) -> io::Result<Option<Self>> {
        let file = match File::open(root.join("update-notice.json")) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let mut data = Vec::new();
        file.take(4097).read_to_end(&mut data)?;
        if data.len() > 4096 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "update state is too large",
            ));
        }
        serde_json::from_slice(&data)
            .map(Some)
            .map_err(io::Error::from)
    }

    fn write(&self, root: &Path) -> io::Result<()> {
        crate::state_io::write_atomic(&root.join("update-notice.json"), &serde_json::to_vec(self)?)
    }
}

pub enum Startup {
    Welcome,
    Notice(Vec<PreviewLine>),
    Unchanged,
}

pub fn on_start(root: &Path) -> io::Result<Startup> {
    fs::create_dir_all(root)?;
    crate::state_io::with_lock(&root.join("update-notice.lock"), || {
        let current = Build::current();
        let saved = State::read(root)?;
        let migrated = saved.is_none();
        let previous = saved.or_else(|| from_startup_log(root));
        let Some(mut state) = previous else {
            State {
                last_started: current,
                previous_stamp: None,
                pending_problem: None,
            }
            .write(root)?;
            return Ok(Startup::Welcome);
        };
        if compare_stamps(&current.stamp, &state.last_started.stamp).is_lt() {
            return Ok(Startup::Unchanged);
        }

        let updated = current != state.last_started;
        if updated {
            state.previous_stamp = Some(std::mem::replace(&mut state.last_started, current).stamp);
        }
        let problem = state.pending_problem.take();
        if updated || problem.is_some() || migrated {
            state.write(root)?;
        }

        let mut lines = Vec::new();
        if updated {
            lines.push(PreviewLine::Title(format!(
                "Updated to {}",
                state.last_started.label()
            )));
        }
        if let Some(problem) = problem {
            lines.push(PreviewLine::Title(problem.title().into()));
            lines.push(PreviewLine::Text("Open /update to try again.".into()));
        }
        if updated {
            lines.extend(changes(
                state.previous_stamp.as_deref(),
                &state.last_started.stamp,
            ));
        }
        Ok(if lines.is_empty() {
            Startup::Unchanged
        } else {
            Startup::Notice(lines)
        })
    })
}

pub fn record_outcome(root: &Path, problem: Option<Problem>) {
    let result = crate::state_io::with_lock(&root.join("update-notice.lock"), || {
        if let Some(mut state) =
            State::read(root)?.filter(|state| state.last_started == Build::current())
        {
            if problem.is_some() || state.pending_problem.is_some() {
                state.pending_problem = problem;
                state.write(root)?;
            }
        }
        Ok(())
    });
    if let Err(error) = result {
        crate::logging::warn(&format!("Could not save update outcome: {error}"));
    }
}

pub fn whats_new(root: &Path) -> io::Result<Vec<PreviewLine>> {
    let current = Build::current();
    let previous = State::read(root)?
        .filter(|state| state.last_started == current)
        .and_then(|state| state.previous_stamp);
    let mut lines = vec![PreviewLine::Title(format!("Build {}", current.label()))];
    lines.extend(changes(previous.as_deref(), &current.stamp));
    Ok(lines)
}

fn changes(previous: Option<&str>, stamp: &str) -> Vec<PreviewLine> {
    let sections = changelog_sections(include_str!("../../../../CHANGELOG.md"));
    let mut lines = match previous {
        Some(previous) => changes_between(&sections, previous, stamp),
        None => grouped(&sections, |section| section == stamp),
    };
    if lines.is_empty() {
        lines.push(PreviewLine::Text(
            "No changelog entries for this build.".into(),
        ));
    }
    lines
}

fn from_startup_log(root: &Path) -> Option<State> {
    let active = crate::logging::log_path(root);
    let resolved = fs::canonicalize(root).ok()?;
    let mut last = None;
    let mut owner = String::new();
    for path in [active.with_extension("log.1"), active] {
        if !super::regular_owned_file(&path, &resolved) {
            continue;
        }
        let Some(data) = read_log_tail(&path) else {
            continue;
        };
        for line in String::from_utf8_lossy(&data).lines() {
            let Some((pid, event)) = line
                .split_once(" pid=")
                .and_then(|(_, s)| s.split_once(' '))
            else {
                continue;
            };
            if let Some(build) = logged_build(event) {
                last = Some(State {
                    last_started: build,
                    previous_stamp: None,
                    pending_problem: None,
                });
                pid.clone_into(&mut owner);
            } else if let Some(state) = last.as_mut().filter(|_| pid == owner) {
                if event == "update-cancelled" {
                    state.pending_problem = Some(Problem::Cancelled);
                } else if event.starts_with("update-failed ") {
                    state.pending_problem = Some(Problem::Failed);
                } else if event.starts_with("update-installed ") {
                    state.pending_problem = None;
                }
            }
        }
    }
    last
}

fn read_log_tail(path: &Path) -> Option<Vec<u8>> {
    const LIMIT: u64 = 1024 * 1024;
    let mut file = File::open(path).ok()?;
    let offset = file.metadata().ok()?.len().saturating_sub(LIMIT);
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut data = Vec::new();
    file.take(LIMIT).read_to_end(&mut data).ok()?;
    if offset > 0 {
        let start = data.iter().position(|&b| b == b'\n')? + 1;
        data.drain(..start);
    }
    Some(data)
}

fn logged_build(event: &str) -> Option<Build> {
    let (_, rest) = event.strip_prefix("start concordia ")?.split_once(" (")?;
    let (identity, _) = rest.split_once(") exe=")?;
    let (stamp, revision) = identity.split_once(", ").unwrap_or((identity, ""));
    (stamp.len() <= 32
        && valid_stamp(stamp)
        && revision.len() <= 64
        && revision.bytes().all(|b| b.is_ascii_hexdigit() || b == b'+'))
    .then(|| Build {
        stamp: stamp.into(),
        revision: revision.into(),
    })
}
