use super::*;
use image::ImageDecoder;
use ratatui::widgets::Wrap;
use sha2::{Digest, Sha256};
use std::io::Read;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

#[path = "document_preview.rs"]
mod documents;

const EDGE: u32 = 4096;
const PIXELS: u64 = 16_000_000;
const THUMB: u32 = 256;
const INLINE_EDGE: u32 = 512;
const CACHE: usize = 8;
const CACHE_BYTES: usize = 64 * 1024 * 1024;

struct Thumbnail {
    hash: String,
    page: u32,
    pages: u32,
    width: u32,
    height: u32,
    pixels: Arc<image::RgbaImage>,
    original: Arc<image::RgbaImage>,
    animation: Option<Arc<Animation>>,
}

struct Animation {
    width: u32,
    height: u32,
    frames: Vec<AnimationFrame>,
}

struct AnimationFrame {
    original: Arc<image::RgbaImage>,
    pixels: Arc<image::RgbaImage>,
    delay: Duration,
}

impl Thumbnail {
    fn animation_page(&self, page: u32) -> Option<Thumbnail> {
        let animation = self.animation.as_ref()?;
        let frame = animation.frames.get(page as usize)?;
        Some(Thumbnail {
            hash: self.hash.clone(),
            page,
            pages: self.pages,
            width: self.width,
            height: self.height,
            pixels: frame.pixels.clone(),
            original: frame.original.clone(),
            animation: Some(animation.clone()),
        })
    }
}
struct View {
    inline: bool,
    page: u32,
    snapshot: Option<String>,
    path: PathBuf,
    conversation: String,
    result: Option<Result<Arc<Thumbnail>, String>>,
}
struct Job {
    rx: std::sync::mpsc::Receiver<Result<Thumbnail, String>>,
    cancelled: Arc<AtomicBool>,
}
#[derive(Default)]
pub(super) struct State {
    pub native: bool,
    view: Option<View>,
    job: Option<Job>,
    cache: std::collections::VecDeque<Arc<Thumbnail>>,
    preview_errors: std::collections::VecDeque<(String, String)>,
}
impl State {
    pub fn active(&self) -> bool {
        self.view.as_ref().is_some_and(|view| !view.inline)
    }
    pub fn close(&mut self) {
        self.view = None;
        if let Some(job) = &self.job {
            job.cancelled.store(true, Ordering::Relaxed);
        }
    }
    pub fn poll(&mut self) -> bool {
        let Some(job) = &self.job else { return false };
        let result = match job.rx.try_recv() {
            Ok(result) => result,
            Err(std::sync::mpsc::TryRecvError::Empty) => return false,
            Err(_) => Err("Image decoder stopped; use the system viewer".into()),
        };
        let cancelled = job.cancelled.load(Ordering::Relaxed);
        self.job = None;
        if cancelled {
            return false;
        }
        if let (Err(error), Some(hash)) = (
            &result,
            self.view.as_ref().and_then(|view| view.snapshot.as_ref()),
        ) {
            self.preview_errors.retain(|(old, _)| old != hash);
            self.preview_errors.push_back((hash.clone(), error.clone()));
            while self.preview_errors.len() > CACHE {
                self.preview_errors.pop_front();
            }
        }
        let result = result.map(|thumb| {
            if let Some(index) = self
                .cache
                .iter()
                .position(|old| old.hash == thumb.hash && old.page == thumb.page)
            {
                let old = self.cache.remove(index).unwrap();
                if old.original.len() >= thumb.original.len() {
                    old
                } else {
                    Arc::new(thumb)
                }
            } else {
                Arc::new(thumb)
            }
        });
        if let Ok(thumb) = &result {
            self.preview_errors.retain(|(hash, _)| hash != &thumb.hash);
            self.cache.push_back(thumb.clone());
            while self.cache.len() > 1
                && (self.cache.len() > CACHE
                    || self
                        .cache
                        .iter()
                        .map(|image| {
                            image.original.len()
                                + image.pixels.len()
                                + image.animation.as_ref().map_or(0, |animation| {
                                    animation
                                        .frames
                                        .iter()
                                        .map(|frame| frame.original.len() + frame.pixels.len())
                                        .sum()
                                })
                        })
                        .sum::<usize>()
                        > CACHE_BYTES)
            {
                self.cache.pop_front();
            }
        }
        if let Some(view) = &mut self.view {
            view.result = Some(result);
        }
        true
    }
}
impl Drop for State {
    fn drop(&mut self) {
        self.close();
    }
}

const GIF_FRAMES: usize = 120;
const GIF_TOTAL_PIXELS: u64 = 16_000_000;

