//! The review inbox on the character-grid renderer. All item logic lives in `concordia_core::inbox`;
//! this file only turns it into rows and lines and maps keys and the mouse to core calls.
use super::*;
use crate::inbox::{self, Filter, Item, PreviewKind, Row, Severity, Status};
use std::path::PathBuf;

pub(super) const LIST_FOOTER: &str =
    "↑↓ move · Enter open · f kind · p project · / search · c closed · Esc close";
pub(super) const ITEM_FOOTER: &str =
    "↑↓ PgUp PgDn scroll · [ ] image · o open link · d dismiss · Esc back to list";

/// Image rows reserved in the item column for the painted preview.
const IMAGE_ROWS: usize = 12;
const RELOAD: Duration = Duration::from_secs(2);
const ADDED_BG: Color = Color::Rgb(25, 48, 38);
const REMOVED_BG: Color = Color::Rgb(54, 31, 36);

enum Body {
    Text(String),
    Image(PathBuf),
    Failed(String),
}

struct Detail {
    id: String,
    scroll: usize,
    /// Which image preview is painted; the others are listed and reachable with `[` and `]`.
    image: usize,
    started: Option<PathBuf>,
    bodies: Vec<Body>,
}

pub(super) struct InboxView {
    items: Vec<Item>,
    filter: Filter,
    rows: Vec<Row>,
    selected: usize,
    offset: usize,
    searching: bool,
    detail: Option<Detail>,
    loaded: Instant,
}

/// Where the image slot of the open item was drawn this frame, and how far the column scrolls.
#[derive(Default, Clone, Copy)]
pub(super) struct DetailGeometry {
    pub max_scroll: usize,
    pub page: usize,
}

fn pill(severity: Severity) -> Span<'static> {
    let (fg, bg) = match severity {
        Severity::Urgent => (Color::White, Color::Red),
        Severity::Blocking => (Color::Black, Color::Indexed(208)),
        Severity::Soon => (Color::Black, Color::Cyan),
        Severity::Whenever => (Color::White, Color::Indexed(240)),
    };
    Span::styled(
        format!(" {} ", severity.label().to_uppercase()),
        Style::default().fg(fg).bg(bg).add_modifier(Modifier::BOLD),
    )
}

fn truncate(text: &str, width: usize) -> String {
    let mut out = String::new();
    let mut used = 0;
    for c in text.chars() {
        let w = text::char_width(c);
        if used + w > width {
            if width > 0 {
                while used + 1 > width {
                    let Some(last) = out.pop() else { break };
                    used -= text::char_width(last);
                }
                out.push('…');
            }
            return out;
        }
        out.push(c);
        used += w;
    }
    out
}

impl InboxView {
    fn reload(&mut self, state_root: &Path) {
        let keep = self.selected_item().map(|item| item.id.clone());
        self.items = inbox::list_all(state_root);
        self.rows = inbox::rows(&self.items, &self.filter);
        self.selected = keep
            .and_then(|id| {
                self.rows
                    .iter()
                    .position(|row| matches!(row, Row::Item(i) if self.items[*i].id == id))
            })
            .unwrap_or_else(|| self.first_item_row());
        self.loaded = Instant::now();
    }

    #[cfg(test)]
    pub(super) fn selected_title(&self) -> Option<&str> {
        self.selected_item().map(|item| item.title.as_str())
    }

    fn first_item_row(&self) -> usize {
        self.rows
            .iter()
            .position(|row| matches!(row, Row::Item(_)))
            .unwrap_or(0)
    }

    fn selected_item(&self) -> Option<&Item> {
        match self.rows.get(self.selected) {
            Some(Row::Item(i)) => self.items.get(*i),
            _ => None,
        }
    }

    fn refilter(&mut self) {
        let keep = self.selected_item().map(|item| item.id.clone());
        self.rows = inbox::rows(&self.items, &self.filter);
        self.selected = keep
            .and_then(|id| {
                self.rows
                    .iter()
                    .position(|row| matches!(row, Row::Item(i) if self.items[*i].id == id))
            })
            .unwrap_or_else(|| self.first_item_row());
        self.offset = 0;
    }

