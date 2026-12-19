use super::reply_header;
use super::*;

fn card_copy_prefix(text: &str) -> usize {
    if ["◉ ", "✗ ", "✓ "]
        .iter()
        .any(|prefix| text.starts_with(prefix))
    {
        2
    } else {
        0
    }
}

pub(super) fn draw_ui(f: &mut Frame, app: &App, hits: &mut Hits) {
    hits.footer_left.clear();
    hits.permission_rows.clear();
    hits.areas.permissions_popup = Rect::default();
    hits.areas.header_dropdown = None;
    hits.areas.trust_anchor = None;
    hits.areas.run_cancel = Rect::default();
    hits.areas.idle_notice = None;
    hits.areas.pinned_card = None;
    hits.areas.modal_close = None;
    let (screen, rename_cursor) = draw_tab_strip(f, app, hits);
    let header_height = if landing::visible(app) || app.is_home_tab() {
        1
    } else {
        2
    };
    if app.local_terminal.visible() {
        local_terminal::draw(f, app, hits, screen);
        theme::apply(f.buffer_mut(), app.no_color, app.raster.native);
        return;
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Update)
    {
        hits.areas = Areas::default();
        let page = Layout::vertical([
            Constraint::Length(header_height),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(screen);
        f.render_widget(Clear, screen);
        draw_header(f, page[0], app, hits);
        draw_picker(f, page[1], app, hits);
        draw_footer(f, page[2], app, hits);
    } else {
        let (chat_screen, panel_screen) = worker_panel::split(screen, app.worker_panel_open);
        let chat_area = workspace::draw_in(f, app, chat_screen, hits);
        let text_w = (chat_area.width as usize)
            .saturating_sub(2 + PROMPT_W)
            .max(1);
        let input_rows = app.editor.layout(text_w).len().clamp(1, MAX_INPUT_ROWS);
        let mut chunks = Layout::default()
            .direction(Direction::Vertical)
            .constraints([
                Constraint::Length(header_height),
                Constraint::Min(3),
                Constraint::Length(
                    input_rows as u16 + 2 + app.images.height(chat_area.width) as u16,
                ),
                Constraint::Length(1),
            ])
            .split(chat_area)
            .to_vec();
        let queue_area = queue::carve(&mut chunks[1], app);
        let question_area = questions::carve(&mut chunks[1], app);
        let strip = workers::carve(&mut chunks[1], app);
        let idle_menu = app
            .picker
            .as_ref()
            .is_some_and(|picker| picker.kind == PickerKind::Idle);
        let run_status =
            if app.busy && (app.picker.is_none() || idle_menu) && app.activity.detail.is_none() {
                chunks[1].height = chunks[1].height.saturating_sub(1);
                Rect::new(chunks[1].x, chunks[1].bottom(), chunks[1].width, 1)
            } else {
                Rect::default()
            };

        let (menu_rows, min_menu_rows) = match app.picker.as_ref() {
            Some(picker) if picker.kind == PickerKind::Agents => {
                (picker.filtered().len().saturating_add(2) as u16, 0)
            }
            Some(picker) if picker.kind == PickerKind::Trust && app.settings_view.is_none() => {
                (10, picker.filtered().len().saturating_add(2) as u16)
            }
            Some(_) if idle_menu => (5, 0),
            _ => (0, 0),
        };
        let mut picker_area = if menu_rows > 0 {
            let available = chunks[1].height;
            let menu_rows = available
                .saturating_sub(3)
                .max(min_menu_rows)
                .min(available)
                .min(menu_rows);
            chunks[1].height -= menu_rows;
            Rect::new(chunks[1].x, chunks[1].bottom(), chunks[1].width, menu_rows)
        } else {
            chunks[1]
        };

        draw_header(f, chunks[0], app, hits);
        if landing::visible(app) {
            let mut home_area = brand::draw(f, chunks[1], app, hits);
            if let Some(picker) = app
                .picker
                .as_ref()
                .filter(|picker| picker.kind != PickerKind::Usage)
            {
                let row_width = home_area.width.saturating_sub(10).max(1) as usize;
                let menu_height = (picker_rows_height(picker, row_width).clamp(1, 24) as u16 + 2)
                    .min(home_area.height.saturating_sub(5));
                home_area.height -= menu_height;
                picker_area = Rect::new(
                    home_area.x,
                    home_area.bottom(),
                    home_area.width,
                    menu_height,
                );
            }
            landing::draw(f, home_area, app, hits);
        } else {
            draw_transcript(f, chunks[1], app, hits);
        }
        if app.settings_view.is_none()
            && (!landing::welcome_visible(app)
                || app.picker.is_some()
                || !app.editor.chars().is_empty())
        {
            draw_input(f, chunks[2], app, hits);
        } else {
            hits.areas.input = Rect::default();
        }
        draw_run_status(f, run_status, app, hits);
        questions::draw(f, question_area, app, hits);
        queue::draw(f, queue_area, app, hits);
        if app
            .picker
            .as_ref()
            .is_some_and(|p| p.kind != PickerKind::Trust)
        {
            draw_picker(f, picker_area, app, hits);
        }
        draw_palette(f, chunks[1], chunks[2], app, hits);
        chatref::draw(f, chunks[1], chunks[2], app, hits);
        draw_footer(f, chunks[3], app, hits);
        if app
            .picker
            .as_ref()
            .is_some_and(|p| p.kind == PickerKind::Trust)
            && app.settings_view.is_none()
        {
            draw_picker(f, picker_area, app, hits);
        }
        workers::draw(f, strip, chunks[1], app, hits);
        if panel_screen.width > 0 {
            worker_panel::draw(f, panel_screen, app);
        }
    }
    if app.inbox_view.is_some() && app.settings_view.is_none() {
        hits.areas = Areas::default();
        let page = Layout::vertical([
            Constraint::Length(header_height),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(screen);
        f.render_widget(Clear, screen);
        draw_header(f, page[0], app, hits);
        raster::begin_frame(hits);
        inbox_ui::draw(f, page[1], app, hits);
        draw_footer(f, page[2], app, hits);
        theme::apply(f.buffer_mut(), app.no_color, app.raster.native);
        return;
    }
    if app.settings_view.is_some() {
        hits.areas = Areas::default();
        let page = Layout::vertical([
            Constraint::Length(header_height),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(screen);
        f.render_widget(Clear, screen);
        draw_header(f, page[0], app, hits);
        draw_settings(f, page[1], app, hits);
        draw_footer(f, page[2], app, hits);
        raster::begin_frame(hits);
        if app.picker.is_some() {
            let inside = Block::default().borders(Borders::ALL).inner(page[1]);
            draw_picker(f, inside, app, hits);
        }
        if app.key_sheet {
            draw_key_sheet(f, page[1], app);
        }
        theme::apply(f.buffer_mut(), app.no_color, app.raster.native);
        return;
    }
    if worker_input::active(app) {
        hits.areas = Areas::default();
        worker_input::draw(f, app, hits);
    }
    if app.raster.active() && !worker_input::active(app) {
        hits.areas = Areas::default();
        raster::draw(f, app, hits);
    }
    if app.key_sheet {
        let sheet = Layout::vertical([
            Constraint::Length(header_height),
            Constraint::Min(1),
            Constraint::Length(1),
        ])
        .split(screen);
        draw_key_sheet(f, sheet[1], app);
        raster::keep_clear_of(hits, sheet[1]);
    }
    let dropdown = hits
        .areas
        .header_dropdown
        .filter(|_| app.header_dropdown.is_some() && app.activity.detail.is_none());
    if let Some(dropdown) = dropdown {
        raster::keep_clear_of(hits, dropdown);
    } else if (app.picker.is_some() && !landing::visible(app)) || app.activity.detail.is_some() {
        raster::begin_frame(hits);
    }
    for cell in &mut f.buffer_mut().content {
        if cell.symbol().chars().any(char::is_control) {
            let clean: String = cell
                .symbol()
                .chars()
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect();
            cell.set_symbol(&clean);
        }
    }
    if let Some(cursor) = rename_cursor.filter(|_| {
        !worker_input::active(app) && !app.raster.active() && app.picker.is_none() && !app.key_sheet
    }) {
        draw_field_caret(f, cursor);
    }
    theme::apply(f.buffer_mut(), app.no_color, app.raster.native);
}

fn draw_field_caret(f: &mut Frame, cursor: Position) {
    if let Some(cell) = f.buffer_mut().cell_mut(cursor) {
        if cell.symbol() == " " {
            cell.set_symbol("▏");
        }
        cell.set_style(Style::default().add_modifier(Modifier::REVERSED));
    }
    f.set_cursor_position(cursor);
}

pub(in crate::tui) fn picker_list_state(state: PickerState) -> ListState {
    ListState::default()
        .with_selected(state.selected())
        .with_offset(state.offset())
}

pub(in crate::tui) fn phase_color(phase: &Phase) -> Color {
    match phase {
        Phase::Waiting => Color::Cyan,
        Phase::Thinking => Color::Magenta,
        Phase::Tool(_) => Color::Yellow,
        Phase::Writing => Color::Green,
    }
}

fn cell_width(text: &str) -> usize {
    text.chars().map(text::char_width).sum()
}

const DROPDOWN_ROWS: usize = 10;

fn dropdown_width(
    kind: PickerKind,
    rows: &[&PickerRow],
    title: &str,
    chip: Rect,
    screen: Rect,
) -> u16 {
    let longest = rows
        .iter()
        .map(|row| {
            if kind == PickerKind::Provider {
                row.label
                    .lines()
                    .chain(row.detail.lines())
                    .map(cell_width)
                    .max()
                    .unwrap_or(0)
            } else {
                cell_width(&row.label)
                    + if row.detail.is_empty() || kind == PickerKind::Model {
                        0
                    } else {
                        cell_width(&row.detail) + 2
                    }
            }
        })
        .max()
        .unwrap_or(0)
        .max(cell_width(title));
    let wanted = (longest + 6).max(usize::from(chip.width));
    wanted
        .max(if kind == PickerKind::Provider { 62 } else { 0 })
        .min(usize::from(screen.width)) as u16
}

pub(super) fn ellipsis(text: &str, width: usize) -> String {
    truncate_with_ellipsis(text, width, true)
}

fn truncate_with_ellipsis(text: &str, width: usize, prefer_word_boundary: bool) -> String {
    if cell_width(text) <= width {
        return text.into();
    }
    if width == 0 {
        return String::new();
    }
    if width <= 1 {
        return "…".into();
    }
    let mut used = 0usize;
    let mut end = 0usize;
    let mut last_break = None;
    for (index, ch) in text.char_indices() {
        let w = text::char_width(ch);
        if used + w > width.saturating_sub(1) {
            break;
        }
        used += w;
        end = index + ch.len_utf8();
        if prefer_word_boundary && ch.is_whitespace() {
            last_break = Some(end);
        }
    }
    let cut = last_break
        .filter(|&at| !text[..at].trim_end().is_empty())
        .unwrap_or(end);
    let mut value = text[..cut]
        .trim_end_matches(|c: char| matches!(c, '…' | ',' | '·' | ';' | ':') || c.is_whitespace())
        .to_owned();
    value.push('…');
    value
}

pub(super) fn fit_label_detail(
    label: &str,
    detail: &str,
    width: usize,
) -> (String, Option<String>) {
    if width == 0 {
        return (String::new(), None);
    }
    if detail.is_empty() {
        return (ellipsis(label, width), None);
    }
    let gap = 2;
    let detail_w = cell_width(detail);
    if detail_w <= width / 3 && width.saturating_sub(detail_w + gap) >= 8 {
        let label_room = width - detail_w - gap;
        if cell_width(label) <= label_room {
            return (label.to_owned(), Some(detail.to_owned()));
        }
        return (ellipsis(label, label_room), Some(detail.to_owned()));
    }
    let label_w = cell_width(label);
    if label_w + gap >= width {
        return (ellipsis(label, width), None);
    }
    let detail_room = width.saturating_sub(label_w + gap);
    if detail_w <= detail_room {
        return (label.to_owned(), Some(detail.to_owned()));
    }
    if detail_room < 4 {
        return (ellipsis(label, width), None);
    }
    let fitted = truncate_with_ellipsis(detail, detail_room, false);
    if fitted.is_empty() || fitted == "…" {
        return (ellipsis(label, width), None);
    }
    (label.to_owned(), Some(fitted))
}

fn fit_panel_title(title: &str, popup_width: u16) -> String {
    let room = (popup_width as usize).saturating_sub(6);
    if title.is_empty() {
        String::new()
    } else {
        panel_title(&ellipsis(title, room))
    }
}

pub(super) fn panel_title(title: &str) -> String {
    format!(" {} ", title.trim())
}

fn draw_settings(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    let hide_help = app.picker.is_some();
    let trust = app.trust;
    let Some(view) = app.settings_view.as_ref() else {
        return;
    };
    let muted = Style::default().fg(theme::muted());
    let block = Block::default()
        .title(" Settings ")
        .borders(Borders::ALL)
        .border_style(muted);
    let frame = block.inner(area);
    f.render_widget(block, area);
    let inner = Rect::new(
        frame.x.saturating_add(1),
        frame.y,
        frame.width.saturating_sub(2),
        frame.height,
    );
    hits.settings_tab_areas.clear();
    hits.settings_row_areas.clear();
    if inner.width < 12 || inner.height < 5 {
        return;
    }
    let width = inner.width as usize;

    let filtering = !view.filter.is_empty();
    let full: usize = view
        .tabs
        .iter()
        .map(|tab| tab.name.chars().count() + 2)
        .sum();
    let short = |tab: &SettingsTab| tab.name.split_whitespace().next().unwrap_or("").to_string();
    let labels: Vec<String> = if full <= width {
        view.tabs.iter().map(|tab| tab.name.clone()).collect()
    } else {
        view.tabs.iter().map(short).collect()
    };
    let widths: Vec<usize> = labels.iter().map(|name| name.chars().count() + 2).collect();
    let total: usize = widths.iter().sum();
    let marker_width = 2;
    let active = view.active.min(view.tabs.len().saturating_sub(1));
    let (first, last) = if total <= width {
        (0, view.tabs.len().saturating_sub(1))
    } else {
        let mut best = None;
        for candidate_first in 0..=active {
            for candidate_last in active..view.tabs.len() {
                let used = widths[candidate_first..=candidate_last]
                    .iter()
                    .sum::<usize>()
                    + if candidate_first > 0 { marker_width } else { 0 }
                    + if candidate_last + 1 < view.tabs.len() {
                        marker_width
                    } else {
                        0
                    };
                if used <= width {
                    let count = candidate_last - candidate_first + 1;
                    let replace = best.is_none_or(|(best_count, best_used, _, _)| {
                        count > best_count || count == best_count && used < best_used
                    });
                    if replace {
                        best = Some((count, used, candidate_first, candidate_last));
                    }
                }
            }
        }
        best.map_or((active, active), |(_, _, first, last)| (first, last))
    };
    let mut spans = Vec::new();
    let mut x = inner.x;
    if first > 0 {
        spans.push(Span::styled("… ", muted));
        x += marker_width as u16;
    }
    for (index, label) in labels
        .iter()
        .enumerate()
        .skip(first)
        .take((last + 1).saturating_sub(first))
    {
        let active = index == view.active && !filtering;
        let text = format!(" {} ", label);
        let cells = text.chars().count() as u16;
        let style = if active {
            Style::default()
                .fg(theme::accent())
                .add_modifier(Modifier::BOLD | Modifier::REVERSED)
        } else {
            muted
        };
        hits.settings_tab_areas
            .push((Rect::new(x, inner.y, cells, 1), index));
        spans.push(Span::styled(text, style));
        x += cells;
    }
    if last + 1 < view.tabs.len() {
        spans.push(Span::styled(" …", muted));
    }
    f.render_widget(
        Paragraph::new(Line::from(spans)),
        Rect::new(inner.x, inner.y, inner.width, 1),
    );
    if filtering {
        f.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled("Filter  ", muted),
                Span::raw(view.filter.clone()),
            ])),
            Rect::new(inner.x, inner.y + 1, inner.width, 1),
        );
        if app.picker.is_none() && !app.key_sheet {
            let typed = view.filter.chars().map(text::char_width).sum::<usize>() as u16;
            draw_field_caret(
                f,
                Position::new(
                    (inner.x + 8 + typed).min(inner.right().saturating_sub(1)),
                    inner.y + 1,
                ),
            );
        }
    } else {
        f.render_widget(
            Paragraph::new(Line::styled("─".repeat(width), muted)),
            Rect::new(inner.x, inner.y + 1, inner.width, 1),
        );
    }

    let rows = settings::visible(view);
    let body = Rect::new(
        inner.x,
        inner.y + 3,
        inner.width,
        inner.height.saturating_sub(3),
    );
    let help_width = if body.width >= 90 {
        body.width.saturating_sub(72).max(30)
    } else {
        0
    };
    let list = Rect::new(
        body.x + 1,
        body.y,
        body.width.saturating_sub(help_width + 3).min(72),
        body.height
            .saturating_sub(if help_width == 0 { 2 } else { 0 }),
    );
    let selected = settings::selected_position(view).min(rows.len().saturating_sub(1));
    let height = list.height as usize;
    let top = if height == 0 {
        0
    } else {
        selected.saturating_sub(height - 1)
    };
    let labels: Vec<String> = rows
        .iter()
        .map(|(tab, row)| {
            let item = &view.tabs[*tab].rows[*row];
            if filtering {
                format!("{} › {}", view.tabs[*tab].name, item.label)
            } else {
                item.label.clone()
            }
        })
        .collect();
    let room = list.width as usize;
    let value_width = rows
        .iter()
        .map(|(tab, row)| cell_width(&view.tabs[*tab].rows[*row].value) + 4)
        .max()
        .unwrap_or(0)
        .min(room / 2);
    let label_width = labels
        .iter()
        .map(|label| cell_width(label) + 4)
        .max()
        .unwrap_or(0)
        .min(room.saturating_sub(value_width + 2));
    let mut lines = Vec::new();
    for (position, (tab, row)) in rows.iter().enumerate().skip(top).take(height) {
        let item = &view.tabs[*tab].rows[*row];
        let is_selected = position == selected;
        let label = ellipsis(&labels[position], label_width.saturating_sub(3));
        let leader = label_width.saturating_sub(cell_width(&label) + 2);
        let value = ellipsis(&item.value, value_width.saturating_sub(4));
        let value_style = settings_value_style(
            (item.action == "permissions").then(|| mode_color(trust)),
            &item.value,
        );
        let base = if is_selected {
            Style::default().bg(theme::selection())
        } else {
            Style::default()
        };
        let label_style = if is_selected {
            base.fg(theme::accent()).add_modifier(Modifier::BOLD)
        } else {
            base
        };
        let value_rect = Rect::new(
            list.x + label_width as u16 + 1,
            list.y + (position - top) as u16,
            (cell_width(&value) + 4) as u16,
            1,
        );
        lines.push(Line::from(vec![
            Span::styled(format!(" {label} "), label_style),
            Span::styled(format!("{} ", "·".repeat(leader)), base.fg(theme::muted())),
            Span::styled("[ ", base.fg(theme::muted())),
            Span::styled(value, base.patch(value_style)),
            Span::styled(" ]", base.fg(theme::muted())),
        ]));
        let row_rect = Rect::new(list.x, value_rect.y, value_rect.right() - list.x, 1);
        if is_selected && item.action == "permissions" {
            hits.areas.trust_anchor = Some(value_rect);
        }
        hits.settings_row_areas.push((row_rect, position));
    }
    if rows.is_empty() {
        lines.push(Line::styled(" No setting matches", muted));
    }
    f.render_widget(Paragraph::new(lines), list);
    let description = rows
        .get(selected)
        .map(|(tab, row)| view.tabs[*tab].rows[*row].description.clone())
        .unwrap_or_default();
    if help_width > 0 && !hide_help {
        let help = Rect::new(
            list.x + (label_width + value_width) as u16 + 2,
            body.y,
            help_width,
            body.height,
        );
        f.render_widget(
            Paragraph::new(description)
                .wrap(ratatui::widgets::Wrap { trim: true })
                .style(Style::default().fg(Color::Gray))
                .block(
                    Block::default()
                        .borders(Borders::LEFT)
                        .border_style(muted)
                        .title(Span::styled(" Help ", Style::default().fg(theme::accent())))
                        .padding(ratatui::widgets::Padding::horizontal(2)),
                ),
            help,
        );
    } else if !hide_help {
        let shown = rows.len().min(height) as u16;
        let help_y = list.y + shown + 1;
        f.render_widget(
            Paragraph::new(description)
                .style(muted)
                .wrap(ratatui::widgets::Wrap { trim: true }),
            Rect::new(
                inner.x,
                help_y,
                inner.width,
                inner.bottom().saturating_sub(help_y),
            ),
        );
    }
}

fn settings_value_style(mode: Option<Color>, value: &str) -> Style {
    let value = value.trim_end_matches(" ›").trim();
    let color = mode.unwrap_or(match value {
        "On" | "on" => Color::Green,
        "Off" | "off" => Color::DarkGray,
        _ => Color::Cyan,
    });
    Style::default().fg(color).add_modifier(Modifier::BOLD)
}

fn tab_prefix(index: usize, chip: &TabChip, tick: u64) -> String {
    let provider = icons::provider(chip.provider);
    match chip.status.glyph(tick) {
        Some(status) => format!(" {} {provider} {status} ", index + 1),
        None => format!(" {} {provider} ", index + 1),
    }
}

fn draw_tab_strip(f: &mut Frame, app: &App, hits: &mut Hits) -> (Rect, Option<Position>) {
    hits.tab_hits.clear();
    hits.tab_close_hits.clear();
    hits.tab_rename_hit = None;
    let area = f.area();
    if app.tab_strip.len() < 2 && app.rename_editor.is_none() || area.height < 4 {
        return (area, None);
    }
    let row = Rect::new(area.x, area.y, area.width, 1);
    f.render_widget(Clear, row);
    let mut x = row.x;
    let mut spans = Vec::new();
    let fallback;
    let chips = if app.tab_strip.is_empty() {
        fallback = vec![app.tab_chip()];
        &fallback
    } else {
        &app.tab_strip
    };
    let mut rename = None;
    let title_limit = (usize::from(row.width) / chips.len())
        .saturating_sub(13)
        .clamp(8, 24);
    let edit_limit = 24.min(usize::from(row.width).saturating_sub(12));
    let widths: Vec<usize> = chips
        .iter()
        .enumerate()
        .map(|(index, chip)| {
            let prefix = tab_prefix(index, chip, app.tick_count);
            let title = if app.rename_editor.is_some() && index == app.tab_index {
                edit_limit
            } else {
                cell_width(&ellipsis(&chip.title, title_limit))
            };
            Line::raw(prefix.as_str()).width() + title + 6
        })
        .collect();
    let active = app.tab_index.min(chips.len().saturating_sub(1));
    let mut first = 0;
    while first < active
        && widths[first..=active].iter().sum::<usize>() + 2 > usize::from(row.width)
    {
        first += 1;
    }
    for _ in 0..first {
        hits.tab_hits.push(Rect::new(row.x, row.y, 0, 1));
        hits.tab_close_hits.push(Rect::new(row.x, row.y, 0, 1));
    }
    if first > 0 {
        spans.push(Span::styled("… ", Style::default().fg(Color::Gray)));
        x = x.saturating_add(2);
    }
    let mut hidden_right = false;
    for (index, chip) in chips.iter().enumerate().skip(first) {
        let prefix = tab_prefix(index, chip, app.tick_count);
        let prefix_width = Line::raw(prefix.as_str()).width();
        let editor = app
            .rename_editor
            .as_ref()
            .filter(|_| index == app.tab_index);
        let remaining = usize::from(row.right().saturating_sub(x));
        let chrome = prefix_width + 6;
        if index != active && remaining < chrome + cell_width(&chip.title).min(5) {
            hidden_right = true;
            break;
        }
        let edit_width = edit_limit.min(remaining.saturating_sub(chrome));
        let title = if editor.is_some() {
            " ".repeat(edit_width)
        } else {
            ellipsis(
                &chip.title,
                remaining.saturating_sub(chrome).min(title_limit),
            )
        };
        let text_width = prefix_width + cell_width(&title) + 5;
        let width = text_width.min(remaining) as u16;
        if width == 0 {
            hidden_right = true;
            break;
        }
        hidden_right |= usize::from(width) < text_width;
        let dragged = hits.tab_drag.is_some_and(|(source, _)| source == index);
        let style = if dragged {
            Style::default()
                .fg(Color::Indexed(244))
                .bg(Color::Indexed(238))
                .add_modifier(Modifier::ITALIC)
        } else if index == app.tab_index {
            Style::default()
                .fg(Color::Black)
                .bg(Color::Cyan)
                .add_modifier(Modifier::BOLD)
        } else {
            Style::default().fg(Color::Gray).bg(Color::Indexed(236))
        };
        hits.tab_hits.push(Rect::new(x, row.y, width, 1));
        hits.tab_close_hits.push(Rect::new(
            x.saturating_add(width.saturating_sub(5)),
            row.y,
            if usize::from(width) == text_width {
                5
            } else {
                0
            },
            1,
        ));
        if let Some(editor) = editor.filter(|_| edit_width > 0) {
            let (line, col) = editor.cursor_pos(edit_width);
            let rows = editor.layout(edit_width);
            let slice = rows[line];
            let selection = editor.selection();
            let title: Vec<_> = (slice.start..slice.end)
                .map(|i| {
                    let selected = selection.is_some_and(|(a, b)| i >= a && i < b);
                    Span::styled(
                        editor.chars()[i].to_string(),
                        if selected {
                            Style::default().fg(Color::White).bg(Color::Blue)
                        } else {
                            Style::default().fg(Color::Black).bg(Color::White)
                        },
                    )
                })
                .collect();
            rename = Some((
                Rect::new(x + prefix_width as u16, row.y, edit_width as u16, 1),
                title,
                col,
            ));
        }
        let icon_style = |color| {
            if index == app.tab_index || dragged {
                style
            } else {
                style.fg(color)
            }
        };
        spans.push(Span::styled(format!(" {} ", index + 1), style));
        spans.push(Span::styled(
            icons::provider(chip.provider),
            icon_style(provider_color(chip.provider)),
        ));
        if let Some(status) = chip.status.glyph(app.tick_count) {
            spans.push(Span::styled(" ", style));
            spans.push(Span::styled(status, icon_style(chip.status.color())));
        }
        spans.push(Span::styled(format!(" {title}  ×  "), style));
        spans.push(Span::raw(" "));
        x = x.saturating_add(width + 1);
    }
    f.render_widget(Paragraph::new(Line::from(spans)), row);
    if hidden_right && row.width > 0 {
        f.render_widget(
            Paragraph::new(Span::styled("…", Style::default().fg(Color::Gray))),
            Rect::new(row.right() - 1, row.y, 1, 1),
        );
    }
    if let Some((_, slot)) = hits.tab_drag {
        let marker = match slot {
            0 => row.x,
            _ => match hits.tab_hits.get(slot) {
                Some(rect) => rect.x.saturating_sub(1),
                None => hits.tab_hits.last().map_or(row.x, |rect| rect.right()),
            },
        };
        let marker = marker.min(row.right().saturating_sub(1));
        if marker >= row.x && marker < row.right() {
            f.render_widget(
                Paragraph::new(Span::styled(
                    "|",
                    Style::default()
                        .fg(Color::Yellow)
                        .add_modifier(Modifier::BOLD),
                )),
                Rect::new(marker, row.y, 1, 1),
            );
        }
    }
    let cursor = rename.map(|(rect, title, col)| {
        hits.tab_rename_hit = Some(rect);
        f.render_widget(
            Paragraph::new(Line::from(title))
                .style(Style::default().fg(Color::Black).bg(Color::White)),
            rect,
        );
        Position::new(
            rect.x + col.min(rect.width.saturating_sub(1) as usize) as u16,
            rect.y,
        )
    });
    (screen_area(area, app), cursor)
}

pub(in crate::tui) fn screen_area(area: Rect, app: &App) -> Rect {
    if app.tab_strip.len() < 2 && app.rename_editor.is_none() || area.height < 4 {
        area
    } else {
        Rect::new(area.x, area.y + 1, area.width, area.height - 1)
    }
}

fn draw_key_sheet(f: &mut Frame, area: Rect, app: &App) {
    let mut sections: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for c in crate::commands::command_registry() {
        let Some(key) = c.key_binding else { continue };
        let category = format!("{:?}", c.category);
        if sections
            .last()
            .map(|(name, _)| name != &category)
            .unwrap_or(true)
        {
            sections.push((category, Vec::new()));
        }
        if let Some((_, rows)) = sections.last_mut() {
            rows.push((key.to_string(), format!("{} · {}", c.name, c.description)));
        }
    }
    let owned = |rows: &[(&str, &str)]| -> Vec<(String, String)> {
        rows.iter()
            .map(|(k, d)| (k.to_string(), d.to_string()))
            .collect()
    };
    sections.push((
        "Tabs".into(),
        owned(&[
            ("Ctrl+T", "new tab"),
            ("Ctrl+Shift+T", "reopen the last closed tab"),
            ("Ctrl+Tab", "next tab"),
            ("Ctrl+Shift+Tab", "previous tab"),
            ("Ctrl+1..9", "select tab 1 through 9"),
            ("Ctrl+Shift+PgUp", "move the current tab left"),
            ("Ctrl+Shift+PgDn", "move the current tab right"),
            ("Ctrl+W", "close the current tab"),
            ("F2", "rename the current chat"),
            ("double-click", "rename a chat from its tab"),
        ]),
    ));
    sections.push((
        "Activity".into(),
        owned(&[
            (
                "Ctrl+O",
                "expand or collapse the last item in the last message",
            ),
            (
                "Ctrl+Shift+O",
                "expand or collapse every item in the last message",
            ),
            ("Ctrl+E", "open full activity detail"),
            ("F5", "toggle full activity"),
            ("Ctrl+G", "open the agents view"),
            (
                "Ctrl+N",
                "list the questions, approvals and results that need you",
            ),
            ("Ctrl+K", "choose what to do when a running turn goes quiet"),
            ("F1 / ?", "open this shortcut sheet"),
        ]),
    ));
    sections.push((
        "Native provider".into(),
        owned(&[
            (
                "/terminal native",
                "open the provider's own interface on this chat's session",
            ),
            (
                "/terminal help",
                "show terminal modes and native-provider controls",
            ),
        ]),
    ));
    let key_width = sections
        .iter()
        .flat_map(|(_, rows)| rows.iter().map(|(k, _)| k.chars().count()))
        .max()
        .unwrap_or(8);
    let heading = Style::default().add_modifier(Modifier::BOLD);
    let key_style = Style::default().fg(Color::Cyan);
    let description_width = usize::from(area.width).saturating_sub(key_width + 6);
    let mut lines: Vec<Line> = Vec::new();
    for (name, rows) in &sections {
        if !lines.is_empty() {
            lines.push(Line::default());
        }
        lines.push(Line::styled(format!(" {name}"), heading));
        for (key, description) in rows {
            lines.push(Line::from(vec![
                Span::raw("  "),
                Span::styled(format!("{key:<key_width$}"), key_style),
                Span::raw("  "),
                Span::raw(ellipsis(description, description_width)),
            ]));
        }
    }
    lines.push(Line::default());
    lines.push(Line::styled(" Icons", heading));
    for (group, rows) in crate::tui::icons::legend() {
        lines.push(Line::from(format!("  {group}:")));
        for (glyph, meaning) in rows {
            lines.push(Line::from(format!("    {glyph}  {meaning}")));
        }
    }
    let inner_height = usize::from(area.height.saturating_sub(2));
    let max_scroll = lines.len().saturating_sub(inner_height);
    let scroll = app.key_sheet_scroll.min(max_scroll);
    let below = lines.len().saturating_sub(scroll + inner_height);
    f.render_widget(Clear, area);
    f.render_widget(
        Paragraph::new(lines)
            .scroll((scroll as u16, 0))
            .block(Block::default().borders(Borders::ALL).title(" shortcuts ")),
        area,
    );
    draw_more(f, area, scroll, below);
}

fn draw_palette(f: &mut Frame, above: Rect, input: Rect, app: &App, hits: &mut Hits) {
    hits.areas.palette = Rect::default();
    if app.questions.focused {
        return;
    }
    let entries = app.palette_entries();
    if entries.is_empty() {
        return;
    }
    let selected = app.palette.selected.min(entries.len().saturating_sub(1));
    hits.palette_selected = selected;
    let shown = entries.len().min(10);
    let height = shown as u16 + 2;
    let cmd_col = entries
        .iter()
        .map(|e| e.command.chars().count())
        .max()
        .unwrap_or(8)
        + 2;
    let help_col = entries
        .iter()
        .map(|e| {
            e.help.chars().count()
                + if e.shared {
                    16
                } else if e.custom || e.provider {
                    10
                } else {
                    0
                }
        })
        .max()
        .unwrap_or(12);
    let max_width = f.area().width.saturating_sub(2);
    let width = (cmd_col + help_col + 4).min(usize::from(max_width)) as u16;
    let y = input.y.saturating_sub(height).max(above.y);
    let rect = Rect {
        x: input.x + 1,
        y,
        width: width.min(f.area().width.saturating_sub(input.x + 1)),
        height: height.min(input.y.saturating_sub(above.y).max(3)),
    };
    hits.areas.palette = rect;
    raster::keep_clear_of(hits, rect);
    f.render_widget(Clear, rect);
    let row_width = usize::from(rect.width.saturating_sub(4));
    let cmd_w = cmd_col.min(row_width);
    let items: Vec<ListItem> = entries
        .iter()
        .map(|e| {
            let shared = format!(
                "  also {}'s",
                crate::accounts::display_provider_name(app.provider)
            );
            let source = if e.shared {
                shared.as_str()
            } else if e.provider {
                "  provider"
            } else if e.custom {
                "  custom"
            } else {
                ""
            };
            let help_width = row_width.saturating_sub(cmd_w + cell_width(source));
            let command = ellipsis(&e.command, cmd_w);
            ListItem::new(Line::from(vec![
                Span::styled(
                    format!("{command:<cmd_w$}"),
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD),
                ),
                Span::styled(
                    ellipsis(&e.help, help_width),
                    Style::default().fg(Color::Indexed(245)),
                ),
                Span::styled(
                    ellipsis(source, row_width.saturating_sub(cmd_w)),
                    Style::default().fg(Color::DarkGray),
                ),
            ]))
        })
        .collect();
    let list = List::new(items)
        .block(
            Block::default()
                .borders(Borders::ALL)
                .border_type(ratatui::widgets::BorderType::Rounded)
                .border_style(Style::default().fg(Color::DarkGray))
                .title(if palette::has_argument_menu(&app.editor.text()) {
                    format!(
                        " {} options ",
                        app.editor.text().split_whitespace().next().unwrap_or("/")
                    )
                } else {
                    format!(" commands \u{b7} {} ", entries.len())
                }),
        )
        .highlight_style(
            Style::default()
                .bg(Color::Indexed(238))
                .add_modifier(Modifier::BOLD),
        )
        .highlight_symbol("> ");
    let mut state = ListState::default();
    state.select(Some(selected));
    f.render_stateful_widget(list, rect, &mut state);
    let offset = state.offset();
    draw_more(
        f,
        rect,
        offset,
        entries
            .len()
            .saturating_sub(offset + usize::from(rect.height.saturating_sub(2))),
    );
}

const BAR_BG: Color = Color::Indexed(236);
const SPINNER: [&str; 4] = ["◇", "◈", "◆", "◈"];

fn run_elapsed(seconds: u64) -> String {
    crate::delegate::fmt_elapsed(Duration::from_secs(seconds))
}

pub(super) fn spinner(tick: u64) -> &'static str {
    SPINNER[(tick as usize) % SPINNER.len()]
}

