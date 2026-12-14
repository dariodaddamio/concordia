//! The review inbox on the character-grid renderer. All item logic lives in `concordia_core::inbox`;
//! this file only turns it into rows and lines and maps keys and the mouse to core calls.
use super::*;
use crate::inbox::{self, Filter, Item, PreviewKind, Row, Severity, Status};
use std::path::PathBuf;

pub(super) const LIST_FOOTER: &str =
    "↑↓ move · Enter open · f kind · p project · / search · c closed · Esc close";
pub(super) const ITEM_FOOTER: &str =
    "1-9 answer · r reply · drag, then q quotes · [ ] image · space play · v video · Esc back";
const LIVE_FOOTER: &str = "Enter go to the chat that is waiting · Esc back to list";
const TYPING_FOOTER: &str = "Ctrl+Enter or Ctrl+S send · Enter new line · Esc stop typing";

/// Image rows reserved in the item column for the painted preview.
const IMAGE_ROWS: usize = 12;
const RELOAD: Duration = Duration::from_secs(2);
const FRAME_EVERY: Duration = Duration::from_millis(200);
const ADDED_BG: Color = Color::Rgb(25, 48, 38);
const REMOVED_BG: Color = Color::Rgb(54, 31, 36);

enum Body {
    Text(String),
    Image(PathBuf),
    Video(PathBuf),
    Failed(String),
}

struct Detail {
    id: String,
    scroll: usize,
    /// Which image preview is painted; the others are listed and reachable with `[` and `]`.
    image: usize,
    started: Option<PathBuf>,
    bodies: Vec<Body>,
    reply: String,
    /// Typing goes to the reply box; otherwise letters are commands.
    typing: bool,
    chosen: Option<usize>,
    quotes: Vec<inbox::Quote>,
    selection: Option<(Cell, Cell)>,
    dragging: bool,
    /// A GIF plays on its own until paused with space or stepped by hand.
    playing: bool,
    stepped: Instant,
}

