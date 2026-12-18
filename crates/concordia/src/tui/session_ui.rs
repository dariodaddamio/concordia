use super::*;

pub(super) const HISTORY_OMITTED: &str = "Older messages hidden:";

fn history_limit_notice(
    hidden: usize,
    source_truncated: bool,
    details_shortened: bool,
    provider: ProviderKind,
    account: &str,
    session: &str,
) -> String {
    let shortened = if details_shortened {
        " Some message or tool details were shortened to fit display limits."
    } else {
        ""
    };
    let mib = |n: u64| n / (1024 * 1024);
    if hidden > 0 {
        let beyond = if source_truncated {
            " The oldest source content also lies beyond the native read limit."
        } else {
            ""
        };
        return format!(
            "Older messages hidden: {hidden}; display limit is {} messages / {} MiB, and native source reads stop at {} MiB. Press Ctrl+E to load an older page from this same chat.{beyond}{shortened} Earlier messages remain saved in the original native source.",
            crate::native_history::HISTORY_MESSAGES,
            mib(crate::native_history::HISTORY_TEXT_BYTES as u64),
            mib(crate::native_history::HISTORY_NATIVE_BYTES),
        );
    }
    if source_truncated {
        return format!(
            "The oldest messages are beyond the {} MiB native read limit and cannot be loaded here. They remain in the original {}/{account}/{session} native source; `concordia chat read` uses the same bound, so open the chat in the provider's own client to read them.{shortened}",
            mib(crate::native_history::HISTORY_NATIVE_BYTES),
            provider.as_str(),
        );
    }
    format!(
        "All older messages from this chat's native source are loaded (display pages are {} messages / {} MiB).{shortened}",
        crate::native_history::HISTORY_MESSAGES,
        mib(crate::native_history::HISTORY_TEXT_BYTES as u64),
    )
}