fn draw_run_status(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    if area.width == 0 || area.height == 0 {
        return;
    }
    let cancel = if app.picker.is_none() {
        "[ Esc ] cancel"
    } else {
        ""
    };
    let key = Style::default().fg(Color::DarkGray);
    let right = format!(
        " \u{b7} {}{}",
        run_elapsed(app.turn_started.map_or(0, |t| t.elapsed().as_secs())),
        if cancel.is_empty() { "" } else { " · " }
    );
    let label = if area.width < 60
        && !app.questions.waiting()
        && !matches!(app.phase, Phase::Tool(_))
        && !app.cancel_requested
    {
        match app.phase {
            Phase::Waiting => "Starting".into(),
            Phase::Thinking => "Thinking".into(),
            Phase::Tool(_) => "Running a tool".into(),
            Phase::Writing => "Writing the reply".into(),
        }
    } else {
        app.run_status_label()
    };
    let room = (area.width as usize).saturating_sub(Line::from(right.clone()).width() + 18);
    let short = if app.cancel_requested {
        "Stopping…"
    } else if app.questions.waiting() {
        "Your answer"
    } else {
        match app.phase {
            Phase::Waiting => "Starting",
            Phase::Thinking => "Thinking",
            Phase::Tool(_) => "Running a tool",
            Phase::Writing => "Writing",
        }
    };
    let status = fit_status(label, short, room);
    let marker = if matches!(app.phase, Phase::Tool(_)) {
        "◉"
    } else {
        app.phase
            .frame_with_motion(app.tick_count, app.appearance.ui.motion)
    };
    let prefix = format!(" {marker} {status}");
    let x =
        area.x + (Line::from(prefix.clone()).width() + Line::from(right.clone()).width()) as u16;
    let cancel_width = cancel.len() as u16;
    if cancel_width > 0 && x + cancel_width <= area.right() {
        hits.areas.run_cancel = Rect::new(x, area.y, cancel_width, 1);
    }
    f.render_widget(
        Paragraph::new(Line::from(vec![
            Span::styled(prefix, Style::default().fg(phase_color(&app.phase))),
            Span::styled(right, Style::default().fg(Color::DarkGray)),
            Span::styled(cancel, key),
        ])),
        area,
    );
}

