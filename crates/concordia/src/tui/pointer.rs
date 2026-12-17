use super::*;
use std::io::Write;

static SUB_ROW: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(4);

pub(super) fn set_sub_row(eighths: u8) {
    SUB_ROW.store(eighths.min(7), std::sync::atomic::Ordering::Relaxed);
}

pub(super) fn sub_row() -> usize {
    usize::from(SUB_ROW.load(std::sync::atomic::Ordering::Relaxed))
}

#[derive(Default)]
pub(super) struct Pointer {
    shape: Option<&'static str>,
    position: Option<(u16, u16)>,
}

impl Pointer {
    pub fn refresh(&mut self, app: &App, hits: &Hits) -> io::Result<()> {
        if let Some((x, y)) = self.position {
            self.update(app, hits, x, y)?;
        }
        Ok(())
    }

    pub fn update(&mut self, app: &App, hits: &Hits, x: u16, y: u16) -> io::Result<()> {
        self.position = Some((x, y));
        let shape = shape(app, hits, x, y);
        if self.shape != Some(shape) {
            let mut out = stdout();
            write!(out, "\x1b]22;{shape}\x1b\\")?;
            out.flush()?;
            self.shape = Some(shape);
        }
        Ok(())
    }
}

pub(super) fn reset(out: &mut impl Write) -> io::Result<()> {
    out.write_all(b"\x1b]22;\x1b\\")?;
    out.flush()
}

pub(super) fn shape(app: &App, hits: &Hits, x: u16, y: u16) -> &'static str {
    if hits.tab_rename_hit.is_some_and(|rect| contains(rect, x, y)) {
        return "text";
    }
    if hits.tab_hits.iter().any(|rect| contains(*rect, x, y)) {
        return "pointer";
    }
    if app.local_terminal.visible() {
        return "text";
    }
    if app.inbox_view.is_some() {
        let at = ratatui::layout::Position::new(x, y);
        return if hits
            .inbox_detail
            .reply
            .is_some_and(|area| area.contains(at))
            || hits.inbox_detail.area.contains(at)
        {
            "text"
        } else if hits
            .inbox_row_areas
            .iter()
            .any(|(area, _)| area.contains(at))
        {
            "pointer"
        } else {
            "default"
        };
    }
    if contains(hits.areas.run_cancel, x, y) {
        return "pointer";
    }
    if hits
        .areas
        .header_attention
        .is_some_and(|rect| contains(rect, x, y))
    {
        return "pointer";
    }
    if contains(hits.areas.permissions, x, y)
        && app
            .picker
            .as_ref()
            .is_none_or(|picker| picker.kind == PickerKind::Trust)
        && app.activity.detail.is_none()
        && !workers::overlay_open(app)
    {
        return "pointer";
    }
    if hits
        .areas
        .modal_close
        .is_some_and(|(rect, _)| contains(rect, x, y))
    {
        return "pointer";
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|picker| picker.kind == PickerKind::Trust)
        && hits
            .permission_rows
            .iter()
            .any(|(rect, _)| contains(*rect, x, y))
    {
        return "pointer";
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|p| p.kind == PickerKind::Files)
        && hits
            .related_file_targets
            .iter()
            .any(|(rect, _)| contains(*rect, x, y))
    {
        return "pointer";
    }
    if app.activity.detail.is_some()
        && hits
            .activity_file_targets
            .iter()
            .any(|(rect, _)| contains(*rect, x, y))
    {
        return "pointer";
    }
    if app.header_dropdown.is_some()
        && hits
            .areas
            .header_dropdown
            .is_some_and(|rect| contains(rect, x, y))
    {
        return "pointer";
    }
    if [
        hits.areas.header_home,
        hits.areas.header_provider,
        hits.areas.header_model,
        hits.areas.header_effort,
        hits.areas.header_credits,
        hits.areas.header_email,
    ]
    .into_iter()
    .flatten()
    .any(|rect| contains(rect, x, y))
    {
        return "pointer";
    }
    if app.picker.is_some() || app.activity.detail.is_some() || workers::overlay_open(app) {
        return "default";
    }
    if landing::visible(app)
        && hits
            .areas
            .home_documentation
            .is_some_and(|rect| contains(rect, x, y))
    {
        return "pointer";
    }
    if chatref::clickable(hits, x, y) {
        return "pointer";
    }
    if contains(hits.areas.transcript_rail, x, y) || matches!(hits.drag, Drag::Scrollbar(_)) {
        return "pointer";
    }
    if images::clickable(app, hits, x, y) || questions::clickable(app, hits, x, y) {
        return "pointer";
    }
    if let Some(shape) = app.workspace.pointer_shape(x, y) {
        return shape;
    }
    if landing::visible(app) && landing::clickable(app, hits, x, y) {
        return "pointer";
    }
    if app.workspace.panes.iter().any(|pane| {
        contains(pane.area, x, y) && y == pane.area.y && x == pane.area.right().saturating_sub(2)
    }) {
        return "pointer";
    }
    if hits
        .areas
        .pinned_card
        .is_some_and(|(r, _)| contains(r, x, y))
    {
        return "pointer";
    }
    if contains(hits.areas.bottom_button, x, y)
        || contains(hits.areas.palette, x, y)
        || workers::clickable(app, hits, x, y)
        || (app.queue.edit.is_none() && hits.queue_rects.iter().any(|(r, _)| contains(*r, x, y)))
    {
        return "pointer";
    }
    let t = hits.areas.transcript;
    if !landing::visible(app) && contains(t, x, y) {
        if super::activity::card_header_at(app, hits, x, y).is_some() {
            return "pointer";
        }
        if x.saturating_sub(t.x) < 2
            && app
                .view
                .identity_at((y - t.y) as usize)
                .and_then(|i| app.messages.get(i))
                .is_some_and(|m| matches!(m.role, MsgRole::Card | MsgRole::Thinking))
        {
            return "pointer";
        }
        if let Some(pos) = app.view.pos_at((y - t.y) as isize, (x - t.x) as usize) {
            if app.view.rows.get(pos.row).is_some_and(|row| {
                row.links
                    .iter()
                    .any(|(a, b, _)| *a <= pos.col && pos.col < *b)
                    || row
                        .web_links
                        .iter()
                        .any(|(a, b, _)| *a <= pos.col && pos.col < *b)
            }) {
                return "pointer";
            }
        }
        return "text";
    }
    if contains(hits.areas.input, x, y) {
        "text"
    } else {
        "default"
    }
}
