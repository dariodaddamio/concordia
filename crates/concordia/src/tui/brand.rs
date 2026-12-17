use super::*;
use std::sync::{Arc, OnceLock};

pub(super) fn portrait() -> Option<Arc<image::RgbaImage>> {
    static PORTRAIT: OnceLock<Option<Arc<image::RgbaImage>>> = OnceLock::new();
    PORTRAIT
        .get_or_init(|| {
            image::load_from_memory_with_format(
                include_bytes!("../../assets/concordia.png"),
                image::ImageFormat::Png,
            )
            .ok()
            .map(|image| Arc::new(image.into_rgba8()))
        })
        .clone()
}

pub(super) fn draw(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) -> Rect {
    if area.width < 76 || area.height < 24 {
        return area;
    }
    let Some(pixels) = portrait() else {
        return area;
    };
    let hero = Rect::new(area.x + 1, area.y + 1, 14, 7);
    raster::draw_brand(f, hero, app, hits, pixels);
    let text = Rect::new(
        hero.right() + 2,
        hero.y,
        area.width.saturating_sub(18),
        hero.height,
    );
    let mut lines = vec![Line::from(Span::styled(
        "Concordia",
        Style::default()
            .fg(Color::Yellow)
            .add_modifier(Modifier::BOLD),
    ))];
    lines.push(Line::from(Span::styled(
        "What's new · /whats-new",
        Style::default()
            .fg(Color::Cyan)
            .add_modifier(Modifier::BOLD),
    )));
    lines.extend(home_highlights().iter().map(|bullet| {
        Line::styled(
            super::draw::ellipsis(bullet, usize::from(text.width)),
            Style::default().fg(Color::Gray),
        )
    }));
    hits.areas.home_documentation = push_documentation(&mut lines, text);
    lines.push(Line::from("F1  Shortcuts"));
    f.render_widget(Paragraph::new(lines), text);
    Rect::new(
        area.x,
        area.y + 8,
        area.width,
        area.height.saturating_sub(8),
    )
}

fn home_highlights() -> &'static [String] {
    static HIGHLIGHTS: OnceLock<Vec<String>> = OnceLock::new();
    HIGHLIGHTS.get_or_init(|| {
        crate::update::changelog_sections(include_str!("../../../../CHANGELOG.md"))
            .into_iter()
            .filter_map(|section| section.bullets.into_iter().next())
            .take(3)
            .map(|bullet| format!("· {bullet}"))
            .collect()
    })
}

pub(super) fn push_documentation(lines: &mut Vec<Line<'_>>, area: Rect) -> Option<Rect> {
    const LABEL: &str = "Documentation";
    let row = lines.len();
    lines.push(Line::from(Span::styled(
        LABEL,
        Style::default()
            .fg(Color::Cyan)
            .add_modifier(Modifier::UNDERLINED),
    )));
    (row < usize::from(area.height) && usize::from(area.width) >= LABEL.len())
        .then(|| Rect::new(area.x, area.y + row as u16, LABEL.len() as u16, 1))
}