pub(super) fn fit_status(label: String, short: &str, room: usize) -> String {
    if cell_width(&label) <= room {
        return label;
    }
    if cell_width(short) <= room {
        return short.to_owned();
    }
    let mut words = String::new();
    for word in short.split(' ') {
        if cell_width(&words) + cell_width(word) + usize::from(!words.is_empty()) > room {
            break;
        }
        if !words.is_empty() {
            words.push(' ');
        }
        words.push_str(word);
    }
    words
}

pub(super) fn provider_color(p: ProviderKind) -> Color {
    match p {
        ProviderKind::Codex => Color::Indexed(114),
        ProviderKind::Claude => Color::Indexed(215),
        ProviderKind::GrokBuild => Color::Indexed(111),
        ProviderKind::Opencode => Color::Indexed(141),
        ProviderKind::Antigravity => Color::Indexed(75),
    }
}

fn draw_header(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.areas.header_email = None;
    hits.areas.header_home = None;
    hits.areas.header_provider = None;
    hits.areas.header_model = None;
    hits.areas.header_effort = None;
    hits.areas.header_credits = None;
    hits.areas.header_attention = None;
    let bar = Style::default().bg(BAR_BG).fg(Color::Indexed(252));
    let welcome = landing::welcome_visible(app);
    let model = app.model_label();
    let model_unset = model == "choose model";
    let account = app.account_heading();
    let available = area.width as usize;
    let compact = available < 60;
    let effort_allowed = !model_unset && app.effort.is_some();
    let home_tab = landing::visible(app) || app.is_home_tab();
    let title = if home_tab || welcome {
        " Concordia ".into()
    } else {
        let title = app
            .rename_editor
            .as_ref()
            .filter(|_| !app.mcp_add_editor)
            .map_or_else(|| app.tab_label(), Editor::text);
        format!(
            " {}  ",
            ellipsis(
                &title,
                if compact {
                    7
                } else if available >= 110 {
                    30
                } else {
                    18
                }
            )
        )
    };
    let attention_width = header_attention_label(app, area.width).map_or(0, |badge| badge.len());
    let email_width = app.account_email.as_ref().map_or(0, |email| {
        if app.header_email_revealed {
            cell_width(email) + 2
        } else {
            12
        }
    });
    let controls_width = available.saturating_sub(attention_width + email_width);
    let navigation = if welcome {
        ""
    } else if app.is_home_tab() {
        " New chat "
    } else if landing::visible(app) {
        " → Chat "
    } else {
        " ← Home "
    };
    if app.picker.is_none() && !navigation.is_empty() {
        hits.areas.header_home = Some(Rect::new(
            area.x,
            area.y,
            area.width.min(cell_width(navigation) as u16),
            1,
        ));
    }
    let mut left = vec![
        Span::styled(navigation, bar.fg(Color::Cyan)),
        Span::styled(title, bar.fg(Color::Indexed(75))),
    ];
    if home_tab && !welcome {
        draw_header_attention(app, hits, area, &mut left, bar);
        f.render_widget(
            Paragraph::new(Line::from(left)).style(bar),
            Rect { height: 1, ..area },
        );
        return;
    }
    if welcome {
        left.push(Span::styled(
            " No account connected ",
            bar.fg(theme::muted()),
        ));
        draw_header_attention(app, hits, area, &mut left, bar);
        f.render_widget(Paragraph::new(Line::from(left)).style(bar), area);
        return;
    }
    let provider_x = left.iter().map(Span::width).sum::<usize>();
    let effort_text = match (app.effort.as_deref().filter(|_| effort_allowed), app.fast) {
        (Some(effort), true) => Some(format!("  Effort {effort} \u{b7} fast \u{25be}")),
        (Some(effort), false) if compact => Some(format!("  {effort} \u{25be}")),
        (Some(effort), false) => Some(format!("  Effort {effort} \u{25be}")),
        (None, true) if !model_unset => Some("  Fast \u{25be}".to_owned()),
        _ => None,
    };
    let effort_width = effort_text
        .as_deref()
        .map_or(0, |text| Line::from(text).width());
    let account_budget = controls_width
        .saturating_sub(
            left.iter().map(Span::width).sum::<usize>()
                + effort_width
                + if compact { 0 } else { 8 },
        )
        .max(4);
    let fitted_account = ellipsis(&account, account_budget);
    let provider_text = format!(" {fitted_account} ");
    left.push(Span::styled(
        provider_text.clone(),
        bar.bg(provider_color(app.provider))
            .fg(Color::Black)
            .add_modifier(Modifier::BOLD),
    ));
    hits.areas.header_provider = Some(Rect::new(
        area.x + provider_x as u16,
        area.y,
        Line::from(provider_text.clone()).width() as u16,
        1,
    ));
    let model_budget =
        controls_width.saturating_sub(left.iter().map(Span::width).sum::<usize>() + effort_width);
    if model_budget >= 5 {
        let fitted = if model_unset {
            ellipsis(&model, model_budget.saturating_sub(4))
        } else {
            let full_width = Line::from(model.as_str()).width();
            let mut used = 0;
            let clipped: String = model
                .chars()
                .take_while(|c| {
                    used += text::char_width(*c);
                    used <= model_budget - if full_width + 4 > model_budget { 5 } else { 4 }
                })
                .collect();
            format!(
                "{clipped}{}",
                if full_width + 4 > model_budget {
                    "\u{2026}"
                } else {
                    ""
                }
            )
        };
        let model = format!("  {fitted} \u{25be}");
        let model_x = left.iter().map(Span::width).sum::<usize>();
        let model_width = Line::from(model.clone()).width() as u16;
        let model_style = if model_unset {
            bar.fg(theme::muted())
        } else {
            bar.fg(Color::Gray)
        };
        left.push(Span::styled(model, model_style));
        hits.areas.header_model = Some(Rect::new(area.x + model_x as u16, area.y, model_width, 1));
    }
    if let Some(text) = effort_text {
        let x = left.iter().map(Span::width).sum::<usize>();
        if x + Line::from(text.clone()).width() <= controls_width {
            left.push(Span::styled(text.clone(), bar.fg(Color::Magenta)));
            hits.areas.header_effort = Some(Rect::new(
                area.x + x as u16,
                area.y,
                Line::from(text).width() as u16,
                1,
            ));
        }
    }
    if let Some(email) = app.account_email.as_deref() {
        let used = left.iter().map(Span::width).sum::<usize>();
        let label = if app.header_email_revealed {
            format!("  {email}")
        } else {
            "  view email".to_owned()
        };
        let label = if used + cell_width(&label) + attention_width <= available {
            Some(label)
        } else {
            Some("  view email".to_owned())
                .filter(|short| used + short.len() + attention_width <= available)
        };
        if let Some(label) = label {
            let width = Line::from(label.as_str()).width() as u16;
            hits.areas.header_email =
                Some(Rect::new(area.x + used as u16 + 2, area.y, width - 2, 1));
            left.push(Span::styled(label, bar.fg(theme::muted())));
        }
    }
    let agent_count = app.native_agents.count() + app.deleg.d.jobs.len();
    if agent_count > 0 {
        let agents = format!("  Ctrl+G agents {agent_count}");
        if left.iter().map(Span::width).sum::<usize>() + agents.len() + attention_width <= available
        {
            left.push(Span::styled(agents, bar.fg(Color::Cyan)));
        }
    }
    if app.background_jobs > 0 {
        let jobs = format!(
            "  {} running",
            text::format_count(
                app.background_jobs as u64,
                "background job",
                "background jobs"
            )
        );
        if left.iter().map(Span::width).sum::<usize>() + cell_width(&jobs) + attention_width
            <= available
        {
            left.push(Span::styled(jobs, bar.fg(Color::Yellow)));
        }
    }
    draw_header_attention(app, hits, area, &mut left, bar);
    let usage_color = match app.usage_tone {
        UsageTone::Ok => Color::Green,
        UsageTone::Warn => Color::Yellow,
        UsageTone::Bad => Color::Red,
        UsageTone::Mute => Color::DarkGray,
    };
    let used: usize = left.iter().map(Span::width).sum();
    let pad = (area.width as usize).saturating_sub(used);
    left.push(Span::styled(" ".repeat(pad), bar));
    f.render_widget(
        Paragraph::new(Line::from(left)).style(bar),
        Rect {
            height: area.height.min(1),
            ..area
        },
    );
    if area.height > 1 {
        let credits_known = app.usage_credits.starts_with("Credits: ")
            && !app.usage_credits.ends_with("not reported")
            && !app.usage_credits.ends_with("none available")
            && !app.usage_credits.ends_with("balance not reported");
        if app.picker.is_none() && credits_known {
            let width = Line::from(format!(" {} ", app.usage_credits))
                .width()
                .min(area.width as usize) as u16;
            hits.areas.header_credits = Some(Rect::new(area.x, area.y + 1, width, 1));
        }
        let home_owns_usage = landing::usage_box_visible(app, area.width);
        let mut line = Vec::new();
        if credits_known {
            line.push(Span::styled(
                format!(" {}", app.usage_credits),
                bar.fg(Color::Cyan),
            ));
        }
        if !home_owns_usage {
            let subscription = app
                .usage_summary
                .split(" · ")
                .filter(|part| !part.starts_with("credits "))
                .collect::<Vec<_>>()
                .join(" · ");
            let subscription = if subscription.is_empty() {
                "not reported".to_string()
            } else {
                subscription
            };
            if subscription != "not reported" || credits_known {
                let reset = app
                    .usage_reset
                    .as_deref()
                    .map(|reset| format!(", {reset}"))
                    .unwrap_or_default();
                let used: usize = line.iter().map(|span| cell_width(&span.content)).sum();
                let text = format!(
                    "{}│  Subscription: {subscription}{reset}",
                    if credits_known { "  " } else { " " }
                );
                line.push(Span::styled(
                    ellipsis(&text, usize::from(area.width).saturating_sub(used)),
                    bar.fg(usage_color),
                ));
            }
        }
        f.render_widget(
            Paragraph::new(Line::from(line)).style(bar),
            Rect {
                y: area.y + 1,
                height: 1,
                ..area
            },
        );
    }
}