fn gif_animation(bytes: &[u8], cancelled: &AtomicBool) -> Result<Animation, String> {
    use image::AnimationDecoder;
    let mut decoder = image::codecs::gif::GifDecoder::new(std::io::Cursor::new(bytes))
        .map_err(|error| format!("GIF cannot be decoded: {error}"))?;
    let (width, height) = decoder.dimensions();
    let pixels = u64::from(width) * u64::from(height);
    if pixels == 0 || pixels > GIF_TOTAL_PIXELS {
        return Err("GIF canvas exceeds the preview pixel limit".into());
    }
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(EDGE);
    limits.max_image_height = Some(EDGE);
    limits.max_alloc = Some(96 * 1024 * 1024);
    decoder
        .set_limits(limits)
        .map_err(|error| format!("GIF exceeds preview limits: {error}"))?;
    let mut frames = Vec::new();
    let mut decoder = decoder.into_frames();
    let allowed = GIF_FRAMES.min((GIF_TOTAL_PIXELS / pixels) as usize);
    let mut inspect = gif::DecodeOptions::new();
    inspect.check_frame_consistency(true);
    inspect.skip_frame_decoding(true);
    let mut inspect = inspect
        .read_info(std::io::Cursor::new(bytes))
        .map_err(|error| format!("GIF cannot be decoded: {error}"))?;
    let mut count = 0;
    while count < allowed {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Preview cancelled".into());
        }
        if inspect
            .next_frame_info()
            .map_err(|error| format!("GIF frame exceeds its canvas: {error}"))?
            .is_none()
        {
            break;
        }
        count += 1;
    }
    for _ in 0..count {
        if cancelled.load(Ordering::Relaxed) {
            return Err("Preview cancelled".into());
        }
        let Some(frame) = decoder.next() else { break };
        let frame = frame.map_err(|error| format!("GIF cannot be decoded: {error}"))?;
        let (numer_ms, denom) = frame.delay().numer_denom_ms();
        let delay = if numer_ms < 20 * denom {
            Duration::from_millis(100)
        } else {
            Duration::from_nanos(u64::from(numer_ms) * 1_000_000 / u64::from(denom))
        };
        let frame = frame.into_buffer();
        let original = if frame.width() > INLINE_EDGE || frame.height() > INLINE_EDGE {
            thumbnail_to_fit(&frame, INLINE_EDGE)
        } else {
            frame
        };
        let pixels = thumbnail_to_fit(&original, THUMB);
        frames.push(AnimationFrame {
            original: Arc::new(original),
            pixels: Arc::new(pixels),
            delay,
        });
    }
    if frames.is_empty() {
        return Err("GIF has no frames".into());
    }
    Ok(Animation {
        width,
        height,
        frames,
    })
}

fn thumbnail_to_fit(image: &image::RgbaImage, edge: u32) -> image::RgbaImage {
    let (width, height) = image.dimensions();
    let longest = width.max(height);
    let edge = edge.min(longest);
    let width = (width * edge / longest).max(1);
    let height = (height * edge / longest).max(1);
    image::imageops::thumbnail(image, width, height)
}