    fn step(&mut self, forward: bool) {
        let mut at = self.selected;
        loop {
            at = if forward {
                if at + 1 >= self.rows.len() {
                    return;
                }
                at + 1
            } else {
                if at == 0 {
                    return;
                }
                at - 1
            };
            if matches!(self.rows[at], Row::Item(_)) {
                self.selected = at;
                return;
            }
        }
    }

    fn open_count(&self) -> usize {
        self.items
            .iter()
            .filter(|item| item.status == Status::Open)
            .count()
    }
}

/// Opens the inbox on the list. Returns false when there is nothing in the store to show.
pub(super) fn open(app: &mut App) -> bool {
    let mut view = InboxView {
        items: Vec::new(),
        filter: Filter::default(),
        rows: Vec::new(),
        selected: 0,
        offset: 0,
        searching: false,
        detail: None,
        loaded: Instant::now(),
    };
    view.reload(&app.state_root);
    if view.open_count() == 0 {
        return false;
    }
    app.inbox_view = Some(view);
    app.footer_left = LIST_FOOTER.into();
    true
}

pub(super) fn close(app: &mut App) {
    if app.inbox_view.take().is_some() {
        app.raster.close();
    }
}

/// Keeps the list current while it is open and starts the decode for the open item's image.
pub(super) fn sync(app: &mut App) {
    let root = app.state_root.clone();
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    if view.loaded.elapsed() >= RELOAD {
        view.reload(&root);
    }
    let wanted = view.detail.as_ref().and_then(|detail| {
        let paths: Vec<&PathBuf> = detail
            .bodies
            .iter()
            .filter_map(|body| match body {
                Body::Image(path) => Some(path),
                _ => None,
            })
            .collect();
        paths
            .get(detail.image)
            .map(|path| (*path).clone())
            .filter(|path| detail.started.as_ref() != Some(path))
    });
    if let Some(path) = wanted {
        if let Some(detail) = view.detail.as_mut() {
            detail.started = Some(path.clone());
        }
        app.start_raster_in_pane(path);
    }
}

fn open_item(app: &mut App) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let Some(item) = view.selected_item().cloned() else {
        return;
    };
    let bodies = item
        .previews
        .iter()
        .map(
            |preview| match (preview.kind, &preview.text, &preview.path) {
                (PreviewKind::Image, _, Some(path)) => Body::Image(path.clone()),
                (_, Some(text), _) => Body::Text(text.clone()),
                (_, None, Some(path)) => match inbox::read_text_file(path) {
                    Ok(text) => Body::Text(text),
                    Err(error) => Body::Failed(error),
                },
                _ => Body::Failed("this preview has nothing to show".into()),
            },
        )
        .collect();
    view.detail = Some(Detail {
        id: item.id,
        scroll: 0,
        image: 0,
        started: None,
        bodies,
    });
    app.footer_left = ITEM_FOOTER.into();
    sync(app);
}

fn back_to_list(app: &mut App) {
    if let Some(view) = app.inbox_view.as_mut() {
        view.detail = None;
    }
    app.raster.close();
    app.footer_left = LIST_FOOTER.into();
}

fn cycle_kind(view: &mut InboxView) {
    let next = match view.filter.kind {
        None => inbox::ALL_KINDS.first().copied(),
        Some(kind) => {
            let at = inbox::ALL_KINDS
                .iter()
                .position(|k| *k == kind)
                .unwrap_or(0);
            inbox::ALL_KINDS.get(at + 1).copied()
        }
    };
    view.filter.kind = next;
    view.refilter();
}

fn cycle_project(view: &mut InboxView) {
    let names = inbox::projects(&view.items);
    view.filter.project = match &view.filter.project {
        None => names.first().cloned(),
        Some(current) => names
            .iter()
            .position(|name| name == current)
            .and_then(|at| names.get(at + 1))
            .cloned(),
    };
    view.refilter();
}