fn header_attention_label(app: &App, width: u16) -> Option<String> {
    let count = app.needs_you.len() + app.inbox_badge;
    (count > 0).then(|| {
        if width < 95 {
            format!("  Attention {count}")
        } else {
            format!("  Attention {count} (Ctrl+N)")
        }
    })
}

fn draw_header_attention(
    app: &App,
    hits: &mut Hits,
    area: Rect,
    spans: &mut Vec<Span<'_>>,
    style: Style,
) {
    let used = spans.iter().map(Span::width).sum::<usize>();
    if let Some(badge) = header_attention_label(app, area.width) {
        if used + badge.len() <= area.width as usize {
            hits.areas.header_attention = Some(Rect::new(
                area.x + used as u16,
                area.y,
                badge.len() as u16,
                1,
            ));
            spans.push(Span::styled(
                badge,
                style.fg(Color::Yellow).add_modifier(Modifier::BOLD),
            ));
        }
    }
}

#[allow(clippy::if_same_then_else)]
fn draw_transcript(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    let block = Block::default().padding(ratatui::widgets::Padding::new(1, 1, 0, 0));
    let inner = block.inner(area);
    hits.areas.transcript = inner;
    hits.areas.transcript_rail = Rect::default();

    let spacer = || TBlock {
        identity: None,
        gutter: "",
        gutter_style: Style::default(),
        style: Style::default(),
        text: "\n",
        markdown: false,
        linkify: true,
        runs: &[],
        header_files: &[],
        decor_prefix: 0,
    };
    let live_thought = if app.expanded_activity {
        visible_reasoning(&app.live_thinking).to_owned()
    } else {
        condense_thinking(
            &app.live_thinking,
            usize::from(area.width.saturating_sub(5)),
        )
    };
    let summaries: Vec<_> = app
        .messages
        .iter()
        .map(|m| {
            m.card
                .as_ref()
                .map(crate::provider::stream_cards::compact_card_summary)
        })
        .collect();
    let mut displayed: Vec<Option<String>> = app
        .messages
        .iter()
        .enumerate()
        .map(|(idx, m)| match m.role {
            MsgRole::Card if app.activity.is_expanded(idx, app.expanded_activity) => m
                .card
                .as_ref()
                .map(|c| {
                    format!(
                        "{}\n{}",
                        summaries[idx]
                            .as_ref()
                            .map_or(m.text.as_str(), |summary| summary.text.as_str()),
                        c.detail.as_deref().unwrap_or("")
                    )
                })
                .map(Some)
                .unwrap_or(None),
            MsgRole::Thinking if !thinking_expandable(&m.text) => {
                Some(format!("Thinking\n{}", visible_reasoning(&m.text)))
            }
            MsgRole::Thinking => Some(format!(
                "Thinking · {}\n{}",
                if app.activity.is_expanded(idx, app.expanded_activity) {
                    "Collapse"
                } else {
                    "Expand"
                },
                if app.activity.is_expanded(idx, app.expanded_activity) {
                    visible_reasoning(&m.text).to_owned()
                } else {
                    condense_thinking(&m.text, usize::from(area.width.saturating_sub(5)))
                }
            )),
            MsgRole::System
                if app
                    .picker
                    .as_ref()
                    .is_some_and(|picker| picker.kind == PickerKind::Idle)
                    && m.meta
                        .as_ref()
                        .is_some_and(|(_, label)| label == "__concordia_idle_notice__") =>
            {
                Some(
                    m.text
                        .split_once(". Esc cancels")
                        .map_or(m.text.as_str(), |(notice, _)| notice)
                        .to_owned(),
                )
            }
            MsgRole::System if m.is_map() => {
                let (heading, rest) = m.text.split_once('\n').unwrap_or((&m.text, ""));
                Some(if app.activity.is_expanded(idx, app.expanded_activity) {
                    format!("{heading} · Collapse\n{rest}")
                } else {
                    format!("{heading} · Expand")
                })
            }
            _ => None,
        })
        .collect();
    let groups = activity::grouped_cards(&app.messages, &app.activity, app.expanded_activity);
    for (index, text) in groups.text.into_iter().enumerate() {
        if text.is_some() {
            displayed[index] = text;
        }
    }
    let now = Instant::now();
    let mut timers: Vec<Option<(usize, usize)>> = vec![None; app.messages.len()];
    for (index, message) in app.messages.iter().enumerate() {
        if message.role == MsgRole::Card && !groups.hidden[index] {
            let body = displayed[index]
                .take()
                .or_else(|| {
                    summaries[index]
                        .as_ref()
                        .map(|summary| summary.text.clone())
                })
                .unwrap_or_else(|| message.text.clone());
            let (heading, tail) = body.split_once('\n').unwrap_or((&body, ""));
            let action = if app.activity.is_expanded(index, app.expanded_activity) {
                "Collapse"
            } else {
                "Expand"
            };
            let timer = message.card.as_ref().and_then(|card| {
                activity::card_timer(card, app.tool_started.get(&card.id).copied(), now)
            });
            if let Some(timer) = &timer {
                let start = heading.chars().count();
                timers[index] = Some((start, start + timer.chars().count()));
            }
            displayed[index] = Some(format!(
                "{heading}{} · {action}{}{}",
                timer.unwrap_or_default(),
                if tail.is_empty() { "" } else { "\n" },
                tail
            ));
        }
    }
    let quiet = !app.busy
        && app.picker.is_none()
        && app.job.is_none()
        && app.pending_login.is_none()
        && app.editor.chars().is_empty();
    let fresh = app.messages.iter().all(|m| m.role == MsgRole::System);
    let tip_text = (quiet
        && (fresh || app.idle_ticks >= tips::IDLE_TICKS)
        && tips::enabled(app.appearance.ui.tips))
    .then(|| {
        tips::contextual_tip(
            !app.queue.items.is_empty(),
            app.busy,
            app.usage_warning.is_some(),
            app.tip_seed,
        )
    })
    .and_then(|tip| {
        hits.tip_limiter
            .get_or_insert_with(|| tips::RateLimiter::new(3))
            .take(tip)
    })
    .map(|tip| format!("tip: {tip}"));
    let cur_meta = app.reply_meta();
    let msg_runs: Vec<Vec<transcript::LineRun>> = app
        .messages
        .iter()
        .enumerate()
        .map(|(i, m)| {
            if m.is_map() {
                activity::card_runs(displayed[i].as_deref().unwrap_or(&m.text), None)
            } else if m.role == MsgRole::System {
                usage_style::runs(&m.text)
            } else if m.role == MsgRole::Card {
                let mut runs = activity::card_runs(
                    displayed[i].as_deref().unwrap_or(&m.text),
                    m.card.as_ref(),
                );
                if let Some((start, end)) = timers[i] {
                    runs.push((0, start, end, Style::default().fg(Color::Cyan)));
                }
                runs
            } else {
                Vec::new()
            }
        })
        .collect();
    let msg_files: Vec<&[transcript::HeaderFile]> = summaries
        .iter()
        .enumerate()
        .map(|(i, summary)| {
            summary
                .as_ref()
                .filter(|summary| {
                    displayed[i]
                        .as_deref()
                        .unwrap_or(&app.messages[i].text)
                        .starts_with(&summary.text)
                })
                .map_or(&[][..], |summary| summary.files.as_slice())
        })
        .collect();
    let mut blocks: Vec<TBlock> = Vec::with_capacity(app.messages.len() * 3 + 4);
    let mut in_block = false;
    let mut reply = None;
    let count = app.messages.len();
    if app.messages.is_empty() && !app.busy {
        blocks.push(TBlock {
            gutter: "i ",
            gutter_style: Style::default().fg(Color::Indexed(75)),
            style: Style::default().fg(Color::Indexed(245)),
            text: START_HINT,
            ..spacer()
        });
    }
    for (i, m) in app.messages.iter().enumerate() {
        if groups.hidden[i] {
            continue;
        }
        let (mut gutter, gutter_style, style) = match m.role {
            MsgRole::User => (
                "You › ",
                Style::default()
                    .fg(Color::Indexed(117))
                    .bg(Color::Indexed(235))
                    .add_modifier(Modifier::BOLD),
                Style::default().bg(Color::Indexed(235)),
            ),
            MsgRole::Assistant => (
                "\u{25cf} ",
                Style::default().fg(Color::Indexed(179)),
                Style::default(),
            ),
            MsgRole::Command => (
                "| ",
                Style::default().fg(Color::Indexed(244)),
                Style::default()
                    .fg(Color::Indexed(252))
                    .add_modifier(Modifier::BOLD),
            ),
            MsgRole::System => {
                let lvl = level_of(&m.text);
                let g = match (lvl, in_block) {
                    (Level::Error, _) => "| x ",
                    (Level::Warn, _) => "| ! ",
                    (Level::Ok, _) => "| + ",
                    (Level::Info, false) => "| i ",
                    (Level::Info, true) => "|   ",
                };
                let col = match lvl {
                    Level::Error => Color::Red,
                    Level::Warn => Color::Yellow,
                    Level::Ok => Color::Green,
                    Level::Info if in_block => Color::Indexed(240),
                    Level::Info => Color::Indexed(75),
                };
                let text_col = if lvl == Level::Error {
                    Color::Red
                } else {
                    Color::Indexed(245)
                };
                let band = Color::Indexed(237);
                (
                    g,
                    Style::default().fg(col).bg(band),
                    Style::default().fg(text_col).bg(band),
                )
            }
            MsgRole::Thinking => (
                "▸ ",
                Style::default().fg(Color::Magenta),
                Style::default()
                    .fg(Color::Indexed(244))
                    .add_modifier(Modifier::ITALIC),
            ),
            MsgRole::Meta => (
                "  ",
                Style::default().fg(Color::Indexed(244)),
                Style::default()
                    .fg(Color::Indexed(244))
                    .add_modifier(Modifier::DIM | Modifier::ITALIC),
            ),
            MsgRole::Card => (
                "  ",
                Style::default().fg(Color::Indexed(244)),
                Style::default().fg(Color::Indexed(250)),
            ),
        };
        if m.role == MsgRole::Thinking && !m.toggles() {
            gutter = "  ";
        } else if m.toggles() {
            gutter = if app.activity.is_expanded(i, app.expanded_activity) {
                "▾ "
            } else {
                "▸ "
            };
        }
        if matches!(m.role, MsgRole::User | MsgRole::Command) {
            reply = None;
            if i > 0 {
                blocks.push(spacer());
            }
        }
        match m.role {
            MsgRole::Command => in_block = true,
            MsgRole::System => {}
            _ => in_block = false,
        }
        if let Some((provider, label)) = &m.meta {
            let current = (*provider, label.as_str());
            if label != "__concordia_idle_notice__" && reply != Some(current) {
                blocks.push(reply_header(*provider, label));
                reply = Some(current);
            }
        }
        blocks.push(TBlock {
            identity: Some(i),
            gutter,
            gutter_style,
            style,
            text: displayed[i].as_deref().unwrap_or(&m.text),
            markdown: matches!(m.role, MsgRole::Assistant | MsgRole::Thinking)
                || m.role == MsgRole::User && m.text.contains("[Image: "),
            linkify: m.role != MsgRole::Meta,
            runs: &msg_runs[i],
            header_files: msg_files[i],
            decor_prefix: if m.role == MsgRole::Card {
                card_copy_prefix(displayed[i].as_deref().unwrap_or(&m.text))
            } else {
                0
            },
        });
        let next_is_card = app
            .messages
            .get(i + 1)
            .is_some_and(|n| matches!(n.role, MsgRole::Card | MsgRole::Meta));
        if matches!(m.role, MsgRole::Assistant | MsgRole::Meta) && i + 1 < count && !next_is_card {
            blocks.push(spacer());
        }
    }
    if app.busy
        && (!live_thought.is_empty() || !app.live_text.trim().is_empty())
        && reply != Some((cur_meta.0, cur_meta.1.as_str()))
    {
        blocks.push(reply_header(cur_meta.0, &cur_meta.1));
    }
    if app.busy && !live_thought.is_empty() {
        blocks.push(TBlock {
            identity: None,
            gutter: "~ ",
            gutter_style: Style::default().fg(Color::Magenta),
            style: Style::default()
                .fg(Color::Indexed(244))
                .add_modifier(Modifier::ITALIC),
            text: &live_thought,
            markdown: true,
            linkify: true,
            runs: &[],
            header_files: &[],
            decor_prefix: 0,
        });
    }
    if app.busy && !app.live_text.trim().is_empty() {
        blocks.push(TBlock {
            identity: None,
            gutter: "\u{25cf} ",
            gutter_style: Style::default().fg(Color::Indexed(179)),
            style: Style::default(),
            text: &app.live_text,
            markdown: true,
            linkify: true,
            runs: &[],
            header_files: &[],
            decor_prefix: 0,
        });
    }
    if let Some(tip) = &tip_text {
        blocks.push(TBlock {
            identity: None,
            gutter: "  ",
            gutter_style: Style::default(),
            style: Style::default()
                .fg(Color::Indexed(244))
                .add_modifier(Modifier::DIM | Modifier::ITALIC),
            text: tip,
            markdown: false,
            linkify: false,
            runs: &[],
            header_files: &[],
            decor_prefix: 0,
        });
    }
    hits.transcript_view.sel = app.view.sel;
    hits.transcript_view.dragging = app.view.dragging;
    if hits.transcript_view.link_root.as_deref() != Some(app.cwd.as_path()) {
        hits.transcript_view.link_root = Some(app.cwd.clone());
    }
    hits.transcript_view
        .rebuild(&blocks, inner.width as usize, inner.height as usize);
    hits.transcript_view.set_scroll_intent(app.view.scroll);
    hits.transcript_content_height = hits.transcript_view.rows.len();
    hits.transcript_viewport_height = hits.transcript_view.height();
    hits.transcript_offset = hits.transcript_view.scroll;
    f.render_widget(
        Paragraph::new(hits.transcript_view.lines()).block(block),
        area,
    );
    if inner.height > 1
        && inner.width > 1
        && hits.transcript_view.rows.len() > hits.transcript_view.height()
    {
        let rail_x = area.right().saturating_sub(1);
        let rail = Rect::new(rail_x, inner.y, 1, inner.height);
        hits.areas.transcript_rail = rail;
        for y in rail.y..rail.bottom() {
            f.buffer_mut()[(rail.x, y)]
                .set_symbol("│")
                .set_style(Style::default().fg(Color::Indexed(238)));
        }
        const LOWER: [&str; 9] = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
        let (start, size) = hits.transcript_view.scroll_thumb_eighths(inner.height);
        let end = start + size;
        for (index, y) in (rail.y..rail.bottom()).enumerate() {
            let (cell_top, cell_bottom) = (index * 8, index * 8 + 8);
            let (top, bottom) = (start.max(cell_top), end.min(cell_bottom));
            if bottom <= top {
                continue;
            }
            let cell = &mut f.buffer_mut()[(rail.x, y)];
            let thumb = Style::default().fg(Color::Cyan);
            if bottom == cell_bottom {
                cell.set_symbol(LOWER[bottom - top]).set_style(thumb);
            } else {
                cell.set_symbol(LOWER[cell_bottom - bottom])
                    .set_style(thumb.add_modifier(Modifier::REVERSED));
            }
        }
    }
    for (row, index) in hits.transcript_view.visible().enumerate() {
        let message = hits.transcript_view.rows[index]
            .identity
            .and_then(|i| app.messages.get(i));
        let y = inner.y + row as u16;
        if app.idle_notice.is_some()
            && message
                .and_then(|m| m.meta.as_ref())
                .is_some_and(|(_, label)| label == "__concordia_idle_notice__")
        {
            hits.areas
                .idle_notice
                .get_or_insert(Rect::new(inner.x, y, inner.width, 0))
                .height += 1;
        }
        let role = message.map(|m| m.role);
        if !app.no_color && matches!(role, Some(MsgRole::User | MsgRole::System)) {
            let bg = if role == Some(MsgRole::System) {
                Color::Indexed(237)
            } else {
                Color::Indexed(235)
            };
            f.buffer_mut().set_style(
                Rect::new(inner.x, y, inner.width, 1),
                Style::default().bg(bg),
            );
        }
    }

    let first = hits.transcript_view.visible().start;
    if inner.height > 1 && inner.width > 0 {
        if let Some(id) = app
            .view
            .rows
            .get(first)
            .and_then(|r| r.identity)
            .filter(|&id| {
                app.activity.is_expanded(id, app.expanded_activity)
                    && first
                        .checked_sub(1)
                        .and_then(|i| hits.transcript_view.rows.get(i))
                        .is_some_and(|r| r.identity == Some(id))
            })
        {
            if let Some(card) = app.messages.get(id).and_then(|m| m.card.as_ref()) {
                let rect = Rect::new(inner.x, inner.y, inner.width, 1);
                f.render_widget(Clear, rect);
                f.render_widget(
                    Paragraph::new(format!(
                        "\u{25be} Collapse \u{b7} {}",
                        crate::provider::stream_cards::format_card_line(card)
                    ))
                    .style(
                        Style::default()
                            .fg(Color::Cyan)
                            .bg(Color::Indexed(235))
                            .add_modifier(Modifier::BOLD),
                    ),
                    rect,
                );
                hits.areas.pinned_card = Some((rect, id));
            }
        }
    }

    if let Some(i) = app.activity.detail {
        let mut detail_activity = app.activity.clone();
        let detail_text = detail_activity.detail_text.take();
        let content = detail_text
            .as_ref()
            .map(|(title, body)| (title.as_str(), body.as_str()))
            .or_else(|| {
                app.messages
                    .get(i)
                    .and_then(|m| m.card.as_ref())
                    .map(|card| (card.title.as_str(), card.detail.as_deref().unwrap_or("")))
            });
        if let Some((title, body)) = content {
            detail_activity.search_parts(&[title, body]);
            let popup = centered_rect(100, 100, area);
            raster::keep_clear_of(hits, popup);
            f.render_widget(Clear, popup);
            let inner = Block::default().borders(Borders::ALL).inner(popup);
            let avail_w = inner.width.max(1) as usize;
            if detail_activity.follow_match || hits.activity_render_width != avail_w {
                if let Some(found) = detail_activity.selected() {
                    detail_activity.detail_scroll = detail_scroll_target_parts(
                        &[title, body],
                        found,
                        avail_w,
                        inner.height as usize,
                    );
                }
                detail_activity.follow_match = false;
            }
            if hits.activity_render_dirty
                || hits.activity_render_width != avail_w
                || hits.activity_render_selected != detail_activity.selected_match
                || hits.activity_render_matches != detail_activity.matches
            {
                let lines = detail_lines_parts(
                    &[title, body],
                    &detail_activity.matches,
                    detail_activity.selected_match,
                    avail_w,
                );
                hits.activity_render_lines = lines
                    .into_iter()
                    .map(|line| {
                        Line::from(
                            line.spans
                                .into_iter()
                                .map(|span| Span::styled(span.content.into_owned(), span.style))
                                .collect::<Vec<_>>(),
                        )
                    })
                    .collect();
                hits.activity_render_width = avail_w;
                hits.activity_render_selected = detail_activity.selected_match;
                hits.activity_render_matches
                    .clone_from(&detail_activity.matches);
                hits.activity_render_dirty = false;
                detail_activity.render_dirty = false;
            }
            let query = detail_activity.query_with_cursor();
            let block = Block::default()
                .title(fit_panel_title(
                    &format!(
                        " Activity · Find: {query} · {} ",
                        text::format_count(
                            detail_activity.matches.len() as u64,
                            "match",
                            "matches"
                        )
                    ),
                    popup.width,
                ))
                .borders(Borders::ALL);
            let inner = block.inner(popup);
            f.render_widget(block, popup);
            let max_scroll = hits
                .activity_render_lines
                .len()
                .saturating_sub(inner.height as usize);
            let scroll = (detail_activity.detail_scroll as usize).min(max_scroll);
            hits.activity_file_targets.clear();
            let mut row = 0;
            for source in [title, body].into_iter().flat_map(str::lines) {
                let count = text::wrap_ranges(&source.chars().collect::<Vec<_>>(), avail_w).len();
                if let Some(file) = source
                    .strip_prefix("File: ")
                    .and_then(crate::file_links::explicit_reference)
                {
                    for visual in row..row + count {
                        if let Some(line) = hits.activity_render_lines.get_mut(visual) {
                            line.style = line
                                .style
                                .fg(Color::Cyan)
                                .add_modifier(Modifier::UNDERLINED);
                        }
                        if visual >= scroll && visual < scroll + inner.height as usize {
                            hits.activity_file_targets.push((
                                Rect::new(
                                    inner.x,
                                    inner.y + (visual - scroll) as u16,
                                    inner.width,
                                    1,
                                ),
                                file.clone(),
                            ));
                        }
                    }
                }
                row += count;
            }
            f.render_widget(
                DetailRows {
                    lines: &hits.activity_render_lines,
                    scroll,
                },
                inner,
            );
            modal::draw_close(f, popup, app, hits, modal::Target::Activity);
        }
    }
}