fn decode(
    path: &Path,
    expected: Option<&str>,
    cached: &[Arc<Thumbnail>],
    cancelled: &AtomicBool,
    page: u32,
) -> Result<Thumbnail, String> {
    let before = std::fs::metadata(path).map_err(|_| "Image file is unavailable")?;
    if !before.is_file() {
        return Err("Preview requires a regular image file".into());
    }
    let pdf = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    let svg = path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("svg"));
    let bytes = if pdf {
        use std::io::Read;
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(|e| e.to_string())?
            .take(crate::attachments::MAX_PDF_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() > crate::attachments::MAX_PDF_BYTES {
            return Err("PDF preview limit is 8 MiB".into());
        }
        bytes
    } else if svg {
        crate::attachments::read_svg(path)?
    } else {
        let mut bytes = Vec::new();
        std::fs::File::open(path)
            .map_err(|e| format!("Image file unavailable: {e}"))?
            .take(crate::attachments::MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Image file read failed: {e}"))?;
        if bytes.len() > crate::attachments::MAX_BYTES {
            return Err("Image preview limit is 4 MiB".into());
        }
        bytes
    };
    decode_bytes(bytes, pdf, svg, expected, cached, cancelled, page)
}

fn decode_bytes(
    bytes: Vec<u8>,
    pdf: bool,
    svg: bool,
    expected: Option<&str>,
    cached: &[Arc<Thumbnail>],
    cancelled: &AtomicBool,
    page: u32,
) -> Result<Thumbnail, String> {
    let hash = format!("{:x}", Sha256::digest(&bytes));
    if expected.is_some_and(|expected| expected != hash) {
        return Err("Attachment snapshot changed; preview refused".into());
    }
    if cancelled.load(Ordering::Relaxed) {
        return Err("Preview cancelled".into());
    }
    if let Some(old) = cached.iter().find(|old| {
        old.hash == hash
            && old.page == page
            && (old.animation.is_some() || old.original.dimensions() == (old.width, old.height))
    }) {
        return Ok(Thumbnail {
            hash,
            page: old.page,
            pages: old.pages,
            width: old.width,
            height: old.height,
            pixels: old.pixels.clone(),
            original: old.original.clone(),
            animation: old.animation.clone(),
        });
    }
    if !pdf
        && !svg
        && image::guess_format(&bytes).is_ok_and(|format| format == image::ImageFormat::Gif)
    {
        let animation = Arc::new(gif_animation(&bytes, cancelled)?);
        let frame = animation
            .frames
            .get(page as usize)
            .ok_or("GIF frame unavailable")?;
        return Ok(Thumbnail {
            hash,
            page,
            pages: animation.frames.len() as u32,
            width: animation.width,
            height: animation.height,
            pixels: frame.pixels.clone(),
            original: frame.original.clone(),
            animation: Some(animation),
        });
    }
    let (image, pages) = if pdf {
        let (pixels, pages) = documents::pdf(&bytes, page)?;
        (image::DynamicImage::ImageRgba8(pixels), pages)
    } else if svg {
        (image::DynamicImage::ImageRgba8(documents::svg(&bytes)?), 1)
    } else {
        {
            let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes))
                .with_guessed_format()
                .map_err(|_| "Unknown image format")?;
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(EDGE);
            limits.max_image_height = Some(EDGE);
            limits.max_alloc = Some(96 * 1024 * 1024);
            reader.limits(limits);
            let decoder = reader
                .into_decoder()
                .map_err(|error| format!("Image cannot be decoded: {error}"))?;
            let (width, height) = decoder.dimensions();
            if width == 0
                || height == 0
                || u64::from(width) * u64::from(height) > PIXELS
                || decoder.total_bytes() > 64 * 1024 * 1024
            {
                return Err(
                    "Image exceeds preview limits (4096 per edge / 16 megapixels / 64 MiB pixels)"
                        .into(),
                );
            }
            let image = image::DynamicImage::from_decoder(decoder)
                .map_err(|error| format!("Image cannot be decoded: {error}"))?;
            (image, 1)
        }
    };
    let (width, height) = (image.width(), image.height());
    if cancelled.load(Ordering::Relaxed) {
        return Err("Preview cancelled".into());
    }
    let pixels = image.thumbnail(THUMB, THUMB).to_rgba8();
    let original = Arc::new(image.into_rgba8());
    Ok(Thumbnail {
        hash,
        page,
        pages,
        width,
        height,
        pixels: Arc::new(pixels),
        original,
        animation: None,
    })
}
impl App {
    pub(super) fn start_raster(&mut self, path: PathBuf, expected: Option<String>) {
        self.start_raster_mode(path, expected, false, 0);
    }

    pub(super) fn start_raster_in_pane(&mut self, path: PathBuf) {
        self.start_raster_mode(path, None, true, 0);
    }
    pub(super) fn ensure_inline_raster(&mut self) {
        if self.raster.active() || self.inbox_view.is_some() {
            return;
        }
        let first = self.images.draft.iter().find_map(|attachment| {
            if let crate::attachments::Attachment::Image(image) = attachment {
                (!self
                    .raster
                    .cache
                    .iter()
                    .any(|cached| cached.hash == image.sha256)
                    && !self
                        .raster
                        .preview_errors
                        .iter()
                        .any(|(hash, _)| hash == &image.sha256))
                .then(|| image.clone())
            } else {
                None
            }
        });
        let Some(image) = first else {
            if !self
                .images
                .draft
                .iter()
                .any(|item| matches!(item, crate::attachments::Attachment::Image(_)))
                && self.raster.view.as_ref().is_some_and(|view| view.inline)
            {
                self.raster.close();
            }
            return;
        };
        if self.raster.view.as_ref().is_some_and(|view| {
            view.inline
                && view.snapshot.as_deref() == Some(&image.sha256)
                && view.conversation == self.deleg.d.conversation_id()
        }) {
            return;
        }
        self.raster.close();
        self.start_raster_mode(image.path, Some(image.sha256), true, 0);
    }
    fn start_raster_mode(
        &mut self,
        path: PathBuf,
        expected: Option<String>,
        inline: bool,
        page: u32,
    ) {
        self.start_raster_job(path, expected, inline, page, None);
    }

    pub(super) fn start_inbox_raster(&mut self, path: PathBuf, bytes: Vec<u8>) {
        self.start_raster_job(path, None, true, 0, Some(bytes));
    }

