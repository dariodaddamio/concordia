use super::*;
use crate::inbox::{self, Filter, Item, PreviewKind, Row, Severity, Status};
use std::path::PathBuf;

pub(super) const LIST_FOOTER: &str =
    "↑↓ move · Enter open · f kind · p project · / search · c closed · Esc close";
pub(super) const ITEM_FOOTER: &str =
    "r reply · Ctrl+Enter send · e evidence · 1-9 select · q quote · Esc back";
const LIVE_FOOTER: &str = "Enter open source · e evidence · Esc back";
const QUEUED_FOOTER: &str = "e evidence · Esc back";
const LIVE_REPLY_FOOTER: &str =
    "r reply · Ctrl+Enter send · e evidence · Enter open source · Esc back";
const TYPING_FOOTER: &str = "Ctrl+Enter or Ctrl+S send · Enter new line · Esc stop typing";

const IMAGE_ROWS: usize = 12;
const RELOAD: Duration = Duration::from_secs(2);
const DELIVERY_CHAT_CLOSED: &str = "Asking chat is closed. The answer is saved until it reopens.";
const DELIVERY_WAITING: &str = "Answer saved. Waiting for the original session.";
const DELIVERY_PAUSED: &str = "Answer is in a paused prompt queue. Resume it in the asking chat.";
const DELIVERY_ACCEPTED: &str = "Answer accepted by the asking chat or worker.";
const DELIVERY_RETURNED: &str = "Answer returned from the queue. Press r to retry.";
const ACTION_CHANGED: &str = "The action changed. Reopen this item to review it.";
const ADDED_BG: Color = Color::Rgb(25, 48, 38);
const REMOVED_BG: Color = Color::Rgb(54, 31, 36);

enum Body {
    Text(String),
    Image(PathBuf),
    Video(PathBuf, Option<u64>),
    Failed(String),
}

struct Detail {
    item: Item,
    scroll: usize,
    image: usize,
    started: Option<PathBuf>,
    bodies: Vec<Body>,
    reply: String,
    typing: bool,
    chosen: Option<usize>,
    quotes: Vec<inbox::Quote>,
    selection: Option<(Cell, Cell)>,
    selection_frame: Option<(u32, u32)>,
    dragging: bool,
    playing: bool,
    frame_since: Option<Instant>,
    live_reply: bool,
    queued: bool,
    expired: bool,
    evidence_cursor: Option<usize>,
}

impl Detail {
    fn can_reply(&self) -> bool {
        self.item.status == Status::Open && (!inbox::is_live(&self.item) || self.live_reply)
    }

    fn footer(&self) -> &'static str {
        if self.expired && !inbox::is_live(&self.item) {
            ACTION_CHANGED
        } else if self.typing {
            TYPING_FOOTER
        } else if self.queued {
            QUEUED_FOOTER
        } else if self.live_reply {
            LIVE_REPLY_FOOTER
        } else if inbox::is_live(&self.item) {
            LIVE_FOOTER
        } else {
            ITEM_FOOTER
        }
    }
}

pub(super) struct LiveReply {
    pub id: String,
    pub text: String,
}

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
    snapshot: std::sync::Arc<inbox::Snapshot>,
}