pub(super) fn detail_scroll_target_parts(
    parts: &[&str],
    found: activity::Match,
    width: usize,
    height: usize,
) -> u16 {
    let width = width.max(1);
    let mut visual = 0usize;
    let mut target = None;
    for (line_no, line) in parts.iter().flat_map(|p| p.lines()).enumerate() {
        let chars: Vec<char> = line.chars().collect();
        let ranges = text::wrap_ranges(&chars, width);
        if line_no == found.line {
            let row = ranges
                .iter()
                .position(|(a, b)| *a <= found.col && found.col < *b)
                .unwrap_or_else(|| ranges.len().saturating_sub(1));
            target = Some(visual + row);
        }
        visual += ranges.len();
    }
    let max_scroll = visual.saturating_sub(height);
    let wanted = target
        .unwrap_or(0)
        .saturating_sub(height / 2)
        .min(max_scroll);
    wanted.min(u16::MAX as usize) as u16
}

pub(super) fn detail_lines_parts<'a>(
    parts: &[&'a str],
    matches: &[activity::Match],
    selected: usize,
    width: usize,
) -> Vec<Line<'a>> {
    let mut output = Vec::new();
    let mut match_cursor = 0;
    let is_diff = parts
        .iter()
        .any(|part| part.lines().any(|line| line.starts_with("@@")));
    for (line_no, line) in parts.iter().flat_map(|p| p.lines()).enumerate() {
        let chars: Vec<char> = line.chars().collect();
        let byte_offsets: Vec<usize> = line
            .char_indices()
            .map(|(i, _)| i)
            .chain(std::iter::once(line.len()))
            .collect();
        while match_cursor < matches.len() && matches[match_cursor].line < line_no {
            match_cursor += 1;
        }
        let first = match_cursor;
        while match_cursor < matches.len() && matches[match_cursor].line == line_no {
            match_cursor += 1;
        }
        let line_matches = &matches[first..match_cursor];
        let mut row_match_cursor = 0;
        for (row_start, row_end) in text::wrap_ranges(&chars, width.max(1)) {
            while row_match_cursor < line_matches.len()
                && line_matches[row_match_cursor].col + line_matches[row_match_cursor].len
                    <= row_start
            {
                row_match_cursor += 1;
            }
            let row_matches = &line_matches[row_match_cursor..];
            let row_matches = &row_matches[..row_matches.partition_point(|m| m.col < row_end)];
            let mut cuts = vec![row_start, row_end];
            for m in row_matches {
                let a = m.col.max(row_start);
                let b = (m.col + m.len).min(row_end);
                if a < b {
                    cuts.extend([a, b]);
                }
            }
            cuts.sort_unstable();
            cuts.dedup();
            let mut spans = Vec::new();
            let mut mi = 0;
            for pair in cuts.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                if a == b {
                    continue;
                }
                while mi < row_matches.len() && row_matches[mi].col + row_matches[mi].len <= a {
                    mi += 1;
                }
                let active = row_matches
                    .get(mi)
                    .filter(|m| m.col <= a && b <= m.col + m.len);
                let style = active
                    .map(|_| {
                        if first + row_match_cursor + mi == selected {
                            Style::default()
                                .fg(Color::Black)
                                .bg(Color::Cyan)
                                .add_modifier(Modifier::BOLD)
                        } else {
                            Style::default().fg(Color::Black).bg(Color::Yellow)
                        }
                    })
                    .unwrap_or_else(|| {
                        if is_diff {
                            transcript::diff_line_style(line)
                        } else {
                            Style::default()
                        }
                    });
                spans.push(Span::styled(&line[byte_offsets[a]..byte_offsets[b]], style));
            }
            output.push(Line::from(spans));
        }
    }
    output
}

struct DetailRows<'a> {
    lines: &'a [Line<'static>],
    scroll: usize,
}
impl Widget for DetailRows<'_> {
    fn render(self, area: Rect, buf: &mut Buffer) {
        for (row, line) in self
            .lines
            .iter()
            .skip(self.scroll)
            .take(area.height as usize)
            .enumerate()
        {
            buf.set_line(area.x, area.y + row as u16, line, area.width);
        }
    }
}

fn centered_rect(width_pct: u16, height_pct: u16, area: Rect) -> Rect {
    let w = (u32::from(area.width) * u32::from(width_pct) / 100)
        .max(1)
        .min(u32::from(area.width)) as u16;
    let h = (u32::from(area.height) * u32::from(height_pct) / 100)
        .max(1)
        .min(u32::from(area.height)) as u16;
    Rect {
        x: area.x + (area.width - w) / 2,
        y: area.y + (area.height - h) / 2,
        width: w,
        height: h,
    }
}

pub(super) fn update_rows(line: &crate::update::PreviewLine, width: usize) -> Vec<Line<'static>> {
    use crate::update::PreviewLine as P;
    let dim = Style::default().add_modifier(Modifier::DIM);
    let bold = Style::default().add_modifier(Modifier::BOLD);
    let (lead, lead_style, text, style) = match line {
        P::Field(label, value) => {
            let (label_style, value_style) = match *label {
                "Done" => (bold.fg(Color::Green), dim),
                "Now" => (bold.fg(Color::Cyan), bold),
                "Next" => (dim, dim),
                "Warnings" if value != "0" => (bold.fg(Color::Yellow), bold.fg(Color::Yellow)),
                "Errors" if value != "0" => (bold.fg(Color::Red), bold.fg(Color::Red)),
                _ => (dim, Style::default()),
            };
            (
                format!("{label:<10} "),
                label_style,
                value.clone(),
                value_style,
            )
        }
        P::Title(t) => (String::new(), bold, t.clone(), bold.fg(Color::Cyan)),
        P::Kind(k) => {
            let color = if k.eq_ignore_ascii_case("Fixed") {
                Color::Indexed(107)
            } else if k.eq_ignore_ascii_case("Removed") || k.eq_ignore_ascii_case("Deprecated") {
                Color::Indexed(179)
            } else {
                Color::Indexed(75)
            };
            (" ".to_owned(), bold, k.clone(), bold.fg(color))
        }
        P::Bullet(b) => (" · ".to_string(), dim, b.clone(), Style::default()),
        P::Text(t) => (String::new(), dim, t.clone(), Style::default()),
        P::Hint(h) => (String::new(), dim, h.clone(), dim),
        P::Blank => return vec![Line::default()],
    };
    let indent = lead.chars().count();
    let chars: Vec<char> = text.chars().collect();
    let room = width.saturating_sub(indent).max(1);
    text::wrap_ranges_hang(&chars, room, room)
        .into_iter()
        .enumerate()
        .map(|(i, (s, e))| {
            let head = if i == 0 {
                Span::styled(lead.clone(), lead_style)
            } else {
                Span::raw(" ".repeat(indent))
            };
            let body: String = chars[s..e].iter().collect();
            Line::from(vec![head, Span::styled(body.trim_end().to_string(), style)])
        })
        .collect()
}