fn history_source_access_notice(
    account: &str,
    session: &str,
    provider: ProviderKind,
    older: bool,
) -> String {
    let binding = format!("{}/{account}/{session}", provider.as_str());
    let tool_limit = "Tool history remains bounded by the native tool-card display policy; the original native tool history is unchanged.";
    let source = if older {
        format!("Older source messages for {binding}: press Ctrl+E to open the bounded native-source reader.")
    } else {
        format!("Native source for {binding}.")
    };
    if provider == ProviderKind::GrokBuild {
        format!("{source} Grok Build restoration is text-only; tool calls/details are not reconstructed. {tool_limit}")
    } else {
        format!("{source} {tool_limit}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grok_build_history_source_notice_describes_text_only_restoration() {
        for older in [false, true] {
            let notice =
                history_source_access_notice("account", "session", ProviderKind::GrokBuild, older);
            assert!(notice.contains("grok-build/account/session"), "{notice}");
            assert!(
                notice.contains("Grok Build restoration is text-only"),
                "{notice}"
            );
        }
    }
}

#[derive(Default)]
pub(super) struct State {
    pub title: Option<String>,
    pub(super) resume_request: Option<ResumeRequest>,
    next: u64,
    pending: Option<u64>,
    jobs: Vec<Load>,
    pub(super) memory_pending: Option<u64>,
    pub(super) memory_screen: Option<u64>,
    memory_jobs: Vec<(u64, std::sync::mpsc::Receiver<Result<String, String>>)>,
    older_cursor: Option<crate::native_history::Anchor>,
    older_job: Option<OlderJob>,
}

pub(super) struct ResumeRequest {
    pub account: String,
    pub session: String,
    pub task: Option<String>,
    pub key: super::chat_ownership::Key,
    pub workspace: Option<PathBuf>,
}

struct Load {
    generation: u64,
    provider: ProviderKind,
    account: String,
    home: PathBuf,
    expected_session: Option<String>,
    restoring: bool,
    verify_workspace: bool,
    rx: std::sync::mpsc::Receiver<
        Result<crate::chat_cli::History, crate::chat_cli::HistoryOpenError>,
    >,
}

struct OlderJob {
    generation: u64,
    provider: ProviderKind,
    account: String,
    home: PathBuf,
    session: String,
    rx: std::sync::mpsc::Receiver<Result<crate::chat_cli::History, String>>,
}

impl State {
    pub fn loading(&self) -> bool {
        self.pending.is_some()
    }
    pub fn invalidate(&mut self) {
        self.resume_request = None;
        self.pending = None;
        self.memory_pending = None;
        self.memory_screen = None;
        self.older_job = None;
        self.older_cursor = None;
    }
    #[cfg(test)]
    pub fn reading(&self) -> bool {
        !self.jobs.is_empty()
    }
}

impl App {
    pub(super) fn show_fork_parent(&mut self) {
        let (Some(id), Some(home)) = (self.native_session_id.as_deref(), self.home_path.as_deref())
        else {
            return;
        };
        let Ok(binding) =
            crate::native_memory::Binding::new(self.provider, &self.account, home, id)
        else {
            return;
        };
        if let Some(parent) = crate::chat_library::fork_parent(&self.state_root, &binding) {
            let notice = format!("Forked from {parent}");
            if !self
                .messages
                .iter()
                .any(|message| message.role == MsgRole::System && message.text == notice)
            {
                self.push_system(notice);
            }
        }
    }

    pub(super) fn older_history_source_available(&self) -> bool {
        self.messages.iter().any(|message| {
            message.role == MsgRole::System
                && message.text.starts_with(HISTORY_OMITTED)
                && self.native_session_id.is_some()
                && self.session_ui.older_cursor.is_some()
        })
    }

    pub(super) fn open_older_history_source(&mut self) {
        let (Some(session), Some(_home)) = (self.native_session_id.clone(), self.home_path.clone())
        else {
            self.flash("native source is not bound to this chat");
            return;
        };
        if self.session_ui.older_job.is_some() {
            self.flash("older native history is still loading");
            return;
        }
        let Some(before) = self.session_ui.older_cursor else {
            self.flash("no older native history remains in this chat");
            return;
        };
        let root = self.state_root.clone();
        let account = self.account.clone();
        let provider = self.provider;
        let worker_account = account.clone();
        let worker_session = session.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        if std::thread::Builder::new()
            .name("concordia-older-history".into())
            .spawn(move || {
                let _ = tx.send(crate::chat_cli::read_history_page(
                    &root,
                    &worker_account,
                    provider,
                    &worker_session,
                    before,
                ));
            })
            .is_err()
        {
            self.flash("could not start older native history reader");
            return;
        }
        self.session_ui.next = self.session_ui.next.wrapping_add(1);
        self.session_ui.older_job = Some(OlderJob {
            generation: self.session_ui.next,
            provider,
            account,
            home: self.home_path.clone().unwrap(),
            session,
            rx,
        });
    }

    pub(super) fn reload_restored_history(&mut self, session: &str) {
        let Some(home) = self.home_path.clone() else {
            return;
        };
        let root = self.state_root.clone();
        let account = self.account.clone();
        let provider = self.provider;
        let requested = session.to_owned();
        let worker_session = requested.clone();
        let worker_account = account.clone();
        let (tx, rx) = std::sync::mpsc::channel();
        if let Err(error) = std::thread::Builder::new()
            .name("concordia-restored-history".into())
            .spawn(move || {
                let _ = tx.send(crate::chat_cli::read_history_in_workspace(
                    &root,
                    &worker_account,
                    provider,
                    &worker_session,
                    None,
                ));
            })
        {
            self.push_system(format!(
                "Saved conversation kept; history refresh unavailable: {error}"
            ));
            return;
        }
        self.session_ui.next = self.session_ui.next.wrapping_add(1);
        let generation = self.session_ui.next;
        self.session_ui.pending = Some(generation);
        self.session_ui.jobs.push(Load {
            generation,
            provider,
            account,
            home,
            expected_session: self.native_session_id.clone(),
            restoring: true,
            verify_workspace: false,
            rx,
        });
    }

    pub(super) fn poll_memory(&mut self) -> bool {
        let mut changed = false;
        let mut i = 0;
        while i < self.session_ui.memory_jobs.len() {
            let result = match self.session_ui.memory_jobs[i].1.try_recv() {
                Ok(r) => r,
                Err(std::sync::mpsc::TryRecvError::Empty) => {
                    i += 1;
                    continue;
                }
                Err(_) => Err("memory reader stopped".into()),
            };
            let (generation, _) = self.session_ui.memory_jobs.swap_remove(i);
            if self.session_ui.memory_pending != Some(generation) {
                continue;
            }
            self.session_ui.memory_pending = None;
            changed = true;
            let output = crate::chat_cli::terminal_safe(
                &result.unwrap_or_else(|e| format!("memory unavailable: {e}")),
            );
            if self.session_ui.memory_screen == Some(generation) {
                if self
                    .picker
                    .as_ref()
                    .is_some_and(|picker| picker.kind == PickerKind::Related)
                {
                    self.update_preview = Some(crate::update::UpdatePreview {
                        history: Vec::new(),
                        history_expanded: false,
                        lines: output
                            .lines()
                            .map(|line| crate::update::PreviewLine::Text(line.into()))
                            .collect(),
                        install_available: false,
                        release_url: None,
                    });
                }
            } else if self.session_ui.memory_screen.is_none()
                && !self
                    .picker
                    .as_ref()
                    .is_some_and(|picker| picker.kind == PickerKind::Related)
            {
                self.push_system(output);
            }
        }
        changed
    }

    pub(super) fn ensure_session_title(&mut self, prompt: &str) {
        if self.session_ui.title.is_none() {
            let title = crate::session_titles::title_from_prompt(prompt);
            if !title.is_empty() {
                self.session_chip = Some(title.clone());
                self.session_ui.title = Some(title);
            }
        }
        self.persist_session_title();
    }

    pub(super) fn persist_session_title(&mut self) {
        if let (Some(title), Some(id), Some(home)) = (
            &self.session_ui.title,
            &self.native_session_id,
            &self.home_path,
        ) {
            if let Err(error) = crate::session_titles::set_if_absent(
                &self.state_root,
                self.provider,
                &self.account,
                home,
                id,
                title,
            ) {
                self.flash(format!("session title could not be saved: {error}"));
            }
        }
    }

    pub(super) fn rename_session(&mut self, raw: &str) -> bool {
        if self.is_home_tab() {
            self.flash("Home tabs can't be renamed");
            return false;
        }
        let title = crate::session_titles::sanitize(raw);
        if let (Some(id), Some(home)) = (&self.native_session_id, &self.home_path) {
            if let Err(error) = crate::session_titles::set(
                &self.state_root,
                self.provider,
                &self.account,
                home,
                id,
                title.as_deref(),
            ) {
                self.flash(format!("Chat title was not changed: {error}"));
                return false;
            }
        }
        self.session_ui.title = title;
        self.session_chip = self.session_ui.title.clone();
        true
    }

    pub(super) fn request_resume_session(&mut self, account: &str, id: &str) -> bool {
        self.request_resume_session_in_workspace(account, id, None)
    }

    pub(super) fn request_resume_session_in_workspace(
        &mut self,
        account: &str,
        id: &str,
        workspace: Option<&Path>,
    ) -> bool {
        let key = match super::chat_ownership::Key::for_resume(&self.state_root, account, id) {
            Ok(key) => key,
            Err(error) => {
                if !super::landing::show_status(self, &error) {
                    self.push_system(format!("resume unavailable: {error}"));
                }
                return false;
            }
        };
        self.session_ui.resume_request = Some(ResumeRequest {
            account: account.into(),
            session: id.into(),
            task: None,
            key,
            workspace: workspace.map(Path::to_path_buf),
        });
        true
    }

    #[cfg(test)]
    pub(super) fn resume_session(&mut self, account: &str, id: &str) -> bool {
        self.resume_session_in_workspace(account, id, None)
    }

    pub(super) fn resume_session_in_workspace(
        &mut self,
        account: &str,
        id: &str,
        workspace: Option<PathBuf>,
    ) -> bool {
        let verify_workspace = workspace.is_some();
        if self.busy {
            self.flash("finish or cancel the active turn before resuming");
            return false;
        }
        if self.session_ui.jobs.len() >= 2 {
            self.flash("previous history reads are finishing; try resume again shortly");
            return false;
        }
        let Some(target) = get_account(&self.state_root, account) else {
            self.push_system("resume failed: account is no longer registered");
            return false;
        };
        let Some(home) = target.home_path.clone() else {
            self.push_system("resume failed: account has no native home");
            return false;
        };
        if let Err(error) = self.preserve_questions_before_new_task() {
            self.flash(format!(
                "Resume paused: {error}; pending clarifications retained"
            ));
            return false;
        }
        if let Err(error) = select_account(&self.state_root, account) {
            self.push_system(format!("resume account switch failed: {error}"));
            return false;
        }
        self.refresh_binding();
        let root = self.state_root.clone();
        let worker_account = account.to_string();
        let worker_id = id.to_string();
        let provider = target.provider;
        let (tx, rx) = std::sync::mpsc::channel();
        if let Err(error) = std::thread::Builder::new()
            .name("concordia-resume-history".into())
            .spawn(move || {
                let _ = tx.send(crate::chat_cli::read_history_in_workspace(
                    &root,
                    &worker_account,
                    provider,
                    &worker_id,
                    workspace.as_deref(),
                ));
            })
        {
            self.native_session_id = None;
            self.push_system(format!("could not start history reader: {error}"));
            return false;
        }
        super::landing::close(self);
        self.continuation.invalidate();
        self.keep.turn_recovery_notice = false;
        self.session_ui.next = self.session_ui.next.wrapping_add(1);
        let generation = self.session_ui.next;
        self.session_ui.pending = Some(generation);
        self.session_ui.title =
            crate::session_titles::get(&self.state_root, provider, account, &home, id);
        self.session_chip = self.session_ui.title.clone();
        self.native_session_id = Some(id.to_string());
        self.task_id = None;
        self.native_sources.clear();
        self.remember_native_source();
        let checkpoint_cleared = self.save_turn_checkpoint(true);
        self.need_context_pack = false;
        self.prior_provider = provider;
        self.prior_account = self.account.clone();
        self.prior_home = home
            .canonicalize()
            .ok()
            .map(|home| home.to_string_lossy().into_owned());
        self.native_owner = None;
        self.deleg.change_conversation();
        self.messages.clear();
        self.related_files.reset();
        self.questions.clear();
        self.native_agents = native_agents::State::default();
        self.activity = activity::Activity::default();
        self.expanded_activity = false;
        self.view = TranscriptView::default();
        self.clear_selections();
        self.usage_block = None;
        self.live_cards.clear();
        self.live_text.clear();
        self.live_thinking.clear();
        self.streamed_text_committed = false;
        self.session_input = 0;
        self.session_output = 0;
        self.session_cost = 0.0;
        self.pause_queue();
        self.thread = crate::threads::start(&self.state_root);
        self.thread_meta_done = false;
        if !checkpoint_cleared {
            self.push_system("could not clear the previous unfinished-request record; it has been kept for recovery");
        }
        self.push_system("Loading recent messages for the selected session…");
        if crate::usage::peek_cached_usage_for_model(
            &self.state_root,
            provider,
            account,
            &home,
            Some(&self.model),
        )
        .is_some_and(|usage| usage.exhausted)
        {
            self.push_system("This account's recorded usage is exhausted. You can still read this chat. Use /use to choose another account, /model to choose a model, or /usage refresh to check the limit before sending.");
        }
        self.session_ui.jobs.push(Load {
            generation,
            provider,
            account: account.into(),
            home,
            expected_session: Some(id.into()),
            restoring: false,
            verify_workspace,
            rx,
        });
        true
    }

    pub(super) fn poll_session_history(&mut self) -> bool {
        let mut changed = false;
        if let Some(job) = self.session_ui.older_job.take() {
            if job.generation != self.session_ui.next
                || self.provider != job.provider
                || self.account != job.account
                || self.home_path.as_ref() != Some(&job.home)
                || self.native_session_id.as_deref() != Some(&job.session)
            {
                changed = true;
            } else {
                match job.rx.try_recv() {
                    Ok(Ok(history)) => {
                        let meta = Some(self.reply_meta());
                        let cursor = self.provider == ProviderKind::GrokBuild;
                        let loaded = history.messages.len();
                        for message in history.messages.into_iter().rev() {
                            let text = if cursor
                                && matches!(message.role.as_str(), "user" | "assistant")
                            {
                                format!("[Grok Build restored history · text-only; tool history not reconstructed]\n{}", message.text)
                            } else {
                                message.text
                            };
                            self.messages.insert(
                                1,
                                ChatLine {
                                    role: match message.role.as_str() {
                                        "user" => MsgRole::User,
                                        "thinking" => MsgRole::Thinking,
                                        "card" => MsgRole::Card,
                                        _ => MsgRole::Assistant,
                                    },
                                    text,
                                    card: message.card,
                                    meta: if message.role != "user" {
                                        meta.clone()
                                    } else {
                                        None
                                    },
                                },
                            );
                        }
                        self.view.scroll = usize::MAX;
                        self.session_ui.older_cursor = history.next_cursor;
                        let remaining = history.hidden_messages;
                        let exhausted = history.next_cursor.is_none();
                        let (provider, account, session) = (
                            self.provider,
                            self.account.clone(),
                            self.native_session_id.clone().unwrap_or_default(),
                        );
                        if let Some(notice) = self.messages.iter_mut().find(|message| {
                            message.role == MsgRole::System
                                && message.text.starts_with(HISTORY_OMITTED)
                        }) {
                            notice.text = history_limit_notice(
                                remaining,
                                history.source_truncated,
                                history.details_shortened,
                                provider,
                                &account,
                                &session,
                            );
                        }
                        if exhausted {
                            let notice =
                                history_source_access_notice(&account, &session, provider, false);
                            if let Some(line) = self.messages.iter_mut().find(|message| {
                                message.role == MsgRole::System
                                    && message.text.starts_with("Older source messages for ")
                            }) {
                                line.text = notice;
                            }
                        }
                        let next = if !exhausted {
                            format!(
                                "{remaining} hidden messages remain; press Ctrl+E for the next page."
                            )
                        } else if history.source_truncated {
                            "Older content lies beyond the 8 MiB native read limit.".to_string()
                        } else {
                            "No older native history remains.".to_string()
                        };
                        self.push_system(format!("Loaded {} older native-source messages · same {}/{}/{} binding. {next}", loaded, self.provider.as_str(), self.account, self.native_session_id.as_deref().unwrap_or("unknown")));
                        changed = true;
                    }
                    Ok(Err(error)) => {
                        self.push_system(format!("Older native history unavailable: {error}"));
                        changed = true;
                    }
                    Err(std::sync::mpsc::TryRecvError::Empty) => {
                        self.session_ui.older_job = Some(job);
                    }
                    Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                        self.push_system("Older native history reader stopped unexpectedly");
                        changed = true;
                    }
                }
            }
        }
        let mut i = 0;
        while i < self.session_ui.jobs.len() {
            let result = match self.session_ui.jobs[i].rx.try_recv() {
                Ok(result) => result,
                Err(std::sync::mpsc::TryRecvError::Empty) => {
                    i += 1;
                    continue;
                }
                Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                    Err(crate::chat_cli::HistoryOpenError {
                        message: "history reader stopped unexpectedly".into(),
                        workspace_unverified: self.session_ui.jobs[i].verify_workspace,
                    })
                }
            };
            let job = self.session_ui.jobs.swap_remove(i);
            if self.session_ui.pending != Some(job.generation) {
                continue;
            }
            if self.provider != job.provider
                || self.account != job.account
                || self.home_path.as_ref() != Some(&job.home)
                || self.native_session_id != job.expected_session
            {
                self.session_ui.pending = None;
                changed = true;
                let notice = "History loading stopped because the account or native session changed. Select the intended chat again.";
                if let Some(message) = self.messages.iter_mut().find(|message| {
                    message.role == MsgRole::System
                        && message.text == "Loading recent messages for the selected session…"
                }) {
                    message.text = notice.into();
                } else {
                    self.push_system(notice);
                }
                continue;
            }
            self.session_ui.pending = None;
            changed = true;
            let unfinished_prompt = (job.restoring && self.keep.turn_recovery_notice)
                .then(|| self.continuation.pending_text().map(str::to_owned))
                .flatten();
            if job.restoring {
                if let Err(error) = &result {
                    if error.message == crate::native_memory::PRINT_MODE_HISTORY {
                        self.push_system(error.message.clone());
                    } else {
                        self.push_system(format!(
                            "Saved conversation kept; native history unavailable: {}",
                            error.message
                        ));
                    }
                    continue;
                }
                if result
                    .as_ref()
                    .is_ok_and(|history| history.messages.is_empty())
                    && self
                        .messages
                        .iter()
                        .any(|message| matches!(message.role, MsgRole::User | MsgRole::Assistant))
                {
                    self.push_system("Saved conversation kept; the native source contains no readable messages yet.");
                    continue;
                }
            }
            let pending_notices = if job.restoring {
                self.messages
                    .iter()
                    .filter(|message| {
                        message.role == MsgRole::System && message.text != HISTORY_OMITTED
                    })
                    .cloned()
                    .collect()
            } else {
                self.messages.split_off(1.min(self.messages.len()))
            };
            let pending_usage = self
                .usage_block
                .take()
                .and_then(|index| index.checked_sub(1));
            self.messages.clear();
            self.related_files.reset();
            self.view = TranscriptView::default();
            match result {
                Ok(history) => {
                    if self.session_ui.title.is_none() {
                        let source = history.title.as_deref().or_else(|| {
                            history
                                .messages
                                .iter()
                                .find(|message| message.role == "user")
                                .map(|message| message.text.as_str())
                        });
                        if let Some(source) = source {
                            self.ensure_session_title(source);
                        }
                        if self.session_ui.title.is_none() {
                            if let Some(source) = history
                                .messages
                                .iter()
                                .find(|message| message.role == "user")
                            {
                                self.ensure_session_title(&source.text);
                            }
                        }
                    }
                    let count = history.messages.len();
                    self.session_ui.older_cursor = history.next_cursor;
                    let older = history.next_cursor.is_some();
                    if history.truncated {
                        self.push_system(history_limit_notice(
                            history.hidden_messages,
                            history.source_truncated,
                            history.details_shortened,
                            job.provider,
                            &job.account,
                            self.native_session_id.as_deref().unwrap_or_default(),
                        ));
                        self.push_system(history_source_access_notice(
                            &job.account,
                            self.native_session_id.as_deref().unwrap_or_default(),
                            job.provider,
                            older,
                        ));
                    } else if job.provider == ProviderKind::GrokBuild {
                        self.push_system(history_source_access_notice(
                            &job.account,
                            self.native_session_id.as_deref().unwrap_or_default(),
                            job.provider,
                            false,
                        ));
                        if !job.restoring {
                            self.push_system(format!(
                                "Resumed · {count} messages loaded. Scroll up to review the conversation."
                            ));
                        }
                    } else if !job.restoring {
                        self.push_system(format!("Resumed · {count} messages loaded. Scroll up to review the conversation."));
                    }
                    let meta = Some(self.reply_meta());
                    for message in history.messages {
                        let mut text = message.text;
                        if job.provider == ProviderKind::GrokBuild
                            && matches!(message.role.as_str(), "user" | "assistant")
                        {
                            text = format!(
                                "[Grok Build restored history · text-only; tool history not reconstructed]\n{text}"
                            );
                        }
                        self.messages.push(ChatLine {
                            role: match message.role.as_str() {
                                "user" => MsgRole::User,
                                "thinking" => MsgRole::Thinking,
                                "card" => MsgRole::Card,
                                _ => MsgRole::Assistant,
                            },
                            text,
                            card: message.card,
                            meta: if message.role != "user" {
                                meta.clone()
                            } else {
                                None
                            },
                        });
                        if let Some(card) = self
                            .messages
                            .last()
                            .and_then(|message| message.card.as_ref())
                        {
                            self.native_agents.record(card, self.messages.len() - 1);
                        }
                    }
                    if count == 0 {
                        self.push_system(
                            "No readable messages were found in the selected native session.",
                        );
                    }
                    self.show_fork_parent();
                }
                Err(error) => {
                    if error.workspace_unverified {
                        self.native_session_id = None;
                        self.native_usage_session = None;
                        self.native_sources.clear();
                        self.session_ui.title = None;
                        self.session_chip = None;
                        self.push_system(format!(
                            "Could not resume the selected chat ({})",
                            error.message
                        ));
                    } else {
                        self.push_system(format!(
                            "Session selected; previous messages unavailable: {}",
                            error.message
                        ));
                    }
                }
            }
            if let Some(prompt) = unfinished_prompt {
                let already_last = self
                    .messages
                    .iter()
                    .rev()
                    .find(|message| message.role == MsgRole::User)
                    .is_some_and(|message| message.text == prompt);
                if !already_last {
                    self.messages.push(ChatLine {
                        role: MsgRole::User,
                        text: prompt,
                        card: None,
                        meta: None,
                    });
                }
            }
            let notice_offset = self.messages.len();
            self.messages.extend(pending_notices);
            self.usage_block = pending_usage.map(|index| notice_offset + index);
            self.view.follow_tail();
        }
        changed
    }
}