#[derive(Default, Clone)]
pub(super) struct DetailGeometry {
    pub max_scroll: usize,
    pub page: usize,
    pub area: Rect,
    pub scroll: usize,
    pub image: Option<(Rect, u32, u32)>,
    pub image_frame: Option<(u32, u32)>,
    pub options: Vec<(Rect, usize)>,
    pub videos: Vec<(Rect, usize)>,
    pub lines: Vec<String>,
    evidence: Vec<(usize, Option<usize>)>,
    active_image: usize,
    pub reply: Option<Rect>,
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
    fn reload(
        &mut self,
        snapshot: std::sync::Arc<inbox::Snapshot>,
        waiting: &crate::needs_you::Queue,
        tabs: &[crate::needs_you::Item],
    ) {
        let keep = self.selected_item().map(|item| item.id.clone());
        let at = inbox::unix_now();
        let mut live = crate::needs_you::Queue::default();
        for item in waiting.items().chain(tabs) {
            live.add(item.clone());
        }
        self.items = inbox::with_live(
            snapshot.list(self.filter.closed),
            live.items()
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
        self.snapshot = snapshot;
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

pub(super) fn open(app: &mut App) {
    app.sync_needs_you();
    app.inbox_index.refresh();
    let mut view = InboxView {
        items: Vec::new(),
        filter: Filter::default(),
        rows: Vec::new(),
        selected: 0,
        offset: 0,
        searching: false,
        detail: None,
        loaded: Instant::now(),
        snapshot: app.inbox_index.snapshot(),
    };
    view.reload(
        app.inbox_index.snapshot(),
        &app.needs_you,
        &app.inbox_live_tabs,
    );
    app.inbox_view = Some(view);
    app.footer_left = LIST_FOOTER.into();
}

pub(super) fn close(app: &mut App) {
    if app.inbox_view.take().is_some() {
        app.raster.close();
    }
}

pub(super) fn set_tab_items(
    app: &mut App,
    live: Vec<crate::needs_you::Item>,
    paused: Vec<String>,
    open_chats: Vec<String>,
) {
    if app.inbox_live_tabs != live {
        app.inbox_live_tabs = live;
        if let Some(view) = app.inbox_view.as_mut() {
            view.loaded = Instant::now() - RELOAD;
        }
    }
    app.inbox_paused_items = paused;
    app.inbox_open_chats = open_chats;
}

pub(super) fn sync(app: &mut App) -> bool {
    let root = app.state_root.clone();
    let Some(view) = app.inbox_view.as_mut() else {
        return false;
    };
    let snapshot = app.inbox_index.snapshot();
    let reloaded =
        !std::sync::Arc::ptr_eq(&view.snapshot, &snapshot) || view.loaded.elapsed() >= RELOAD;
    if reloaded {
        view.reload(snapshot, &app.needs_you, &app.inbox_live_tabs);
    }
    let Some(detail) = view.detail.as_mut() else {
        return reloaded;
    };
    if inbox::is_live(&detail.item) {
        detail.expired = !view.items.iter().any(|item| item.id == detail.item.id);
    }
    if reloaded && !inbox::is_live(&detail.item) {
        if let Ok(item) = inbox::read(&root, &detail.item.id) {
            let expired = item.delivery_receipt() != detail.item.delivery_receipt();
            if expired != detail.expired {
                detail.expired = expired;
                app.footer_left = detail.footer().into();
            }
            if matches!(detail.item.status, Status::Answered | Status::Delivered) && !detail.expired
            {
                detail.item.status = item.status;
                detail.item.answer_returned = item.answer_returned;
                detail.item.delivery_note.clone_from(&item.delivery_note);
            }
            if item.matches_review(detail.item.revision)
                || (detail.item.status != Status::Open
                    && item.previews == detail.item.previews
                    && item.workspace == detail.item.workspace)
            {
                for (index, body) in detail.bodies.iter_mut().enumerate() {
                    if item.video_gifs.get(index).is_some_and(Option::is_some) {
                        if let Body::Video(path, _) = body {
                            *body = Body::Image(path.clone());
                        }
                    }
                }
                detail.item.video_gifs = item.video_gifs;
                detail.item.media_notes = item.media_notes;
            }
        }
    }
    let wanted = detail
        .bodies
        .iter()
        .enumerate()
        .filter_map(|(index, body)| match body {
            Body::Image(path) => Some((index, path)),
            _ => None,
        })
        .nth(detail.image)
        .filter(|(_, path)| detail.started.as_ref() != Some(*path));
    if let Some((index, path)) = wanted {
        let path = path.clone();
        let bytes = if detail.item.previews[index].kind == PreviewKind::Video {
            inbox::media::read_video_gif(&root, &detail.item, index)
        } else {
            inbox::media::read_preview(&detail.item, index)
        };
        detail.started = Some(path.clone());
        detail.frame_since = None;
        app.raster.close();
        match bytes {
            Ok(bytes) => app.start_inbox_raster(path, bytes),
            Err(error) => app.flash(format!("Preview unavailable: {error}")),
        }
        return true;
    }
    if !detail.playing || detail.started.is_none() {
        return reloaded;
    }
    let since = *detail.frame_since.get_or_insert_with(Instant::now);
    if app
        .inline_frame_delay()
        .is_some_and(|delay| since.elapsed() >= delay)
        && app.step_inline_page(1)
    {
        if let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) {
            detail.frame_since = Some(Instant::now());
        }
        return true;
    }
    if app.inline_frame_delay().is_none() {
        if let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) {
            detail.frame_since = None;
        }
    }
    reloaded
}

pub(super) fn frame_due(app: &App) -> Option<Duration> {
    let detail = app.inbox_view.as_ref()?.detail.as_ref()?;
    if !detail.playing || detail.started.is_none() {
        return None;
    }
    if app.inline_decoding() {
        return Some(Duration::from_millis(16));
    }
    app.inline_page().filter(|(_, count)| *count > 1)?;
    Some(
        app.inline_frame_delay()?.saturating_sub(
            detail
                .frame_since
                .map_or(Duration::ZERO, |since| since.elapsed()),
        ),
    )
}

fn home_id(home: Option<&Path>) -> Option<String> {
    let path = home.and_then(|path| path.canonicalize().ok());
    crate::token_log::Attribution::bound_home(path.as_deref())
}

pub(super) fn remember_chat_run(app: &mut App, session: &str) {
    let Some(owner) = app.native_owner.as_ref() else {
        return;
    };
    if owner.conversation_id != app.deleg.d.conversation_id() {
        return;
    }
    if let Err(error) = save_chat_run(&app.state_root, owner, session) {
        app.flash(format!("Could not save inbox destination: {error}"));
    }
}

pub(super) fn save_chat_run(
    root: &Path,
    owner: &crate::provider::interaction::InteractionOwner,
    session: &str,
) -> Result<(), String> {
    let route = inbox::ChatRoute {
        run: owner.run_id.clone(),
        attempt: Some(owner.attempt_id.clone()),
        conversation: owner.conversation_id.clone(),
        provider: owner.provider,
        account: owner.account.clone(),
        home: home_id(owner.home.as_deref()),
        workspace: owner
            .execution_cwd
            .canonicalize()
            .map_err(|error| error.to_string())?,
        session: session.into(),
    };
    inbox::remember_chat_route(root, &route)?;
    let legacy = inbox::ChatRoute {
        attempt: None,
        ..route
    };
    inbox::remember_chat_route(root, &legacy)
}

fn route_matches(app: &App, route: &inbox::ChatRoute) -> bool {
    route.conversation == app.deleg.d.conversation_id()
        && route.provider == app.provider
        && route.account == app.account
        && route.home == home_id(app.home_path.as_deref())
        && app.cwd.canonicalize().ok().as_ref() == Some(&route.workspace)
        && app.native_session_id.as_deref() == Some(route.session.as_str())
}

pub(super) fn queued_route(app: &App, prompt: &str) -> Option<Result<inbox::ChatRoute, String>> {
    let receipt = inbox::prompt_receipt(prompt)?;
    Some(
        inbox::read_receipt(&app.state_root, receipt).and_then(|item| {
            let item =
                item.ok_or("Action evidence changed. Remove the superseded reply from the queue.")?;
            if item.answer_dispatched() {
                return Err("Inbox answer was already dispatched.".into());
            }
            if item.answer_returned || !matches!(item.status, Status::Answered | Status::Delivered)
            {
                return Err("Inbox answer was returned. Retry it from the inbox.".into());
            }
            inbox::chat_route(&app.state_root, &item)
                .filter(|route| {
                    route.conversation == item.conversation && route_matches(app, route)
                })
                .ok_or_else(|| "Inbox answer is waiting for its original session.".into())
        }),
    )
}

pub(super) fn can_dispatch(app: &App, prompt: &str) -> bool {
    queued_route(app, prompt).is_none_or(|route| route.is_ok())
}

pub(super) fn deliver(app: &mut App) -> bool {
    if app
        .inbox_polled
        .is_some_and(|at| at.elapsed() < Duration::from_secs(1))
    {
        return false;
    }
    app.inbox_polled = Some(Instant::now());
    app.inbox_index.refresh();
    let snapshot = app.inbox_index.snapshot();
    let root = app.state_root.clone();
    let badge = snapshot.badge();
    let mut changed = app.inbox_badge != badge;
    app.inbox_badge = badge;
    let conversation = app.deleg.d.conversation_id().to_owned();
    if conversation.is_empty() || !app.inbox_chat_owned || app.chat_ownership_error.is_some() {
        return changed;
    }
    if !app.busy
        && !app.queue.paused
        && !app.queue.dispatch.is_explicit()
        && app
            .queue
            .items
            .iter()
            .any(|prompt| queued_route(app, prompt).is_some_and(|route| route.is_ok()))
    {
        app.queue.dispatch.set_automatic();
    }
    for error in app.deleg.d.accept_inbox_answers(&snapshot) {
        app.flash(error);
        changed = true;
    }
    app.queue.inbox_receipts.retain(|receipt| {
        inbox::read_receipt(&root, receipt).map_or(true, |item| {
            item.is_some_and(|item| item.status == Status::Answered)
        })
    });
    for cached in snapshot.answers(&conversation) {
        if cached.answer_returned {
            continue;
        }
        let local = app
            .queue
            .inbox_receipts
            .contains(&cached.delivery_receipt());
        if !local
            && !inbox::chat_route(&root, cached).is_some_and(|route| route_matches(app, &route))
        {
            continue;
        }
        let Ok(item) = inbox::read_current(&root, &cached.id) else {
            continue;
        };
        if item.status != Status::Answered || item.answer_returned {
            continue;
        }
        let receipt = item.delivery_receipt();
        let local = app.queue.inbox_receipts.contains(&receipt);
        let Some(text) = inbox::delivery_text(&item) else {
            continue;
        };
        let saved = match super::recovery::read_inbox_receipt(&root, &app.cwd, &receipt) {
            Ok(saved) => saved,
            Err(error) => {
                app.flash(format!("Inbox queue receipt unavailable: {error}"));
                changed = true;
                continue;
            }
        };
        if !local && !saved {
            app.ensure_recovery_lease();
            let saved_receipt = app
                .keep
                .lease
                .as_deref()
                .ok_or_else(|| std::io::Error::other("recovery lease unavailable"))
                .and_then(|lease| super::recovery::write_inbox_receipt(&root, &receipt, lease));
            if let Err(error) = saved_receipt {
                app.flash(format!("Inbox answer is still waiting: {error}"));
                changed = true;
                continue;
            }
            app.queue.items.push(text);
            app.queue.inbox_receipts.push(receipt.clone());
            if let Err(error) = app.persist_draft_checked() {
                app.queue.items.pop();
                app.queue.inbox_receipts.pop();
                app.mirror_recovery_snapshot();
                app.flash(format!(
                    "Inbox answer is still waiting: queue save failed ({error})"
                ));
                changed = true;
                break;
            }
            if !app.queue.paused {
                app.queue.dispatch.set_automatic();
            }
        }
        changed = true;
        match inbox::mark_delivered(&root, &receipt) {
            Ok(()) => {
                app.inbox_index.refresh();
                let status = if app.queue.paused {
                    "in paused queue"
                } else {
                    "queued"
                };
                app.push_system(format!("Inbox answer {status}: {}", item.title));
            }
            Err(error) => app.flash(format!("Inbox answer queued but not marked: {error}")),
        }
    }
    changed
}

fn open_item(app: &mut App) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let Some(item) = view.selected_item().cloned() else {
        return;
    };
    let live = inbox::is_live(&item);
    let decision = app
        .needs_you
        .items()
        .chain(&app.inbox_live_tabs)
        .find(|entry| Some(entry.id.as_str()) == item.id.strip_prefix("live:"))
        .and_then(|entry| entry.decision.as_ref());
    let live_reply = decision.is_some_and(|decision| decision.can_reply);
    let queued = decision.is_some_and(|decision| decision.queued);
    let item = if live {
        item
    } else {
        match inbox::read_current(&app.state_root, &item.id) {
            Ok(item) => item,
            Err(error) => {
                app.flash(error);
                return;
            }
        }
    };
    let bodies = item
        .previews
        .iter()
        .enumerate()
        .map(
            |(index, preview)| match (preview.kind, &preview.text, &preview.path) {
                (PreviewKind::Image, _, Some(path)) => Body::Image(path.clone()),
                (PreviewKind::Video, _, Some(path)) => {
                    if item.video_gifs.get(index).is_some_and(Option::is_some) {
                        Body::Image(path.clone())
                    } else {
                        let size = inbox::media::video_info(&item, index)
                            .ok()
                            .map(|(_, size)| size);
                        Body::Video(path.clone(), size)
                    }
                }
                (_, Some(text), _) => Body::Text(text.clone()),
                (_, None, Some(_)) => match inbox::media::read_preview(&item, index) {
                    Ok(bytes) => Body::Text(String::from_utf8_lossy(&bytes).into_owned()),
                    Err(error) => Body::Failed(error),
                },
                _ => Body::Failed("this preview has nothing to show".into()),
            },
        )
        .collect();
    view.detail = Some(Detail {
        item,
        scroll: 0,
        image: 0,
        started: None,
        bodies,
        reply: String::new(),
        typing: false,
        chosen: None,
        quotes: Vec::new(),
        selection: None,
        selection_frame: None,
        dragging: false,
        playing: true,
        frame_since: None,
        live_reply,
        queued,
        expired: false,
        evidence_cursor: None,
    });
    app.footer_left = view.detail.as_ref().unwrap().footer().into();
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
    if key
        .modifiers
        .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER)
    {
        return;
    }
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
            view.reload(
                app.inbox_index.snapshot(),
                &app.needs_you,
                &app.inbox_live_tabs,
            );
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
    let Some(detail) = view.detail.as_mut() else {
        return;
    };
    let open = detail.can_reply();
    let ctrl = key.modifiers == KeyModifiers::CONTROL;
    if ctrl
        && open
        && (key.code == KeyCode::Enter
            || detail.typing && matches!(key.code, KeyCode::Char('s' | 'S')))
    {
        send_reply(app);
        return;
    }
    if ctrl && detail.typing && matches!(key.code, KeyCode::Char('v' | 'V')) {
        match clipboard::get_text() {
            Ok(text) => {
                paste(app, &text);
            }
            Err(error) => app.flash(error),
        }
        return;
    }
    let altgr = detail.typing
        && key
            .modifiers
            .contains(KeyModifiers::CONTROL | KeyModifiers::ALT)
        && !key.modifiers.contains(KeyModifiers::SUPER)
        && matches!(key.code, KeyCode::Char(ch) if !ch.is_control());
    if !altgr
        && key
            .modifiers
            .intersects(KeyModifiers::CONTROL | KeyModifiers::ALT | KeyModifiers::SUPER)
    {
        return;
    }
    if key.code == KeyCode::Enter
        && !detail.typing
        && !detail.queued
        && inbox::is_live(&detail.item)
    {
        let id = detail.item.id.clone();
        go_to_chat(app, &id);
        return;
    }
    let page = geometry.page.max(1);
    detail.scroll = detail.scroll.min(geometry.max_scroll);
    if detail.typing {
        match key.code {
            KeyCode::Esc => {
                detail.typing = false;
                app.footer_left = detail.footer().into();
            }
            KeyCode::Enter => {
                if !append_reply(detail, "\n") {
                    app.flash("Reply is too long. Your draft is still here.");
                }
            }
            KeyCode::Backspace => {
                detail.reply.pop();
            }
            KeyCode::Char(c) => {
                if !append_reply(detail, &c.to_string()) {
                    app.flash("Reply is too long or contains unsupported characters.");
                }
            }
            KeyCode::Up => detail.scroll = detail.scroll.saturating_sub(1),
            KeyCode::Down => detail.scroll = (detail.scroll + 1).min(geometry.max_scroll),
            KeyCode::PageUp => detail.scroll = detail.scroll.saturating_sub(page),
            KeyCode::PageDown => detail.scroll = (detail.scroll + page).min(geometry.max_scroll),
            _ => {}
        }
        return;
    }
    match key.code {
        KeyCode::Char('r') if detail.item.answer_returned => {
            match inbox::retry_answer(&app.state_root, &detail.item.delivery_receipt()) {
                Ok(()) => {
                    detail.item.answer_returned = false;
                    app.inbox_index.refresh();
                    app.inbox_polled = None;
                }
                Err(error) => app.flash(error),
            }
        }
        KeyCode::Char(c @ '1'..='9') if open => choose_option(app, (c as u8 - b'0') as usize),
        KeyCode::Char('r') if open => {
            detail.typing = true;
            app.footer_left = detail.footer().into();
        }
        KeyCode::Char('e') if !geometry.evidence.is_empty() => {
            let index = detail
                .evidence_cursor
                .map_or(0, |i| (i + 1) % geometry.evidence.len());
            detail.evidence_cursor = Some(index);
            let (line, image) = geometry.evidence[index];
            detail.scroll = line;
            if let Some(image) = image {
                if image > geometry.active_image {
                    detail.scroll = line.saturating_sub(IMAGE_ROWS - 1);
                }
                detail.image = image;
            }
        }
        KeyCode::Char('q') if open && !inbox::is_live(&detail.item) => quote_selection(app, hits),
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
        KeyCode::Char(' ') => {
            detail.playing = !detail.playing;
            detail.frame_since = None;
        }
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

fn append_reply(detail: &mut Detail, value: &str) -> bool {
    if detail.live_reply {
        crate::provider::interaction::append_reply(&mut detail.reply, value)
    } else {
        let remaining = 20_000usize.saturating_sub(detail.reply.chars().count());
        detail.reply.extend(value.chars().take(remaining));
        value.chars().count() <= remaining
    }
}

pub(super) fn paste(app: &mut App, text: &str) -> bool {
    let Some(view) = app.inbox_view.as_mut() else {
        return false;
    };
    if let Some(detail) = view.detail.as_mut().filter(|detail| detail.typing) {
        if !append_reply(detail, &text::normalize_newlines(text)) {
            app.flash("Reply paste is too long or contains unsupported characters.");
        }
    } else if view.detail.is_none() && view.searching {
        view.filter
            .query
            .extend(text.chars().filter(|ch| !ch.is_control()));
        view.refilter();
    }
    true
}

fn go_to_chat(app: &mut App, id: &str) {
    let live = id.strip_prefix("live:").unwrap_or(id).to_owned();
    if app.needs_you.items().any(|item| item.id == live) {
        close(app);
        app.focus_needs_you_item(&live);
    } else {
        close(app);
        app.inbox_chat_jump = Some(live);
    }
}

fn choose_option(app: &mut App, number: usize) {
    let Some(view) = app.inbox_view.as_mut() else {
        return;
    };
    let Some(detail) = view.detail.as_mut() else {
        return;
    };
    let count = detail.item.options.len();
    if detail.item.status != Status::Open || inbox::is_live(&detail.item) {
        return;
    }
    if number == 0 || number > count {
        app.flash(format!("This item has {count} options."));
        return;
    }
    detail.chosen = Some(number);
}

fn send_reply(app: &mut App) {
    let root = app.state_root.clone();
    let Some(detail) = app.inbox_view.as_mut().and_then(|v| v.detail.as_mut()) else {
        return;
    };
    if let Some(id) = detail.item.id.strip_prefix("live:") {
        if detail.expired || detail.reply.trim().is_empty() {
            let message = if detail.expired {
                "This request is no longer waiting."
            } else {
                "Write a reply first."
            };
            app.flash(message);
            return;
        }
        app.inbox_live_reply = Some(LiveReply {
            id: id.into(),
            text: detail.reply.trim_end().into(),
        });
        return;
    }
    let evidence = detail
        .item
        .review_evidence(|index| match detail.bodies.get(index) {
            Some(Body::Text(text)) => Some(std::borrow::Cow::Borrowed(text.as_str())),
            _ => None,
        });
    let result = inbox::answer_with_evidence(
        &root,
        &detail.item.id,
        detail.item.revision,
        evidence,
        detail.reply.trim_end(),
        detail.chosen,
        detail.quotes.clone(),
    );
    match result {
        Ok(item) => {
            if let Some(view) = app.inbox_view.as_mut() {
                app.inbox_index.refresh();
                view.reload(
                    app.inbox_index.snapshot(),
                    &app.needs_you,
                    &app.inbox_live_tabs,
                );
            }
            back_to_list(app);
            app.flash(format!("Answer saved for {}", item.title));
        }
        Err(error) => app.flash(format!("Not sent: {error}")),
    }
}

pub(super) fn finish_live_reply(app: &mut App, result: Result<(), String>) {
    match result {
        Ok(()) => {
            app.sync_needs_you();
            if let Some(view) = app.inbox_view.as_mut() {
                view.reload(
                    app.inbox_index.snapshot(),
                    &app.needs_you,
                    &app.inbox_live_tabs,
                );
            }
            back_to_list(app);
            app.flash("Reply accepted by the asking chat or worker.");
        }
        Err(error) => app.flash(error),
    }
}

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
                    crate::workspace_paths::display_path(path).display()
                ),
                text: format!(
                    "{}pixel box x {x0}-{x1}, y {y0}-{y1} of {width}x{height}",
                    detail
                        .selection_frame
                        .map_or_else(String::new, |(page, pages)| format!(
                            "frame {} of {pages}, ",
                            page + 1
                        ))
                ),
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
    detail.selection_frame = None;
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
    let item = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .map(|detail| detail.item.clone());
    if let Some(item) = item {
        let mut images = item.previews.iter().enumerate().filter(|(index, preview)| {
            preview.kind == PreviewKind::Image
                || item.video_gifs.get(*index).is_some_and(Option::is_some)
        });
        let selected = app
            .inbox_view
            .as_ref()
            .and_then(|v| v.detail.as_ref())
            .and_then(|detail| images.nth(detail.image))
            .filter(|(_, preview)| preview.kind == PreviewKind::Video)
            .map(|(index, _)| index);
        let fallback = item
            .previews
            .iter()
            .enumerate()
            .filter(|(_, preview)| preview.kind == PreviewKind::Video)
            .map(|(index, _)| index)
            .collect::<Vec<_>>();
        match selected.or_else(|| (fallback.len() == 1).then(|| fallback[0])) {
            Some(index) => app.open_inbox_video(item, index),
            None if fallback.is_empty() => app.flash("This item has no video."),
            None => app.flash("Click a video card to open it."),
        }
    }
}