fn update_action_rows(blocked: bool, width: usize) -> Vec<Line<'static>> {
    use crate::update::PreviewLine as P;
    let (caption, explanation, exit, color) = if blocked {
        (
            " Update blocked: work pending ",
            "Finish chat/workers and save or close edited files, then press Enter again.",
            "No update is queued.",
            Color::Yellow,
        )
    } else {
        (
            if width < 40 {
                " Enter  Install + restart "
            } else {
                " Enter  Install + restart this tab "
            },
            "Installs, saves your draft and queue, then restarts this tab.",
            "Other tabs keep running.",
            Color::Green,
        )
    };
    let action_style = Style::default()
        .fg(Color::Black)
        .bg(color)
        .add_modifier(Modifier::BOLD);
    let mut rows = update_rows(&P::Title(caption.into()), width);
    for row in &mut rows {
        row.style = action_style;
        for span in &mut row.spans {
            span.style = action_style;
        }
    }
    rows.extend(update_rows(&P::Text(explanation.into()), width));
    rows.extend(update_rows(&P::Text(exit.into()), width));
    rows.push(Line::default());
    rows
}

pub(super) fn draw_more(f: &mut Frame, area: Rect, above: usize, below: usize) {
    let label = match (above, below) {
        (0, 0) => return,
        (0, below) => format!(" ↓ {below} more "),
        (above, 0) => format!(" ↑ {above} above "),
        (above, below) => format!(" ↑ {above} above · ↓ {below} more "),
    };
    let width = label.chars().count() as u16;
    if area.height > 0 && width + 2 <= area.width {
        let rect = Rect::new(area.right() - width - 1, area.bottom() - 1, width, 1);
        f.render_widget(
            Paragraph::new(Span::styled(label, Style::default().fg(Color::Cyan))),
            rect,
        );
    }
}

fn doctor_row(label: &str, width: usize, style: Style) -> Vec<Line<'static>> {
    let (heading, detail) = label.split_once('\n').unwrap_or((label, ""));
    let width = width.saturating_sub(6).max(1);
    let mut lines = vec![Line::styled(ellipsis(heading, width + 6), style)];
    let mut is_code = false;
    let chars: Vec<_> = detail
        .chars()
        .filter_map(|ch| {
            if ch == '`' {
                is_code = !is_code;
                None
            } else {
                Some((ch, is_code))
            }
        })
        .collect();
    let mut start = 0;
    while start < chars.len() {
        let mut end = start;
        let mut columns = 0;
        let mut last_break = start;
        while let Some(&(ch, _)) = chars.get(end) {
            columns += text::char_width(ch);
            if columns > width && end > start {
                break;
            }
            end += 1;
            if matches!(ch, ' ' | '/' | '\\') {
                last_break = end;
            }
        }
        if end < chars.len() && last_break > start {
            end = last_break;
        }
        let mut spans = vec![Span::raw("      ")];
        let mut part = String::new();
        let mut code = chars[start].1;
        for &(ch, styled) in &chars[start..end] {
            if styled != code {
                spans.push(Span::styled(
                    std::mem::take(&mut part),
                    if code {
                        style.add_modifier(Modifier::UNDERLINED)
                    } else {
                        style
                    },
                ));
                code = styled;
            }
            part.push(ch);
        }
        spans.push(Span::styled(
            part,
            if code {
                style.add_modifier(Modifier::UNDERLINED)
            } else {
                style
            },
        ));
        lines.push(Line::from(spans));
        start = end;
        while chars.get(start).is_some_and(|(ch, _)| ch.is_whitespace()) {
            start += 1;
        }
    }
    lines
}

fn wrap_account_row(kind: PickerKind, row: &PickerRow, width: usize) -> bool {
    matches!(
        kind,
        PickerKind::Use | PickerKind::Provider | PickerKind::AddProvider | PickerKind::Remove
    ) && (row.label.contains('\n') || cell_width(&row.label) + cell_width(&row.detail) + 2 > width)
}

fn wrapped_picker_text(text: &str, width: usize) -> Vec<String> {
    text.lines()
        .flat_map(|line| {
            let chars = line.chars().collect::<Vec<_>>();
            let ranges = text::wrap_ranges(&chars, width.max(1));
            if ranges.is_empty() {
                vec![String::new()]
            } else {
                ranges
                    .into_iter()
                    .map(|(start, end)| chars[start..end].iter().collect())
                    .collect()
            }
        })
        .collect()
}

fn picker_rows_height(picker: &Picker, row_width: usize) -> usize {
    picker
        .filtered()
        .iter()
        .map(|row| {
            if picker.kind == PickerKind::Doctor {
                doctor_row(&row.label, row_width, Style::default()).len()
            } else if wrap_account_row(picker.kind, row, row_width) {
                wrapped_picker_text(&row.label, row_width).len()
                    + wrapped_picker_text(&row.detail, row_width).len()
            } else if row.label.contains('\n') {
                row.label
                    .lines()
                    .map(|line| {
                        text::wrap_ranges(&line.chars().collect::<Vec<_>>(), row_width).len()
                    })
                    .sum::<usize>()
                    + usize::from(!row.detail.is_empty())
            } else {
                1
            }
        })
        .sum()
}

