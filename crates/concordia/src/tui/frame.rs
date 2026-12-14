use super::*;
#[cfg(test)]
use ratatui::backend::Backend;

pub(in crate::tui) fn prepare(f: &mut Frame, app: &mut App, _hits: &mut Hits) {
    settings::refresh_if_stale(app);
    app.sync_needs_you();
    inbox_ui::sync(app);
    app.refresh_chat_view();
    app.refresh_model_label();
    raster::close_if_foreign(app);
    let screen = draw::screen_area(f.area(), app);
    let (chat_area, _) = worker_panel::split(screen, app.worker_panel_open);
    workspace::layout(app, chat_area);
    if app.local_terminal.visible() {
        let terminal_area = f.area();
        local_terminal::resize(
            app,
            Rect::new(
                terminal_area.x,
                terminal_area.y + 1,
                terminal_area.width,
                terminal_area.height.saturating_sub(1),
            ),
        );
    }
}

pub(in crate::tui) fn apply_draw_state(app: &mut App, hits: &Hits) {
    workers::apply_measurement(app, hits);
    let scroll = app.view.scroll;
    app.view.replace_content_from(&hits.transcript_view);
    app.view.set_scroll_intent(scroll);
    app.input_scroll = hits.input_scroll;
    app.input_scroll_anchor = hits.input_scroll_anchor;
    if !hits.footer_left.is_empty() {
        app.footer_left = hits.footer_left.clone();
    }
    if app
        .picker
        .as_ref()
        .is_some_and(|picker| picker.kind == PickerKind::Usage)
        && hits.usage_cols > 0
    {
        if let Some(picker) = app.picker.as_mut() {
            picker.usage_cols = hits.usage_cols;
        }
    }
}

#[cfg(test)]
pub(in crate::tui) fn draw_test_frame<B: Backend>(
    terminal: &mut Terminal<B>,
    app: &mut App,
    hits: &mut Hits,
) {
    terminal
        .draw(|f| {
            raster::begin_frame(hits);
            prepare(f, app, hits);
            super::draw_ui(f, &*app, hits);
        })
        .unwrap();
    apply_draw_state(app, hits);
}
