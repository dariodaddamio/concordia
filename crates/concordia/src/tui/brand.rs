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
    for bullet in home_highlights() {
        let rows = super::draw::update_rows(
            &crate::update::PreviewLine::Bullet(bullet.clone()),
            usize::from(text.width),
        );
        if lines.len() + rows.len() > usize::from(text.height) {
            break;
        }
        lines.extend(rows);
    }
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
        crate::update::build_news()
            .into_iter()
            .flat_map(|section| section.bullets)
            .take(3)
            .collect()
    })
}
