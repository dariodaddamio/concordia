use super::super::*;

impl App {
    pub(in crate::tui) fn can_steer_draft(&self) -> bool {
        self.busy
            && !self.cancel_requested
            && !self.questions.waiting()
            && self.pending_steer.is_none()
            && self.images.count() == 0
            && !self.editor.text().trim().is_empty()
            && !self.editor.text().trim_start().starts_with('/')
            && self
                .cancel_handle
                .as_ref()
                .is_some_and(|handle| handle.can_steer())
    }

    fn poll_steer(&mut self) -> bool {
        let Some(pending) = self.pending_steer.as_mut() else {
            return false;
        };
        let result = match pending.response.try_recv() {
            Ok(result) => result,
            Err(tokio::sync::oneshot::error::TryRecvError::Empty) => return false,
            Err(_) => {
                Err("Steering was not confirmed; check native history before resending".into())
            }
        };
        let pending = self.pending_steer.take().unwrap();
        if pending.conversation != self.deleg.d.conversation_id() {
            return true;
        }
        match result {
            Ok(()) => {
                self.commit_live_thinking();
                self.commit_live_text();
                self.remember_prompt(&pending.prompt);
                self.push_user(pending.prompt.clone());
                if self.composer_value() == pending.prompt {
                    self.editor.clear();
                    self.clear_selections();
                }
                self.persist_draft_now();
                self.flash("Message added to the running Codex turn");
            }
            Err(error) => self.flash(format!("{error}; your draft is kept")),
        }
        true
    }

    pub(in crate::tui) fn question_origin(&self) -> questions::Origin {
        questions::Origin {
            provider: self.provider,
            account: self.account.clone(),
            session: self.native_session_id.clone(),
        }
    }

    pub(in crate::tui) fn question_identity(&self, text: &str) -> String {
        use sha2::{Digest, Sha256};
        let run = self
            .native_owner
            .as_ref()
            .map(|owner| owner.run_id.as_str())
            .unwrap_or(self.deleg.d.conversation_id());
        format!("{run}:{:x}", Sha256::digest(text.as_bytes()))
    }

    fn offer_question(&mut self, text: &str) {
        let origin = self.question_origin();
        let id = self.question_identity(text);
        let _ = self.questions.offer_owned(text, false, origin, id);
        if self.questions.waiting() && self.composer_value().is_empty() && self.queue.edit.is_none()
        {
            self.questions.focused = true;
            self.questions.auto_focused = true;
        }
    }