pub(super) fn key(app: &mut App, hits: &Hits, key: KeyEvent) {
    let in_detail = app
        .inbox_view
        .as_ref()
        .is_some_and(|view| view.detail.is_some());
    if in_detail {
        detail_key(app, hits, key);
        return;
    }
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    if view.searching {
        match key.code {
            KeyCode::Esc | KeyCode::Enter => view.searching = false,
            KeyCode::Backspace => {
                view.filter.query.pop();
                view.refilter();
            }
            KeyCode::Char(c) if !key.modifiers.contains(KeyModifiers::CONTROL) => {
                view.filter.query.push(c);
                view.refilter();
            }
            _ => {}
        }
        return;
    }
    match key.code {
        KeyCode::Esc => close(app),
        KeyCode::Up => view.step(false),
        KeyCode::Down => view.step(true),
        KeyCode::PageUp => (0..8).for_each(|_| view.step(false)),
        KeyCode::PageDown => (0..8).for_each(|_| view.step(true)),
        KeyCode::Home => view.selected = view.first_item_row(),
        KeyCode::End => {
            let last = view.rows.len().saturating_sub(1);
            view.selected = last;
            if !matches!(view.rows.get(last), Some(Row::Item(_))) {
                view.step(false);
            }
        }
        KeyCode::Enter => open_item(app),
        KeyCode::Char('f') => cycle_kind(view),
        KeyCode::Char('p') => cycle_project(view),
        KeyCode::Char('c') => {
            view.filter.closed = !view.filter.closed;
            view.refilter();
        }
        KeyCode::Char('/') => view.searching = true,
        _ => {}
    }
}

fn detail_key(app: &mut App, hits: &Hits, key: KeyEvent) {
    let geometry = hits.inbox_detail;
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let Some(detail) = view.detail.as_mut() else {
        return;
    };
    let page = geometry.page.max(1);
    match key.code {
        KeyCode::Esc => back_to_list(app),
        KeyCode::Up => detail.scroll = detail.scroll.saturating_sub(1),
        KeyCode::Down => detail.scroll = (detail.scroll + 1).min(geometry.max_scroll),
        KeyCode::PageUp => detail.scroll = detail.scroll.saturating_sub(page),
        KeyCode::PageDown => detail.scroll = (detail.scroll + page).min(geometry.max_scroll),
        KeyCode::Home => detail.scroll = 0,
        KeyCode::End => detail.scroll = geometry.max_scroll,
        KeyCode::Char(']') | KeyCode::Char('[') => {
            let count = detail
                .bodies
                .iter()
                .filter(|body| matches!(body, Body::Image(_)))
                .count();
            if count > 1 {
                detail.image = if key.code == KeyCode::Char(']') {
                    (detail.image + 1) % count
                } else {
                    (detail.image + count - 1) % count
                };
            }
        }
        KeyCode::Char('o') => open_first_link(app),
        KeyCode::Char('d') => dismiss(app),
        _ => {}
    }
    sync(app);
}

fn open_first_link(app: &mut App) {
    let target = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.selected_item())
        .and_then(|item| item.links.first())
        .map(|link| link.target.clone());
    match target {
        Some(target) => app.open_host_target(target, "link"),
        None => app.flash("This item has no link."),
    }
}

fn dismiss(app: &mut App) {
    let Some(id) = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .map(|detail| detail.id.clone())
    else {
        return;
    };
    match inbox::dismiss(&app.state_root, &id) {
        Ok(_) => {
            let root = app.state_root.clone();
            if let Some(view) = app.inbox_view.as_mut() {
                view.reload(&root);
            }
            back_to_list(app);
            app.flash("Item dismissed.");
        }
        Err(error) => app.flash(format!("Not dismissed: {error}")),
    }
}

pub(super) fn mouse(app: &mut App, hits: &Hits, event: MouseEvent) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    match event.kind {
        MouseEventKind::ScrollUp | MouseEventKind::ScrollDown => {
            let up = event.kind == MouseEventKind::ScrollUp;
            if let Some(detail) = view.detail.as_mut() {
                detail.scroll = if up {
                    detail.scroll.saturating_sub(3)
                } else {
                    (detail.scroll + 3).min(hits.inbox_detail.max_scroll)
                };
            } else {
                view.step(!up);
            }
        }
        MouseEventKind::Down(MouseButton::Left) if view.detail.is_none() => {
            let at = Position::new(event.column, event.row);
            if let Some(&(_, position)) = hits
                .inbox_row_areas
                .iter()
                .find(|(area, _)| area.contains(at))
            {
                if view.selected == position {
                    open_item(app);
                } else {
                    view.selected = position;
                }
            }
        }
        _ => {}
    }
}