/// A position in the item column: line index and display column.
type Cell = (usize, usize);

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
#[derive(Default, Clone)]
pub(super) struct DetailGeometry {
    pub max_scroll: usize,
    pub page: usize,
    pub area: Rect,
    pub scroll: usize,
    /// Where the image is painted on screen, with its pixel size, when one is visible.
    pub image: Option<(Rect, u32, u32)>,
    pub options: Vec<(Rect, usize)>,
    pub lines: Vec<String>,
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
    fn reload(&mut self, state_root: &Path, waiting: &crate::needs_you::Queue) {
        let keep = self.selected_item().map(|item| item.id.clone());
        let at = inbox::unix_now();
        self.items = inbox::with_live(
            inbox::list_all(state_root),
            waiting
                .items()
                .filter(|item| item.is_actionable())
                .map(|item| inbox::live_item(item, at)),
        );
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
    pub(super) fn is_listing(&self) -> bool {
        self.detail.is_none()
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

/// Opens the inbox on the list: stored items plus what chats are waiting on.
pub(super) fn open(app: &mut App) {
    app.sync_needs_you();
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
    view.reload(&app.state_root, &app.needs_you);
    app.inbox_view = Some(view);
    app.footer_left = LIST_FOOTER.into();
}

pub(super) fn close(app: &mut App) {
    if app.inbox_view.take().is_some() {
        app.raster.close();
    }
}

/// Keeps the list current while it is open and starts the decode for the open item's image.
pub(super) fn sync(app: &mut App) -> bool {
    let root = app.state_root.clone();
    let Some(view) = app.inbox_view.as_mut() else {
        return false;
    };
    if view.loaded.elapsed() >= RELOAD {
        view.reload(&root, &app.needs_you);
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
            detail.stepped = Instant::now();
        }
        app.start_raster_in_pane(path);
        return true;
    }
    let due = view
        .detail
        .as_ref()
        .is_some_and(|d| d.playing && d.started.is_some() && d.stepped.elapsed() >= FRAME_EVERY);
    if due && app.step_inline_page(1) {
        if let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) {
            detail.stepped = Instant::now();
        }
        return true;
    }
    false
}

/// Hands answers the owner gave in the inbox to the chat that asked: each one becomes a queued
/// message, so an idle chat starts a turn with it and a busy chat sends it when its turn ends.
/// The item is marked delivered only after the message is in the persisted queue.
pub(super) fn deliver(app: &mut App) {
    if app
        .inbox_polled
        .is_some_and(|at| at.elapsed() < Duration::from_secs(1))
    {
        return;
    }
    app.inbox_polled = Some(Instant::now());
    let root = app.state_root.clone();
    app.inbox_badge = inbox::badge_count(&inbox::list_all(&root));
    let conversation = app.deleg.d.conversation_id().to_owned();
    if conversation.is_empty() {
        return;
    }
    for item in inbox::answered_for(&root, &conversation) {
        let Some(text) = inbox::delivery_text(&item) else {
            continue;
        };
        app.queue.items.push(
            crate::attachments::Message {
                text,
                attachments: Vec::new(),
                invalid: None,
            }
            .encode(),
        );
        app.queue.dispatch.set_automatic();
        app.queue_changed();
        match inbox::mark_delivered(&root, &item.id) {
            Ok(()) => app.push_system(format!("Inbox answer queued: {}", item.title)),
            Err(error) => app.flash(format!("Inbox answer queued but not marked: {error}")),
        }
    }
}

fn open_item(app: &mut App) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let Some(item) = view.selected_item().cloned() else {
        return;
    };
    let live = inbox::is_live(&item);
    let bodies = item
        .previews
        .iter()
        .map(
            |preview| match (preview.kind, &preview.text, &preview.path) {
                (PreviewKind::Image, _, Some(path)) => Body::Image(path.clone()),
                (PreviewKind::Video, _, Some(path)) => Body::Video(path.clone()),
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
        reply: String::new(),
        typing: false,
        chosen: None,
        quotes: Vec::new(),
        selection: None,
        dragging: false,
        playing: true,
        stepped: Instant::now(),
    });
    app.footer_left = if live {
        LIVE_FOOTER.into()
    } else {
        ITEM_FOOTER.into()
    };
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
    let geometry = hits.inbox_detail.clone();
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let open = view
        .detail
        .as_ref()
        .and_then(|d| view.items.iter().find(|i| i.id == d.id))
        .is_some_and(|item| item.status == Status::Open && !inbox::is_live(item));
    let live_id = view
        .detail
        .as_ref()
        .filter(|d| d.id.starts_with("live:"))
        .map(|d| d.id.clone());
    if let (Some(id), KeyCode::Enter) = (live_id, key.code) {
        go_to_chat(app, &id);
        return;
    }
    let Some(detail) = view.detail.as_mut() else {
        return;
    };
    let page = geometry.page.max(1);
    detail.scroll = detail.scroll.min(geometry.max_scroll);
    if detail.typing {
        let ctrl = key.modifiers.contains(KeyModifiers::CONTROL);
        match key.code {
            KeyCode::Esc => {
                detail.typing = false;
                app.footer_left = ITEM_FOOTER.into();
            }
            KeyCode::Enter if ctrl => send_reply(app),
            KeyCode::Char('s') if ctrl => send_reply(app),
            KeyCode::Enter => detail.reply.push('\n'),
            KeyCode::Backspace => {
                detail.reply.pop();
            }
            KeyCode::Char(c) if !ctrl => detail.reply.push(c),
            _ => {}
        }
        if let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) {
            detail.scroll = usize::MAX;
        }
        return;
    }
    match key.code {
        KeyCode::Char(c @ '1'..='9') if open => choose_option(app, (c as u8 - b'0') as usize),
        KeyCode::Char('r') if open => {
            detail.typing = true;
            detail.scroll = usize::MAX;
            app.footer_left = TYPING_FOOTER.into();
        }
        KeyCode::Char('q') => quote_selection(app, hits),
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
        KeyCode::Char(' ') => detail.playing = !detail.playing,
        KeyCode::Char(',') | KeyCode::Char('.') => {
            detail.playing = false;
            let delta = if key.code == KeyCode::Char('.') {
                1
            } else {
                -1
            };
            app.step_inline_page(delta);
        }
        KeyCode::Char('v') => open_video(app),
        KeyCode::Char('o') => open_first_link(app),
        KeyCode::Char('d') => dismiss(app),
        _ => {}
    }
    sync(app);
}

