use super::*;
use crate::file_links;
#[path = "file_actions.rs"]
mod actions;

impl App {
    pub(super) fn open_web_link(&mut self, url: String) {
        if !crate::inbox::media::web_target(&url) {
            self.flash("unsupported link destination");
            return;
        }
        self.open_host_target(url, "link");
    }

    pub(super) fn open_host_target(&mut self, target: String, label: &'static str) {
        self.open_checked_target(label, move || Ok((None, target.into())));
    }

    pub(super) fn open_inbox_video(&mut self, item: crate::inbox::Item, index: usize) {
        self.open_checked_target("video", move || {
            crate::inbox::media::stage_video(&item, index)
                .map(|(staging, path)| (Some(staging), crate::workspace_paths::display_path(&path)))
        });
    }

    fn open_checked_target(
        &mut self,
        label: &'static str,
        target: impl FnOnce() -> Result<(Option<tempfile::TempDir>, PathBuf), String> + Send + 'static,
    ) {
        #[cfg(test)]
        {
            match target() {
                Ok((_staging, target)) => {
                    self.flash(format!("opened {label} {}", target.display()))
                }
                Err(error) => self.flash(format!("Could not open {label}: {error}")),
            }
        }
        #[cfg(not(test))]
        {
            let opener = std::env::var_os("CONCORDIA_OPENER");
            if opener.is_none() && std::env::var_os("CONCORDIA_TEST_CONTROL").is_some() {
                match target() {
                    Ok((_staging, target)) => {
                        self.flash(format!("opened {label} {}", target.display()))
                    }
                    Err(error) => self.flash(format!("Could not open {label}: {error}")),
                }
                return;
            }
            if self.file_jobs.len() >= 8 {
                self.flash("file launchers are busy");
                return;
            }
            let (tx, rx) = mpsc::unbounded_channel();
            self.file_jobs.push(rx);
            let video_launches = self.video_launches.clone();
            tokio::task::spawn_blocking(move || {
                let result = target().and_then(|(staging, target)| {
                    let result = (|| {
                        if let Some(opener) = opener {
                            let executable = which::which(opener).map_err(|e| e.to_string())?;
                            if cfg!(windows)
                                && !executable
                                    .extension()
                                    .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
                            {
                                return Err("configured opener must be an executable".into());
                            }
                            let status = std::process::Command::new(executable)
                                .args(["start", label])
                                .arg(&target)
                                .stdin(std::process::Stdio::null())
                                .stdout(std::process::Stdio::null())
                                .stderr(std::process::Stdio::null())
                                .status()
                                .map_err(|e| e.to_string())?;
                            return status
                                .success()
                                .then_some(())
                                .ok_or_else(|| format!("opener exited: {status}"));
                        }
                        open_with_system(&target)
                    })();
                    if result.is_ok() {
                        if let Some(staging) = staging {
                            video_launches.lock().unwrap().push(staging);
                        }
                    }
                    result
                });
                let _ = tx.send(match result {
                    Ok(()) => format!("{label} opened"),
                    Err(error) => format!("Could not open {label}: {error}"),
                });
            });
        }
    }

    pub(super) fn scroll_input(&mut self, hits: &Hits, delta: isize) {
        let width = hits.areas.input_text_w.max(1);
        let (row, col) = self.editor.cursor_pos(width);
        let height = hits.areas.input.height.max(1) as usize;
        let max = self.editor.layout(width).len().saturating_sub(height);
        self.input_scroll = self.input_scroll.saturating_add_signed(delta).min(max);
        self.input_scroll_anchor = Some((self.editor.revision(), row, col, width));
    }

    pub(super) fn open_file_candidate(&mut self, candidate: file_links::Candidate, preview: bool) {
        self.open_file_candidate_from(candidate, preview, self.cwd.clone());
    }

    pub(super) fn open_file_candidate_from(
        &mut self,
        candidate: file_links::Candidate,
        preview: bool,
        base: PathBuf,
    ) {
        let file = match file_links::resolve(&candidate, &base) {
            Ok(file) => file,
            Err(error) => {
                self.flash(error);
                return;
            }
        };
        let action = self.default_file_action();
        self.perform_file_action(file, action, base);
        if action == crate::file_open::FileAction::Preview && preview {
            if let Some(id) = self.workspace.focused {
                self.workspace.preview(id, true);
            }
        }
    }

