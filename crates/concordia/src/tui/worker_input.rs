use super::*;

pub(super) struct Review {
    job: u32,
    request: Arc<crate::provider::turn::NativeRequest>,
    answers: Vec<usize>,
    selections: Vec<Vec<usize>>,
    active_selections: Vec<usize>,
    texts: Vec<Option<String>>,
    note: String,
    notice: Option<String>,
    selected: usize,
    armed: bool,
    follow_selection: bool,
    scroll: usize,
    max_scroll: usize,
    targets: Vec<(Area, usize)>,
    pressed: Option<usize>,
}

pub(super) fn active(app: &App) -> bool {
    app.deleg.input.is_some()
}

pub(super) fn apply_measurement(app: &mut App, scroll: usize, max_scroll: usize) {
    if let Some(review) = app.deleg.input.as_mut() {
        review.max_scroll = max_scroll;
        review.scroll = scroll;
        review.follow_selection = false;
    }
}

pub(super) fn open(app: &mut App, id: u32) {
    let Some(request) = app
        .deleg
        .d
        .get(id)
        .and_then(|job| job.native_inputs().into_iter().next())
    else {
        app.flash("No live native request for that worker attempt");
        return;
    };
    open_request(app, id, request);
}

pub(super) fn attention_id(
    conversation: &str,
    job: u32,
    request: &crate::provider::turn::NativeRequest,
) -> String {
    use sha2::{Digest, Sha256};
    let envelope = request.envelope();
    let binding = format!(
        "{conversation}\0{}\0{}\0{}\0{:?}",
        envelope.native_session_id, envelope.connection_id, envelope.request_id, envelope.owner
    );
    format!(
        "worker-native:{job}:{:x}",
        Sha256::digest(binding.as_bytes())
    )
}

pub(super) fn for_attention(
    app: &App,
    id: &str,
) -> Option<(u32, Arc<crate::provider::turn::NativeRequest>)> {
    let (job, _) = id.strip_prefix("worker-native:")?.split_once(':')?;
    let job = job.parse().ok()?;
    let conversation = app.deleg.d.conversation_id();
    let request = app
        .deleg
        .d
        .get(job)?
        .native_inputs()
        .into_iter()
        .find(|request| attention_id(conversation, job, request) == id)?;
    Some((job, request))
}

pub(super) fn reply_from_inbox(app: &mut App, id: &str, reply: &str) -> Result<(), String> {
    let (job, request) = for_attention(app, id).ok_or("The worker is no longer waiting.")?;
    let result = request.choices_with_selections(&[Vec::new()], &[Some(reply.to_owned())])?;
    app.deleg
        .d
        .answer_native_input(job, request.envelope(), result)
}

pub(super) fn open_request(
    app: &mut App,
    id: u32,
    request: Arc<crate::provider::turn::NativeRequest>,
) {
    app.deleg.input = Some(Review {
        job: id,
        request,
        answers: Vec::new(),
        selections: Vec::new(),
        active_selections: Vec::new(),
        texts: Vec::new(),
        note: String::new(),
        notice: None,
        selected: 0,
        armed: false,
        follow_selection: false,
        scroll: 0,
        max_scroll: 0,
        targets: Vec::new(),
        pressed: None,
    });
}