fn draw_picker(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.picker_rows.clear();
    let agents_panel = app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Agents);
    if agents_panel {
        native_agents::draw(f, area, app, hits);
        return;
    }
    let update_blocked = app.update_blocked_by_work();
    let update_lines = app.update_preview.as_ref().map(|p| p.visible_lines());
    let Some(picker) = app.picker.as_ref() else {
        return;
    };
    let mut picker_rows = picker.rows.clone();
    if picker.kind == PickerKind::GrokBotForm {
        if let Some(form) = &app.grok_bot_form {
            let values = [
                &form.account,
                &form.routine_id,
                &form.name,
                &form.webhook_url,
            ];
            let labels = [
                "Account",
                "Routine ID",
                "Display name",
                "Webhook URL (HTTPS)",
            ];
            for ((row, label), value) in picker_rows.iter_mut().take(4).zip(labels).zip(values) {
                row.label = format!(
                    "{label}: {}",
                    if value.is_empty() { "<empty>" } else { value }
                );
            }
            if let Some(row) = picker_rows.get_mut(4) {
                row.label = format!(
                    "Webhook key: {}",
                    if form.key.is_empty() {
                        "<empty>"
                    } else {
                        "••••••••"
                    }
                );
            }
        }
    }
    if hits.picker_kind != Some(picker.kind) {
        hits.picker_kind = Some(picker.kind);
        hits.picker_offset = 0;
    }
    let query = picker.filter.to_ascii_lowercase();
    let filtered_rows: Vec<&PickerRow> = picker_rows
        .iter()
        .filter(|row| {
            query.is_empty()
                || row.label.to_ascii_lowercase().contains(&query)
                || row.detail.to_ascii_lowercase().contains(&query)
                || (picker.kind == PickerKind::Model
                    && row.id.to_ascii_lowercase().contains(&query))
        })
        .collect();
    if matches!(
        picker.kind,
        PickerKind::Update
            | PickerKind::WhatsNew
            | PickerKind::Tokens
            | PickerKind::Related
            | PickerKind::Integrations
            | PickerKind::ArtifactDetail
    ) {
        let is_page = picker.kind == PickerKind::Update;
        let width = if is_page {
            area.width
        } else if picker.kind == PickerKind::Integrations {
            area.width.saturating_sub(4).max(20)
        } else {
            area.width.saturating_sub(4).min(100)
        };
        let inner = width.saturating_sub(4) as usize;
        let loading = [crate::update::PreviewLine::Text(
            "checking for updates…".into(),
        )];
        let lines = update_lines.as_deref().unwrap_or(&loading);
        let rows: Vec<Line> = lines
            .iter()
            .flat_map(|line| update_rows(line, inner.max(10)))
            .collect();
        let mut actions = if picker.kind == PickerKind::Update
            && app
                .update_preview
                .as_ref()
                .is_some_and(|p| p.install_available)
        {
            update_action_rows(update_blocked, inner.max(10))
        } else {
            Vec::new()
        };
        let max_height = match picker.kind {
            PickerKind::Update => area.height,
            PickerKind::WhatsNew => area.height.min(10),
            _ => area.height.min(24),
        };
        let height = (rows.len() + actions.len() + 2)
            .min(usize::from(max_height))
            .max(3) as u16;
        let popup = Rect {
            x: if is_page { area.x } else { area.x + 2 },
            y: if is_page {
                area.y
            } else {
                area.y + area.height.saturating_sub(height)
            },
            width,
            height,
        };
        raster::keep_clear_of(hits, popup);
        f.render_widget(Clear, popup);
        actions.truncate(popup.height.saturating_sub(3) as usize);
        let view = popup
            .height
            .saturating_sub(2)
            .saturating_sub(actions.len() as u16) as usize;
        hits.update_rows = rows.len();
        hits.update_view = view;
        let offset = picker
            .state
            .selected()
            .unwrap_or(0)
            .min(rows.len().saturating_sub(view));
        let visible: Vec<Line> = actions
            .into_iter()
            .chain(rows.into_iter().skip(offset).take(view))
            .collect();
        let title = fit_panel_title(&picker.title, popup.width);
        let block = Block::default()
            .borders(Borders::ALL)
            .title(title)
            .padding(ratatui::widgets::Padding::horizontal(1));
        f.render_widget(Paragraph::new(visible).block(block), popup);
        modal::draw_close(f, popup, app, hits, modal::Target::Picker);
        return;
    }
    if picker.kind == PickerKind::Usage {
        raster::keep_clear_of(hits, area);
        f.render_widget(Clear, area);
        let popup = Rect::new(
            area.x + 2,
            area.y,
            area.width.saturating_sub(4),
            area.height,
        );
        let block = Block::default().borders(Borders::ALL).title(" usage ");
        let inner = block.inner(popup);
        f.render_widget(block, popup);
        modal::draw_close(f, popup, app, hits, modal::Target::Picker);
        let rows = picker.filtered();
        if rows.is_empty() || inner.width < 3 || inner.height < 3 {
            return;
        }

        let cols = usize::from((inner.width / 52).max(1));
        let cell_width = inner.width / cols as u16;
        let content_width = usize::from(cell_width.saturating_sub(2));
        let max_lines = usize::from(inner.height.saturating_sub(2)).min(8);
        hits.usage_cols = cols;
        let selected = picker.state.selected().unwrap_or(0).min(rows.len() - 1);
        let cards = rows
            .iter()
            .map(|row| {
                let (heading, body) = row.label.split_once('\n').unwrap_or((&row.label, ""));
                let (name, profile) = heading.split_once(" · ").unwrap_or((heading, ""));
                let mut lines = wrapped_picker_text(profile, content_width);
                lines.extend(wrapped_picker_text(body, content_width));
                let tone = match app.picker_tones.get(&row.id) {
                    Some(UsageTone::Ok) => Color::Green,
                    Some(UsageTone::Warn) => Color::Yellow,
                    Some(UsageTone::Bad) => Color::Red,
                    _ => Color::Reset,
                };
                let lines = lines
                    .into_iter()
                    .map(|line| Line::styled(line, Style::default().fg(tone)))
                    .chain(
                        wrapped_picker_text(&row.detail, content_width)
                            .into_iter()
                            .map(|line| Line::styled(line, Style::default().fg(theme::muted()))),
                    )
                    .collect::<Vec<_>>();
                (name, lines)
            })
            .collect::<Vec<_>>();
        let max_offset = cards[selected].1.len().saturating_sub(max_lines);
        hits.usage_offset = picker.usage_scroll.min(max_offset);

        let row_heights = cards
            .chunks(cols)
            .map(|row| {
                row.iter()
                    .map(|(_, lines)| lines.len().min(max_lines).max(1) as u16 + 2)
                    .max()
                    .unwrap_or(0)
            })
            .collect::<Vec<_>>();
        let selected_row = selected / cols;
        let mut first_row = 0;
        let mut needed = 0_u16;
        for (index, &height) in row_heights.iter().enumerate().take(selected_row + 1) {
            needed = needed.saturating_add(height + u16::from(index != first_row));
            while needed > inner.height {
                needed -= row_heights[first_row] + 1;
                first_row += 1;
            }
        }

        let mut y = inner.y;
        for (grid_row, cards) in cards.chunks(cols).enumerate().skip(first_row) {
            if row_heights[grid_row] > inner.bottom().saturating_sub(y) {
                break;
            }
            for (col, (name, lines)) in cards.iter().enumerate() {
                let index = grid_row * cols + col;
                let cell = Rect::new(
                    inner.x + col as u16 * cell_width,
                    y,
                    cell_width,
                    lines.len().min(max_lines).max(1) as u16 + 2,
                );
                let offset = if index == selected {
                    hits.usage_offset
                } else {
                    0
                };
                let block = Block::default()
                    .borders(Borders::ALL)
                    .title(fit_panel_title(name, cell.width))
                    .border_style(Style::default().fg(if index == selected {
                        Color::Cyan
                    } else {
                        Color::DarkGray
                    }));
                let visible = lines
                    .iter()
                    .skip(offset)
                    .take(max_lines)
                    .cloned()
                    .collect::<Vec<_>>();
                f.render_widget(Paragraph::new(visible).block(block), cell);
                draw_more(
                    f,
                    cell,
                    offset,
                    lines.len().saturating_sub(offset + max_lines),
                );
                hits.picker_rows.push((cell, index));
            }
            y += row_heights[grid_row] + 1;
        }
        let above = first_row * cols;
        draw_more(
            f,
            popup,
            above,
            rows.len().saturating_sub(above + hits.picker_rows.len()),
        );
        return;
    }
    let screen = if app.settings_view.is_some() {
        area
    } else {
        f.area()
    };
    let dropdown = (app.header_dropdown == Some(picker.kind))
        .then_some(hits.header_dropdown)
        .flatten();
    let width = if picker.kind == PickerKind::Trust {
        let width = area.width.saturating_sub(2).min(54);
        hits.areas
            .trust_anchor
            .map(|anchor| screen.right().saturating_sub(anchor.x))
            .filter(|available| *available >= 36)
            .map_or(width, |available| width.min(available))
    } else if let Some(chip) = dropdown {
        dropdown_width(picker.kind, &filtered_rows, &picker.filter, chip, screen)
    } else {
        area.width.saturating_sub(4)
    };
    let row_width = width.saturating_sub(6).max(1) as usize;
    let permission_lines = (picker.kind == PickerKind::Trust).then(|| {
        let height = hits.areas.trust_anchor.map_or(area.height, |anchor| {
            area.bottom()
                .saturating_sub(anchor.bottom())
                .max(anchor.y.saturating_sub(area.y))
        });
        let available = height.saturating_sub(2);
        let rows = &filtered_rows;
        let expanded_height = rows
            .iter()
            .map(|row| {
                1 + text::wrap_ranges(&row.detail.chars().collect::<Vec<_>>(), row_width).len()
            })
            .sum::<usize>();
        let compact = row_width < 24 || expanded_height > usize::from(available);
        rows.iter()
            .enumerate()
            .map(|(index, row)| {
                let (label, current) = row
                    .label
                    .split_once(" \u{b7} current")
                    .map_or((row.label.as_str(), false), |(label, _)| (label, true));
                let selected = picker.state.selected() == Some(index);
                let label_style = if selected {
                    Style::default()
                        .fg(Color::Cyan)
                        .add_modifier(Modifier::BOLD)
                } else {
                    Style::default()
                };
                let mut head = if picker.kind == PickerKind::Agents {
                    let status_color = if label.contains("●") {
                        Color::Yellow
                    } else if label.contains("×") {
                        Color::Red
                    } else {
                        Color::Green
                    };
                    if let Some((prefix, rest)) = label.split_once(' ') {
                        vec![
                            Span::styled(prefix.to_owned(), label_style),
                            Span::styled(" ", label_style),
                            Span::styled(rest.to_owned(), label_style.fg(status_color)),
                        ]
                    } else {
                        vec![Span::styled(label.to_owned(), label_style)]
                    }
                } else {
                    vec![Span::styled(label.to_owned(), label_style)]
                };
                if current {
                    head.push(Span::styled(
                        " \u{b7} current",
                        Style::default().fg(Color::Green),
                    ));
                }
                let mut lines = vec![Line::from(head)];
                if !compact {
                    let detail_style = Style::default().fg(if row.id == "trust:full" {
                        Color::Yellow
                    } else {
                        Color::Gray
                    });
                    let chars = row.detail.chars().collect::<Vec<_>>();
                    for (start, end) in text::wrap_ranges(&chars, row_width)
                        .into_iter()
                        .take(usize::from(available.saturating_sub(1)))
                    {
                        lines.push(Line::styled(
                            chars[start..end].iter().collect::<String>(),
                            detail_style,
                        ));
                    }
                }
                lines
            })
            .collect::<Vec<_>>()
    });
    let height = (permission_lines
        .as_ref()
        .map_or_else(
            || picker_rows_height(picker, row_width),
            |rows| rows.iter().map(Vec::len).sum::<usize>(),
        )
        .min(
            if dropdown.is_some() && picker.kind != PickerKind::Provider {
                DROPDOWN_ROWS
            } else {
                24
            },
        ) as u16)
        .saturating_add(2)
        .max(3);
    let mut popup = Rect {
        x: area.x + 2,
        y: if agents_panel {
            area.y
        } else {
            area.y + area.height.saturating_sub(height)
        },
        width,
        height: if agents_panel {
            area.height
        } else {
            height.min(area.height)
        },
    };
    if let Some(chip) = dropdown {
        popup.width = popup.width.min(screen.width);
        popup.x = chip.x.min(screen.right().saturating_sub(popup.width));
        popup.y = chip.y.saturating_add(1);
        popup.height = height.min(screen.bottom().saturating_sub(popup.y));
        hits.areas.header_dropdown = Some(popup);
    }
    let settings_anchor = hits
        .areas
        .trust_anchor
        .filter(|_| picker.kind == PickerKind::Trust);
    if let Some(anchor) = settings_anchor {
        popup.width = popup.width.min(screen.width);
        popup.x = anchor
            .x
            .clamp(screen.x, screen.right().saturating_sub(popup.width));
        let below = screen.bottom().saturating_sub(anchor.bottom());
        popup.height = popup
            .height
            .min(below.max(anchor.y.saturating_sub(screen.y)));
        popup.y = if below >= popup.height {
            anchor.bottom()
        } else {
            anchor.y.saturating_sub(popup.height)
        };
        hits.areas.permissions_popup = popup;
    } else if picker.kind == PickerKind::Trust {
        let right = hits.areas.permissions.right().min(area.right());
        popup.width = popup.width.min(right.saturating_sub(area.x));
        popup.x = right.saturating_sub(popup.width);
        hits.areas.permissions_popup = popup;
    }
    let backdrop =
        if dropdown.is_none() && picker.kind != PickerKind::Trust && app.settings_view.is_none() {
            Rect::new(area.x, popup.y, area.width, popup.height)
        } else {
            popup
        };
    raster::keep_clear_of(hits, backdrop);
    f.render_widget(Clear, backdrop);
    if let Some(rows) = permission_lines {
        let heights = rows
            .iter()
            .map(|lines| lines.len() as u16)
            .collect::<Vec<_>>();
        let title = fit_panel_title(&picker.title, popup.width);
        let list = List::new(rows.into_iter().map(ListItem::new).collect::<Vec<_>>())
            .block(
                Block::default()
                    .borders(Borders::ALL)
                    .padding(ratatui::widgets::Padding::horizontal(1))
                    .title(title),
            )
            .highlight_style(Style::default().bg(Color::Indexed(235)))
            .highlight_symbol("> ");
        let mut list_state =
            picker_list_state(PickerState::with_offset(picker.state.selected(), 0));
        f.render_stateful_widget(list, popup, &mut list_state);
        hits.picker_offset = list_state.offset();
        let mut top = popup.y.saturating_add(1);
        let mut remaining = popup.height.saturating_sub(2);
        for (index, height) in heights.into_iter().enumerate().skip(hits.picker_offset) {
            if height > remaining {
                break;
            }
            hits.permission_rows.push((
                Rect::new(
                    popup.x.saturating_add(1),
                    top,
                    popup.width.saturating_sub(2),
                    height,
                ),
                index,
            ));
            top = top.saturating_add(height);
            remaining = remaining.saturating_sub(height);
        }
        hits.related_file_targets.clear();
        modal::draw_close(f, popup, app, hits, modal::Target::Picker);
        return;
    }
    let heading = &picker.title;
    let title = fit_panel_title(
        &if dropdown.is_some() {
            if picker.filter.is_empty() {
                String::new()
            } else {
                format!("filter: {}", picker.filter)
            }
        } else if picker.filter.is_empty() {
            heading.clone()
        } else {
            format!("{} · filter: {}", heading, picker.filter)
        },
        width,
    );
    let tones = &app.picker_tones;
    let items: Vec<ListItem> = picker
        .filtered()
        .into_iter()
        .map(|r| {
            let mut label_style = match tones.get(&r.id) {
                Some(UsageTone::Ok) => Style::default().fg(Color::Green),
                Some(UsageTone::Warn) => Style::default().fg(Color::Yellow),
                Some(UsageTone::Bad) => Style::default().fg(Color::Red),
                Some(UsageTone::Mute) => Style::default().fg(Color::DarkGray),
                None => Style::default(),
            };
            if r.id.starts_with("model-group:") {
                label_style = Style::default()
                    .fg(Color::DarkGray)
                    .add_modifier(Modifier::DIM);
            }
            if r.disabled() {
                label_style = Style::default()
                    .fg(Color::DarkGray)
                    .add_modifier(Modifier::DIM);
            }
            if r.id.starts_with("doctor:pending:") {
                let marker = if app.appearance.ui.motion {
                    spinner(app.tick_count)
                } else {
                    ""
                };
                let label = format!("{marker} {}", r.label);
                return ListItem::new(Line::styled(label.trim_start().to_owned(), label_style));
            }
            if picker.kind == PickerKind::Doctor {
                return ListItem::new(doctor_row(&r.label, row_width, label_style));
            }
            if wrap_account_row(picker.kind, r, row_width) {
                let mut lines = wrapped_picker_text(&r.label, row_width)
                    .into_iter()
                    .map(|part| {
                        Line::from(
                            usage_style::picker_spans(&part)
                                .unwrap_or_else(|| vec![Span::styled(part, label_style)]),
                        )
                    })
                    .collect::<Vec<_>>();
                lines.extend(
                    wrapped_picker_text(&r.detail, row_width)
                        .into_iter()
                        .map(|part| Line::styled(part, Style::default().fg(theme::muted()))),
                );
                return ListItem::new(lines);
            }
            if r.label.contains('\n') {
                let mut lines = Vec::new();
                for line in r.label.lines() {
                    let chars: Vec<_> = line.chars().collect();
                    for (start, end) in text::wrap_ranges(&chars, row_width) {
                        let part: String = chars[start..end].iter().collect();
                        lines.push(Line::from(
                            usage_style::picker_spans(&part)
                                .unwrap_or_else(|| vec![Span::styled(part, label_style)]),
                        ));
                    }
                }
                if !r.detail.is_empty() {
                    lines.push(Line::styled(
                        truncate_with_ellipsis(&r.detail, row_width, false),
                        Style::default().fg(Color::DarkGray),
                    ));
                }
                return ListItem::new(lines);
            }
            let (head, current) = match r.label.split_once(" · current") {
                Some((head, _)) => (head.to_owned(), true),
                None => (r.label.clone(), false),
            };
            let current_suffix = if current { " · current" } else { "" };
            let fit_width = row_width.saturating_sub(cell_width(current_suffix));
            let detail = if dropdown.is_some() && picker.kind == PickerKind::Model {
                ""
            } else {
                r.detail.as_str()
            };
            let (head, detail) =
                if picker.kind == PickerKind::Resume && detail.starts_with("Enter repair · ") {
                    (
                        ellipsis(
                            &head,
                            fit_width
                                .saturating_sub(cell_width(detail) + 2)
                                .max(fit_width / 3),
                        ),
                        detail,
                    )
                } else {
                    (head, detail)
                };
            let (fitted_label, fitted_detail) = fit_label_detail(&head, detail, fit_width);
            let mut spans = match usage_style::picker_spans(&fitted_label) {
                Some(s) => s,
                None => vec![Span::styled(fitted_label, label_style)],
            };
            if current {
                spans.push(Span::styled(
                    current_suffix.to_owned(),
                    Style::default().fg(Color::Green),
                ));
            }
            if let Some(detail) = fitted_detail {
                let style = if detail == crate::usage::NO_USAGE_DATA {
                    Style::default()
                } else {
                    Style::default().fg(Color::DarkGray)
                };
                spans.push(Span::styled(format!("  {detail}"), style));
            }
            ListItem::new(Line::from(spans))
        })
        .collect();
    let item_heights: Vec<_> = items.iter().map(ListItem::height).collect();
    let highlight = if picker.kind == PickerKind::Doctor {
        Style::default().bg(theme::selection())
    } else {
        Style::default().fg(Color::Cyan)
    };
    let list = List::new(items)
        .block(
            Block::default()
                .borders(Borders::ALL)
                .padding(ratatui::widgets::Padding::horizontal(1))
                .title(title),
        )
        .highlight_style(highlight.add_modifier(Modifier::BOLD))
        .highlight_symbol("> ");
    let mut list_state = picker_list_state(PickerState::with_offset(picker.state.selected(), 0));
    f.render_stateful_widget(list, popup, &mut list_state);
    hits.picker_offset = list_state.offset();
    let mut row_y = popup.y.saturating_add(1);
    let offset = hits.picker_offset;
    for (index, height) in item_heights.into_iter().enumerate().skip(offset) {
        let height = height as u16;
        if row_y >= popup.bottom().saturating_sub(1) {
            break;
        }
        let height = height.min(popup.bottom().saturating_sub(1).saturating_sub(row_y));
        hits.picker_rows.push((
            Rect::new(
                popup.x.saturating_add(1),
                row_y,
                popup.width.saturating_sub(2),
                height,
            ),
            index,
        ));
        row_y = row_y.saturating_add(height.max(1));
    }
    draw_more(
        f,
        popup,
        offset,
        filtered_rows
            .len()
            .saturating_sub(offset + hits.picker_rows.len()),
    );
    hits.related_file_targets.clear();
    if picker.kind == PickerKind::Files {
        let offset = hits.picker_offset;
        for (row, index) in (offset..filtered_rows.len())
            .take(popup.height.saturating_sub(2) as usize)
            .enumerate()
        {
            hits.related_file_targets.push((
                Rect {
                    x: popup.x + 2,
                    y: popup.y + 1 + row as u16,
                    width: popup.width.saturating_sub(4),
                    height: 1,
                }
                .into(),
                index,
            ));
        }
    }
    modal::draw_close(f, popup, app, hits, modal::Target::Picker);
}

fn draw_input(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    let answering = app.questions.waiting() && app.questions.focused;
    let permissions_open = app
        .picker
        .as_ref()
        .is_some_and(|picker| picker.kind == PickerKind::Trust);
    if !permissions_open && modal::draw_input(f, area, app, hits) {
        return;
    }
    let area = images::draw(f, area, app, hits);
    const BOTTOM_LABEL: &str = " [ Bottom ] ";
    hits.areas.bottom_button = if app.view.scroll > 0 && area.width >= BOTTOM_LABEL.len() as u16 + 2
    {
        Rect::new(
            area.x + (area.width - BOTTOM_LABEL.len() as u16) / 2,
            area.y,
            BOTTOM_LABEL.len() as u16,
            1,
        )
    } else {
        Rect::default()
    };
    let updating = app
        .job
        .as_ref()
        .filter(|j| j.kind == JobKind::Update)
        .map(|j| j.started.elapsed().as_secs());
    let border = if updating.is_some() {
        Color::Cyan
    } else if app.busy {
        phase_color(&app.phase)
    } else {
        Color::Indexed(240)
    };
    let title = {
        Line::from(Span::styled(
            if permissions_open || updating.is_some() || answering {
                " message · paused "
            } else if app.busy {
                " message · queueing "
            } else if app.retry_draft_revision == Some(app.editor.revision())
                && !app.editor.chars().is_empty()
            {
                " message · restored for retry "
            } else {
                " message "
            },
            Style::default().fg(Color::DarkGray),
        ))
    };
    let block = Block::default()
        .borders(Borders::ALL)
        .border_type(ratatui::widgets::BorderType::Rounded)
        .border_style(Style::default().fg(border));
    let block = block.title(title);
    let inner = block.inner(area);
    let text_w = (inner.width as usize).saturating_sub(PROMPT_W).max(1);
    hits.areas.input = inner;
    hits.areas.input_text_w = text_w;

    let rows = app.editor.layout(text_w);
    let (cur_row, cur_col) = app.editor.cursor_pos(text_w);
    let h = (inner.height as usize).max(1);
    let anchor = (app.editor.revision(), cur_row, cur_col, text_w);
    let mut input_scroll_anchor = app.input_scroll_anchor;
    let mut input_scroll = app.input_scroll;
    if input_scroll_anchor.is_some_and(|old| old != anchor) {
        input_scroll_anchor = None;
    }
    if input_scroll_anchor.is_none() && cur_row < input_scroll {
        input_scroll = cur_row;
    } else if input_scroll_anchor.is_none() && cur_row >= input_scroll + h {
        input_scroll = cur_row + 1 - h;
    }
    input_scroll = input_scroll.min(rows.len().saturating_sub(h));
    hits.input_scroll = input_scroll;
    hits.input_scroll_anchor = input_scroll_anchor;

    let chars = app.editor.chars();
    let sel = app.editor.selection();
    let hl = Style::default().add_modifier(Modifier::REVERSED);
    let renaming = app.rename_editor.is_some() && !app.mcp_add_editor;
    let prompt = Style::default()
        .fg(if renaming {
            theme::muted()
        } else {
            Color::Cyan
        })
        .add_modifier(Modifier::BOLD);
    let empty = chars.is_empty();
    let lines: Vec<Line> = rows
        .iter()
        .enumerate()
        .skip(input_scroll)
        .take(h)
        .map(|(i, r)| {
            let seg = |a: usize, b: usize| -> String { chars[a..b].iter().collect() };
            let mut spans = vec![if i == 0 && !renaming && !answering {
                Span::styled("> ", prompt)
            } else {
                Span::raw("  ")
            }];
            if empty && i == 0 {
                spans.push(Span::styled(
                    if updating.is_some() {
                        "Messages are paused until Concordia restarts on the new build"
                    } else if permissions_open || answering {
                        "Chat input is paused."
                    } else if app.busy {
                        "Draft a follow-up · Tab to queue"
                    } else if app.workspace.focused.is_some() {
                        "The file pane has focus."
                    } else {
                        "Message Concordia…"
                    },
                    Style::default()
                        .fg(Color::DarkGray)
                        .add_modifier(Modifier::ITALIC),
                ));
                return Line::from(spans);
            }
            match sel.map(|(a, b)| (a.max(r.start), b.min(r.end))) {
                Some((a, b)) if a < b => {
                    spans.push(Span::raw(seg(r.start, a)));
                    spans.push(Span::styled(seg(a, b), hl));
                    spans.push(Span::raw(seg(b, r.end)));
                }
                _ => spans.push(Span::raw(seg(r.start, r.end))),
            }
            Line::from(spans)
        })
        .collect();
    let style = if renaming || permissions_open || answering {
        Style::default().add_modifier(Modifier::DIM)
    } else {
        Style::default()
    };
    f.render_widget(Paragraph::new(lines).block(block).style(style), area);
    if hits.areas.bottom_button.width > 0 {
        f.render_widget(
            Paragraph::new(BOTTOM_LABEL).style(
                Style::default()
                    .fg(Color::Cyan)
                    .add_modifier(Modifier::BOLD),
            ),
            hits.areas.bottom_button,
        );
    }

    if app.picker.is_none()
        && !renaming
        && !answering
        && app.activity.detail.is_none()
        && !app.queue.focused
        && app.workspace.focused.is_none()
        && !landing::library_has_focus(app)
        && cur_row >= hits.input_scroll
        && cur_row < hits.input_scroll + h
    {
        let x = inner.x + (PROMPT_W + cur_col).min(inner.width.saturating_sub(1) as usize) as u16;
        let y = inner.y + (cur_row - hits.input_scroll) as u16;
        f.set_cursor_position(Position::new(x, y));
    }
}