    fn launch_external_file_candidate(&mut self, candidate: file_links::Candidate) {
        match file_links::resolve(&candidate, &self.cwd) {
            Ok(file) => {
                self.perform_file_action(
                    file,
                    crate::file_open::FileAction::Editor,
                    self.cwd.clone(),
                );
            }
            Err(error) => self.flash(error),
        }
    }
    pub(super) fn file_command(&mut self, reference: &str, external: bool, preview: bool) {
        let reference = reference.trim().trim_matches(['"', '`']);
        let reference = reference.strip_prefix('@').unwrap_or(reference);
        let path = Path::new(reference);
        let path = if path.is_absolute() {
            path.to_path_buf()
        } else {
            self.cwd.join(path)
        };
        if path.is_dir() && !external {
            self.related_files.browse(path);
            self.request_related_files();
            self.build_related_files_picker();
            return;
        }
        if let Some(explicit) = file_links::explicit_reference(reference) {
            match file_links::resolve_explicit(&explicit, &self.cwd) {
                Ok(file) => {
                    if external {
                        self.perform_file_action(
                            file,
                            crate::file_open::FileAction::Editor,
                            self.cwd.clone(),
                        );
                    } else {
                        self.perform_file_action(
                            file,
                            crate::file_open::FileAction::Preview,
                            self.cwd.clone(),
                        );
                    }
                }
                Err(error) => self.flash(error),
            }
            return;
        }
        let mut candidates = file_links::candidates(reference);
        candidates.sort_by_key(|c| std::cmp::Reverse(c.range.len()));
        if let Some(candidate) = candidates
            .into_iter()
            .filter(|c| c.range.start == 0 || c.markdown)
            .find(|c| file_links::resolve(c, &self.cwd).is_ok())
        {
            if external {
                self.launch_external_file_candidate(candidate);
            } else {
                match file_links::resolve(&candidate, &self.cwd) {
                    Ok(file) => {
                        self.perform_file_action(
                            file,
                            crate::file_open::FileAction::Preview,
                            self.cwd.clone(),
                        );
                        if preview {
                            if let Some(id) = self.workspace.focused {
                                self.workspace.preview(id, true);
                            }
                        }
                    }
                    Err(error) => self.flash(error),
                }
            }
        } else {
            self.push_system("file not found; use /open path/to/file");
        }
    }

    pub(super) fn poll_file_jobs(&mut self) -> bool {
        let mut messages = Vec::new();
        self.file_jobs.retain_mut(|rx| {
            while let Ok(message) = rx.try_recv() {
                messages.push(message);
            }
            !rx.is_closed()
        });
        let received = !messages.is_empty();
        for message in messages {
            self.flash(message);
        }
        received
    }
}

#[cfg(all(windows, test))]
#[test]
fn inbox_review_shell_launch_runs_in_a_com_apartment() {
    with_shell_apartment(|| {
        use windows_sys::Win32::System::Com::{
            CoGetApartmentType, APTTYPEQUALIFIER_NONE, APTTYPE_CURRENT, APTTYPE_MAINSTA,
            APTTYPE_STA,
        };
        let mut apartment = APTTYPE_CURRENT;
        let mut qualifier = APTTYPEQUALIFIER_NONE;
        let result = unsafe { CoGetApartmentType(&mut apartment, &mut qualifier) };
        assert!(result >= 0, "COM apartment unavailable: {result:#x}");
        assert!(matches!(apartment, APTTYPE_STA | APTTYPE_MAINSTA));
        Ok(())
    })
    .unwrap();
}

#[cfg(windows)]
fn with_shell_apartment(
    call: impl FnOnce() -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    std::thread::Builder::new()
        .name("system-opener".into())
        .spawn(move || {
            use windows_sys::Win32::System::Com::{
                CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
            };
            struct Apartment;
            impl Drop for Apartment {
                fn drop(&mut self) {
                    unsafe { CoUninitialize() };
                }
            }
            let result = unsafe {
                CoInitializeEx(
                    std::ptr::null(),
                    (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
                )
            };
            if result < 0 {
                return Err(format!(
                    "system opener could not initialize COM: {result:#x}"
                ));
            }
            let _apartment = Apartment;
            call()
        })
        .map_err(|error| error.to_string())?
        .join()
        .map_err(|_| "system opener stopped".to_string())?
}

#[cfg(all(windows, not(test)))]
fn open_with_system(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let target: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let open = [b'o' as u16, b'p' as u16, b'e' as u16, b'n' as u16, 0];
    with_shell_apartment(move || {
        let result = unsafe {
            windows_sys::Win32::UI::Shell::ShellExecuteW(
                std::ptr::null_mut(),
                open.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL,
            )
        } as isize;
        (result > 32)
            .then_some(())
            .ok_or_else(|| format!("system opener returned {result}"))
    })
}

#[cfg(all(not(windows), not(test)))]
fn open_with_system(path: &Path) -> Result<(), String> {
    let mut command = if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else {
        let mut command = std::process::Command::new("gio");
        command.arg("open");
        command
    };
    let status = command
        .arg(path)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|e| e.to_string())?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| format!("system opener exited: {status}"))
}