fn choose(app: &mut App, option: usize) {
    let Some(mut review) = app.deleg.input.take() else {
        return;
    };
    let questions = questions::native_questions(&review.request);
    let count = questions
        .get(review.answers.len())
        .map_or(0, |(_, options)| options.len());
    let text_reply = review.request.allows_text(review.answers.len()) && option == count;
    let multiple = review.request.allows_multiple(review.answers.len());
    let selection = if option >= count {
        Vec::new()
    } else if multiple {
        if review.active_selections.is_empty() {
            vec![option]
        } else {
            review.active_selections.clone()
        }
    } else {
        vec![option]
    };
    if option >= count && (!text_reply || review.note.trim().is_empty()) {
        app.deleg.input = Some(review);
        return;
    }
    if !app.deleg.d.get(review.job).is_some_and(|job| {
        job.native_inputs()
            .iter()
            .any(|request| request.envelope() == review.request.envelope())
    }) {
        app.flash("Native worker request expired; inspect the current attempt");
        return;
    }
    review.answers.push(option);
    review.selections.push(selection);
    review.active_selections.clear();
    review.texts.push(
        (review.request.allows_text(review.answers.len() - 1) && !review.note.trim().is_empty())
            .then(|| std::mem::take(&mut review.note)),
    );
    review.note.clear();
    review.pressed = None;
    review.targets.clear();
    if review.answers.len() < questions.len() {
        review.selected = 0;
        review.scroll = 0;
        review.armed = false;
        app.deleg.input = Some(review);
        return;
    }
    let result = review
        .request
        .choices_with_selections(&review.selections, &review.texts)
        .and_then(|answer| {
            app.deleg
                .d
                .answer_native_input(review.job, review.request.envelope(), answer)
        });
    app.flash(match result {
        Ok(()) => "Native decision sent to the selected worker attempt".into(),
        Err(error) => error,
    });
}

pub(super) fn key(app: &mut App, key: &KeyEvent) -> bool {
    if active(app)
        && ((matches!(key.code, KeyCode::Char('v' | 'V'))
            && key.modifiers.contains(KeyModifiers::CONTROL))
            || key.code == KeyCode::Insert && key.modifiers.contains(KeyModifiers::SHIFT))
    {
        match clipboard::get_text() {
            Ok(text) => paste(app, &text),
            Err(error) => {
                if let Some(review) = &mut app.deleg.input {
                    review.notice = Some(format!("Paste failed: {error}"));
                }
            }
        }
        return true;
    }
    if app.deleg.input.is_none() && key.code == KeyCode::F(8) && app.picker.is_none() {
        if let Some(id) = app.deleg.selected.filter(|id| {
            app.deleg
                .d
                .get(*id)
                .is_some_and(|job| !job.native_inputs().is_empty())
        }) {
            open(app, id);
            return true;
        }
    }
    let Some(review) = app.deleg.input.as_mut() else {
        return false;
    };
    let count = questions::native_questions(&review.request)
        .get(review.answers.len())
        .map_or(0, |(_, options)| options.len());
    let text_reply = review.request.allows_text(review.answers.len());
    let options = count + usize::from(text_reply);
    match key.code {
        KeyCode::Esc => app.deleg.input = None,
        KeyCode::Char('c') if key.modifiers.contains(KeyModifiers::CONTROL) => {
            app.deleg.input = None
        }
        KeyCode::F(8) => {
            review.armed = !review.armed;
            review.follow_selection = review.armed;
        }
        KeyCode::PageUp => {
            review.armed = false;
            review.scroll = review.scroll.saturating_sub(10);
        }
        KeyCode::PageDown => {
            review.armed = false;
            review.scroll = (review.scroll + 10).min(review.max_scroll);
        }
        KeyCode::Up if review.armed && options > 0 => {
            review.selected = (review.selected + options - 1) % options;
            review.follow_selection = true;
        }
        KeyCode::Down | KeyCode::Tab if review.armed && options > 0 => {
            review.selected = (review.selected + 1) % options;
            review.follow_selection = true;
        }
        KeyCode::Up => review.scroll = review.scroll.saturating_sub(1),
        KeyCode::Down => review.scroll = (review.scroll + 1).min(review.max_scroll),
        KeyCode::Enter
            if review.armed && text_reply && key.modifiers.contains(KeyModifiers::SHIFT) =>
        {
            crate::provider::interaction::append_reply(&mut review.note, "\n");
            review.selected = count;
            review.follow_selection = true;
        }
        KeyCode::Char(' ')
            if review.armed
                && review.request.allows_multiple(review.answers.len())
                && review.selected < count =>
        {
            if let Some(position) = review
                .active_selections
                .iter()
                .position(|option| *option == review.selected)
            {
                review.active_selections.remove(position);
            } else {
                review.active_selections.push(review.selected);
            }
        }
        KeyCode::Enter if review.armed => {
            let selected = review.selected;
            choose(app, selected);
        }
        KeyCode::Char(option @ '1'..='9')
            if review.armed && review.selected < count && key.modifiers.is_empty() =>
        {
            choose(app, (option as u8 - b'1') as usize)
        }
        KeyCode::Char(character)
            if review.armed
                && text_reply
                && !key
                    .modifiers
                    .intersects(KeyModifiers::ALT | KeyModifiers::CONTROL) =>
        {
            if crate::provider::interaction::append_reply(&mut review.note, &character.to_string())
            {
                review.notice = None;
            } else {
                review.notice = Some("Reply exceeds 4096 bytes; existing text retained".into());
            }
            review.selected = count;
            review.follow_selection = true;
        }
        KeyCode::Backspace if review.armed && text_reply => {
            review.note.pop();
            review.selected = count;
        }
        _ => {}
    }
    true
}
pub(super) fn paste(app: &mut App, text: &str) {
    let Some(review) = app.deleg.input.as_mut() else {
        return;
    };
    if review.armed && review.request.allows_text(review.answers.len()) {
        if crate::provider::interaction::append_reply(
            &mut review.note,
            &text::normalize_newlines(text),
        ) {
            review.notice = None;
            review.selected = questions::native_questions(&review.request)
                .get(review.answers.len())
                .map_or(0, |(_, options)| options.len());
            review.follow_selection = true;
        } else {
            review.notice = Some(
                "Reply paste exceeds 4096 bytes or contains controls; existing text retained"
                    .into(),
            );
        }
    }
}