fn draw_footer(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.areas.footer = area;
    let w = area.width as usize;
    let mode = app.trust;
    let label = if mode == TrustMode::Full {
        "full \u{26a0}"
    } else {
        mode_label(mode)
    };
    let color = mode_color(mode);
    const MIN_LEFT: usize = 12;
    let badge = format!(" {label} ▾ ");
    let scope = [
        (110, "permissions · all providers "),
        (90, "permissions "),
        (0, ""),
    ]
    .into_iter()
    .find(|(min_width, scope)| {
        w >= *min_width && scope.chars().count() + badge.chars().count() + MIN_LEFT <= w
    })
    .map(|(_, scope)| scope);
    let right = scope.map_or_else(String::new, |scope| format!("{scope}{badge}"));
    let rw = right.chars().count() as u16;
    let cols = [
        Rect {
            width: area.width - rw,
            ..area
        },
        Rect {
            x: area.x + area.width - rw,
            width: rw,
            ..area
        },
    ];
    let chat_controls = app.picker.is_none()
        && !app.key_sheet
        && app.inbox_view.is_none()
        && app.settings_view.is_none()
        && app.rename_editor.is_none()
        && app.activity.detail.is_none()
        && app.workspace.focused.is_none()
        && !app.queue.focused
        && hits.areas.palette.width == 0;
    let waiting_question = chat_controls && app.questions.waiting();
    let busy_turn = chat_controls && app.busy && !waiting_question;
    let flash = app
        .flash
        .as_ref()
        .filter(|(_, at)| at.elapsed() < FLASH_FOR && !waiting_question)
        .map(|(m, _)| m.as_str());
    let job_line;
    let update_hint;
    let idle_footer_hint = format!("{FOOTER_HINT} \u{b7} Ctrl+K options");
    let scrolled = format!("\u{2191} {} rows up \u{b7} PgDn to follow", app.view.scroll);
    let recovery_hint = format!(
        "{} saved drafts/requests retained",
        app.keep.recovery_choices.len()
    );
    let footer_left = if app.picker.is_some() || hits.footer_left.is_empty() {
        app.footer_left.as_str()
    } else {
        hits.footer_left.as_str()
    };
    let (left, left_style) = if waiting_question {
        (
            app.questions.footer_hint(),
            Style::default().fg(Color::DarkGray),
        )
    } else if app.key_sheet && flash.is_none() {
        (
            "↑↓ or PgUp/PgDn scroll \u{b7} Esc / ? / F1 close",
            Style::default().fg(theme::muted()),
        )
    } else if app.inbox_view.is_some() && flash.is_none() {
        (
            app.footer_left.as_str(),
            Style::default().fg(theme::muted()),
        )
    } else if app.settings_view.is_some() && app.picker.is_none() && flash.is_none() {
        (settings::FOOTER, Style::default().fg(theme::muted()))
    } else if app.ready_update_path.is_some() {
        (
            "Update installed · loads when current work finishes",
            Style::default()
                .fg(Color::Green)
                .add_modifier(Modifier::BOLD),
        )
    } else if app.recovery_warning().is_some() {
        (
            "draft not saved locally · retrying persistence",
            Style::default().fg(Color::Red),
        )
    } else if let Some(warning) = app.store_warning.as_deref() {
        (warning, Style::default().fg(Color::Red))
    } else if let Some(m) = flash {
        (m, Style::default().fg(Color::Indexed(179)))
    } else if app.rename_editor.is_some() && !app.mcp_add_editor {
        (
            "Enter save title · Esc cancel",
            Style::default().fg(Color::DarkGray),
        )
    } else if app.activity.detail.is_some() {
        (
            "Enter/Shift+Enter find · Alt+↑↓ card · Ctrl+C copy · Esc close",
            Style::default().fg(theme::muted()),
        )
    } else if let Some(picker) = app.picker.as_ref().filter(|p| p.kind == PickerKind::Usage) {
        let action = picker
            .state
            .selected()
            .and_then(|index| picker.filtered().get(index).copied());
        let hint = match action.map(|row| row.id.as_str()) {
            Some("usage-add") => "Enter add account · R refresh · T tokens · Esc close",
            Some(id)
                if id
                    .strip_prefix("usage:")
                    .is_some_and(|account| account != app.account) =>
            {
                "Arrows move · PgUp/PgDn scroll · Enter switch · R refresh · Esc close"
            }
            _ => super::app::usage_view::USAGE_FOOTER,
        };
        (hint, Style::default().fg(theme::muted()))
    } else if let Some(picker) = app.picker.as_ref().filter(|p| p.kind == PickerKind::Doctor) {
        let selected = picker
            .state
            .selected()
            .and_then(|index| picker.filtered().get(index).copied());
        let hint = match selected.map(|row| row.id.as_str()) {
            Some(id)
                if id.starts_with("doctor:pending:")
                    && app
                        .doctor
                        .as_ref()
                        .is_some_and(|doctor| doctor.checks.is_empty()) =>
            {
                "Esc close"
            }
            Some(id) if id.starts_with("doctor:fix:") => "↑↓ move · Enter review fix · Esc close",
            Some(id) if id.starts_with("doctor:chat:") => "↑↓ move · Enter repair chat · Esc close",
            _ => "↑↓ move · Esc close",
        };
        (hint, Style::default().fg(theme::muted()))
    } else if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Effort)
    {
        (
            if w < 75 {
                "Enter select \u{b7} Esc close"
            } else {
                footer_left
            },
            Style::default().fg(Color::DarkGray),
        )
    } else if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Update)
        && app.job.is_some()
    {
        (
            if app
                .job
                .as_ref()
                .is_some_and(|job| job.kind == JobKind::Update)
            {
                if w < 75 {
                    if app.update_details {
                        "D back \u{b7} Esc cancel \u{b7} \u{2193} more"
                    } else {
                        "D details \u{b7} Esc cancel \u{b7} \u{2193} more"
                    }
                } else if app.update_details {
                    "D progress \u{b7} Esc cancel \u{b7} \u{2191}\u{2193} scroll"
                } else {
                    "D details \u{b7} Esc cancel \u{b7} \u{2191}\u{2193} scroll"
                }
            } else {
                "\u{2191}\u{2193} scroll \u{b7} Esc cancels"
            },
            Style::default().fg(Color::DarkGray),
        )
    } else if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::WhatsNew)
    {
        (
            if hits.update_rows > hits.update_view {
                "↑↓ scroll · Esc close"
            } else {
                "Esc close"
            },
            Style::default().fg(theme::muted()),
        )
    } else if let Some(job) = app.job.as_ref() {
        let what = match job.kind {
            JobKind::Update => "updating",
            JobKind::Check => "checking",
        };
        let line = job.status();
        let shown: String = line.chars().take(60).collect();
        job_line = format!(
            "{} {what} \u{b7} {}{}{}{}",
            spinner(app.tick_count),
            crate::delegate::fmt_elapsed(job.started.elapsed()),
            if shown.is_empty() { "" } else { " \u{b7} " },
            shown,
            if busy_turn { "" } else { " \u{b7} Esc cancels" }
        );
        (job_line.as_str(), Style::default().fg(Color::Cyan))
    } else if let Some(preview) = app.update_preview.as_ref().filter(|_| {
        app.picker
            .as_ref()
            .is_some_and(|p| p.kind == PickerKind::Update)
    }) {
        let blocked = preview.install_available && app.update_blocked_by_work();
        let history = if preview.history.is_empty() {
            ""
        } else {
            "H history · "
        };
        let release = if preview.release_url.is_some() {
            "O release page · "
        } else {
            ""
        };
        let (action, close, style) = if blocked {
            (
                "",
                "Esc returns to task",
                Style::default().fg(Color::Yellow),
            )
        } else if preview.install_available {
            (
                "Enter install · ",
                "Esc close",
                Style::default().fg(Color::Green),
            )
        } else {
            ("", "Enter / Esc close", Style::default().fg(theme::muted()))
        };
        let scroll = if hits.update_rows > hits.update_view {
            "↑↓ scroll · "
        } else {
            ""
        };
        update_hint = format!("{action}{history}{release}{scroll}{close}");
        (update_hint.as_str(), style)
    } else if hits.areas.palette.width > 0 {
        (
            "\u{2191}\u{2193} select \u{b7} Tab complete \u{b7} Enter run \u{b7} Esc close",
            Style::default().fg(Color::DarkGray),
        )
    } else if app.has_selection() && app.picker.is_none() {
        (
            "right-click or Ctrl+C to copy \u{b7} click to clear",
            Style::default().fg(Color::Indexed(179)),
        )
    } else if app.view.scroll > 0 && app.picker.is_none() {
        (scrolled.as_str(), Style::default().fg(Color::Indexed(179)))
    } else if busy_turn {
        (
            if app.pending_steer.is_some() {
                "Esc cancel · Waiting for steering confirmation"
            } else if app.can_steer_draft() {
                if app.busy_send_confirmation.as_ref().is_some_and(|armed| {
                    armed.prompt == app.composer_value()
                        && armed.turn_started == app.turn_started
                        && armed.conversation == app.deleg.d.conversation_id()
                        && armed.armed.elapsed() <= Duration::from_secs(5)
                }) {
                    "Esc cancel · Enter again steer · Tab queue"
                } else {
                    "Esc cancel · Enter choose steer · Tab queue"
                }
            } else if app.busy_send_confirmation.as_ref().is_some_and(|armed| {
                armed.prompt == app.composer_value()
                    && armed.turn_started == app.turn_started
                    && armed.conversation == app.deleg.d.conversation_id()
                    && armed.armed.elapsed() <= Duration::from_secs(5)
            }) {
                "Esc cancel · Enter again interrupt + send · Tab queue"
            } else if app.idle_notice.is_some() {
                "Esc cancel · Tab queue · Ctrl+O expand · Ctrl+K options"
            } else {
                "Esc cancel · Tab queue · Ctrl+O expand"
            },
            Style::default().fg(Color::DarkGray),
        )
    } else if !app.keep.recovery_choices.is_empty() && app.picker.is_none() {
        (recovery_hint.as_str(), Style::default().fg(Color::DarkGray))
    } else {
        (
            if app.idle_notice.is_some() && app.picker.is_none() {
                idle_footer_hint.as_str()
            } else {
                footer_left
            },
            Style::default().fg(Color::DarkGray),
        )
    };
    let left = if app.workspace.focused.is_some() && app.picker.is_none() && flash.is_none() {
        "File pane · Esc chat · F6 change focus · Ctrl+S save · Ctrl+F find"
    } else {
        left
    };
    let focus_hint = queue_focus::focus_hint(app).map(|hint| format!("{hint} · {left}"));
    let left = focus_hint.as_deref().unwrap_or(left);
    let cancel = "Esc cancel · ";
    let busy_notice = busy_turn && !left.starts_with(cancel);
    let queue = if busy_notice && app.pending_steer.is_none() {
        " · Tab queue"
    } else {
        ""
    };
    let extra_width = if busy_notice {
        cancel.chars().count() + queue.chars().count()
    } else {
        0
    };
    let (cols, rw) = if (busy_notice || flash.is_some_and(|m| m == left))
        && rw > 0
        && left.chars().count() + extra_width + 2 > usize::from(cols[0].width)
    {
        (
            [
                area,
                Rect {
                    x: area.x + area.width,
                    width: 0,
                    ..area
                },
            ],
            0,
        )
    } else {
        (cols, rw)
    };
    hits.areas.permissions = cols[1];
    let stats_reserve = app
        .stats
        .as_ref()
        .and_then(|h| stats_ui::fit_stats(&h.latest(), (cols[0].width as usize).saturating_sub(20)))
        .map(|s| s.chars().count() + 3)
        .unwrap_or(0);
    let avail = (cols[0].width as usize).saturating_sub(2 + stats_reserve);
    let shown = if extra_width > 0 && avail >= extra_width + 2 {
        format!("{cancel}{}{queue}", fit_segments(left, avail - extra_width))
    } else if busy_notice {
        fit_segments(&format!("Esc cancel{queue}"), avail)
    } else if left == FOOTER_HINT || left == idle_footer_hint {
        fit_hints(avail)
    } else {
        fit_segments(left, avail)
    };
    f.render_widget(
        Paragraph::new(format!(" {shown}")).style(left_style),
        cols[0],
    );
    stats_ui::draw_footer_stats(f, cols[0], 1 + shown.chars().count(), app);
    if let Some(scope) = scope.filter(|_| rw > 0) {
        f.render_widget(
            Paragraph::new(Line::from(vec![
                Span::styled(scope, Style::default().fg(Color::DarkGray)),
                Span::styled(
                    badge,
                    Style::default()
                        .fg(Color::Black)
                        .bg(color)
                        .add_modifier(Modifier::BOLD),
                ),
            ]))
            .alignment(Alignment::Right),
            cols[1],
        );
    }
}