fn open_first_link(app: &mut App) {
    let target = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .and_then(|detail| detail.item.links.first())
        .map(|link| link.target.clone());
    match target {
        Some(target) => app.open_web_link(target),
        None => app.flash("This item has no link."),
    }
}

fn dismiss(app: &mut App) {
    if app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .is_some_and(|detail| inbox::is_live(&detail.item))
    {
        app.flash("This entry closes when its chat is answered.");
        return;
    }
    let Some(id) = app
        .inbox_view
        .as_ref()
        .and_then(|view| view.detail.as_ref())
        .map(|detail| detail.item.id.clone())
    else {
        return;
    };
    match inbox::dismiss(&app.state_root, &id) {
        Ok(_) => {
            if let Some(view) = app.inbox_view.as_mut() {
                app.inbox_index.refresh();
                view.reload(
                    app.inbox_index.snapshot(),
                    &app.needs_you,
                    &app.inbox_live_tabs,
                );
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
            if hits
                .inbox_detail
                .reply
                .is_some_and(|area| area.contains(at))
            {
                let detail = view.detail.as_mut().unwrap();
                detail.typing = true;
                app.footer_left = detail.footer().into();
                return;
            }
            if let Some(&(_, index)) = hits
                .inbox_detail
                .videos
                .iter()
                .find(|(area, _)| area.contains(at))
            {
                let item = view.detail.as_ref().unwrap().item.clone();
                app.open_inbox_video(item, index);
                return;
            }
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
                    detail.selection_frame = hits
                        .inbox_detail
                        .image
                        .filter(|(area, _, _)| area.contains(at))
                        .and(hits.inbox_detail.image_frame);
                    if detail.selection_frame.is_some() {
                        detail.playing = false;
                    }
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
                    detail.selection_frame = None;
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
    option_lines: Vec<(usize, usize)>,
    video_lines: Vec<(usize, usize)>,
    image_slot: Option<(usize, usize)>,
    evidence: Vec<(usize, Option<usize>)>,
}

fn rule(label: &str, width: usize) -> Line<'static> {
    let head = format!("── {label} ");
    let fill = width.saturating_sub(head.chars().count());
    Line::from(Span::styled(
        format!("{head}{}", "─".repeat(fill)),
        Style::default().fg(theme::muted()),
    ))
}

fn column(item: &Item, detail: &Detail, width: usize, now: u64, delivery: Option<&str>) -> Column {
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
    if item.status == Status::Open && !item.answer_history.is_empty() {
        lines.extend(wrap_plain(
            "The action changed. Review it and answer again.",
            width,
            Style::default(),
            0,
        ));
        lines.push(Line::default());
    }
    if let Some(blocker) = &item.blocker {
        lines.push(rule("why it needs you", width));
        lines.extend(wrap_plain(blocker, width, Style::default(), 0));
        lines.push(Line::default());
    }
    if !item.body.trim().is_empty() {
        if inbox::is_live(item) {
            lines.extend(wrap_plain(&item.body, width, Style::default(), 0));
        } else {
            lines.extend(markdown_lines(&item.body, width));
        }
        lines.push(Line::default());
    }
    let mut image_slot = None;
    let mut image_number = 0;
    let image_total = detail
        .bodies
        .iter()
        .filter(|body| matches!(body, Body::Image(_)))
        .count();
    let mut video_lines = Vec::new();
    let mut evidence = Vec::new();
    if !item.previews.is_empty()
        || matches!(
            item.kind,
            inbox::Kind::Question | inbox::Kind::Decision | inbox::Kind::Approval
        )
    {
        lines.push(rule("evidence", width));
        if item.previews.is_empty() {
            let message = if item.links.is_empty() {
                "No separate evidence was attached."
            } else {
                "See the cited links below."
            };
            lines.extend(wrap_plain(message, width, muted, 0));
            lines.push(Line::default());
        }
    }
    for (index, (preview, body)) in item.previews.iter().zip(&detail.bodies).enumerate() {
        evidence.push((
            lines.len(),
            matches!(body, Body::Image(_)).then_some(image_number),
        ));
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
            Body::Video(path, size) => {
                lines.push(rule(&name, width));
                let size = size
                    .map(|bytes| format!("{:.1} MB", bytes as f64 / 1_048_576.0))
                    .unwrap_or_else(|| "file missing".into());
                let file = path
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned());
                let start = lines.len();
                lines.extend(wrap_plain(
                    &format!("{file} · {size} · Open video"),
                    width,
                    Style::default().fg(Color::Cyan),
                    2,
                ));
                video_lines.extend((start..lines.len()).map(|line| (line, index)));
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
    for note in &item.media_notes {
        lines.extend(wrap_plain(note, width, muted, 2));
    }
    if !item.links.is_empty() {
        evidence.push((lines.len(), None));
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
            let start = lines.len();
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
            let marker = if picked { "▶" } else { " " };
            lines.extend(wrap_plain(
                &format!("{marker} {}  {}{tag}", n + 1, option.label),
                width,
                style,
                1,
            ));
            option_lines.extend((start..lines.len()).map(|line| (line, n + 1)));
        }
        lines.push(Line::default());
    }
    if !item.answer_history.is_empty() {
        lines.push(rule("previous answers", width));
        for previous in item.answer_history.iter().rev() {
            if let (Some(number), Some(label)) = (previous.answer.option, &previous.option_label) {
                lines.extend(wrap_plain(
                    &format!("Option {number} · {label}"),
                    width,
                    muted,
                    2,
                ));
            }
            if !previous.answer.text.is_empty() {
                lines.extend(wrap_plain(
                    &previous.answer.text,
                    width,
                    Style::default(),
                    2,
                ));
            }
            for quote in &previous.answer.quotes {
                lines.extend(wrap_plain(
                    &format!("[{}] {}", quote.source, quote.text),
                    width,
                    muted,
                    2,
                ));
            }
            lines.push(Line::default());
        }
    }
    if let Some(answer) = &item.answer {
        lines.push(rule("answer", width));
        if let Some(n) = answer.option {
            if let Some(option) = n.checked_sub(1).and_then(|index| item.options.get(index)) {
                lines.extend(wrap_plain(
                    &format!("Option {n} · {}", option.label),
                    width,
                    muted,
                    2,
                ));
            }
        }
        lines.extend(wrap_plain(&answer.text, width, Style::default(), 2));
        if let Some(status) = delivery {
            let reserved = [
                DELIVERY_CHAT_CLOSED,
                DELIVERY_WAITING,
                DELIVERY_PAUSED,
                DELIVERY_ACCEPTED,
                ACTION_CHANGED,
            ]
            .into_iter()
            .map(|message| wrap_plain(message, width, muted, 2).len())
            .max()
            .unwrap_or(1);
            let start = lines.len();
            lines.extend(wrap_plain(status, width, muted, 2));
            lines.resize_with(start + reserved, Line::default);
        }
    }
    if item.status == Status::Open && inbox::is_live(item) {
        let message = if detail.expired {
            "This request is no longer waiting."
        } else if detail.queued {
            "Reopen this item after answering the earlier request."
        } else if item.kind == inbox::Kind::Approval {
            "Enter opens the provider's approval controls."
        } else {
            "Enter opens this request at its source."
        };
        lines.extend(wrap_plain(message, width, muted, 0));
    } else if item.status == Status::Open {
        if !detail.quotes.is_empty() {
            lines.push(rule("quoted in reply", width));
        }
        for quote in &detail.quotes {
            lines.extend(wrap_plain(
                &format!("[{}] {}", quote.source, quote.text.replace('\n', " ")),
                width,
                Style::default().fg(Color::Cyan),
                2,
            ));
        }
    }
    Column {
        lines,
        option_lines,
        video_lines,
        image_slot,
        evidence,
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
        draw_detail(f, inner, app, detail, hits);
    } else {
        draw_list(f, inner, view, hits);
    }
}

fn draw_list(f: &mut Frame, inner: Rect, view: &InboxView, hits: &mut Hits) {
    let muted = Style::default().fg(theme::muted());
    if view.rows.is_empty() {
        f.render_widget(
            Paragraph::new(if view.snapshot.is_ready() {
                "Nothing needs you. Agents add items here with the inbox tool; c shows closed ones, f and p cycle the filters."
            } else {
                "Loading inbox…"
            })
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
                let title_width = title.chars().map(text::char_width).sum::<usize>();
                let pad = (rect.width as usize)
                    .saturating_sub(used + title_width + 2)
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

fn draw_detail(f: &mut Frame, mut inner: Rect, app: &App, detail: &Detail, hits: &mut Hits) {
    let item = &detail.item;
    let receipt = item.delivery_receipt();
    let delivery = if detail.expired && !inbox::is_live(item) {
        Some(ACTION_CHANGED)
    } else {
        match item.status {
            Status::Answered if item.answer_returned => Some(DELIVERY_RETURNED),
            Status::Answered if item.delivery_note.is_some() => item.delivery_note.as_deref(),
            Status::Answered
                if app.deleg.d.conversation_id() != item.conversation
                    && !app.inbox_open_chats.contains(&item.conversation) =>
            {
                Some(DELIVERY_CHAT_CLOSED)
            }
            Status::Answered => Some(DELIVERY_WAITING),
            Status::Delivered
                if app.inbox_paused_items.contains(&receipt)
                    || app.queue.paused
                        && app.queue.items.iter().any(|prompt| {
                            inbox::prompt_receipt(prompt) == Some(receipt.as_str())
                        }) =>
            {
                Some(DELIVERY_PAUSED)
            }
            Status::Delivered => Some(DELIVERY_ACCEPTED),
            _ => None,
        }
    };
    let reply = if detail.can_reply() && inner.width >= 100 {
        let width = (inner.width / 3).clamp(30, 52);
        let area = Rect::new(inner.right() - width, inner.y, width, inner.height.min(6));
        inner.width -= width + 3;
        Some(area)
    } else if detail.can_reply() {
        let height = 3.min(inner.height - 1);
        inner.height -= height;
        Some(Rect::new(inner.x, inner.bottom(), inner.width, height))
    } else {
        None
    };
    let width = inner.width as usize;
    let column = column(item, detail, width, inbox::unix_now(), delivery);
    let height = inner.height as usize;
    let max_scroll = column.lines.len().saturating_sub(height);
    let scroll = detail.scroll.min(max_scroll);
    hits.inbox_detail = DetailGeometry {
        max_scroll,
        page: height.saturating_sub(1),
        area: inner,
        scroll,
        image: None,
        image_frame: None,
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
        videos: column
            .video_lines
            .iter()
            .filter(|(line, _)| *line >= scroll && *line < scroll + height)
            .map(|&(line, index)| {
                (
                    Rect::new(inner.x, inner.y + (line - scroll) as u16, inner.width, 1),
                    index,
                )
            })
            .collect(),
        lines: column
            .lines
            .iter()
            .map(|line| line.spans.iter().map(|s| s.content.as_ref()).collect())
            .collect(),
        evidence: column.evidence.clone(),
        active_image: detail.image,
        reply,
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
            let pane = Rect::new(
                slot.x.saturating_sub(1),
                slot.y.saturating_sub(2),
                slot.width + 2,
                slot.height + 4,
            );
            raster::draw_file_pane(f, pane, app, path);
            hits.inbox_detail.image = raster::painted_rect(app, path, slot);
            if let Some((page, pages)) = app.inline_page().filter(|(_, pages)| *pages > 1) {
                hits.inbox_detail.image_frame = Some((page, pages));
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
    if let Some(area) = reply {
        let width = area.width as usize;
        let label = if detail.typing {
            "reply · editing"
        } else {
            "reply"
        };
        let mut lines = vec![rule(label, width)];
        let input = if detail.reply.is_empty() && !detail.typing {
            wrap_plain(
                "Press r or click here to write",
                width,
                Style::default().fg(theme::muted()),
                0,
            )
        } else {
            let cursor = if detail.typing { "▏" } else { "" };
            wrap_plain(
                &format!("{}{cursor}", detail.reply),
                width,
                Style::default(),
                0,
            )
        };
        let start = input
            .len()
            .saturating_sub(area.height.saturating_sub(1) as usize);
        lines.extend(input.into_iter().skip(start));
        f.render_widget(Clear, area);
        f.render_widget(Paragraph::new(lines), area);
    }
}
