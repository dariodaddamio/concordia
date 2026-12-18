use super::*;

pub(super) fn should_accept_key(key: &KeyEvent) -> bool {
    if matches!(key.kind, KeyEventKind::Release) {
        return false;
    }
    if key.kind == KeyEventKind::Repeat && key.code == KeyCode::Enter {
        return false;
    }
    if matches!(key.code, KeyCode::Char('\r') | KeyCode::Char('\n')) {
        return false;
    }
    true
}

fn rename_key(app: &mut App, key: KeyEvent) {
    if !should_accept_key(&key) {
        return;
    }
    let mut editor = app.rename_editor.take().expect("active title editor");
    let mcp_add = app.mcp_add_editor;
    let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
    let alt = key.modifiers.contains(KeyModifiers::ALT);
    let shift = key.modifiers.contains(KeyModifiers::SHIFT);
    match key.code {
        KeyCode::Esc => {
            app.mcp_add_editor = false;
            return;
        }
        KeyCode::Enter => {
            if mcp_add {
                app.mcp_add_editor = false;
                app.finish_mcp_add_editor(editor.text());
                return;
            }
            let saved = app.rename_session(&editor.text());
            if saved {
                app.push_system(
                    "Chat title saved. Undo: run /rename again with the previous title.",
                );
            } else {
                app.rename_editor = Some(editor);
            }
            return;
        }
        KeyCode::Char('a' | 'A') if ctrl && !alt => editor.select_all(),
        KeyCode::Char('v' | 'V') if ctrl && !alt => {
            app.rename_editor = Some(editor);
            match clipboard::get_text() {
                Ok(text) => app.paste_text(&text),
                Err(error) => app.flash(format!("paste failed: {error}")),
            }
            return;
        }
        KeyCode::Backspace => editor.backspace(),
        KeyCode::Delete => editor.delete(),
        KeyCode::Left => editor.move_left(shift),
        KeyCode::Right => editor.move_right(shift),
        KeyCode::Home => editor.move_to(0, shift),
        KeyCode::End => editor.move_to(editor.chars().len(), shift),
        KeyCode::Char(c)
            if !c.is_control()
                && (!ctrl && !alt || ctrl && alt)
                && (editor.chars().len() < 256 || editor.selection().is_some()) =>
        {
            editor.insert_char(c);
        }
        _ => {}
    }
    app.rename_editor = Some(editor);
}

pub(super) fn dispatch_key_burst(
    app: &mut App,
    hits: &mut Hits,
    burst: input::KeyBurst,
    turn_tx: &mpsc::UnboundedSender<String>,
) -> bool {
    if app.local_terminal.visible() {
        if burst.text {
            app.local_terminal
                .paste(burst.text_content.as_deref().unwrap_or_default());
        } else {
            for key in burst.keys {
                local_terminal::key(app, &key);
            }
        }
        return false;
    }
    if app.rename_editor.is_some() && burst.text {
        app.paste_text_chunk(
            burst.text_content.as_deref().unwrap_or_default(),
            burst.continues_paste,
        );
        return false;
    }
    if burst.text && inbox_ui::paste(app, burst.text_content.as_deref().unwrap_or_default()) {
        return false;
    }
    if app.inbox_view.is_some() && !burst.text {
        return burst
            .keys
            .into_iter()
            .any(|key| handle_key(app, hits, key, turn_tx));
    }
    if !burst.text && burst.keys.len() > 1 {
        let dropped: Option<String> = burst
            .keys
            .iter()
            .map(|key| match key.code {
                KeyCode::Char(character)
                    if !key
                        .modifiers
                        .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                {
                    Some(character)
                }
                _ => None,
            })
            .collect();
        if let Some(text) = dropped.filter(|text| crate::attachments::pasted_paths(text).is_some())
        {
            app.paste_text(&text);
            return false;
        }
    }
    if burst.text {
        let text = burst.text_content.as_deref().unwrap_or_default();
        if questions::paste(app, text) {
            return false;
        }
        app.paste_text_chunk(
            burst.text_content.as_deref().unwrap_or_default(),
            burst.continues_paste,
        );
        return false;
    }
    burst
        .keys
        .into_iter()
        .any(|key| handle_key(app, hits, key, turn_tx))
}

pub(super) fn dispatch_key_event(
    app: &mut App,
    hits: &mut Hits,
    key: KeyEvent,
    key_burst: &mut input::BurstBuffer,
    turn_tx: &mpsc::UnboundedSender<String>,
    now: Instant,
) -> bool {
    if matches!(key.kind, KeyEventKind::Release)
        || key.kind == KeyEventKind::Repeat && key.code == KeyCode::Enter
    {
        return false;
    }
    let palette_action = matches!(key.code, KeyCode::Enter | KeyCode::Tab)
        && !app.palette_entries().is_empty()
        && !key_burst.active();
    if input::BurstBuffer::is_candidate(&key)
        && !app.local_terminal.visible()
        && app.picker.is_none()
        && !palette_action
    {
        if let Some(burst) = key_burst.push(key, now) {
            return dispatch_key_burst(app, hits, burst, turn_tx);
        }
        return false;
    }
    if !should_accept_key(&key) {
        return false;
    }
    if let Some(burst) = key_burst.take_pending() {
        if dispatch_key_burst(app, hits, burst, turn_tx) {
            return true;
        }
    }
    key_burst.end_continuation();
    handle_key(app, hits, key, turn_tx)
}