    fn start_raster_job(
        &mut self,
        path: PathBuf,
        expected: Option<String>,
        inline: bool,
        page: u32,
        source: Option<Vec<u8>>,
    ) {
        self.raster.poll();
        if let Some(job) = self.raster.job.take() {
            job.cancelled.store(true, Ordering::Relaxed);
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let cancelled = Arc::new(AtomicBool::new(false));
        self.raster.view = Some(View {
            inline,
            page,
            snapshot: expected.clone(),
            path: path.clone(),
            conversation: self.deleg.d.conversation_id().into(),
            result: None,
        });
        self.raster.job = Some(Job {
            rx,
            cancelled: cancelled.clone(),
        });
        let cached = self.raster.cache.iter().cloned().collect::<Vec<_>>();
        std::thread::spawn(move || {
            let result = match source {
                Some(bytes) => decode_bytes(bytes, false, false, None, &cached, &cancelled, page),
                None => decode(&path, expected.as_deref(), &cached, &cancelled, page),
            }
            .map(|mut image| {
                if inline
                    && image.animation.is_none()
                    && (image.width > INLINE_EDGE || image.height > INLINE_EDGE)
                {
                    image.original = Arc::new(thumbnail_to_fit(&image.original, INLINE_EDGE));
                }
                image
            });
            let _ = tx.send(result);
        });
    }
}
impl App {
    pub(super) fn step_inline_page(&mut self, delta: i64) -> bool {
        if self.raster.job.is_some() {
            return false;
        }
        let Some(view) = self.raster.view.as_ref().filter(|view| view.inline) else {
            return false;
        };
        let pages = view
            .result
            .as_ref()
            .and_then(|r| r.as_ref().ok())
            .map_or(1, |thumb| i64::from(thumb.pages));
        if pages < 2 {
            return false;
        }
        let next = (i64::from(view.page) + delta).rem_euclid(pages) as u32;
        if self.show_animation_page(next) {
            return true;
        }
        let view = self.raster.view.as_ref().unwrap();
        let (path, snapshot, previous) = (
            view.path.clone(),
            view.snapshot.clone(),
            view.result.clone(),
        );
        self.start_raster_mode(path, snapshot, true, next);
        if let Some(view) = self.raster.view.as_mut() {
            view.result = previous;
        }
        true
    }

    pub(super) fn inline_page(&self) -> Option<(u32, u32)> {
        let thumb = self.raster.view.as_ref()?.result.as_ref()?.as_ref().ok()?;
        Some((thumb.page, thumb.pages))
    }

    #[cfg(test)]
    pub(super) fn inline_frame_pixels(&self) -> Option<(u32, u32)> {
        let thumb = self.raster.view.as_ref()?.result.as_ref()?.as_ref().ok()?;
        Some(thumb.original.dimensions())
    }

    fn show_animation_page(&mut self, page: u32) -> bool {
        let Some(view) = self.raster.view.as_mut() else {
            return false;
        };
        let Some(frame) = view
            .result
            .as_ref()
            .and_then(|r| r.as_ref().ok())
            .and_then(|thumb| thumb.animation_page(page))
        else {
            return false;
        };
        view.page = page;
        view.result = Some(Ok(Arc::new(frame)));
        true
    }

    pub(super) fn inline_frame_delay(&self) -> Option<Duration> {
        let thumb = self.raster.view.as_ref()?.result.as_ref()?.as_ref().ok()?;
        thumb
            .animation
            .as_ref()?
            .frames
            .get(thumb.page as usize)
            .map(|frame| frame.delay)
    }