/// A live entry answers in the chat that holds it: close the inbox and focus its panel.
fn go_to_chat(app: &mut App, id: &str) {
    let live = id.strip_prefix("live:").unwrap_or(id).to_owned();
    if app.needs_you.items().any(|item| item.id == live) {
        close(app);
        app.focus_needs_you_item(&live);
    } else {
        app.flash("That chat is in another tab; switch to it to answer.");
    }
}

fn choose_option(app: &mut App, number: usize) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let count = view
        .detail
        .as_ref()
        .and_then(|d| view.items.iter().find(|i| i.id == d.id))
        .map_or(0, |item| item.options.len());
    let Some(detail) = view.detail.as_mut() else {
        return;
    };
    if number > count {
        app.flash(format!("This item has {count} options."));
        return;
    }
    detail.chosen = Some(number);
    if detail.reply.trim().is_empty() && detail.quotes.is_empty() {
        send_reply(app);
    }
}

/// Stores the answer; the chat that asked takes it from the store (see `deliver`).
fn send_reply(app: &mut App) {
    let root = app.state_root.clone();
    let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) else {
        return;
    };
    let result = inbox::answer(
        &root,
        &detail.id,
        detail.reply.trim_end(),
        detail.chosen,
        std::mem::take(&mut detail.quotes),
    );
    match result {
        Ok(item) => {
            if let Some(view) = app.inbox_view.as_mut() {
                view.reload(&root, &app.needs_you);
            }
            back_to_list(app);
            app.flash(format!(
                "Answer sent to the agent that asked: {}",
                item.title
            ));
        }
        Err(error) => app.flash(format!("Not sent: {error}")),
    }
}

/// Plain text of `from..to` display columns of one column line.
fn slice_cells(line: &str, from: usize, to: usize) -> String {
    let mut out = String::new();
    let mut at = 0;
    for c in line.chars() {
        let w = text::char_width(c);
        if at >= from && at < to {
            out.push(c);
        }
        at += w;
    }
    out
}