pub(super) fn handle_key(
    app: &mut App,
    hits: &mut Hits,
    key: KeyEvent,
    turn_tx: &mpsc::UnboundedSender<String>,
) -> bool {
    if local_terminal::key(app, &key) {
        return false;
    }
    if app.key_sheet {
        match key.code {
            KeyCode::Esc | KeyCode::Char('?') | KeyCode::F(1) => app.key_sheet = false,
            KeyCode::Up => app.key_sheet_scroll = app.key_sheet_scroll.saturating_sub(1),
            KeyCode::Down => app.key_sheet_scroll = app.key_sheet_scroll.saturating_add(1),
            KeyCode::PageUp => app.key_sheet_scroll = app.key_sheet_scroll.saturating_sub(8),
            KeyCode::PageDown => app.key_sheet_scroll = app.key_sheet_scroll.saturating_add(8),
            KeyCode::Home => app.key_sheet_scroll = 0,
            KeyCode::End => app.key_sheet_scroll = usize::MAX,
            _ => {}
        }
        return false;
    }
    if app.inbox_view.is_some() {
        let quit = key.modifiers.contains(KeyModifiers::CONTROL)
            && !key.modifiers.contains(KeyModifiers::ALT)
            && matches!(key.code, KeyCode::Char('c' | 'C'));
        if !quit {
            inbox_ui::key(app, hits, key);
            return false;
        }
    }
    if app.settings_view.is_some() && app.picker.is_none() {
        let quit = key.modifiers.contains(KeyModifiers::CONTROL)
            && !key.modifiers.contains(KeyModifiers::ALT)
            && matches!(key.code, KeyCode::Char('c' | 'C'));
        if !quit {
            settings::key(app, key);
            return false;
        }
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::GrokBotForm)
    {
        app.grok_bot_form_key(key);
        return false;
    }
    let idle_help = key.code == KeyCode::Char('?')
        && !app.busy
        && app.rename_editor.is_none()
        && !app.raster.active()
        && !workers::overlay_open(app)
        && app.editor.chars().is_empty()
        && app.picker.is_none()
        && app.workspace.focused.is_none()
        && !worker_input::active(app)
        && app.activity.detail.is_none()
        && !app.questions.focused
        && app.queue.edit.is_none()
        && !landing::editing_goal(app);
    if (key.code == KeyCode::F(1) || idle_help) && key.modifiers.is_empty() {
        app.key_sheet = true;
        app.key_sheet_scroll = 0;
        return false;
    }
    match key.kind {
        KeyEventKind::Release => return false,
        KeyEventKind::Repeat
            if !matches!(
                key.code,
                KeyCode::Backspace
                    | KeyCode::Delete
                    | KeyCode::Left
                    | KeyCode::Right
                    | KeyCode::Up
                    | KeyCode::Down
                    | KeyCode::Home
                    | KeyCode::End
                    | KeyCode::PageUp
                    | KeyCode::PageDown
            ) =>
        {
            return false;
        }
        _ => {}
    }
    if key.code != KeyCode::Enter || !key.modifiers.is_empty() {
        app.busy_send_confirmation = None;
    }
    if raster::key(app, &key) {
        return false;
    }
    if worker_input::key(app, &key) {
        return false;
    }
    if key.code == KeyCode::F(9)
        && app.picker.is_none()
        && app.workspace.focused.is_none()
        && app.activity.detail.is_none()
        && !app.questions.focused
    {
        if !app.accept_pasted_files() {
            app.start_image_import(None, clipboard::has_attachment());
        }
        return false;
    }
    if key.code == KeyCode::F(10)
        && app.picker.is_none()
        && app.workspace.focused.is_none()
        && app.queue.edit.is_none()
        && app.activity.detail.is_none()
        && !app.questions.focused
    {
        landing::close(app);
        integrations::open(app);
        return false;
    }
    if key.code == KeyCode::F(4)
        && app
            .picker
            .as_ref()
            .is_some_and(|picker| picker.kind == PickerKind::Files)
    {
        let index = app.picker.as_ref().and_then(|picker| {
            picker.state.selected().and_then(|index| {
                picker
                    .filtered()
                    .get(index)
                    .and_then(|row| row.id.strip_prefix("file:"))
                    .and_then(|id| id.parse::<usize>().ok())
            })
        });
        if let Some(entry) = index
            .and_then(|index| app.related_files.entries.get(index))
            .filter(|entry| !entry.directory)
            .cloned()
        {
            app.show_file_actions(entry.candidate, app.cwd.clone());
        }
        return false;
    }
    if key.code == KeyCode::F(4) && app.picker.is_none() {
        if let Some(file) = app.workspace.selected_file() {
            let target = file.path.to_string_lossy().into_owned();
            app.show_file_actions(
                crate::file_links::Candidate {
                    display: target.clone(),
                    range: 0..target.len(),
                    target,
                    line: file.line,
                    column: file.column,
                    markdown: false,
                },
                app.cwd.clone(),
            );
            return false;
        }
    }
    if app.rename_editor.is_some() && app.picker.is_none() {
        rename_key(app, key);
        return false;
    }
    if landing::navigation_key(app, key) {
        return false;
    }
    if app.picker.is_none() && landing::visible(app) && landing::handle_key(app, key) {
        return false;
    }
    if tokens::handle_key(app, key) {
        return false;
    }
    if integrations::handle_key(app, key) {
        return false;
    }
    if artifacts::key(app, key) {
        return false;
    }
    if let Some(picker) = app.picker.as_mut() {
        if picker.kind == PickerKind::Agents && matches!(key.code, KeyCode::Left | KeyCode::Right) {
            if let Some(index) = picker.state.selected() {
                if let Some(row) = picker.filtered().get(index) {
                    let id = row.id.clone();
                    app.set_agents_row_open(&id, Some(key.code == KeyCode::Right));
                }
            }
            return false;
        }
        if picker.kind == PickerKind::Doctor
            && app
                .doctor
                .as_ref()
                .is_none_or(|doctor| doctor.checks.is_empty())
            && app.editor.text().is_empty()
            && app.history.last().is_some_and(|line| line == "/doctor")
            && matches!(key.code, KeyCode::Up | KeyCode::Down)
        {
            app.dismiss_picker();
            if key.code == KeyCode::Up {
                app.history_prev();
            } else {
                app.history_next();
            }
            return false;
        }
        if picker.kind == PickerKind::DoctorConfirm {
            match key.code {
                KeyCode::Char('y' | 'Y') => {
                    let index = picker
                        .rows
                        .first()
                        .and_then(|row| row.id.strip_prefix("doctor-confirm:"))
                        .and_then(|s| s.parse().ok());
                    if let Some(index) = index {
                        app.apply_doctor_fix(index);
                    }
                }
                KeyCode::Char('n' | 'N') | KeyCode::Esc => app.dismiss_picker(),
                _ => {}
            }
            return false;
        }
        if picker.kind == PickerKind::Doctor
            && matches!(key.code, KeyCode::Char(_) | KeyCode::Backspace)
        {
            app.dismiss_picker();
            if let KeyCode::Char(c) = key.code {
                app.editor.insert_char(c);
            } else {
                app.editor.backspace();
            }
            return false;
        }
        if matches!(
            picker.kind,
            PickerKind::Update
                | PickerKind::WhatsNew
                | PickerKind::Tokens
                | PickerKind::Related
                | PickerKind::Integrations
                | PickerKind::ArtifactDetail
        ) {
            let visible = hits.update_view.max(1);
            let last = hits.update_rows.saturating_sub(visible);
            match key.code {
                KeyCode::Char('d' | 'D')
                    if picker.kind == PickerKind::Update
                        && !key
                            .modifiers
                            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT)
                        && app
                            .job
                            .as_ref()
                            .is_some_and(|job| job.kind == JobKind::Update) =>
                {
                    app.update_details = !app.update_details;
                    picker.state.select(Some(0));
                    app.update_progress();
                }
                KeyCode::Char('h' | 'H')
                    if picker.kind == PickerKind::Update
                        && !key
                            .modifiers
                            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
                {
                    if let Some(preview) = app.update_preview.as_mut() {
                        preview.history_expanded = !preview.history_expanded;
                        picker.state.select(Some(0));
                    }
                }
                KeyCode::Esc => app.dismiss_picker(),
                KeyCode::Enter if picker.kind == PickerKind::WhatsNew => app.dismiss_picker(),
                KeyCode::Enter
                    if picker.kind == PickerKind::Update
                        && app.job.is_none()
                        && app
                            .update_preview
                            .as_ref()
                            .is_some_and(|p| !p.install_available) =>
                {
                    app.dismiss_picker();
                }
                KeyCode::Enter
                    if app
                        .update_preview
                        .as_ref()
                        .is_some_and(|p| p.install_available) =>
                {
                    app.start_job(JobKind::Update);
                    if app.job.as_ref().is_some_and(|j| j.kind == JobKind::Update) {
                        app.update_progress();
                    }
                }
                KeyCode::Char('o') if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                    app.open_update_release()
                }
                KeyCode::Up => picker
                    .state
                    .select(Some(picker.state.selected().unwrap_or(0).saturating_sub(1))),
                KeyCode::Down => picker
                    .state
                    .select(Some((picker.state.selected().unwrap_or(0) + 1).min(last))),
                KeyCode::PageUp => picker.state.select(Some(
                    picker.state.selected().unwrap_or(0).saturating_sub(visible),
                )),
                KeyCode::PageDown => picker.state.select(Some(
                    (picker.state.selected().unwrap_or(0) + visible).min(last),
                )),
                KeyCode::Home => picker.state.select(Some(0)),
                KeyCode::End => picker.state.select(Some(last)),
                KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                    app.dismiss_picker()
                }
                _ => {}
            }
            return false;
        }
        match key.code {
            KeyCode::Esc => app.dismiss_picker(),
            KeyCode::Enter if picker.kind == PickerKind::Doctor => {
                app.apply_picker_selection(Some(turn_tx), Some(hits))
            }
            KeyCode::Enter => app.apply_picker_selection(Some(turn_tx), Some(hits)),
            KeyCode::Delete if picker.kind == PickerKind::Resume => app.prepare_resume_delete(),
            KeyCode::Char('t' | 'T') if picker.kind == PickerKind::Usage => tokens::open(app),
            KeyCode::Char('r' | 'R') if picker.kind == PickerKind::Usage => {
                for account in crate::accounts::accounts_with_auth(&app.state_root) {
                    app.usage_fetcher.invalidate(&account.account);
                }
                app.open_usage_picker();
            }
            KeyCode::Char('R')
                if picker.kind == PickerKind::Model
                    && !key.modifiers.intersects(KeyModifiers::CONTROL | KeyModifiers::ALT) =>
            {
                app.refresh_model_picker()
            }
            KeyCode::Left | KeyCode::Right | KeyCode::Up | KeyCode::Down
                if picker.kind == PickerKind::Usage =>
            {
                let n = picker.filtered().len();
                if n > 0 {
                    let cols = hits.usage_cols.max(1);
                    let i = picker.state.selected().unwrap_or(0).min(n - 1);
                    let next = match key.code {
                        KeyCode::Left => i.saturating_sub(1),
                        KeyCode::Right => (i + 1).min(n - 1),
                        KeyCode::Up if i >= cols => i - cols,
                        KeyCode::Down if i + cols < n => i + cols,
                        KeyCode::Down if i / cols < (n - 1) / cols => n - 1,
                        _ => i,
                    };
                    if next != i {
                        picker.state.select(Some(next));
                        picker.usage_scroll = 0;
                    }
                }
            }
            KeyCode::Up | KeyCode::Down => {
                let rows = picker.filtered();
                let n = rows.len();
                if n > 0 {
                    let i = picker.state.selected().unwrap_or(0);
                    let next = (1..=n)
                        .map(|step| {
                            if key.code == KeyCode::Up {
                                (i + n - step) % n
                            } else {
                                (i + step) % n
                            }
                        })
                        .find(|&index| picker.kind != PickerKind::Resume || !rows[index].disabled());
                    picker.state.select(next);
                }
            }
            KeyCode::PageUp => {
                let n = picker.filtered().len();
                if n > 0 && picker.kind != PickerKind::Usage {
                    let i = picker.state.selected().unwrap_or(0);
                    picker.state.select(Some(i.saturating_sub(8)));
                    picker.select_clamp();
                }
                if picker.kind == PickerKind::Usage {
                    picker.usage_scroll = hits.usage_offset.saturating_sub(8);
                }
            }
            KeyCode::PageDown => {
                let n = picker.filtered().len();
                if n > 0 && picker.kind != PickerKind::Usage {
                    let i = picker.state.selected().unwrap_or(0);
                    picker.state.select(Some((i + 8).min(n - 1)));
                    picker.select_clamp();
                }
                if picker.kind == PickerKind::Usage {
                    picker.usage_scroll = hits.usage_offset.saturating_add(6);
                }
            }
            KeyCode::End => {
                let n = picker.filtered().len();
                if n > 0 && picker.kind != PickerKind::Usage {
                    picker.state.select(Some(n - 1));
                }
                if picker.kind == PickerKind::Usage {
                    picker.state.select(Some(0));
                    picker.usage_scroll = usize::MAX;
                }
            }
            KeyCode::Home => {
                if !picker.filtered().is_empty() && picker.kind != PickerKind::Usage {
                    picker.state.select(Some(0));
                    picker.select_clamp();
                }
                if picker.kind == PickerKind::Usage {
                    picker.state.select(Some(0));
                    picker.usage_scroll = 0;
                }
            }
            KeyCode::Backspace if picker.kind != PickerKind::Usage => {
                picker.filter.pop();
                picker.select_clamp();
            }
            KeyCode::Char(c)
                if picker.kind != PickerKind::Usage
                    && !key.modifiers.contains(KeyModifiers::CONTROL) =>
            {
                picker.filter.push(c);
                picker.select_clamp();
            }
            KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
                app.dismiss_picker();
            }
            _ => {}
        }
        return false;
    }

    let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
    let shift = key.modifiers.contains(KeyModifiers::SHIFT);
    let alt = key.modifiers.contains(KeyModifiers::ALT);
    if key.code == KeyCode::F(2)
        && key.modifiers.is_empty()
        && app.rename_editor.is_none()
        && app.workspace.focused.is_none()
        && app.queue.edit.is_none()
        && app.activity.detail.is_none()
        && !app.questions.focused
        && !landing::editing_goal(app)
    {
        if app.is_home_tab() {
            app.flash("Home tabs can't be renamed");
            return false;
        }
        let mut editor = Editor::default();
        editor.set_text(app.session_ui.title.as_deref().unwrap_or_default());
        editor.select_all();
        app.rename_editor = Some(editor);
        return false;
    }
    if app.rename_editor.is_some() {
        rename_key(app, key);
        return false;
    }
    if ctrl && !alt && matches!(key.code, KeyCode::Char('g' | 'G')) {
        if app
            .picker
            .as_ref()
            .is_some_and(|picker| picker.kind == PickerKind::Agents)
        {
            app.dismiss_picker();
        } else {
            app.open_agents_picker();
        }
        return false;
    }
    if ctrl && !alt && matches!(key.code, KeyCode::Char('n' | 'N')) {
        inbox_ui::open(app);
        return false;
    }
    let tw = hits.areas.input_text_w.max(1);

    if app.activity.detail.is_none() && ctrl && !alt && matches!(key.code, KeyCode::Char('o' | 'O'))
    {
        let every = key.modifiers.contains(KeyModifiers::SHIFT);
        let all = app.expanded_activity;
        if app.activity.expand_last_message(&app.messages, all, every) == 0 {
            app.flash("Nothing to expand in the last message.");
        }
        return false;
    }
    if app.activity.detail.is_none() && key.code == KeyCode::F(5) && key.modifiers.is_empty() {
        app.expanded_activity = !app.expanded_activity;
        app.activity.collapsed.clear();
        app.flash(if app.expanded_activity {
            "full activity everywhere - F5 returns to compact"
        } else {
            "compact activity - F5 shows full activity everywhere"
        });
        return false;
    }
    if app.idle_notice.is_some()
        && app.activity.detail.is_none()
        && ctrl
        && !alt
        && matches!(key.code, KeyCode::Char('k' | 'K'))
    {
        app.open_idle_picker();
        return false;
    }
    if app.activity.detail.is_none() && ctrl && !alt && matches!(key.code, KeyCode::Char('k' | 'K'))
    {
        app.flash(if app.busy {
            "The turn is still active · Ctrl+K options appear once it goes quiet"
        } else {
            "No running turn · Ctrl+K options appear when a turn goes quiet"
        });
        return false;
    }
    if app.activity.detail.is_none() && ctrl && !alt && matches!(key.code, KeyCode::Char('e' | 'E'))
    {
        if app.older_history_source_available() {
            app.open_older_history_source();
            return false;
        }
        if let Some(i) = app.messages.iter().rposition(|m| m.role == MsgRole::Card) {
            app.open_tool_details(i);
        } else {
            app.flash("no tool output yet; expand thinking in the chat");
        }
        return false;
    }
    if app.activity.detail.is_some() {
        match app.activity.handle_key(key) {
            activity::ModalAction::Close => {
                app.activity.detail = None;
                app.activity.detail_text = None;
                app.activity.query.clear();
            }
            activity::ModalAction::Copy => {
                if let Some(i) = app.activity.detail {
                    if let Some(text) = app
                        .activity
                        .detail_text
                        .as_ref()
                        .map(|(title, body)| activity::full_output(title, Some(body)))
                        .or_else(|| {
                            app.messages
                                .get(i)
                                .and_then(|m| m.card.as_ref())
                                .map(|c| activity::full_output(&c.title, c.detail.as_deref()))
                        })
                    {
                        app.write_clipboard(&text);
                    }
                }
            }
            activity::ModalAction::PreviousCard => app.navigate_activity_card(true),
            activity::ModalAction::NextCard => app.navigate_activity_card(false),
            activity::ModalAction::Paste => app.paste_clipboard(),
            activity::ModalAction::Consumed => {}
        }
        return false;
    }
    if questions::handle_key_with_hits(app, hits, &key) {
        return false;
    }
    if queue_focus::handle_key(app, &key) {
        app.workspace.focused = None;
        return false;
    }
    if app.workspace.focused.is_none() {
        match tabs::action_for(key) {
            tabs::TabAction::Unhandled => {}
            action => {
                app.tab_request = Some(action);
                return false;
            }
        }
    }
    if app.workspace.focused.is_some()
        && !app.queue.focused
        && app.queue.edit.is_none()
        && workspace::handle_key(app, &key)
    {
        return false;
    }
    if queue_controls::handle_key(app, &key) || queue::handle_key(app, hits, &key) {
        app.workspace.focused = None;
        return false;
    }
    if workers::handle_key(app, &key) {
        app.workspace.focused = None;
        return false;
    }
    if workspace::handle_key(app, &key) {
        return false;
    }

    if !ctrl && !alt && (key.code == KeyCode::BackTab || key.code == KeyCode::Tab && shift) {
        app.cycle_mode();
        return false;
    }
    if chatref::handle_key(app, &key) {
        return false;
    }
    let entries = app.palette_entries();
    if !entries.is_empty() && !ctrl && !alt {
        app.palette.clamp(entries.len());
        let chosen = entries[app.palette.selected].clone();
        match key.code {
            KeyCode::Up => {
                app.palette.up(entries.len());
                return false;
            }
            KeyCode::Down => {
                app.palette.down(entries.len());
                return false;
            }
            KeyCode::Tab => {
                app.complete_palette(chosen);
                return false;
            }
            KeyCode::Enter if app.editor.text() != chosen.command => {
                app.complete_palette(chosen);
                return false;
            }
            KeyCode::Esc => {
                app.palette.dismissed = true;
                return false;
            }
            _ => {}
        }
    }

    let edits = matches!(
        key.code,
        KeyCode::Backspace | KeyCode::Delete | KeyCode::Enter | KeyCode::Tab
    ) || matches!(key.code, KeyCode::Char(_)) && (!ctrl || alt);
    if edits {
        app.view.clear_selection();
        app.hist_pos = None;
        app.palette.reset();
    }

    match key.code {
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'c') => {
            if let Some(i) = app.activity.detail {
                if let Some(text) = app
                    .messages
                    .get(i)
                    .and_then(|m| m.card.as_ref())
                    .map(|c| activity::full_output(&c.title, c.detail.as_deref()))
                {
                    app.write_clipboard(&text);
                }
                return false;
            }
            if shift {
                app.copy(true);
                false
            } else if app.has_selection() {
                app.copy(false);
                false
            } else if app.busy {
                app.request_cancel();
                false
            } else if app.quit_armed.is_some_and(|t| t.elapsed() <= QUIT_WINDOW) {
                app.workspace.request_file_exit()
            } else {
                app.quit_armed = Some(Instant::now());
                app.flash("press Ctrl+C again to exit");
                false
            }
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'z') => {
            if shift || c == 'Z' {
                app.editor.redo();
            } else {
                app.editor.undo();
            }
            app.after_undo();
            false
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'y') => {
            app.editor.redo();
            app.after_undo();
            false
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'v') => {
            app.paste_clipboard();
            false
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'x') => {
            app.cut();
            false
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'a') => {
            app.view.clear_selection();
            app.editor.select_all();
            false
        }
        KeyCode::Char(c) if ctrl && !alt && c.eq_ignore_ascii_case(&'j') => {
            app.editor.insert_char('\n');
            false
        }
        KeyCode::Enter if ctrl || alt || shift => {
            app.editor.insert_char('\n');
            false
        }
        KeyCode::Enter => {
            app.submit_input(turn_tx);
            false
        }
        KeyCode::Tab => {
            if app.pending_steer.is_some() {
                app.flash("Waiting for Codex to confirm steering; your draft is kept");
                return false;
            }
            if !queue::tab(app) {
                app.tab_complete_slash();
            }
            false
        }
        KeyCode::Backspace if ctrl => {
            app.editor.delete_word_left();
            false
        }
        KeyCode::Backspace => {
            app.editor.backspace();
            false
        }
        KeyCode::Delete if ctrl => {
            app.editor.delete_word_right();
            false
        }
        KeyCode::Delete => {
            app.editor.delete();
            false
        }
        KeyCode::Left if ctrl => {
            app.editor.word_left(shift);
            false
        }
        KeyCode::Right if ctrl => {
            app.editor.word_right(shift);
            false
        }
        KeyCode::Left => {
            app.editor.move_left(shift);
            false
        }
        KeyCode::Right => {
            app.editor.move_right(shift);
            false
        }
        KeyCode::PageUp if alt => {
            app.scroll_input(hits, -(hits.areas.input.height.max(1) as isize));
            false
        }
        KeyCode::PageDown if alt => {
            app.scroll_input(hits, hits.areas.input.height.max(1) as isize);
            false
        }
        KeyCode::Home if ctrl => {
            app.editor.move_to(0, shift);
            false
        }
        KeyCode::End if ctrl => {
            app.editor.move_to(usize::MAX, shift);
            false
        }
        KeyCode::Home => {
            app.editor.home(tw, shift);
            false
        }
        KeyCode::End => {
            app.editor.end(tw, shift);
            false
        }
        KeyCode::Up => {
            if !shift
                && !ctrl
                && !alt
                && app.editor.selection().is_none()
                && app.editor.cursor_pos(tw).0 == 0
            {
                if !queue::focus_on_up(app) {
                    app.history_prev();
                }
            } else {
                app.editor.up(tw, shift);
            }
            false
        }
        KeyCode::Down => {
            let last_row = app.editor.layout(tw).len() - 1;
            if !shift
                && !ctrl
                && !alt
                && app.editor.selection().is_none()
                && app.editor.cursor_pos(tw).0 == last_row
            {
                app.history_next();
            } else {
                app.editor.down(tw, shift);
            }
            false
        }
        KeyCode::PageUp => {
            let n = hits.transcript_view.page();
            scroll_transcript_up(app, hits, n);
            false
        }
        KeyCode::PageDown => {
            let n = hits.transcript_view.page();
            scroll_transcript_down(app, hits, n);
            false
        }
        KeyCode::Char(c) if !ctrl || alt => {
            app.editor.insert_char(c);
            false
        }
        KeyCode::Esc => {
            if let Some(job) = &app.job {
                job.cancel();
                app.flash("cancelling…");
            } else if app.has_selection() {
                hits.drag = Drag::None;
                app.clear_selections();
            } else if app.busy {
                app.request_cancel();
            }
            false
        }
        _ => false,
    }
}