fn wrap_plain(text: &str, width: usize, style: Style, indent: usize) -> Vec<Line<'static>> {
    let mut out = Vec::new();
    let inner = width.saturating_sub(indent).max(1);
    for raw in text.lines() {
        let chars: Vec<char> = raw.chars().collect();
        for (start, end) in text::wrap_ranges(&chars, inner) {
            let piece: String = chars[start..end].iter().collect();
            out.push(Line::from(Span::styled(
                format!("{}{}", " ".repeat(indent), piece.trim_end()),
                style,
            )));
        }
    }
    out
}

fn markdown_lines(text: &str, width: usize) -> Vec<Line<'static>> {
    let (lines, _) = markdown::render_width_state(text, width);
    let mut out = Vec::new();
    for line in lines {
        let chars: Vec<char> = line.text.chars().collect();
        let first = width.saturating_sub(line.indent).max(1);
        let rest = width.saturating_sub(line.indent + line.hang).max(1);
        for (n, (start, end)) in text::wrap_ranges_hang(&chars, first, rest)
            .into_iter()
            .enumerate()
        {
            let pad = if n == 0 {
                line.indent
            } else {
                line.indent + line.hang
            };
            let mut spans = vec![Span::raw(" ".repeat(pad))];
            for at in start..end {
                let mut style = line.base;
                for (from, to, run) in &line.runs {
                    if (*from..*to).contains(&at) {
                        style = style.patch(*run);
                    }
                }
                let c = chars[at].to_string();
                match spans.last_mut() {
                    Some(last) if last.style == style && at > start => {
                        last.content.to_mut().push_str(&c);
                    }
                    _ => spans.push(Span::styled(c, style)),
                }
            }
            out.push(Line::from(spans));
        }
    }
    out
}

fn diff_lines(text: &str, width: usize) -> Vec<Line<'static>> {
    let mut out = Vec::new();
    for raw in text.lines() {
        let style = if raw.starts_with("+++") || raw.starts_with("---") || raw.starts_with("diff ")
        {
            Style::default().add_modifier(Modifier::BOLD)
        } else if raw.starts_with("@@") {
            Style::default().fg(Color::Cyan)
        } else if raw.starts_with('+') {
            Style::default().fg(Color::Green).bg(ADDED_BG)
        } else if raw.starts_with('-') {
            Style::default().fg(Color::Red).bg(REMOVED_BG)
        } else {
            Style::default()
        };
        out.extend(wrap_plain(raw, width, style, 0));
    }
    out
}

struct Column {
    lines: Vec<Line<'static>>,
    /// First line and height of the painted image slot, when there is one.
    image_slot: Option<(usize, usize)>,
}

fn rule(label: &str, width: usize) -> Line<'static> {
    let head = format!("── {label} ");
    let fill = width.saturating_sub(head.chars().count());
    Line::from(Span::styled(
        format!("{head}{}", "─".repeat(fill)),
        Style::default().fg(theme::muted()),
    ))
}