    pub(in crate::tui) fn apply_progress(&mut self, ev: TurnProgress) {
        match ev {
            TurnProgress::Question(request) => {
                if !self.busy
                    || self.cancel_requested
                    || self.native_owner.as_ref() != Some(&request.owner)
                    || request.owner.conversation_id != self.deleg.d.conversation_id()
                    || self
                        .native_session_id
                        .as_deref()
                        .is_some_and(|id| id != request.session_id)
                {
                    request.acknowledge(Err(
                        "the originating task/session is no longer active".into()
                    ));
                    return;
                }
                if self.native_session_id.is_none() {
                    self.apply_progress(TurnProgress::Session(request.session_id.clone()));
                }
                let text = serde_json::json!({"questions":request.questions}).to_string();
                let id = self.question_identity(&text);
                let origin = questions::Origin {
                    provider: request.owner.provider,
                    account: request.owner.account.clone(),
                    session: Some(request.session_id.clone()),
                };
                let inserted = self.questions.offer_owned(&text, true, origin, id.clone());
                match inserted {
                    Err(error) => request.acknowledge(Err(error)),
                    Ok(inserted) => match self.persist_draft_checked() {
                        Ok(()) => request.acknowledge(Ok(())),
                        Err(error) => {
                            if inserted {
                                self.questions.remove_owned(&id);
                            }
                            self.mirror_recovery_snapshot();
                            request.acknowledge(Err(error.to_string()));
                        }
                    },
                }
            }
            TurnProgress::Artifact(record) => {
                if self.native_owner.as_ref() == Some(&record.owner)
                    && record.owner.conversation_id == self.deleg.d.conversation_id()
                {
                    self.commit_live_thinking();
                    self.commit_live_text();
                    if !artifacts::record_live(self, &record) {
                        self.push_card(record.card());
                    }
                }
            }
            TurnProgress::Interaction(request) => {
                if self.cancel_requested
                    || !self.busy
                    || !self
                        .native_owner
                        .as_ref()
                        .is_some_and(|owner| request.is_owned_by(owner))
                {
                    request.invalidate();
                    return;
                }
                let plan = matches!(
                    request.kind(),
                    crate::provider::interaction::NativeInteraction::PlanApproval { .. }
                );
                let codex_review = matches!(
                    request.kind(),
                    crate::provider::interaction::NativeInteraction::CodexPermission { .. }
                );
                if codex_review {
                    let evidence = self
                        .messages
                        .iter()
                        .rev()
                        .filter_map(|message| message.card.as_ref())
                        .find(|card| Some(card.id.as_str()) == request.params["itemId"].as_str())
                        .and_then(|card| card.detail.as_deref())
                        .unwrap_or("");
                    let detail = format!(
                        "{evidence}\n\nNative request:\n{}",
                        serde_json::to_string_pretty(&request.params).unwrap_or_default()
                    );
                    self.push_card(StreamCard {
                        id: format!(
                            "native-review:{}:{}",
                            request.envelope().connection_id,
                            request.envelope().request_id
                        ),
                        title: "Native action awaiting your review".into(),
                        detail: Some(detail),
                        status: CardStatus::Running,
                    });
                    if self.picker.is_none() && self.activity.detail.is_none() {
                        self.activity.open(self.messages.len() - 1);
                    }
                }
                if plan {
                    self.push_card(StreamCard {
                        id: format!(
                            "native-plan:{}:{}",
                            request.envelope().connection_id,
                            request.envelope().request_id
                        ),
                        title: "Plan awaiting your review".into(),
                        detail: Some(format!(
                            "{}\n\n{}\n\nTasks:\n{}",
                            request.params["overview"].as_str().unwrap_or(""),
                            request.params["plan"].as_str().unwrap_or(""),
                            serde_json::to_string_pretty(&request.params["todos"])
                                .unwrap_or_default()
                        )),
                        status: CardStatus::Running,
                    });
                    if self.picker.is_none() && self.activity.detail.is_none() {
                        self.activity.open(self.messages.len() - 1);
                    }
                }
                self.questions.offer_native(
                    *request,
                    !plan && !codex_review && self.editor.text().is_empty(),
                );
                self.persist_draft_now();
            }
            TurnProgress::Session(id) => {
                inbox_ui::remember_chat_run(self, &id);
                self.native_usage_session = Some(id.clone());
                self.native_session_id = Some(id);
                self.remember_native_source();
                self.save_turn_checkpoint(false);
                self.persist_session_title();
                if let (Some(task_id), Some(session_id)) =
                    (self.task_id.clone(), self.native_session_id.clone())
                {
                    let map = self
                        .thread_id()
                        .map(|thread_id| crate::store::TaskMapPointer {
                            version: 2,
                            thread_id: thread_id.to_owned(),
                        });
                    if let Err(error) = crate::store::record_task_session(
                        &self.state_root,
                        &task_id,
                        self.session_ui.title.as_deref().unwrap_or("untitled task"),
                        &self.cwd.to_string_lossy(),
                        self.provider,
                        &self.account,
                        &session_id,
                        map,
                    ) {
                        self.flash(format!("task link could not be saved: {error}"));
                    }
                }
            }
            TurnProgress::Forked { parent, child } => {
                self.apply_progress(TurnProgress::Session(child.clone()));
                self.save_turn_checkpoint(true);
                self.push_system(format!("Forked from {parent}"));
                let summary = crate::sessions::SessionSummary {
                    account: self.account.clone(),
                    provider: self.provider,
                    session_id: child,
                    cwd: Some(self.cwd.to_string_lossy().into_owned()),
                    preview: self.session_ui.title.clone(),
                    modified_ms: landing::library::now_ms(),
                    user_messages: 1,
                };
                let result = self
                    .home_path
                    .as_ref()
                    .ok_or_else(|| "native home is unavailable".to_owned())
                    .and_then(|home| {
                        crate::native_memory::Binding::new(
                            self.provider,
                            &self.account,
                            home,
                            &summary.session_id,
                        )
                    })
                    .and_then(|binding| {
                        crate::chat_library::change(
                            &self.state_root,
                            &binding,
                            &summary,
                            crate::chat_library::Change::ForkedFrom(parent),
                        )
                    });
                if let Err(error) = result {
                    self.push_system(format!(
                        "Fork opened, but its source link could not be saved: {error}"
                    ));
                }
            }
            TurnProgress::Commands {
                owner,
                session_id,
                commands,
            } => {
                if self.busy
                    && !self.cancel_requested
                    && self.native_owner.as_ref() == Some(&owner)
                    && self.native_session_id.as_deref() == Some(session_id.as_str())
                {
                    let previous = self
                        .palette_entries()
                        .get(self.palette.selected)
                        .map(|entry| {
                            (
                                entry.command.clone(),
                                entry.custom,
                                entry.provider,
                                entry.shared,
                            )
                        });
                    self.provider_commands = Some(palette::SessionCommands {
                        owner,
                        home_path: self.home_path.clone(),
                        cwd: self.cwd.clone(),
                        session_id,
                        commands,
                    });
                    if let Some(previous) = previous {
                        if let Some(index) = self.palette_entries().iter().position(|entry| {
                            (
                                entry.command.as_str(),
                                entry.custom,
                                entry.provider,
                                entry.shared,
                            ) == (previous.0.as_str(), previous.1, previous.2, previous.3)
                        }) {
                            self.palette.selected = index;
                        } else {
                            self.palette.dismissed = true;
                        }
                    }
                }
            }
            TurnProgress::Thinking(t) => {
                self.clear_idle_notice();
                self.commit_live_text();
                self.phase = Phase::Thinking;
                crate::provider::turn::append_visible_text(&mut self.live_thinking, &t);
                if !t.ends_with('\n') {
                    crate::provider::turn::append_visible_text(&mut self.live_thinking, "\n");
                }
            }
            TurnProgress::ThinkingDelta(t) => {
                self.clear_idle_notice();
                self.commit_live_text();
                self.phase = Phase::Thinking;
                crate::provider::turn::append_visible_text(&mut self.live_thinking, &t);
            }
            TurnProgress::Text(t) => {
                self.clear_idle_notice();
                self.commit_live_thinking();
                self.phase = Phase::Writing;
                crate::provider::turn::append_visible_text(&mut self.live_text, &t);
                if !t.ends_with('\n') {
                    crate::provider::turn::append_visible_text(&mut self.live_text, "\n");
                }
            }
            TurnProgress::TextDelta(t) => {
                self.clear_idle_notice();
                self.commit_live_thinking();
                self.phase = Phase::Writing;
                crate::provider::turn::append_visible_text(&mut self.live_text, &t);
            }
            TurnProgress::TextBoundary => {
                if !self.cancel_requested && !self.queue.dispatch.is_explicit() {
                    let question = self.live_text.clone();
                    self.offer_question(&question);
                }
                self.commit_live_text();
            }
            TurnProgress::Card(card) => {
                self.clear_idle_notice();
                self.commit_live_thinking();
                self.commit_live_text();
                self.phase = if card.status == CardStatus::Running {
                    Phase::Tool(card.title.clone())
                } else {
                    Phase::Waiting
                };
                let id = card.id.clone();
                upsert_card(&mut self.live_cards, card);
                if let Some(merged) = self.live_cards.iter().find(|c| c.id == id).cloned() {
                    self.push_card(merged);
                }
            }
            TurnProgress::Notice(n) => self.push_system(n),
            TurnProgress::Idle {
                provider, minutes, ..
            } => {
                let text = format!(
                    "No output from {} for {}. Esc cancels; click here (or press Ctrl+K) for options.",
                    Self::idle_provider_name(provider),
                    text::format_count(minutes, "minute", "minutes")
                );
                if let Some(line) = self.messages.iter_mut().find(|line| {
                    line.meta
                        .as_ref()
                        .is_some_and(|(_, label)| label == "__concordia_idle_notice__")
                }) {
                    line.text = text;
                } else {
                    self.messages.push(ChatLine {
                        role: MsgRole::System,
                        text,
                        card: None,
                        meta: Some((provider, "__concordia_idle_notice__".into())),
                    });
                    self.idle_notice = Some(provider);
                }
            }
            TurnProgress::ChatReferences { maps, notices } => {
                self.show_chat_refs(chatref::Expansion {
                    maps,
                    notices,
                    ..Default::default()
                });
            }
            TurnProgress::Error(e) => {
                if !is_cli_noise_block(&e) {
                    if self.continuation.errors.len() < 12 {
                        self.continuation
                            .errors
                            .push(e.chars().take(2000).collect());
                    }
                    self.push_system(e);
                }
            }
            TurnProgress::Usage(u) => {
                self.turn_usage.update_snapshot(&u);
            }
        }
    }
    pub(in crate::tui) fn commit_live_text(&mut self) {
        let text = std::mem::take(&mut self.live_text);
        if !text.trim().is_empty() {
            self.push_assistant(text.trim().to_string());
            self.streamed_text_committed = true;
        }
    }
    pub(in crate::tui) fn commit_live_thinking(&mut self) {
        let raw = std::mem::take(&mut self.live_thinking);
        let text = visible_reasoning(&raw).to_owned();
        if !text.is_empty() {
            let meta = Some(self.reply_meta());
            self.messages.push(ChatLine {
                role: MsgRole::Thinking,
                text,
                card: None,
                meta,
            });
        }
    }
    pub(in crate::tui) fn record_tokens(
        &mut self,
        usage: &crate::provider::stream_cards::TurnUsage,
        outcome: &TurnOutcome,
    ) {
        let owner = self
            .native_accounting_owner
            .as_ref()
            .or(self.native_owner.as_ref());
        let provider = owner.map_or(self.provider, |owner| owner.provider);
        let (new_input, cached_input, output) = crate::token_log::split(provider, usage);
        let entry = crate::token_log::Entry {
            at: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
            provider: provider.as_str().to_string(),
            account: owner.map_or_else(|| self.account.clone(), |owner| owner.account.clone()),
            model: if owner.is_some() {
                self.native_usage_model.clone()
            } else {
                (!self.model.is_empty() && self.model != "?").then(|| self.model.clone())
            },
            project: owner
                .map_or(self.cwd.as_path(), |owner| owner.execution_cwd.as_path())
                .to_string_lossy()
                .into_owned(),
            chat: outcome.session_id.clone().or_else(|| {
                if owner.is_some() {
                    self.native_usage_session.clone()
                } else {
                    self.native_session_id.clone()
                }
            }),
            new_input,
            cached_input,
            output,
            cost_usd: usage.cost_usd,
            attribution: owner.map(|owner| {
                let (status, complete) = crate::token_log::attempt_outcome(
                    outcome.exit_code,
                    outcome.cancelled,
                    outcome.failed,
                );
                crate::token_log::Attribution::new(
                    crate::token_log::Origin::Main,
                    &owner.run_id,
                    &owner.attempt_id,
                    owner.home.as_deref(),
                    usage,
                    status,
                    complete,
                )
            }),
        };
        if let Err(e) = crate::token_log::record(&self.state_root, &entry) {
            crate::logging::info(&format!("token log not written: {e}"));
            self.push_system(format!(
                "Usage could not be saved: {e}. Native usage is not assumed to be zero."
            ));
        }
    }
    pub(in crate::tui) fn finalize_turn(&mut self, outcome: TurnOutcome) {
        self.finalize_turn_with_workspace(outcome, None);
    }