fn input_index_at(app: &App, hits: &Hits, x: u16, y: u16) -> usize {
    let r = hits.areas.input;
    let rel_y = (y.saturating_sub(r.y) as usize).min(r.height.saturating_sub(1) as usize);
    let rel_x = (x.saturating_sub(r.x) as usize).saturating_sub(PROMPT_W);
    app.editor.index_at(
        hits.areas.input_text_w.max(1),
        rel_y + hits.input_scroll,
        rel_x,
    )
}

pub(super) fn handle_mouse(app: &mut App, hits: &mut Hits, m: MouseEvent) {
    if matches!(m.kind, MouseEventKind::Down(_)) {
        app.end_tab_rename();
    }
    if local_terminal::mouse(app, m) {
        return;
    }
    if app.inbox_view.is_some() && !app.key_sheet {
        inbox_ui::mouse(app, hits, m);
        return;
    }
    if app.settings_view.is_some() && app.picker.is_none() && !app.key_sheet {
        settings::mouse(app, hits, m);
        return;
    }
    if matches!(m.kind, MouseEventKind::Down(_) | MouseEventKind::Drag(_)) {
        hits.card_header_pressed = None;
        app.busy_send_confirmation = None;
    }
    if app.raster.active() && !worker_input::active(app) {
        modal::mouse(app, hits, &m);
        return;
    }
    if worker_input::active(app) {
        if !modal::mouse(app, hits, &m) {
            worker_input::mouse(app, hits, &m);
        }
        return;
    }
    let permissions_hit = contains(hits.areas.permissions, m.column, m.row);
    let permissions_allowed = app
        .picker
        .as_ref()
        .is_none_or(|picker| picker.kind == PickerKind::Trust)
        && app.activity.detail.is_none()
        && !workers::overlay_open(app);
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        hits.permissions_pressed = permissions_hit && permissions_allowed;
        if hits.permissions_pressed {
            return;
        }
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.permissions_pressed)
    {
        if permissions_hit && permissions_allowed {
            if app
                .picker
                .as_ref()
                .is_some_and(|picker| picker.kind == PickerKind::Trust)
            {
                app.dismiss_picker();
            } else {
                app.open_trust_picker();
            }
        }
        return;
    }
    if modal::mouse(app, hits, &m) {
        return;
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|picker| picker.kind == PickerKind::Trust)
        && m.kind == MouseEventKind::Down(MouseButton::Left)
        && !contains(hits.areas.permissions_popup, m.column, m.row)
    {
        app.dismiss_picker();
    }
    if app.header_dropdown.is_some()
        && m.kind == MouseEventKind::Down(MouseButton::Left)
        && !hits
            .areas
            .header_dropdown
            .is_some_and(|rect| contains(rect, m.column, m.row))
    {
        app.dismiss_picker();
        return;
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|picker| picker.kind == PickerKind::Trust)
    {
        let hit = hits
            .permission_rows
            .iter()
            .find(|(rect, _)| contains(*rect, m.column, m.row))
            .map(|(_, index)| *index);
        match m.kind {
            MouseEventKind::Down(MouseButton::Left) => {
                hits.permission_row_pressed = hit;
                if let Some(index) = hit {
                    app.picker.as_mut().unwrap().state.select(Some(index));
                }
            }
            MouseEventKind::Up(MouseButton::Left) => {
                if let Some(index) = hits
                    .permission_row_pressed
                    .take()
                    .filter(|index| Some(*index) == hit)
                {
                    app.picker.as_mut().unwrap().state.select(Some(index));
                    app.apply_picker_selection(None, Some(hits));
                }
            }
            MouseEventKind::Drag(_) => hits.permission_row_pressed = None,
            _ => {}
        }
        return;
    }
    let attention_hit = hits
        .areas
        .header_attention
        .is_some_and(|rect| contains(rect, m.column, m.row));
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        hits.header_attention_pressed = attention_hit;
        if attention_hit {
            return;
        }
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_attention_pressed)
    {
        if attention_hit {
            inbox_ui::open(app);
        }
        return;
    }
    let home_hit = hits
        .areas
        .header_home
        .is_some_and(|rect| contains(rect, m.column, m.row));
    let provider_hit = hits
        .areas
        .header_provider
        .is_some_and(|rect| contains(rect, m.column, m.row));
    let model_hit = hits
        .areas
        .header_model
        .is_some_and(|rect| contains(rect, m.column, m.row));
    let effort_hit = hits
        .areas
        .header_effort
        .is_some_and(|rect| contains(rect, m.column, m.row));
    let credits_hit = hits
        .areas
        .header_credits
        .is_some_and(|rect| contains(rect, m.column, m.row));
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        hits.header_provider_pressed = provider_hit;
        hits.header_model_pressed = model_hit;
        hits.header_effort_pressed = effort_hit;
        hits.header_home_pressed = home_hit;
        hits.header_credits_pressed = credits_hit;
        hits.header_email_pressed = false;
        if home_hit || credits_hit || provider_hit || model_hit || effort_hit {
            return;
        }
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_provider_pressed)
    {
        if let Some(chip) = hits.areas.header_provider.filter(|_| provider_hit) {
            app.toggle_header_dropdown(hits, PickerKind::Provider, chip);
        }
        return;
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_model_pressed)
    {
        if let Some(chip) = hits.areas.header_model.filter(|_| model_hit) {
            app.toggle_header_dropdown(hits, PickerKind::Model, chip);
        }
        return;
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_effort_pressed)
    {
        if let Some(chip) = hits.areas.header_effort.filter(|_| effort_hit) {
            app.toggle_header_dropdown(hits, PickerKind::Effort, chip);
        }
        return;
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_home_pressed)
    {
        if home_hit {
            if landing::visible(app) {
                landing::back_to_chat(app);
            } else {
                landing::open_home(app);
            }
        }
        return;
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_credits_pressed)
    {
        if credits_hit {
            app.show_credit_details(false);
        }
        return;
    }
    let idle_notice_hit = app.picker.is_none()
        && hits
            .areas
            .idle_notice
            .is_some_and(|area| contains(area, m.column, m.row));
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        hits.idle_notice_pressed = idle_notice_hit;
        if idle_notice_hit {
            return;
        }
    }
    if hits.idle_notice_pressed {
        match m.kind {
            MouseEventKind::Up(MouseButton::Left) => {
                hits.idle_notice_pressed = false;
                if idle_notice_hit {
                    app.open_idle_picker();
                }
                return;
            }
            MouseEventKind::Drag(MouseButton::Left) => {
                hits.idle_notice_pressed = false;
                return;
            }
            _ => {}
        }
    }
    let email_hit = hits
        .areas
        .header_email
        .is_some_and(|rect| contains(rect, m.column, m.row));
    if m.kind == MouseEventKind::Down(MouseButton::Left) {
        hits.header_email_pressed = email_hit;
        if email_hit {
            return;
        }
    }
    if m.kind == MouseEventKind::Up(MouseButton::Left)
        && std::mem::take(&mut hits.header_email_pressed)
    {
        if email_hit {
            app.header_email_revealed = !app.header_email_revealed;
        }
        return;
    }
    if chatref::handle_mouse(app, hits, m) {
        return;
    }
    if app.picker.is_none() && landing::visible(app) && landing::handle_mouse(app, hits, m) {
        return;
    }
    if app.activity.detail.is_some() {
        let file = hits
            .activity_file_targets
            .iter()
            .find(|(rect, _)| contains(*rect, m.column, m.row))
            .map(|(_, file)| file.clone());
        if m.kind == MouseEventKind::Down(MouseButton::Left) {
            app.activity.pressed_file = file;
            return;
        }
        if m.kind == MouseEventKind::Up(MouseButton::Left) {
            if let Some(pressed) = app
                .activity
                .pressed_file
                .take()
                .filter(|pressed| Some(pressed) == file.as_ref())
            {
                app.activity.detail = None;
                app.open_file_candidate(pressed, true);
            }
            return;
        }
        match m.kind {
            MouseEventKind::ScrollUp => {
                app.activity.detail_scroll = app.activity.detail_scroll.saturating_sub(3);
                app.activity.follow_match = false;
            }
            MouseEventKind::ScrollDown => {
                app.activity.detail_scroll = app.activity.detail_scroll.saturating_add(3);
                app.activity.follow_match = false;
            }
            _ => {}
        }
        return;
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Files)
    {
        if let Some(index) = hits
            .related_file_targets
            .iter()
            .find(|(rect, _)| contains(*rect, m.column, m.row))
            .map(|(_, index)| *index)
        {
            if m.kind == MouseEventKind::Down(MouseButton::Left) {
                app.picker.as_mut().unwrap().state.select(Some(index));
                app.related_files.pressed = Some(index);
            }
            if m.kind == MouseEventKind::Up(MouseButton::Left)
                && app.related_files.pressed.take() == Some(index)
            {
                app.apply_picker_selection(None, Some(hits));
            }
        }
        if matches!(m.kind, MouseEventKind::Drag(_) | MouseEventKind::Up(_)) {
            app.related_files.pressed = None;
        }
        return;
    }
    if app.picker.is_some() {
        if app
            .picker
            .as_ref()
            .is_some_and(|picker| picker.kind == PickerKind::Agents)
        {
            if let Some(list) = hits.areas.agents_list {
                if m.kind == MouseEventKind::Down(MouseButton::Left)
                    && contains(list, m.column, m.row)
                {
                    let picker = app.picker.as_ref().unwrap();
                    let selected = picker.state.selected().unwrap_or(0);
                    let visible = usize::from(list.height.saturating_sub(2)).max(1);
                    let offset = selected.saturating_sub(visible.saturating_sub(1));
                    let row = usize::from(m.row.saturating_sub(list.y + 1)) + offset;
                    if row < picker.filtered().len() {
                        app.picker.as_mut().unwrap().state.select(Some(row));
                    }
                }
            }
            return;
        }
        let max = hits.update_rows.saturating_sub(hits.update_view.max(1));
        if let Some(picker) = app.picker.as_mut().filter(|p| {
            matches!(
                p.kind,
                PickerKind::Update
                    | PickerKind::WhatsNew
                    | PickerKind::Tokens
                    | PickerKind::Related
                    | PickerKind::Integrations
                    | PickerKind::ArtifactDetail
            )
        }) {
            match m.kind {
                MouseEventKind::ScrollUp => picker
                    .state
                    .select(Some(picker.state.selected().unwrap_or(0).saturating_sub(3))),
                MouseEventKind::ScrollDown => picker
                    .state
                    .select(Some((picker.state.selected().unwrap_or(0) + 3).min(max))),
                _ => {}
            }
        }
        if m.kind == MouseEventKind::Up(MouseButton::Left) {
            if let Some(index) = hits
                .picker_rows
                .iter()
                .find(|(rect, _)| contains(*rect, m.column, m.row))
                .map(|(_, index)| *index)
            {
                if let Some(picker) = app.picker.as_mut() {
                    picker.state.select(Some(index));
                }
                app.apply_picker_selection(None, Some(hits));
            }
        }
        return;
    }
    if images::mouse(app, hits, &m) || questions::mouse(app, hits, &m) {
        return;
    }
    if workers::handle_mouse(app, hits, &m) || queue::handle_mouse(app, hits, &m) {
        app.workspace.focused = None;
        return;
    }
    if workspace::handle_mouse(app, hits, &m) {
        return;
    }
    let (x, y) = (m.column, m.row);
    let t = hits.areas.transcript;
    let rail = hits.areas.transcript_rail;
    if let Drag::Scrollbar(grab) = hits.drag {
        match m.kind {
            MouseEventKind::Drag(MouseButton::Left) => {
                let at = usize::from(y.saturating_sub(rail.y)) * 8 + pointer::sub_row();
                let track = usize::from(rail.height) * 8;
                let (_, size) = hits.transcript_view.scroll_thumb_eighths(rail.height);
                let travel = track.saturating_sub(size);
                let max = hits
                    .transcript_content_height
                    .saturating_sub(hits.transcript_viewport_height);
                let top = (at.saturating_sub(usize::from(grab)).min(travel) * max + travel / 2)
                    / travel.max(1);
                app.view.set_scroll_intent(max.saturating_sub(top));
            }
            MouseEventKind::Up(MouseButton::Left) => hits.drag = Drag::None,
            _ => {}
        }
        return;
    }
    if m.kind == MouseEventKind::Down(MouseButton::Left) && contains(rail, x, y) {
        let (offset, size) = hits.transcript_view.scroll_thumb_eighths(rail.height);
        let at = usize::from(y - rail.y) * 8 + pointer::sub_row();
        app.view.clear_selection();
        hits.file_click = None;
        if at < offset {
            scroll_transcript_up(app, hits, hits.transcript_view.page());
        } else if at >= offset + size {
            scroll_transcript_down(app, hits, hits.transcript_view.page());
        } else {
            hits.drag = Drag::Scrollbar((at - offset) as u16);
        }
        return;
    }
    match m.kind {
        MouseEventKind::Down(MouseButton::Left) => {
            hits.file_click = None;
            if let Some((_, id)) = hits.areas.pinned_card.filter(|(r, _)| contains(*r, x, y)) {
                app.activity.toggle_card(id, app.expanded_activity);
                app.view.clear_selection();
                hits.drag = Drag::None;
                return;
            }
            if contains(hits.areas.run_cancel, x, y) {
                app.request_cancel();
                return;
            }
            if contains(hits.areas.bottom_button, x, y) {
                app.view.follow_tail();
                app.view.clear_selection();
                hits.drag = Drag::None;
                app.workspace.focused = None;
                return;
            }
            let clicks = hits.clicks.register(x, y, Instant::now());
            let pal = hits.areas.palette;
            if pal.height > 0 && contains(pal, x, y) {
                let entries = app.palette_entries();
                let visible = pal.height.saturating_sub(2) as usize;
                let first = app
                    .palette
                    .selected
                    .saturating_sub(visible.saturating_sub(1));
                let row = (y.saturating_sub(pal.y + 1)) as usize;
                if let Some(e) = entries.get(first + row) {
                    let e = e.clone();
                    app.complete_palette(e);
                }
                return;
            }
            if contains(t, x, y) {
                if x.saturating_sub(t.x) < 2 {
                    if let Some(i) = app.view.identity_at((y - t.y) as usize) {
                        if app.messages.get(i).is_some_and(ChatLine::toggles) {
                            app.activity.toggle_card(i, app.expanded_activity);
                            hits.drag = Drag::None;
                            return;
                        }
                    }
                }
                hits.card_header_pressed = activity::card_header_at(app, hits, x, y);
                app.editor.clear_selection();
                hits.drag = Drag::Transcript;
                let pos = app.view.pos_at((y - t.y) as isize, (x - t.x) as usize);
                match (pos, clicks) {
                    (None, _) => {
                        app.view.clear_selection();
                        hits.drag = Drag::None;
                    }
                    (Some(p), 1) => {
                        hits.file_click = Some(p);
                        app.view.start_selection(p);
                    }
                    (Some(p), 2) => {
                        app.view.select_word(p);
                        hits.drag = Drag::None;
                    }
                    (Some(p), _) => {
                        app.view.select_line(p);
                        hits.drag = Drag::None;
                    }
                }
            } else if contains(hits.areas.input, x, y) {
                app.questions.focused = false;
                app.workspace.focused = None;
                app.view.clear_selection();
                hits.drag = Drag::Input;
                let idx = input_index_at(app, hits, x, y);
                match clicks {
                    1 => app.editor.move_to(idx, false),
                    2 => app.editor.select_word_at(idx),
                    _ => app.editor.select_line_at(idx),
                }
            }
        }
        MouseEventKind::Drag(MouseButton::Left) => {
            hits.file_click = None;
            match hits.drag {
                Drag::Transcript => {
                    if y < t.y {
                        scroll_transcript_up(app, hits, 1);
                    } else if y >= t.y + t.height {
                        scroll_transcript_down(app, hits, 1);
                    }
                    let rel_row = y as isize - t.y as isize;
                    let rel_col = x.saturating_sub(t.x) as usize;
                    let p = app
                        .view
                        .pos_at(rel_row, rel_col)
                        .or_else(|| app.view.last_pos());
                    if let Some(p) = p {
                        app.view.extend_selection(p);
                    }
                }
                Drag::Input => {
                    let idx = input_index_at(app, hits, x, y);
                    app.editor.move_to(idx, true);
                }
                Drag::None | Drag::Scrollbar(_) => {}
            }
        }
        MouseEventKind::Up(MouseButton::Left) => {
            if let Some(id) = hits.card_header_pressed.take() {
                if activity::card_header_at(app, hits, x, y) == Some(id) {
                    app.activity.toggle_card(id, app.expanded_activity);
                    app.view.clear_selection();
                    hits.drag = Drag::None;
                    hits.file_click = None;
                    return;
                }
            }
            let clicked = hits.file_click.take();
            if hits.drag == Drag::Transcript {
                if let Some((anchor, head)) = app.view.sel.filter(|(a, b)| a == b) {
                    let release = app
                        .view
                        .pos_at(y as isize - t.y as isize, x.saturating_sub(t.x) as usize);
                    if clicked == Some(head) && contains(t, x, y) && release == Some(head) {
                        if let Some(row) = app.view.rows.get(anchor.row) {
                            let mut candidates: Vec<_> = row
                                .links
                                .iter()
                                .filter(|(a, b, _)| *a <= head.col && head.col < *b)
                                .map(|(_, _, c)| c.clone())
                                .collect();
                            candidates.sort_by_key(|c| std::cmp::Reverse(c.range.len()));
                            let fallback = candidates.first().cloned();
                            if let Some(candidate) = candidates
                                .into_iter()
                                .find(|c| crate::file_links::resolve(c, &app.cwd).is_ok())
                                .or(fallback)
                            {
                                if m.modifiers.contains(KeyModifiers::ALT) {
                                    app.show_file_actions(candidate, app.cwd.clone());
                                } else {
                                    app.open_file_candidate(candidate, false);
                                }
                            } else if let Some(url) = row
                                .web_links
                                .iter()
                                .find(|(a, b, _)| *a <= head.col && head.col < *b)
                                .map(|(_, _, url)| url.clone())
                            {
                                app.open_web_link(url);
                            }
                        }
                    }
                }
                app.view.finish_selection();
            }
            hits.drag = Drag::None;
        }
        MouseEventKind::Down(MouseButton::Right) => {
            if app.has_selection() {
                app.copy(false);
            } else {
                app.paste_clipboard();
            }
        }
        MouseEventKind::ScrollUp if contains(hits.areas.input, x, y) => app.scroll_input(hits, -3),
        MouseEventKind::ScrollDown if contains(hits.areas.input, x, y) => app.scroll_input(hits, 3),
        MouseEventKind::ScrollUp => scroll_transcript_up(app, hits, 3),
        MouseEventKind::ScrollDown => scroll_transcript_down(app, hits, 3),
        _ => {}
    }
}

fn scroll_transcript_up(app: &mut App, hits: &Hits, n: usize) {
    app.view.set_scroll_intent(
        app.view.scroll.saturating_add(n).min(
            hits.transcript_content_height
                .saturating_sub(hits.transcript_viewport_height),
        ),
    );
}

fn scroll_transcript_down(app: &mut App, _hits: &Hits, n: usize) {
    app.view
        .set_scroll_intent(app.view.scroll.saturating_sub(n));
}
