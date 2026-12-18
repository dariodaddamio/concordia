use super::*;

impl Area {
    pub(in crate::tui) fn rect(self) -> Rect {
        Rect::new(self.x, self.y, self.width, self.height)
    }
}

impl From<Rect> for Area {
    fn from(rect: Rect) -> Self {
        Self::new(rect.x, rect.y, rect.width, rect.height)
    }
}

impl Contains for Rect {
    fn contains_at(self, x: u16, y: u16) -> bool {
        self.contains(Position::new(x, y))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub(in crate::tui) enum Drag {
    #[default]
    None,
    Transcript,
    Scrollbar(u16),
    Input,
}

#[derive(Default, Clone, Copy)]
pub(in crate::tui) struct Areas {
    pub(in crate::tui) header_home: Option<Rect>,
    pub(in crate::tui) header_provider: Option<Rect>,
    pub(in crate::tui) header_model: Option<Rect>,
    pub(in crate::tui) header_effort: Option<Rect>,
    pub(in crate::tui) header_dropdown: Option<Rect>,
    pub(in crate::tui) header_credits: Option<Rect>,
    pub(in crate::tui) header_email: Option<Rect>,
    pub(in crate::tui) header_attention: Option<Rect>,
    pub(in crate::tui) home_documentation: Option<Rect>,
    pub(in crate::tui) transcript: Rect,
    pub(in crate::tui) transcript_rail: Rect,
    pub(in crate::tui) input: Rect,
    pub(in crate::tui) bottom_button: Rect,
    pub(in crate::tui) footer: Rect,
    pub(in crate::tui) run_cancel: Rect,
    pub(in crate::tui) idle_notice: Option<Rect>,
    pub(in crate::tui) permissions: Rect,
    pub(in crate::tui) permissions_popup: Rect,
    pub(in crate::tui) trust_anchor: Option<Rect>,
    pub(in crate::tui) pinned_card: Option<(Rect, usize)>,
    pub(in crate::tui) modal_close: Option<(Rect, modal::Target)>,
    pub(in crate::tui) input_text_w: usize,
    pub(in crate::tui) palette: Rect,
    pub(in crate::tui) agents_list: Option<Rect>,
}

#[derive(Default)]
pub(in crate::tui) struct ClickTracker {
    pub(in crate::tui) last: Option<(u16, u16, Instant, u8)>,
}

impl ClickTracker {
    pub(in crate::tui) fn register(&mut self, x: u16, y: u16, now: Instant) -> u8 {
        let n = match self.last {
            Some((lx, ly, at, n))
                if lx == x && ly == y && now.duration_since(at) <= MULTI_CLICK =>
            {
                n % 3 + 1
            }
            _ => 1,
        };
        self.last = Some((x, y, now, n));
        n
    }
}

#[derive(Default)]
pub(in crate::tui) struct Hits {
    pub(in crate::tui) areas: Areas,
    pub(in crate::tui) header_email_pressed: bool,
    pub(in crate::tui) header_home_pressed: bool,
    pub(in crate::tui) header_provider_pressed: bool,
    pub(in crate::tui) header_model_pressed: bool,
    pub(in crate::tui) header_effort_pressed: bool,
    pub(in crate::tui) header_dropdown: Option<Rect>,
    pub(in crate::tui) header_attention_pressed: bool,
    pub(in crate::tui) home_documentation_pressed: bool,
    pub(in crate::tui) permissions_pressed: bool,
    pub(in crate::tui) permission_rows: Vec<(Rect, usize)>,
    pub(in crate::tui) picker_rows: Vec<(Rect, usize)>,
    pub(in crate::tui) permission_row_pressed: Option<usize>,
    pub(in crate::tui) card_header_pressed: Option<usize>,
    pub(in crate::tui) header_credits_pressed: bool,
    pub(in crate::tui) idle_notice_pressed: bool,
    pub(in crate::tui) drag: Drag,
    pub(in crate::tui) file_click: Option<transcript::Pos>,
    pub(in crate::tui) clicks: ClickTracker,
    pub(in crate::tui) modal_close_pressed: Option<modal::Target>,
    pub(in crate::tui) tab_drag: Option<(usize, usize)>,
    pub(in crate::tui) tab_hits: Vec<Rect>,
    pub(in crate::tui) tab_close_hits: Vec<Rect>,
    pub(in crate::tui) tab_rename_hit: Option<Rect>,
    pub(in crate::tui) settings_tab_areas: Vec<(Rect, usize)>,
    pub(in crate::tui) settings_row_areas: Vec<(Rect, usize)>,
    pub(in crate::tui) inbox_row_areas: Vec<(Rect, usize)>,
    pub(in crate::tui) inbox_detail: inbox_ui::DetailGeometry,
    pub(in crate::tui) activity_render_lines: Vec<Line<'static>>,
    pub(in crate::tui) activity_render_width: usize,
    pub(in crate::tui) activity_render_selected: usize,
    pub(in crate::tui) activity_render_matches: Vec<activity::Match>,
    pub(in crate::tui) activity_render_dirty: bool,
    pub(in crate::tui) activity_file_targets: Vec<(Rect, crate::file_links::Candidate)>,
    pub(in crate::tui) chatref_targets: Vec<(Area, usize)>,
    pub(in crate::tui) image_targets: Vec<(Area, usize, bool)>,
    pub(in crate::tui) question_targets: Vec<(Area, usize)>,
    pub(in crate::tui) related_file_targets: Vec<(Area, usize)>,
    pub(in crate::tui) queue_rects: Vec<(Area, usize)>,
    pub(in crate::tui) queue_send_targets: Vec<(Area, usize)>,
    pub(in crate::tui) queue_edit_rect: Option<(Area, usize)>,
    pub(in crate::tui) queue_edit_scroll: usize,
    pub(in crate::tui) worker_rects: Vec<(Area, u32)>,
    pub(in crate::tui) worker_input_targets: Vec<(Area, usize)>,
    pub(in crate::tui) worker_input_scroll: usize,
    pub(in crate::tui) worker_input_max_scroll: usize,
    pub(in crate::tui) worker_viewer_max_scroll: usize,
    pub(in crate::tui) worker_viewer_missing: bool,
    pub(in crate::tui) worker_goal_visible: bool,
    pub(in crate::tui) question_page: usize,
    pub(in crate::tui) picker_offset: usize,
    pub(in crate::tui) picker_kind: Option<PickerKind>,
    pub(in crate::tui) usage_cols: usize,
    pub(in crate::tui) usage_offset: usize,
    pub(in crate::tui) update_rows: usize,
    pub(in crate::tui) update_view: usize,
    pub(in crate::tui) palette_selected: usize,
    pub(in crate::tui) input_scroll: usize,
    pub(in crate::tui) input_scroll_anchor: Option<(u64, usize, usize, usize)>,
    pub(in crate::tui) footer_left: String,
    pub(in crate::tui) landing_titles: Option<(Instant, Vec<String>, Vec<Vec<String>>)>,
    pub(in crate::tui) landing_chats_area: Area,
    pub(in crate::tui) landing_library_controls: [Area; 4],
    pub(in crate::tui) landing_list_top: usize,
    pub(in crate::tui) transcript_view: transcript::TranscriptView,
    pub(in crate::tui) transcript_content_height: usize,
    pub(in crate::tui) transcript_viewport_height: usize,
    pub(in crate::tui) transcript_offset: usize,
    pub(in crate::tui) tip_limiter: Option<tips::RateLimiter>,
    pub(in crate::tui) native_draws: Vec<(Area, Arc<image::RgbaImage>)>,
    pub(in crate::tui) workspace_panes: Vec<workspace::Pane>,
}