fn ordered(selection: (Cell, Cell)) -> (Cell, Cell) {
    let (a, b) = selection;
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

fn selected_text(lines: &[String], selection: (Cell, Cell)) -> String {
    let ((first, from), (last, to)) = ordered(selection);
    let mut out = Vec::new();
    for line in first..=last.min(lines.len().saturating_sub(1)) {
        let text = lines.get(line).map_or("", String::as_str);
        let start = if line == first { from } else { 0 };
        let end = if line == last { to + 1 } else { usize::MAX };
        out.push(slice_cells(text, start, end).trim_end().to_owned());
    }
    out.join("\n").trim().to_owned()
}

fn quote_selection(app: &mut App, hits: &Hits) {
    let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) else {
        return;
    };
    let Some(selection) = detail.selection else {
        app.flash("Drag over text or the image first, then press q.");
        return;
    };
    let ((first, _), (last, _)) = ordered(selection);
    let quote = match (&hits.inbox_detail.image, &detail.started) {
        (Some((area, width, height)), Some(path)) if image_selection(selection, hits) => {
            let (x0, y0, x1, y1) = image_box(selection, hits, *area, *width, *height);
            inbox::Quote {
                source: format!(
                    "image {}",
                    path.display().to_string().trim_start_matches(r"\\?\")
                ),
                text: format!("pixel box x {x0}-{x1}, y {y0}-{y1} of {width}x{height}"),
            }
        }
        _ => inbox::Quote {
            source: if first == last {
                format!("line {}", first + 1)
            } else {
                format!("lines {}-{}", first + 1, last + 1)
            },
            text: selected_text(&hits.inbox_detail.lines, selection),
        },
    };
    if quote.text.is_empty() {
        app.flash("Nothing selected.");
        return;
    }
    detail.quotes.push(quote);
    detail.selection = None;
    detail.typing = true;
    detail.scroll = usize::MAX;
    app.footer_left = TYPING_FOOTER.into();
}

fn on_screen(cell: Cell, hits: &Hits, area: Rect) -> Position {
    Position::new(
        area.x + cell.1 as u16,
        area.y + cell.0.saturating_sub(hits.inbox_detail.scroll) as u16,
    )
}

fn image_selection(selection: (Cell, Cell), hits: &Hits) -> bool {
    let Some((area, _, _)) = &hits.inbox_detail.image else {
        return false;
    };
    let (a, _) = ordered(selection);
    area.contains(on_screen(a, hits, hits.inbox_detail.area))
}

/// Pixel box of the selected cells inside the painted image, clamped to the picture.
fn image_box(
    selection: (Cell, Cell),
    hits: &Hits,
    painted: Rect,
    width: u32,
    height: u32,
) -> (u32, u32, u32, u32) {
    let (a, b) = ordered(selection);
    let area = hits.inbox_detail.area;
    let p = on_screen(a, hits, area);
    let q = on_screen(b, hits, area);
    let (left, right) = (p.x.min(q.x), p.x.max(q.x));
    let (top, bottom) = (p.y.min(q.y), p.y.max(q.y));
    let scale_x = |x: u16| {
        let rel = x.saturating_sub(painted.x).min(painted.width) as u32;
        rel * width / u32::from(painted.width.max(1))
    };
    let scale_y = |y: u16| {
        let rel = y.saturating_sub(painted.y).min(painted.height) as u32;
        rel * height / u32::from(painted.height.max(1))
    };
    let x1 = scale_x(right + 1).min(width);
    let y1 = scale_y(bottom + 1).min(height);
    (scale_x(left), scale_y(top), x1, y1)
}

fn open_video(app: &mut App) {
    let path = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .and_then(|detail| {
            detail.bodies.iter().find_map(|body| match body {
                Body::Video(path) => Some(path.clone()),
                _ => None,
            })
        });
    match path {
        Some(path) => {
            let text = path.to_string_lossy();
            app.open_host_target(text.trim_start_matches(r"\\?\").into(), "video");
        }
        None => app.flash("This item has no video."),
    }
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
    if app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .is_some_and(|detail| detail.id.starts_with("live:"))
    {
        app.flash("This entry closes when its chat is answered.");
        return;
    }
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
                view.reload(&root, &app.needs_you);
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
        MouseEventKind::Down(MouseButton::Left) if view.detail.is_some() => {
            let at = Position::new(event.column, event.row);
            if let Some(&(_, number)) = hits
                .inbox_detail
                .options
                .iter()
                .find(|(area, _)| area.contains(at))
            {
                choose_option(app, number);
                return;
            }
            if hits.inbox_detail.area.contains(at) {
                if let Some(detail) = view.detail.as_mut() {
                    let cell = (
                        hits.inbox_detail.scroll + (at.y - hits.inbox_detail.area.y) as usize,
                        (at.x - hits.inbox_detail.area.x) as usize,
                    );
                    detail.selection = Some((cell, cell));
                    detail.dragging = true;
                }
            }
        }
        MouseEventKind::Drag(MouseButton::Left) => {
            if let Some(detail) = view.detail.as_mut().filter(|d| d.dragging) {
                let area = hits.inbox_detail.area;
                let x = event.column.clamp(area.x, area.right().saturating_sub(1));
                let y = event.row.clamp(area.y, area.bottom().saturating_sub(1));
                let cell = (
                    hits.inbox_detail.scroll + (y - area.y) as usize,
                    (x - area.x) as usize,
                );
                if let Some((start, _)) = detail.selection {
                    detail.selection = Some((start, cell));
                }
            }
        }
        MouseEventKind::Up(MouseButton::Left) => {
            if let Some(detail) = view.detail.as_mut() {
                detail.dragging = false;
                if detail.selection.is_some_and(|(a, b)| a == b) {
                    detail.selection = None;
                }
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
    /// Column line of each option, for clicks.
    option_lines: Vec<(usize, usize)>,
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
            Body::Video(path) => {
                lines.push(rule(&name, width));
                let size = std::fs::metadata(path)
                    .map(|m| format!("{:.1} MB", m.len() as f64 / 1_048_576.0))
                    .unwrap_or_else(|_| "file missing".into());
                let file = path
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                lines.push(Line::from(vec![
                    Span::styled("  ▶ ", Style::default().fg(Color::Cyan)),
                    Span::styled(
                        format!("{file} · {size}"),
                        Style::default().add_modifier(Modifier::BOLD),
                    ),
                ]));
                lines.extend(wrap_plain(
                    "This window cannot play video. Press v to open it in your video player.",
                    width,
                    muted,
                    4,
                ));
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
    let mut option_lines = Vec::new();
    if !item.options.is_empty() {
        lines.push(rule("options", width));
        for (n, option) in item.options.iter().enumerate() {
            option_lines.push((lines.len(), n + 1));
            let picked = detail.chosen == Some(n + 1);
            let tag = if option.recommended {
                "  (recommended)"
            } else {
                ""
            };
            let style = if picked {
                Style::default().add_modifier(Modifier::BOLD | Modifier::REVERSED)
            } else {
                Style::default()
            };
            lines.push(Line::from(vec![
                Span::styled(
                    format!("{}{}  ", if picked { "▶ " } else { "  " }, n + 1),
                    Style::default().add_modifier(Modifier::BOLD),
                ),
                Span::styled(format!("{}{tag}", option.label), style),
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
        if item.status == Status::Answered {
            lines.push(Line::from(Span::styled(
                "  waiting for the chat that asked to take it",
                muted,
            )));
        }
    }
    if item.status == Status::Open && inbox::is_live(item) {
        lines.push(rule("answer", width));
        lines.push(Line::from(Span::styled(
            "  Answer this in its chat: press Enter to go there.",
            muted,
        )));
    } else if item.status == Status::Open {
        lines.push(rule("reply", width));
        for quote in &detail.quotes {
            lines.extend(wrap_plain(
                &format!("[{}] {}", quote.source, quote.text.replace('\n', " ")),
                width,
                Style::default().fg(Color::Cyan),
                2,
            ));
        }
        if detail.reply.is_empty() && !detail.typing {
            lines.push(Line::from(Span::styled(
                "  r writes a reply · 1-9 answers with an option · drag over text, then q quotes it",
                muted,
            )));
        } else {
            let cursor = if detail.typing { "▏" } else { "" };
            lines.extend(wrap_plain(
                &format!("{}{cursor}", detail.reply),
                width,
                Style::default(),
                2,
            ));
        }
    }
    Column {
        lines,
        option_lines,
        image_slot,
    }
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
                "Nothing needs you. Agents add items here with the inbox tool; c shows closed ones, f and p cycle the filters.",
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
        area: inner,
        scroll,
        image: None,
        options: column
            .option_lines
            .iter()
            .filter(|(line, _)| *line >= scroll && *line < scroll + height)
            .map(|&(line, number)| {
                (
                    Rect::new(inner.x, inner.y + (line - scroll) as u16, inner.width, 1),
                    number,
                )
            })
            .collect(),
        lines: column
            .lines
            .iter()
            .map(|line| line.spans.iter().map(|s| s.content.as_ref()).collect())
            .collect(),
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
            hits.inbox_detail.image = raster::painted_rect(app, path, slot);
            if let Some((page, pages)) = app.inline_page().filter(|(_, pages)| *pages > 1) {
                let state = if detail.playing { "playing" } else { "paused" };
                let hint = Rect::new(slot.x, slot.bottom(), slot.width, 1);
                f.render_widget(Clear, hint);
                f.render_widget(
                    Paragraph::new(format!(
                        "frame {} of {pages} · {state} · space pauses · , . step",
                        page + 1
                    ))
                    .style(Style::default().fg(theme::muted())),
                    hint,
                );
            }
        }
    }
    if let Some(((first, from), (last, to))) = detail.selection.map(ordered) {
        for line in first.max(scroll)..=last.min(scroll + height - 1) {
            let y = inner.y + (line - scroll) as u16;
            let start = if line == first { from } else { 0 };
            let end = if line == last { to } else { width - 1 };
            for x in start..=end.min(width - 1) {
                let cell = &mut f.buffer_mut()[(inner.x + x as u16, y)];
                cell.modifier.insert(Modifier::REVERSED);
            }
        }
    }
}
