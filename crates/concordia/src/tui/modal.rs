use super::*;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Target {
    Picker,
    Activity,
    WorkerInput,
    Raster,
}

pub(super) fn draw_close(
    f: &mut Frame,
    popup: Rect,
    _app: &mut App,
    hits: &mut Hits,
    target: Target,
) {
    if let Some(rect) = draw_close_button(f, popup) {
        hits.areas.modal_close = Some((rect, target));
    }
}

pub(super) fn draw_close_button(f: &mut Frame, popup: Rect) -> Option<Rect> {
    if popup.width < 8 || popup.height == 0 {
        return None;
    }
    let rect = Rect::new(popup.right() - 4, popup.y, 3, 1);
    f.render_widget(
        Paragraph::new(" X ").style(
            Style::default()
                .fg(Color::Cyan)
                .add_modifier(Modifier::BOLD),
        ),
        rect,
    );
    Some(rect)
}

pub(super) fn mouse(app: &mut App, hits: &mut Hits, event: &MouseEvent) -> bool {
    let hit = hits
        .areas
        .modal_close
        .filter(|(rect, _)| contains(*rect, event.column, event.row))
        .map(|(_, target)| target);
    if event.kind == MouseEventKind::Down(MouseButton::Left) && hit.is_some() {
        hits.modal_close_pressed = hit;
        return true;
    }
    if let Some(pressed) = hits.modal_close_pressed {
        if event.kind == MouseEventKind::Up(MouseButton::Left) {
            hits.modal_close_pressed = None;
            if hit == Some(pressed) {
                match pressed {
                    Target::WorkerInput => app.deleg.input = None,
                    Target::Raster => app.raster.close(),
                    Target::Picker => app.dismiss_picker(),
                    Target::Activity => {
                        app.activity.detail = None;
                        app.activity.detail_text = None;
                        app.activity.query.clear();
                    }
                }
            }
            return true;
        }
        if matches!(event.kind, MouseEventKind::Drag(_)) {
            return true;
        }
    }
    false
}

pub(super) fn draw_input(f: &mut Frame, area: Rect, app: &mut App, hits: &mut Hits) -> bool {
    if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Trust)
    {
        return false;
    }
    let hint = if let Some(picker) = &app.picker {
        if picker.kind == PickerKind::Update
            && app.job.as_ref().is_some_and(|j| j.kind == JobKind::Update)
        {
            "Chat input is paused while the update runs."
        } else if picker.filterable && picker.rows.iter().any(|row| !row.disabled()) {
            "Typing filters the list, not your chat."
        } else {
            "Chat input is paused."
        }
    } else if app.activity.detail.is_some() {
        "Typing searches output, not your chat."
    } else {
        return false;
    };
    hits.areas.bottom_button = Rect::default();
    hits.areas.input = Rect::default();
    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(ratatui::widgets::BorderType::Rounded)
        .title(Span::styled(
            " message · paused ",
            Style::default().fg(Color::Yellow),
        ))
        .padding(ratatui::widgets::Padding::new(0, 1, 0, 0))
        .border_style(Style::default().fg(Color::DarkGray));
    let inner = block.inner(area);
    let width = inner.width as usize;
    let hint = if width < 48 {
        "Chat input is paused."
    } else {
        hint
    };
    let prompt = Style::default()
        .fg(Color::Cyan)
        .add_modifier(ratatui::style::Modifier::BOLD);
    f.render_widget(
        Paragraph::new(ratatui::text::Line::from(vec![
            Span::styled("> ", prompt),
            Span::raw(hint),
        ]))
        .block(block)
        .wrap(ratatui::widgets::Wrap { trim: true })
        .style(Style::default().fg(Color::Cyan)),
        area,
    );
    true
}