fn column(item: &Item, detail: &Detail, width: usize, now: u64) -> Column {
    let muted = Style::default().fg(theme::muted());
    let mut lines: Vec<Line<'static>> = Vec::new();
    let status = match item.status {
        Status::Open => String::new(),
        other => format!(" · {}", format!("{other:?}").to_lowercase()),
    };
    lines.push(Line::from(vec![
        pill(item.severity),
        Span::styled(
            format!(
                "  {} · {} · {} ago{status}",
                item.kind.label(),
                item.project,
                inbox::age_label(item.created, now)
            ),
            muted,
        ),
    ]));
    lines.extend(wrap_plain(
        &item.title,
        width,
        Style::default().add_modifier(Modifier::BOLD),
        0,
    ));
    lines.push(Line::default());
    if !item.body.trim().is_empty() {
        lines.extend(markdown_lines(&item.body, width));
        lines.push(Line::default());
    }
    let mut image_slot = None;
    let mut image_number = 0;
    let image_total = detail
        .bodies
        .iter()
        .filter(|body| matches!(body, Body::Image(_)))
        .count();
    for (preview, body) in item.previews.iter().zip(&detail.bodies) {
        let name = if preview.label.is_empty() {
            format!("{:?}", preview.kind).to_lowercase()
        } else {
            preview.label.clone()
        };
        match body {
            Body::Image(path) => {
                let active = image_number == detail.image;
                let position = if image_total > 1 {
                    format!(" ({} of {image_total})", image_number + 1)
                } else {
                    String::new()
                };
                lines.push(rule(&format!("{name}{position}"), width));
                if active {
                    image_slot = Some((lines.len(), IMAGE_ROWS));
                    lines.extend((0..IMAGE_ROWS).map(|_| Line::default()));
                } else {
                    lines.push(Line::from(Span::styled(
                        format!(
                            "  {} · press ] to show",
                            path.display().to_string().trim_start_matches(r"\\?\")
                        ),
                        muted,
                    )));
                }
                image_number += 1;
            }
            Body::Failed(error) => {
                lines.push(rule(&name, width));
                lines.extend(wrap_plain(error, width, Style::default().fg(Color::Red), 2));
            }
            Body::Text(text) => {
                lines.push(rule(&name, width));
                lines.extend(match preview.kind {
                    PreviewKind::Markdown => markdown_lines(text, width),
                    PreviewKind::Diff => diff_lines(text, width),
                    _ => wrap_plain(text, width, Style::default(), 0),
                });
            }
        }
        lines.push(Line::default());
    }
    if !item.links.is_empty() {
        lines.push(rule("links", width));
        for link in &item.links {
            lines.extend(wrap_plain(
                &format!("{} → {}", link.label, link.target),
                width,
                Style::default().fg(Color::Cyan),
                2,
            ));
        }
        lines.push(Line::default());
    }
    if !item.options.is_empty() {
        lines.push(rule("options", width));
        for (n, option) in item.options.iter().enumerate() {
            let tag = if option.recommended {
                "  (recommended)"
            } else {
                ""
            };
            lines.push(Line::from(vec![
                Span::styled(
                    format!("  {}  ", n + 1),
                    Style::default().add_modifier(Modifier::BOLD),
                ),
                Span::raw(format!("{}{tag}", option.label)),
            ]));
        }
        lines.push(Line::default());
    }
    if let Some(answer) = &item.answer {
        lines.push(rule("answer", width));
        if let Some(n) = answer.option {
            let label = item.options.get(n - 1).map_or("", |o| o.label.as_str());
            lines.push(Line::from(format!("  Option {n}: {label}")));
        }
        lines.extend(wrap_plain(&answer.text, width, Style::default(), 2));
    }
    Column { lines, image_slot }
}

pub(super) fn draw(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    hits.inbox_row_areas.clear();
    hits.inbox_detail = DetailGeometry::default();
    let Some(view) = app.inbox_view.as_ref() else {
        return;
    };
    let muted = Style::default().fg(theme::muted());
    let mut title = format!(" Inbox · {} open", view.open_count());
    if let Some(kind) = view.filter.kind {
        title.push_str(&format!(" · {}", kind.label()));
    }
    if let Some(project) = &view.filter.project {
        title.push_str(&format!(" · {project}"));
    }
    if view.filter.closed {
        title.push_str(" · with closed");
    }
    if view.searching || !view.filter.query.is_empty() {
        title.push_str(&format!(" · /{}", view.filter.query));
    }
    title.push(' ');
    let block = Block::default()
        .title(title)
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
    if inner.width < 12 || inner.height < 3 {
        return;
    }
    if let Some(detail) = &view.detail {
        draw_detail(f, inner, app, view, detail, hits);
    } else {
        draw_list(f, inner, view, hits);
    }
}

fn draw_list(f: &mut Frame, inner: Rect, view: &InboxView, hits: &mut Hits) {
    let muted = Style::default().fg(theme::muted());
    if view.rows.is_empty() {
        f.render_widget(
            Paragraph::new(
                "Nothing matches. Agents add items here with the inbox tool; c shows closed ones, f and p clear their filters by cycling.",
            )
            .style(muted)
            .wrap(ratatui::widgets::Wrap { trim: true }),
            inner,
        );
        return;
    }
    let height = inner.height as usize;
    let mut offset = view.offset.min(view.rows.len().saturating_sub(1));
    if view.selected < offset {
        offset = view.selected;
    } else if view.selected >= offset + height {
        offset = view.selected + 1 - height;
    }
    // Keep the project header of the selected row visible when it fits.
    if offset > 0 && offset == view.selected && matches!(view.rows[offset - 1], Row::Header(_)) {
        offset -= 1;
    }
    let now = inbox::unix_now();
    for (n, (position, row)) in view
        .rows
        .iter()
        .enumerate()
        .skip(offset)
        .take(height)
        .enumerate()
    {
        let rect = Rect::new(inner.x, inner.y + n as u16, inner.width, 1);
        match row {
            Row::Header(project) => {
                let count = view
                    .rows
                    .iter()
                    .skip(position + 1)
                    .take_while(|r| matches!(r, Row::Item(_)))
                    .count();
                f.render_widget(
                    Paragraph::new(Line::from(Span::styled(
                        format!("▾ {project} ({count})"),
                        muted.add_modifier(Modifier::BOLD),
                    ))),
                    rect,
                );
            }
            Row::Item(index) => {
                let item = &view.items[*index];
                let age = inbox::age_label(item.created, now);
                let pill = pill(item.severity);
                let kind = format!(" {:<9}", item.kind.label());
                let used = pill.width() + kind.chars().count() + age.chars().count() + 3;
                let title = truncate(&item.title, (rect.width as usize).saturating_sub(used + 2));
                let pad = (rect.width as usize)
                    .saturating_sub(used + title.chars().count() + 2)
                    .max(1);
                let selected = position == view.selected;
                let base = if selected {
                    Style::default().add_modifier(Modifier::REVERSED)
                } else {
                    Style::default()
                };
                let dim = if item.status == Status::Open {
                    base
                } else {
                    base.fg(theme::muted())
                };
                f.render_widget(
                    Paragraph::new(Line::from(vec![
                        Span::styled("  ", base),
                        pill,
                        Span::styled(kind, base.fg(theme::muted())),
                        Span::styled(format!(" {title}"), dim),
                        Span::styled(" ".repeat(pad), base),
                        Span::styled(format!("{age} "), base.fg(theme::muted())),
                    ])),
                    rect,
                );
                hits.inbox_row_areas.push((rect, position));
            }
        }
    }
}

fn draw_detail(
    f: &mut Frame,
    inner: Rect,
    app: &App,
    view: &InboxView,
    detail: &Detail,
    hits: &mut Hits,
) {
    let Some(item) = view.items.iter().find(|item| item.id == detail.id) else {
        f.render_widget(
            Paragraph::new("This item is gone. Esc returns to the list."),
            inner,
        );
        return;
    };
    let width = inner.width as usize;
    let column = column(item, detail, width, inbox::unix_now());
    let height = inner.height as usize;
    let max_scroll = column.lines.len().saturating_sub(height);
    let scroll = detail.scroll.min(max_scroll);
    hits.inbox_detail = DetailGeometry {
        max_scroll,
        page: height.saturating_sub(1),
    };
    let visible: Vec<Line<'static>> = column
        .lines
        .iter()
        .skip(scroll)
        .take(height)
        .cloned()
        .collect();
    f.render_widget(Paragraph::new(visible), inner);
    if let (Some((first, rows)), Some(path)) = (column.image_slot, detail.started.as_ref()) {
        if first >= scroll && first + rows <= scroll + height {
            let slot = Rect::new(
                inner.x,
                inner.y + (first - scroll) as u16,
                inner.width,
                rows as u16,
            );
            // `draw_file_pane` insets its content by one column and two rows on top and bottom.
            let pane = Rect::new(
                slot.x.saturating_sub(1),
                slot.y.saturating_sub(2),
                slot.width + 2,
                slot.height + 4,
            );
            raster::draw_file_pane(f, pane, app, path);
        }
    }
}