pub(super) fn mouse(app: &mut App, hits: &mut Hits, event: &MouseEvent) {
    let Some(review) = app.deleg.input.as_mut() else {
        return;
    };
    let hit = hits
        .worker_input_targets
        .iter()
        .find(|(rect, _)| contains(*rect, event.column, event.row))
        .map(|(_, option)| *option);
    match event.kind {
        MouseEventKind::Down(MouseButton::Left) => review.pressed = hit,
        MouseEventKind::Up(MouseButton::Left) => {
            let pressed = review.pressed.take();
            if let Some(option) = hit.filter(|_| pressed == hit) {
                if review.request.allows_multiple(review.answers.len()) {
                    if let Some(position) = review
                        .active_selections
                        .iter()
                        .position(|item| *item == option)
                    {
                        review.active_selections.remove(position);
                    } else {
                        review.active_selections.push(option);
                    }
                } else {
                    choose(app, option);
                }
            }
        }
        MouseEventKind::ScrollUp => {
            review.armed = false;
            review.scroll = review.scroll.saturating_sub(3);
        }
        MouseEventKind::ScrollDown => {
            review.armed = false;
            review.scroll = (review.scroll + 3).min(review.max_scroll);
        }
        _ => {}
    }
}

pub(super) fn draw(f: &mut Frame, app: &App, hits: &mut Hits) {
    let area = f.area();
    let Some(review) = app.deleg.input.as_ref() else {
        return;
    };
    let envelope = review.request.envelope();
    let owner = review.request.owner();
    let mut rows: Vec<(String, Option<usize>)> = Vec::new();
    let mut text = |text: String, option| {
        rows.extend(
            workers::wrap_plain(&text, area.width.saturating_sub(4).max(1) as usize)
                .into_iter()
                .map(|line| (line, option)),
        );
    };
    if let Some(turn) = envelope.native_turn_id.as_deref() {
        text(format!("Native turn: {turn}"), None);
        text(
            serde_json::to_string_pretty(&review.request.params).unwrap_or_default(),
            None,
        );
        if let Some(detail) = app
            .deleg
            .d
            .get(review.job)
            .and_then(|job| {
                job.cards
                    .iter()
                    .find(|card| Some(card.id.as_str()) == review.request.params["itemId"].as_str())
            })
            .and_then(|card| card.detail.as_ref())
        {
            text(detail.clone(), None);
        }
    }
    text(
        format!(
            "Worker #{} · {} / {}",
            review.job,
            owner.map_or("unknown", |owner| owner.provider.as_str()),
            owner.map_or("unknown", |owner| owner.account.as_str())
        ),
        None,
    );
    text(
        format!(
            "Run {} · attempt {}",
            owner.map_or("unknown", |owner| owner.run_id.as_str()),
            owner.map_or("unknown", |owner| owner.attempt_id.as_str())
        ),
        None,
    );
    text(
        format!(
            "Native session: {} · connection {} · request {}",
            envelope.native_session_id, envelope.connection_id, envelope.request_id
        ),
        None,
    );
    text(
        if review.request.allows_multiple(review.answers.len()) {
            "F8 enters/leaves options · arrows select/scroll · Space toggles · Enter confirms · Esc / X returns to chat and leaves the request pending".into()
        } else {
            "F8 enters/leaves options · arrows select/scroll · Enter confirms · Esc / X returns to chat and leaves the request pending".into()
        },
        None,
    );
    if let Some(plan) = review
        .request
        .params
        .get("plan")
        .and_then(serde_json::Value::as_str)
    {
        text(plan.to_owned(), None);
    }
    if !review.request.is_active() {
        text("This native request is no longer active. Close this view and inspect the current attempt.".into(), None);
    }
    let questions = questions::native_questions(&review.request);
    if let Some(tool) = review.request.params.get("toolCall") {
        for key in ["rawInput", "content", "locations"] {
            if let Some(detail) = tool.get(key).filter(|detail| !detail.is_null()) {
                text(format!("Tool {key}: {detail}"), None);
            }
        }
    }
    if let Some((prompt, options)) = questions.get(review.answers.len()) {
        if let Some(notice) = &review.notice {
            text(notice.clone(), None);
        }
        text(
            format!(
                "Question {} of {}: {prompt}",
                review.answers.len() + 1,
                questions.len()
            ),
            None,
        );
        for (index, option) in options.iter().enumerate() {
            let marked = review.active_selections.contains(&index);
            text(
                format!(
                    "{} {} {}. {option}",
                    if review.armed && review.selected == index {
                        ">"
                    } else {
                        " "
                    },
                    if review.request.allows_multiple(review.answers.len()) {
                        if marked {
                            "[x]"
                        } else {
                            "[ ]"
                        }
                    } else {
                        "   "
                    },
                    index + 1
                ),
                Some(index),
            );
        }
        if review.request.allows_text(review.answers.len()) {
            text(
                format!(
                    "{} Write a reply: {}",
                    if review.armed && review.selected == options.len() {
                        ">"
                    } else {
                        " "
                    },
                    if review.note.is_empty() {
                        "type or paste; Enter submits, Shift+Enter adds a line"
                    } else {
                        &review.note
                    }
                ),
                Some(options.len()),
            );
        }
    }
    let block = Block::default()
        .borders(Borders::ALL)
        .title(" native worker input ");
    let inner = block.inner(area);
    let max_scroll = rows.len().saturating_sub(inner.height as usize);
    let mut scroll = review.scroll;
    if review.follow_selection {
        if let Some(selected) = rows
            .iter()
            .position(|(_, option)| *option == Some(review.selected))
        {
            if selected < scroll {
                scroll = selected;
            }
            if selected >= scroll + inner.height as usize {
                scroll = selected.saturating_sub(inner.height.saturating_sub(1) as usize);
            }
        }
    }
    scroll = scroll.min(max_scroll);
    hits.worker_input_scroll = scroll;
    hits.worker_input_max_scroll = max_scroll;
    hits.worker_input_targets.clear();
    let visible = rows
        .into_iter()
        .skip(scroll)
        .take(inner.height as usize)
        .enumerate()
        .map(|(row, (text, option))| {
            if let Some(option) = option {
                hits.worker_input_targets.push((
                    Area::new(inner.x, inner.y + row as u16, inner.width, 1),
                    option,
                ));
            }
            Line::from(text)
        })
        .collect::<Vec<_>>();
    f.render_widget(Clear, area);
    f.render_widget(Paragraph::new(visible).block(block), area);
    modal::draw_close(f, area, app, hits, modal::Target::WorkerInput);
}