    pub(super) fn inline_decoding(&self) -> bool {
        self.raster.job.is_some()
    }
}

pub(super) fn key(app: &mut App, key: &KeyEvent) -> bool {
    if app.raster.view.is_none() {
        return false;
    }
    let inline = app.raster.view.as_ref().is_some_and(|view| view.inline);
    if inline
        && !matches!(
            key.code,
            KeyCode::Esc | KeyCode::Left | KeyCode::Right | KeyCode::PageUp | KeyCode::PageDown
        )
    {
        return false;
    }
    if worker_input::active(app) {
        return false;
    }
    if app
        .raster
        .view
        .as_ref()
        .is_some_and(|view| view.conversation != app.deleg.d.conversation_id())
    {
        app.raster.close();
        return true;
    }
    match key.code {
        KeyCode::Esc => app.raster.close(),
        KeyCode::Left | KeyCode::Right | KeyCode::PageUp | KeyCode::PageDown
            if app.raster.job.is_none() =>
        {
            let view = app.raster.view.as_ref().unwrap();
            let pages = view
                .result
                .as_ref()
                .and_then(|r| r.as_ref().ok())
                .map_or(1, |t| t.pages);
            let page = if matches!(key.code, KeyCode::Left | KeyCode::PageUp) {
                view.page.saturating_sub(1)
            } else {
                (view.page + 1).min(pages.saturating_sub(1))
            };
            if page != view.page {
                let (path, snapshot) = (view.path.clone(), view.snapshot.clone());
                if !app.show_animation_page(page) {
                    app.start_raster_mode(path, snapshot, inline, page);
                }
            }
        }
        KeyCode::Char('e' | 'E') => {
            let path = app
                .raster
                .view
                .as_ref()
                .unwrap()
                .path
                .to_string_lossy()
                .into_owned();
            app.raster.close();
            app.open_host_target(path.strip_prefix(r"\\?\").unwrap_or(&path).into(), "image");
        }
        _ => {}
    }
    true
}

pub(super) fn close_if_foreign(app: &mut App) {
    if app
        .raster
        .view
        .as_ref()
        .is_some_and(|view| view.conversation != app.deleg.d.conversation_id())
    {
        app.raster.close();
    }
}

pub(super) fn draw(f: &mut Frame, app: &App, hits: &mut Hits) {
    let Some(view) = &app.raster.view else { return };
    if view.conversation != app.deleg.d.conversation_id() {
        return;
    }
    hits.native_draws.clear();
    let area = f.area();
    f.render_widget(Clear, area);
    let block = Block::bordered().title(" File preview | Esc back | E system viewer ");
    let inner = block.inner(area);
    f.render_widget(block, area);
    if let Some(rect) = modal::draw_close_button(f, area) {
        hits.areas.modal_close = Some((rect, modal::Target::Raster));
    }
    let title = view.path.to_string_lossy();
    f.render_widget(
        Paragraph::new(title.as_ref()),
        Rect {
            height: inner.height.min(1),
            ..inner
        },
    );
    let content = Rect {
        y: inner.y.saturating_add(2),
        height: inner.height.saturating_sub(4),
        ..inner
    };
    let Some(result) = &view.result else {
        f.render_widget(Paragraph::new("Preparing bounded file preview…"), content);
        return;
    };
    let thumb = match result {
        Ok(thumb) => thumb,
        Err(error) => {
            f.render_widget(
                Paragraph::new(error.as_str()).wrap(Wrap { trim: false }),
                content,
            );
            return;
        }
    };
    paint_view(f, content, thumb, app, hits);
    let footer = format!(
        "{} × {} · SHA-256 {} · {}",
        thumb.width,
        thumb.height,
        &thumb.hash[..12],
        if thumb.pages > 1 {
            format!(
                "Page {} / {} | Left/Right or PgUp/PgDn",
                view.page + 1,
                thumb.pages
            )
        } else {
            "preview".into()
        }
    );
    f.render_widget(
        Paragraph::new(footer),
        Rect {
            y: inner.y + inner.height.saturating_sub(1),
            height: inner.height.min(1),
            ..inner
        },
    );
}

pub(super) fn draw_file_pane(f: &mut Frame, area: Rect, app: &App, path: &Path) {
    let Some(view) = &app.raster.view else { return };
    if !view.inline || !same_preview_path(&view.path, path) || area.width < 3 || area.height < 4 {
        return;
    }
    let content = Rect {
        x: area.x.saturating_add(1),
        y: area.y.saturating_add(2),
        width: area.width.saturating_sub(2),
        height: area.height.saturating_sub(4),
    };
    f.render_widget(Clear, content);
    let Some(result) = &view.result else {
        f.render_widget(Paragraph::new("Preparing bounded file preview…"), content);
        return;
    };
    let thumb = match result {
        Ok(thumb) => thumb,
        Err(error) => {
            f.render_widget(
                Paragraph::new(error.as_str()).wrap(Wrap { trim: false }),
                content,
            );
            return;
        }
    };
    paint(f, content, thumb, app.no_color);
    f.render_widget(
        Paragraph::new(format!(
            "Image preview · {} × {}",
            thumb.width, thumb.height
        ))
        .style(Style::default().fg(Color::DarkGray)),
        Rect {
            x: content.x,
            y: content.y,
            width: content.width,
            height: 1,
        },
    );
    if thumb.pages > 1 {
        f.render_widget(
            Paragraph::new(format!(
                "Page {} / {} | Left/Right or PgUp/PgDn",
                view.page + 1,
                thumb.pages
            )),
            Rect {
                x: area.x + 1,
                y: area.bottom().saturating_sub(2),
                width: area.width.saturating_sub(2),
                height: 1,
            },
        );
    }
}

pub(super) fn painted_rect(app: &App, path: &Path, content: Rect) -> Option<(Rect, u32, u32)> {
    let view = app.raster.view.as_ref()?;
    if !view.inline || !same_preview_path(&view.path, path) {
        return None;
    }
    let thumb = view.result.as_ref()?.as_ref().ok()?;
    let (pw, ph) = (thumb.pixels.width(), thumb.pixels.height());
    if pw == 0 || ph == 0 || content.width == 0 || content.height == 0 {
        return None;
    }
    let scale = (f64::from(content.width) / f64::from(pw))
        .min(f64::from(content.height) * 2.0 / f64::from(ph));
    let w = ((f64::from(pw) * scale).floor() as u16).min(content.width);
    let h = ((f64::from(ph) * scale / 2.0).floor() as u16).min(content.height);
    Some((
        Rect::new(
            content.x + (content.width - w) / 2,
            content.y + (content.height - h) / 2,
            w,
            h,
        ),
        thumb.width,
        thumb.height,
    ))
}

fn same_preview_path(left: &Path, right: &Path) -> bool {
    fn normalized(path: &Path) -> String {
        path.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .replace('/', "\\")
            .to_ascii_lowercase()
    }
    normalized(left) == normalized(right)
}

#[cfg(test)]
pub(super) fn draw_inline(f: &mut Frame, area: Rect, app: &App, hits: &mut Hits) {
    if area.height == 0 || area.width == 0 {
        return;
    }
    let first = app.images.draft.iter().find_map(|attachment| {
        if let crate::attachments::Attachment::Image(image) = attachment {
            Some(image)
        } else {
            None
        }
    });
    let Some(image) = first else { return };
    f.render_widget(
        Paragraph::new(format!(" Preview · {} · click to enlarge", image.name))
            .style(Style::default().fg(Color::Cyan)),
        Rect { height: 1, ..area },
    );
    let content = Rect {
        y: area.y + 1,
        height: area.height.saturating_sub(1),
        ..area
    };
    draw_attachment(
        f,
        Rect {
            width: content.width.min(12),
            ..content
        },
        app,
        hits,
        image,
    );
}

pub(super) fn draw_attachment(
    f: &mut Frame,
    area: Rect,
    app: &App,
    hits: &mut Hits,
    image: &crate::attachments::Image,
) {
    if area.is_empty() {
        return;
    }
    if let Some(thumb) = app
        .raster
        .cache
        .iter()
        .find(|cached| cached.hash == image.sha256)
    {
        paint_view(f, area, thumb, app, hits);
    } else if let Some((_, error)) = app
        .raster
        .preview_errors
        .iter()
        .find(|(hash, _)| hash == &image.sha256)
    {
        f.render_widget(
            Paragraph::new(format!("Preview unavailable\n{error}"))
                .style(Style::default().fg(Color::DarkGray))
                .wrap(Wrap { trim: false }),
            area,
        );
    } else {
        f.render_widget(
            Paragraph::new("Preparing preview…").style(Style::default().fg(Color::DarkGray)),
            area,
        );
    }
}

pub(super) fn draw_brand(
    f: &mut Frame,
    area: Rect,
    app: &App,
    hits: &mut Hits,
    pixels: Arc<image::RgbaImage>,
) {
    static BRAND: std::sync::OnceLock<Thumbnail> = std::sync::OnceLock::new();
    let thumb = BRAND.get_or_init(|| Thumbnail {
        page: 0,
        pages: 1,
        hash: String::new(),
        width: pixels.width(),
        height: pixels.height(),
        pixels: pixels.clone(),
        original: pixels,
        animation: None,
    });
    paint_view(f, area, thumb, app, hits);
}

fn paint_view(f: &mut Frame, content: Rect, thumb: &Thumbnail, app: &App, hits: &mut Hits) {
    if app.raster.native && !app.no_color {
        let [red, green, blue] = super::theme::image_background();
        let marker = Color::Rgb(red, green, blue);
        for y in content.y..content.bottom() {
            for x in content.x..content.right() {
                f.buffer_mut()[(x, y)].reset();
                f.buffer_mut()[(x, y)].set_fg(marker).set_bg(marker);
            }
        }
        paint(f, content, thumb, false);
        hits.native_draws
            .push((content.into(), thumb.original.clone()));
        return;
    }
    paint(f, content, thumb, app.no_color);
}

pub(super) fn begin_frame(hits: &mut Hits) {
    hits.native_draws.clear();
}

pub(super) fn keep_clear_of(hits: &mut Hits, overlay: Rect) {
    hits.native_draws
        .retain(|(area, _)| !area.intersects(overlay.into()));
}

#[cfg(windows)]
pub(super) fn native_images(f: &mut Frame, hits: &Hits) -> Vec<super::native_window::RasterImage> {
    hits.native_draws
        .iter()
        .filter_map(|(area, pixels)| {
            let area = *area;
            let rect = area.rect();
            if area.is_empty() || rect.intersection(f.area()) != rect {
                return None;
            }
            let cleared = (area.y..area.bottom()).all(|y| {
                (area.x..area.right()).all(|x| f.buffer_mut()[(x, y)].symbol().trim().is_empty())
            });
            if cleared {
                return None;
            }
            Some(super::native_window::RasterImage {
                area: rect,
                pixels: pixels.clone(),
            })
        })
        .collect()
}

fn paint(f: &mut Frame, content: Rect, thumb: &Thumbnail, monochrome: bool) {
    let scale = (f64::from(content.width) / f64::from(thumb.pixels.width()))
        .min(f64::from(content.height) * 2.0 / f64::from(thumb.pixels.height()));
    let w = (f64::from(thumb.pixels.width()) * scale).floor() as u16;
    let h = (f64::from(thumb.pixels.height()) * scale / 2.0).floor() as u16;
    let w = w.min(content.width);
    let h = h.min(content.height);
    let top_gap = (content.height - h) / 2;
    for y in 0..h {
        for x in 0..w {
            let sample = |row: u32| {
                let px = thumb.pixels.get_pixel(
                    u32::from(x) * thumb.pixels.width() / u32::from(w.max(1)),
                    row.min(thumb.pixels.height() - 1),
                );
                let background = super::theme::image_background();
                let blend = |value: u8, backdrop: u8| {
                    ((u16::from(value) * u16::from(px[3])
                        + u16::from(backdrop) * (255 - u16::from(px[3])))
                        / 255) as u8
                };
                Color::Rgb(
                    blend(px[0], background[0]),
                    blend(px[1], background[1]),
                    blend(px[2], background[2]),
                )
            };
            let top = u32::from(y) * 2 * thumb.pixels.height() / u32::from(h.max(1) * 2);
            let bottom = (u32::from(y) * 2 + 1) * thumb.pixels.height() / u32::from(h.max(1) * 2);
            let cell = &mut f.buffer_mut()[(
                content.x + (content.width - w) / 2 + x,
                content.y + top_gap + y,
            )];
            if monochrome {
                let Color::Rgb(r, g, b) = sample(top) else {
                    continue;
                };
                let light =
                    (u32::from(r) * 2126 + u32::from(g) * 7152 + u32::from(b) * 722) / 10000;
                let symbols = [" ", ".", ":", "-", "=", "+", "*", "#", "%", "@"];
                cell.set_symbol(symbols[(light * 9 / 255) as usize]);
            } else {
                cell.set_symbol("▀")
                    .set_fg(sample(top))
                    .set_bg(sample(bottom));
            }
        }
    }
}

#[cfg(test)]
pub(super) fn fixture_proof(app: &mut App, dir: &Path) {
    app.raster.close();
    let settle = Instant::now() + Duration::from_secs(60);
    while app.raster.job.is_some() {
        app.raster.poll();
        assert!(Instant::now() < settle);
        std::thread::yield_now();
    }
    let path = dir.join("raster-preview.png");
    image::RgbaImage::from_pixel(12, 8, image::Rgba([200, 40, 90, 255]))
        .save(&path)
        .unwrap();
    let cancel = AtomicBool::new(false);
    let thumb = decode(&path, None, &[], &cancel, 0).unwrap();
    assert_eq!((thumb.width, thumb.height), (12, 8));
    assert!(decode(&path, Some("wrong"), &[], &cancel, 0).is_err());
    let hash = thumb.hash.clone();
    assert_eq!(
        decode(&path, Some(&hash), &[Arc::new(thumb)], &cancel, 0)
            .unwrap()
            .hash,
        hash
    );
    let huge = dir.join("too-wide.png");
    image::RgbaImage::new(EDGE + 1, 1).save(&huge).unwrap();
    assert!(decode(&huge, None, &[], &cancel, 0).is_err());
    let bad = dir.join("bad.png");
    std::fs::write(&bad, b"\x89PNG\r\n\x1a\nnot pixels").unwrap();
    assert!(decode(&bad, None, &[], &cancel, 0).is_err());
    let sharp = dir.join("sharp-pattern.png");
    image::RgbaImage::from_fn(512, 256, |x, y| {
        if (x + y) % 2 == 0 {
            image::Rgba([255, 255, 255, 255])
        } else {
            image::Rgba([0, 0, 0, 255])
        }
    })
    .save(&sharp)
    .unwrap();
    let sharp = decode(&sharp, None, &[], &cancel, 0).unwrap();
    assert_eq!(sharp.original.dimensions(), (512, 256));
    assert_eq!(sharp.original.get_pixel(1, 0).0, [0, 0, 0, 255]);
    assert_eq!(sharp.original.get_pixel(2, 0).0, [255, 255, 255, 255]);
    assert_eq!(sharp.pixels.dimensions(), (256, 128));
    app.editor.set_text("preview preserves this draft");
    app.start_raster(path.clone(), Some(hash));
    let deadline = Instant::now() + Duration::from_secs(60);
    while app.raster.job.is_some() {
        app.raster.poll();
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    let mut terminal = Terminal::new(ratatui::backend::TestBackend::new(80, 24)).unwrap();
    let mut hits = Hits::default();
    let no_color = app.no_color;
    app.no_color = false;
    terminal.draw(|f| draw(f, app, &mut hits)).unwrap();
    assert!(terminal
        .backend()
        .buffer()
        .content
        .iter()
        .any(|cell| cell.symbol() == "▀"));
    app.paste_text("should not alter draft");
    assert_eq!(app.editor.text(), "preview preserves this draft");
    let (close, target) = hits
        .areas
        .modal_close
        .expect("image viewer has a visible close control");
    assert!(target == modal::Target::Raster);
    assert_eq!(close.right(), terminal.backend().buffer().area.width - 1);
    assert_eq!(close.y, 0);
    for kind in [
        MouseEventKind::Down(MouseButton::Left),
        MouseEventKind::Up(MouseButton::Left),
    ] {
        super::handle_mouse(
            app,
            &mut hits,
            MouseEvent {
                kind,
                column: close.x + 1,
                row: close.y,
                modifiers: KeyModifiers::NONE,
            },
        );
    }
    assert!(!app.raster.active());
    assert_eq!(app.editor.text(), "preview preserves this draft");
    app.images.draft = vec![crate::attachments::Attachment::Image(
        crate::attachments::import(&app.state_root, &path).unwrap(),
    )];
    app.ensure_inline_raster();
    while app.raster.job.is_some() {
        app.raster.poll();
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    assert!(
        !app.raster.active(),
        "a composer thumbnail must not capture input"
    );
    super::draw_test_frame(&mut terminal, app, &mut hits);
    let screen: String = terminal
        .backend()
        .buffer()
        .content
        .iter()
        .map(|cell| cell.symbol())
        .collect();
    assert!(screen.contains("Image 1: raster-preview.png"), "{screen}");
    assert!(!screen.contains("Verified attachment snapshot"));
    assert!(!screen.contains("The message stays editable"));
    assert!(
        screen.contains('▀'),
        "the default composer shows actual pixels"
    );
    app.paste_text(" plus typing");
    assert!(app.editor.text().contains("plus typing"));
    app.no_color = true;
    terminal
        .draw(|f| draw_inline(f, Rect::new(0, 0, 60, 4), app, &mut hits))
        .unwrap();
    assert!(
        (1..4).any(|y| (0..12).any(|x| {
            let symbol = terminal.backend().buffer()[(x, y)].symbol();
            symbol != " " && symbol != "▀"
        })),
        "monochrome terminals also show image pixels"
    );
    #[cfg(windows)]
    {
        app.no_color = false;
        app.raster.native = true;
        terminal
            .draw(|f| {
                begin_frame(&mut hits);
                draw_inline(f, Rect::new(0, 0, 60, 4), app, &mut hits);
                let (themed, _) = crate::config::Config::parse("[ui]\ntheme='opifex'\n");
                super::theme::install(&themed.ui);
                super::theme::apply(f.buffer_mut(), false, true);
                super::theme::install(&crate::config::Config::default().ui);
                let overlay = native_images(f, &hits)
                    .pop()
                    .expect("native thumbnail uses original pixels");
                assert_eq!(overlay.pixels.dimensions(), (12, 8));
                f.render_widget(Clear, overlay.area);
                assert!(
                    native_images(f, &hits).is_empty(),
                    "a modal hides the image overlay"
                );
                begin_frame(&mut hits);
                assert!(
                    native_images(f, &hits).is_empty(),
                    "a new frame cannot reuse an old overlay"
                );
            })
            .unwrap();
        app.raster.native = false;
    }
    let broken = crate::attachments::import(&app.state_root, &bad).unwrap();
    let next_path = dir.join("next-preview.png");
    image::RgbaImage::from_pixel(32, 16, image::Rgba([30, 90, 200, 255]))
        .save(&next_path)
        .unwrap();
    let next = crate::attachments::import(&app.state_root, &next_path).unwrap();
    app.images.draft = vec![
        crate::attachments::Attachment::Image(broken.clone()),
        crate::attachments::Attachment::Image(next.clone()),
    ];
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        app.raster.poll();
        app.ensure_inline_raster();
        if app
            .raster
            .cache
            .iter()
            .any(|cached| cached.hash == next.sha256)
        {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "a failed image must not block later previews"
        );
        std::thread::yield_now();
    }
    assert!(app
        .raster
        .preview_errors
        .iter()
        .any(|(hash, _)| hash == &broken.sha256));
    terminal
        .draw(|f| draw_attachment(f, Rect::new(0, 0, 60, 3), app, &mut hits, &broken))
        .unwrap();
    let error_text: String = terminal
        .backend()
        .buffer()
        .content
        .iter()
        .map(|cell| cell.symbol())
        .collect();
    assert!(error_text.contains("Preview unavailable"));
    app.images.draft.clear();
    app.ensure_inline_raster();
    assert!(app.raster.view.is_none());
    app.start_raster(path, None);
    app.raster.close();
    while app.raster.job.is_some() {
        app.raster.poll();
        assert!(Instant::now() < deadline);
        std::thread::yield_now();
    }
    assert!(!app.raster.active());
    app.no_color = no_color;
}

#[cfg(test)]
mod overlay_tests {
    use super::*;

    #[test]
    fn clearing_an_overlay_keeps_non_intersecting_native_images() {
        let pixels = Arc::new(image::RgbaImage::new(2, 2));
        let mut hits = Hits::default();
        hits.native_draws.extend([
            (Area::new(1, 1, 3, 3), pixels.clone()),
            (Area::new(20, 1, 3, 3), pixels),
        ]);
        keep_clear_of(&mut hits, Rect::new(0, 0, 5, 5));
        let draws = &hits.native_draws;
        assert_eq!(draws.len(), 1);
        assert_eq!(draws[0].0, Area::new(20, 1, 3, 3));
    }
}