    pub(in crate::tui) fn finalize_turn_with_workspace(
        &mut self,
        outcome: TurnOutcome,
        workspace_warning: Option<String>,
    ) {
        self.poll_steer();
        if self.pending_steer.take().is_some() {
            self.push_system("Steering was not confirmed before the turn ended. Your draft is kept; check native history before resending.");
        }
        self.clear_idle_notice();
        self.busy_send_confirmation = None;
        self.submitted_prompt = None;
        let elapsed = self.turn_started.map(|t| t.elapsed());
        let usage = std::mem::take(&mut self.turn_usage);
        if !usage.is_empty()
            || self.native_owner.is_some()
            || self.native_accounting_owner.is_some()
        {
            self.record_tokens(&usage, &outcome);
        }
        self.session_input = self.session_input.saturating_add(usage.input.unwrap_or(0));
        self.session_output = self
            .session_output
            .saturating_add(usage.output.unwrap_or(0));
        self.session_cost += usage.cost_usd.unwrap_or(0.0);
        crate::logging::info(&format!(
            "turn provider={} account={} exit={:?} cancelled={} ms={} stderr_lines={}",
            self.provider.as_str(),
            self.account,
            outcome.exit_code,
            outcome.cancelled,
            self.turn_started
                .take()
                .map(|t| t.elapsed().as_millis())
                .unwrap_or(0),
            outcome.stderr_tail.lines().count()
        ));
        if outcome.exit_code.is_some_and(|code| code != 0) && !outcome.stderr_tail.is_empty() {
            let lines: Vec<&str> = outcome.stderr_tail.lines().collect();
            let tail = lines[lines.len().saturating_sub(5)..]
                .iter()
                .map(|line| line.chars().take(400).collect::<String>())
                .collect::<Vec<_>>()
                .join("\n");
            crate::logging::info(&format!(
                "turn provider={} stderr tail:\n{tail}",
                self.provider.as_str()
            ));
        }
        if let Some(sid) = outcome.session_id {
            inbox_ui::remember_chat_run(self, &sid);
            self.native_session_id = Some(sid);
            self.persist_session_title();
        }
        let had_cards = !self.live_cards.is_empty() || !outcome.cards.is_empty();
        let failed = !outcome.cancelled
            && (outcome.failed
                || match outcome.exit_code {
                    Some(code) => code != 0,
                    None => !outcome.stderr_tail.trim().is_empty(),
                });
        self.tab_outcome = (!outcome.cancelled).then_some(!failed);
        let finish_incomplete = |mut card: StreamCard| {
            card.status = CardStatus::Error;
            let reason = if outcome.cancelled {
                "Interrupted: turn cancelled before the provider reported tool completion."
                    .to_string()
            } else if failed {
                match outcome.exit_code {
                    Some(code) => format!(
                        "Provider failed with exit code {code} before reporting tool completion."
                    ),
                    None => "Provider failed before reporting tool completion.".to_string(),
                }
            } else {
                "Incomplete: provider stream ended before reporting tool completion.".to_string()
            };
            card.detail = Some(match card.detail.take() {
                Some(detail) if !detail.is_empty() => format!("{detail}\n\n{reason}"),
                _ => reason,
            });
            card
        };
        for card in outcome.cards {
            let id = card.id.clone();
            upsert_card(&mut self.live_cards, card);
            if let Some(card) = self.live_cards.iter().find(|card| card.id == id).cloned() {
                self.push_card(card);
            }
        }
        let running: Vec<_> = self
            .live_cards
            .iter()
            .filter(|card| card.status == CardStatus::Running)
            .cloned()
            .collect();
        for card in running {
            self.push_card(finish_incomplete(card));
        }
        let text = if !self.live_text.trim().is_empty() {
            self.live_text.trim().to_string()
        } else if !self.streamed_text_committed && !outcome.cancelled {
            outcome.text.trim().to_string()
        } else {
            String::new()
        };
        let scan_text = if outcome.cancelled {
            String::new()
        } else if !outcome.text.is_empty() {
            outcome.text.clone()
        } else {
            text.clone()
        };
        let thought = self.live_thinking.clone();
        if !thought.is_empty() {
            let meta = Some(self.reply_meta());
            self.messages.push(ChatLine {
                role: MsgRole::Thinking,
                text: thought,
                card: None,
                meta,
            });
        }
        let has_reply = !text.is_empty() || self.streamed_text_committed;
        if has_reply && !failed && !outcome.cancelled {
            self.offer_question(&scan_text);
        }
        if !text.is_empty() {
            self.push_assistant(text);
        } else if !had_cards && !failed && !outcome.cancelled && !self.streamed_text_committed {
            self.push_system("(no text in provider stream)");
        }
        if has_reply || had_cards {
            let tokens = if token_line::enabled(self.appearance.ui.token_line) {
                token_line::format_line(&usage, None)
            } else {
                String::new()
            };
            let line = format!(
                "Worked for {} · {} {}{}",
                crate::delegate::fmt_elapsed(elapsed.unwrap_or_default()),
                if outcome.cancelled {
                    "cancelled"
                } else if failed {
                    "failed"
                } else {
                    "finished"
                },
                crate::usage::local_time_label(),
                if tokens.is_empty() {
                    String::new()
                } else {
                    format!(" · {tokens}")
                }
            );
            if !line.is_empty() {
                self.messages.push(ChatLine {
                    role: MsgRole::Meta,
                    text: line,
                    card: None,
                    meta: None,
                });
            }
        }
        if outcome.cancelled {
            self.push_system("Cancelled. Queued messages are paused. Finished actions were kept.");
        }

        let draft_restored = self.turn_finished(outcome.cancelled, failed);
        let errors = self.continuation.errors.clone();
        if failed {
            let provider_errors = errors
                .iter()
                .flat_map(|error| error.trim().lines())
                .filter(|line| !is_cli_noise(line.trim()))
                .collect::<Vec<_>>()
                .join("\n");
            if !provider_errors.is_empty() {
                let excerpt: String = provider_errors.chars().take(2000).collect();
                crate::logging::info(&format!(
                    "turn provider={} stream error:\n{excerpt}",
                    self.provider.as_str()
                ));
            }
            let session = self
                .native_session_id
                .as_deref()
                .unwrap_or_else(|| self.deleg.d.conversation_id());
            let reason = match outcome.exit_code {
                Some(0) => "provider reported a turn failure".to_string(),
                Some(code) => format!("provider exited with code {code}"),
                None => "provider could not run".to_string(),
            };
            let tail = outcome.stderr_tail.trim();
            let title = if tail.contains("already has an active writer") {
                "Turn failed. This chat is open in another client or pane.".into()
            } else if outcome.exit_code.is_none() {
                "Could not start the turn.".into()
            } else {
                format!("Turn failed. The {reason}.")
            };
            let mut detail = provider_errors;
            if !detail.is_empty() {
                detail.push_str("\n\n");
            }
            detail.push_str(&format!(
                "{reason}.\n{} session {session}",
                self.provider.as_str()
            ));
            if let Some(warning) = workspace_warning {
                detail.push_str(&format!("\n\n{warning}"));
            }
            if tail.contains("already has an active writer") {
                detail.push_str("\n\nEnd the turn in the other client before retrying. Use /new to start another chat.");
            }
            if tail.contains("apply_patch verification failed") {
                detail.push_str(
                    "\n\nA patch did not match the current file. Earlier tool errors may not explain why the turn stopped. Check the files before retrying.",
                );
            }
            let recent_errors = self
                .messages
                .iter()
                .rev()
                .take(8)
                .filter(|message| message.role == MsgRole::System)
                .map(|message| message.text.trim())
                .collect::<Vec<_>>();
            let lines = tail.lines().collect::<Vec<_>>();
            let start = if tail.contains("apply_patch verification failed") {
                0
            } else {
                lines.len().saturating_sub(6)
            };
            for &line in &lines[start..] {
                let text = line.trim();
                if !text.is_empty() && !is_cli_noise(text) && !recent_errors.contains(&text) {
                    detail.push('\n');
                    detail.push_str(line);
                }
            }
            if draft_restored {
                self.retry_draft_revision = Some(self.editor.revision());
            }
            self.push_card(StreamCard {
                id: format!("turn-failure:{}", self.messages.len()),
                title,
                detail: Some(detail),
                status: CardStatus::Error,
            });
        } else if let Some(warning) = workspace_warning {
            self.push_card(StreamCard {
                id: format!("workspace-warning:{}", self.messages.len()),
                title: "Check the workspace before continuing.".into(),
                detail: Some(warning),
                status: CardStatus::Error,
            });
        }
        self.live_cards.clear();
        self.live_text.clear();
        self.streamed_text_committed = false;
        self.live_thinking.clear();
        self.usage_fetcher.invalidate(&self.account);
        self.refresh_usage();
        self.update_usage_block();
    }
    #[cfg(test)]
    pub(in crate::tui) fn threads_command(&mut self, arg: &str) -> Vec<String> {
        use crate::threads;
        if let Some(id) = arg.strip_prefix("delete").map(str::trim) {
            if id.is_empty() {
                return vec!["usage: /threads delete <id>".into()];
            }
            return match threads::resolve_prefix(&self.state_root, id) {
                Ok(full) if Some(full.as_str()) == self.thread_id() => {
                    vec!["that is the current conversation; /new first".into()]
                }
                Ok(full) => match threads::delete(&self.state_root, &full) {
                    Ok(()) => vec![format!("deleted thread {full}")],
                    Err(e) => vec![format!("delete failed: {e:#}")],
                },
                Err(e) => vec![e.to_string()],
            };
        }
        let metas = threads::list(&self.state_root);
        if metas.is_empty() {
            return vec![if threads::enabled(&self.state_root) {
                "no recorded threads yet".into()
            } else {
                "thread log is off (set CONCORDIA_THREADS=1 to record conversations)".into()
            }];
        }
        metas
            .iter()
            .take(15)
            .map(|m| {
                format!(
                    "{}  {:>4}  {}  {}",
                    m.id.chars().take(8).collect::<String>(),
                    threads::age_label(m.started),
                    m.account.as_deref().unwrap_or("-"),
                    m.title
                )
            })
            .collect()
    }
    pub(in crate::tui) fn pack_messages(&self) -> Vec<PackMessage> {
        self.messages
            .iter()
            .filter_map(|m| match m.role {
                MsgRole::User => Some(PackMessage {
                    role: PackRole::User,
                    text: m.text.clone(),
                }),
                MsgRole::Assistant => Some(PackMessage {
                    role: PackRole::Assistant,
                    text: m.text.clone(),
                }),
                MsgRole::Card => m.card.as_ref().map(|c| PackMessage {
                    role: PackRole::Card,
                    text: crate::threads::encode_card(
                        &c.title,
                        c.detail.as_deref(),
                        match c.status {
                            CardStatus::Error => "error",
                            CardStatus::Running => "running",
                            CardStatus::Done => "done",
                        },
                    ),
                }),
                MsgRole::System | MsgRole::Command | MsgRole::Thinking | MsgRole::Meta => None,
            })
            .collect()
    }
    pub(in crate::tui) fn on_tick(&mut self, card_header_pressed: bool) -> bool {
        let doctor_checking = self.doctor_load.is_some()
            && self
                .picker
                .as_ref()
                .is_some_and(|picker| picker.kind == PickerKind::Doctor);
        let mut visible_change = (self.busy || doctor_checking) && self.appearance.ui.motion;
        visible_change |= self.poll_steer();
        visible_change |= self.local_terminal.poll();
        if let Some(update) = self.local_terminal.take_fork_update() {
            self.push_system(update);
            visible_change = true;
        }
        visible_change |= self.poll_reference_journal();
        visible_change |= self.questions.refresh_native();
        visible_change |= self.poll_images();
        visible_change |= self.raster.poll();
        visible_change |= inbox_ui::sync(self);
        self.tick_count = self.tick_count.wrapping_add(1);
        if self.busy {
            self.pulse_on = self.tick_count.is_multiple_of(2);
        } else {
            self.pulse_on = false;
        }
        if self.busy || !self.editor.chars().is_empty() || self.picker.is_some() {
            self.idle_ticks = 0;
        } else {
            self.idle_ticks = self.idle_ticks.saturating_add(1);
        }
        visible_change |= self.idle_ticks == tips::IDLE_TICKS;
        self.persist_tick();
        visible_change |= inbox_ui::deliver(self);
        visible_change |= self.poll_file_jobs();
        visible_change |= self.poll_session_history();
        visible_change |= self.poll_memory();
        visible_change |= self.workspace.poll();
        if let Some(notice) = self.workspace.take_notice() {
            self.flash(notice);
            visible_change = true;
        }
        if self.workspace.file_quit_requested() {
            self.should_quit = true;
        }
        if self
            .picker
            .as_ref()
            .is_some_and(|p| p.kind == PickerKind::Files)
        {
            self.request_related_files();
        }
        if self.related_files.poll() {
            visible_change = true;
            if self
                .picker
                .as_ref()
                .is_some_and(|p| p.kind == PickerKind::Files)
            {
                let old = self.picker.take().unwrap();
                let selected = old
                    .state
                    .selected()
                    .and_then(|i| old.filtered().get(i).map(|r| r.label.clone()));
                self.build_related_files_picker();
                if let Some(picker) = &mut self.picker {
                    picker.filter = old.filter;
                    picker.state = old.state;
                    if let Some(label) = selected {
                        if let Some(i) = picker.filtered().iter().position(|r| r.label == label) {
                            picker.state.select(Some(i));
                        }
                    }
                    picker.select_clamp();
                }
            }
        }
        visible_change |= self.poll_pending_login();
        visible_change |= self.poll_model_refresh();
        visible_change |= self.poll_picker_load();
        visible_change |= self.poll_doctor_checks();
        visible_change |= self.poll_job();
        visible_change |= landing::poll(self);
        visible_change |= landing::poll_library(self);
        visible_change |= tokens::poll(self);
        visible_change |= integrations::poll(self);
        visible_change |= artifacts::poll(self);
        self.update_progress();
        visible_change |= self.poll_compat();
        visible_change |= self.poll_proposals();
        if self.usage_fetcher.poll() || self.tick_count.is_multiple_of(50) {
            self.refresh_store_warning();
            self.refresh_usage();
            self.update_usage_block();
            self.update_usage_picker();
            visible_change = true;
        }
        visible_change |= self.prune_transcript_projection(card_header_pressed);
        visible_change
    }
}
