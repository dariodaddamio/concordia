use crate::icon::{png_bytes, thumbnail};
use anyhow::{anyhow, bail, ensure, Context, Result};
use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgba, RgbaImage};
use serde_json::Value;
use skrifa::instance::{LocationRef, Size};
use skrifa::outline::{DrawSettings, HintingInstance, HintingOptions, OutlinePen};
use skrifa::{FontRef, GlyphId, MetadataProvider};
use std::collections::HashMap;
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;
use tiny_skia::{Color, FillRule, LineCap, Paint, PathBuilder, Pixmap, Rect, Stroke, Transform};

const SCENES: [&str; 2] = ["concordia-file-preview", "concordia-command-controls"];
const FONT_DIR: &str = "C:/Windows/Fonts";
const SCALE: f32 = 2.0;
const CELL_W: f32 = 12.0;
const CELL_H: f32 = 26.0;
const PAD: f32 = 18.0;
const TOP: f32 = 94.0;
const BOTTOM: f32 = 108.0;
const BG: &str = "#14161b";
const CHROME: &str = "#20242d";
const FG: &str = "#e5e7eb";
const ACCENT: &str = "#65d9cb";
const RULE: &str = "#353d49";
const INK: &str = "#101319";
const WHITE: &str = "#ffffff";
const HEADER: &str = "CONCORDIA  /  Synthetic demonstration \u{b7} cursor overlay";
const COMMENT: &[u8] =
    b"Actual Concordia UI/handlers. Synthetic events/replies. Editorial cursor overlay. No model calls.";
const MAX_BYTES: u64 = 5 * 1024 * 1024;

fn color(spec: &str) -> Result<[u8; 3]> {
    let named = match spec.to_ascii_lowercase().as_str() {
        "black" => Some([0, 0, 0]),
        "white" => Some([255, 255, 255]),
        "red" => Some([255, 0, 0]),
        "green" => Some([0, 128, 0]),
        "yellow" => Some([255, 255, 0]),
        "blue" => Some([0, 0, 255]),
        "magenta" => Some([255, 0, 255]),
        "cyan" => Some([0, 255, 255]),
        "gray" | "grey" => Some([128, 128, 128]),
        _ => None,
    };
    if let Some(rgb) = named {
        return Ok(rgb);
    }
    let hex = spec
        .strip_prefix('#')
        .filter(|hex| hex.len() == 6)
        .ok_or_else(|| anyhow!("unsupported color {spec:?}"))?;
    let channel = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16);
    Ok([channel(0)?, channel(2)?, channel(4)?])
}

fn paint(rgb: [u8; 3], anti_alias: bool) -> Paint<'static> {
    let mut paint = Paint::default();
    paint.set_color(Color::from_rgba8(rgb[0], rgb[1], rgb[2], 255));
    paint.anti_alias = anti_alias;
    paint
}

fn round_even(value: f32) -> f32 {
    value.round_ties_even()
}

struct Face {
    font: FontRef<'static>,
    size: Size,
    hinting: Option<HintingInstance>,
    ascender: f32,
}

impl Face {
    fn load(name: &str, size: f32) -> Result<Self> {
        let path = Path::new(FONT_DIR).join(name);
        let data: &'static [u8] = Box::leak(
            std::fs::read(&path)
                .with_context(|| format!("read font {}", path.display()))?
                .into_boxed_slice(),
        );
        let font = FontRef::new(data).with_context(|| format!("parse font {name}"))?;
        let size = Size::new(round_even(size * SCALE));
        let hinting = HintingInstance::new(
            &font.outline_glyphs(),
            size,
            LocationRef::default(),
            HintingOptions::default(),
        )
        .ok();
        let ascender = font.metrics(size, LocationRef::default()).ascent.ceil();
        Ok(Self {
            font,
            size,
            hinting,
            ascender,
        })
    }

    fn glyph(&self, c: char) -> GlyphId {
        self.font.charmap().map(c).unwrap_or_default()
    }

    fn advance(&self, glyph: GlyphId) -> f32 {
        let advance = self
            .font
            .glyph_metrics(self.size, LocationRef::default())
            .advance_width(glyph)
            .unwrap_or(0.0);
        if self.hinting.is_some() {
            advance.round()
        } else {
            advance
        }
    }

    fn text_length(&self, text: &str) -> f32 {
        text.chars().map(|c| self.advance(self.glyph(c))).sum()
    }

    fn draw(&self, canvas: &mut Pixmap, x: f32, baseline: f32, text: &str, rgb: [u8; 3]) {
        let outlines = self.font.outline_glyphs();
        let mut pen = GlyphPen {
            builder: PathBuilder::new(),
            x,
            y: baseline,
        };
        for c in text.chars() {
            let glyph = self.glyph(c);
            if let Some(outline) = outlines.get(glyph) {
                let settings = match &self.hinting {
                    Some(instance) => DrawSettings::hinted(instance, false),
                    None => DrawSettings::unhinted(self.size, LocationRef::default()),
                };
                if outline.draw(settings, &mut pen).is_err() {
                    let _ = outline.draw(
                        DrawSettings::unhinted(self.size, LocationRef::default()),
                        &mut pen,
                    );
                }
            }
            pen.x += self.advance(glyph);
        }
        if let Some(path) = pen.builder.finish() {
            canvas.fill_path(
                &path,
                &paint(rgb, true),
                FillRule::Winding,
                Transform::identity(),
                None,
            );
        }
    }
}

struct GlyphPen {
    builder: PathBuilder,
    x: f32,
    y: f32,
}

impl OutlinePen for GlyphPen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.builder.move_to(self.x + x, self.y - y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.builder.line_to(self.x + x, self.y - y);
    }
    fn quad_to(&mut self, cx0: f32, cy0: f32, x: f32, y: f32) {
        self.builder
            .quad_to(self.x + cx0, self.y - cy0, self.x + x, self.y - y);
    }
    fn curve_to(&mut self, cx0: f32, cy0: f32, cx1: f32, cy1: f32, x: f32, y: f32) {
        self.builder.cubic_to(
            self.x + cx0,
            self.y - cy0,
            self.x + cx1,
            self.y - cy1,
            self.x + x,
            self.y - y,
        );
    }
    fn close(&mut self) {
        self.builder.close();
    }
}

struct Fonts {
    cells: HashMap<(bool, bool), Face>,
    symbol: Face,
    title: Face,
    label: Face,
    caption: Face,
}

impl Fonts {
    fn load() -> Result<Self> {
        let mut cells = HashMap::new();
        for (key, name) in [
            ((false, false), "consola.ttf"),
            ((true, false), "consolab.ttf"),
            ((false, true), "consolai.ttf"),
            ((true, true), "consolaz.ttf"),
        ] {
            cells.insert(key, Face::load(name, 22.0)?);
        }
        Ok(Self {
            cells,
            symbol: Face::load("seguisym.ttf", 17.0)?,
            title: Face::load("arialbd.ttf", 32.0)?,
            label: Face::load("arial.ttf", 13.0)?,
            caption: Face::load("arial.ttf", 38.0)?,
        })
    }
}

fn fill_rect(canvas: &mut Pixmap, x0: f32, y0: f32, x1: f32, y1: f32, rgb: [u8; 3]) {
    if let Some(rect) = Rect::from_ltrb(x0, y0, x1 + 1.0, y1 + 1.0) {
        canvas.fill_rect(rect, &paint(rgb, false), Transform::identity(), None);
    }
}

fn line(canvas: &mut Pixmap, from: (f32, f32), to: (f32, f32), rgb: [u8; 3], width: f32) {
    let mut builder = PathBuilder::new();
    builder.move_to(from.0 + 0.5, from.1 + 0.5);
    builder.line_to(to.0 + 0.5, to.1 + 0.5);
    if let Some(path) = builder.finish() {
        let stroke = Stroke {
            width,
            line_cap: LineCap::Square,
            ..Stroke::default()
        };
        canvas.stroke_path(
            &path,
            &paint(rgb, false),
            &stroke,
            Transform::identity(),
            None,
        );
    }
}

fn polygon(
    canvas: &mut Pixmap,
    points: &[(f32, f32)],
    fill: [u8; 3],
    outline: [u8; 3],
    width: f32,
) {
    let mut builder = PathBuilder::new();
    for (index, (x, y)) in points.iter().enumerate() {
        if index == 0 {
            builder.move_to(x + 0.5, y + 0.5);
        } else {
            builder.line_to(x + 0.5, y + 0.5);
        }
    }
    builder.close();
    if let Some(path) = builder.finish() {
        canvas.fill_path(
            &path,
            &paint(fill, false),
            FillRule::EvenOdd,
            Transform::identity(),
            None,
        );
        let stroke = Stroke {
            width,
            ..Stroke::default()
        };
        canvas.stroke_path(
            &path,
            &paint(outline, false),
            &stroke,
            Transform::identity(),
            None,
        );
    }
}

fn ring(canvas: &mut Pixmap, x: f32, y: f32, radius: f32, rgb: [u8; 3], width: f32) {
    if let Some(path) = PathBuilder::from_circle(x + 0.5, y + 0.5, radius + 0.5 - width / 2.0) {
        let stroke = Stroke {
            width,
            ..Stroke::default()
        };
        canvas.stroke_path(
            &path,
            &paint(rgb, false),
            &stroke,
            Transform::identity(),
            None,
        );
    }
}

fn to_image(canvas: &Pixmap) -> RgbaImage {
    ImageBuffer::from_raw(canvas.width(), canvas.height(), canvas.data().to_vec())
        .expect("pixmap size")
}

fn to_pixmap(image: &RgbaImage) -> Pixmap {
    let size = tiny_skia::IntSize::from_wh(image.width(), image.height()).expect("non-empty image");
    Pixmap::from_vec(image.as_raw().clone(), size).expect("opaque rgba")
}

fn wrap_words(text: &str, face: &Face, width: f32) -> Vec<String> {
    let mut rows = Vec::new();
    let mut line = String::new();
    for word in text.split_whitespace() {
        let candidate = if line.is_empty() {
            word.to_string()
        } else {
            format!("{line} {word}")
        };
        if !line.is_empty() && face.text_length(&candidate) > width {
            rows.push(std::mem::replace(&mut line, word.to_string()));
        } else {
            line = candidate;
        }
    }
    if !line.is_empty() {
        rows.push(line);
    }
    rows
}

fn number(value: &Value, key: &str) -> Result<f32> {
    value[key]
        .as_f64()
        .map(|n| n as f32)
        .ok_or_else(|| anyhow!("frame field {key} is not a number"))
}

fn render_frame(fonts: &Fonts, title: &str, frame: &Value) -> Result<RgbaImage> {
    let cols = number(frame, "cols")?;
    let rows = number(frame, "rows")?;
    let width = cols * CELL_W + 2.0 * PAD;
    let height = rows * CELL_H + TOP + BOTTOM;
    let mut canvas =
        Pixmap::new((width * SCALE) as u32, (height * SCALE) as u32).context("canvas size")?;
    let bg = color(BG)?;
    canvas.fill(Color::from_rgba8(bg[0], bg[1], bg[2], 255));
    let s = |v: f32| round_even(v * SCALE);
    fill_rect(
        &mut canvas,
        s(0.0),
        s(0.0),
        s(width),
        s(TOP - 8.0),
        color(CHROME)?,
    );
    fonts.label.draw(
        &mut canvas,
        s(PAD),
        s(9.0) + fonts.label.ascender,
        HEADER,
        color(ACCENT)?,
    );
    fonts.title.draw(
        &mut canvas,
        s(PAD),
        s(32.0) + fonts.title.ascender,
        title,
        color(FG)?,
    );
    for cell in frame["cells"].as_array().context("frame cells")? {
        let x = PAD + number(cell, "x")? * CELL_W;
        let y = TOP + number(cell, "y")? * CELL_H;
        let w = number(cell, "w")?;
        if let Some(bg) = cell["bg"].as_str().filter(|bg| !bg.is_empty()) {
            fill_rect(
                &mut canvas,
                s(x),
                s(y),
                s(x + w * CELL_W),
                s(y + CELL_H),
                color(bg)?,
            );
        }
        let text = cell["text"].as_str().unwrap_or("");
        if text.trim().is_empty() {
            continue;
        }
        let fg = cell["fg"]
            .as_str()
            .with_context(|| format!("cell {text:?} has no foreground"))?;
        let fg = color(fg)?;
        let bold = cell["bold"].as_bool().unwrap_or(false);
        let italic = cell["italic"].as_bool().unwrap_or(false);
        let mut face = &fonts.cells[&(bold, italic)];
        let mut chars = text.chars();
        if let (Some(only), None) = (chars.next(), chars.next()) {
            if only as u32 > 127 && !(0x2500..=0x257f).contains(&(only as u32)) {
                face = &fonts.symbol;
            }
        }
        face.draw(&mut canvas, s(x), s(y + 21.0), text, fg);
        if cell["underline"].as_bool().unwrap_or(false) {
            line(
                &mut canvas,
                (s(x), s(y + 21.0)),
                (s(x + w * CELL_W), s(y + 21.0)),
                fg,
                SCALE,
            );
        }
    }
    let baseline = TOP + rows * CELL_H + 7.0;
    line(
        &mut canvas,
        (s(PAD), s(baseline - 5.0)),
        (s(width - PAD), s(baseline - 5.0)),
        color(RULE)?,
        SCALE,
    );
    let caption = frame["caption"].as_str().unwrap_or("");
    let lines = wrap_words(caption, &fonts.caption, (width - 2.0 * PAD) * SCALE);
    for (index, text) in lines.iter().take(2).enumerate() {
        let top = s(baseline + index as f32 * 44.0);
        fonts.caption.draw(
            &mut canvas,
            s(PAD),
            top + fonts.caption.ascender,
            text,
            color(FG)?,
        );
    }
    Ok(imageops::resize(
        &to_image(&canvas),
        width as u32,
        height as u32,
        FilterType::Lanczos3,
    ))
}

fn pointer(base: &RgbaImage, position: (f32, f32), shape: &str, pulse: f32) -> Result<RgbaImage> {
    let mut canvas = to_pixmap(base);
    let (x, y) = (round_even(position.0), round_even(position.1));
    let (white, ink) = (color(WHITE)?, color(INK)?);
    if pulse > 0.0 {
        ring(
            &mut canvas,
            x,
            y,
            round_even(10.0 + 20.0 * pulse),
            color(ACCENT)?,
            3.0,
        );
    }
    match shape {
        "text" => {
            line(&mut canvas, (x, y - 9.0), (x, y + 10.0), ink, 5.0);
            line(&mut canvas, (x, y - 9.0), (x, y + 10.0), white, 2.0);
            for dy in [-9.0, 10.0] {
                line(
                    &mut canvas,
                    (x - 5.0, y + dy),
                    (x + 5.0, y + dy),
                    white,
                    2.0,
                );
            }
        }
        "pointer" => {
            let points = [
                (0.0, 21.0),
                (-5.0, 10.0),
                (-5.0, 6.0),
                (-1.0, 5.0),
                (3.0, 10.0),
                (3.0, -8.0),
                (7.0, -10.0),
                (10.0, -7.0),
                (10.0, 2.0),
                (19.0, 4.0),
                (23.0, 10.0),
                (20.0, 25.0),
                (4.0, 25.0),
            ];
            let points: Vec<_> = points.iter().map(|(dx, dy)| (x + dx, y + dy)).collect();
            polygon(&mut canvas, &points, white, ink, 2.0);
        }
        _ => {
            let points = [
                (0.0, 0.0),
                (0.0, 27.0),
                (7.0, 21.0),
                (12.0, 32.0),
                (17.0, 29.0),
                (12.0, 18.0),
                (23.0, 18.0),
            ];
            let points: Vec<_> = points.iter().map(|(dx, dy)| (x + dx, y + dy)).collect();
            polygon(&mut canvas, &points, white, ink, 2.0);
        }
    }
    Ok(to_image(&canvas))
}

fn camera(image: &RgbaImage, state: &Value) -> Result<RgbaImage> {
    let Some(zoom) = state.get("zoom").and_then(Value::as_array) else {
        return Ok(image.clone());
    };
    let [zoom, fx, fy] = [0, 1, 2].map(|i| zoom.get(i).and_then(Value::as_f64).unwrap_or(1.0));
    let width = image.width() as f64 - 2.0 * PAD as f64;
    let height = number(state, "rows")? as f64 * CELL_H as f64;
    let crop_w = (width / zoom).round_ties_even();
    let crop_h = (height / zoom).round_ties_even();
    let x = (width * fx - crop_w / 2.0)
        .round_ties_even()
        .min(width - crop_w)
        .max(0.0);
    let y = (height * fy - crop_h / 2.0)
        .round_ties_even()
        .min(height - crop_h)
        .max(0.0);
    let x = (x / CELL_W as f64).floor() * CELL_W as f64;
    let y = (y / CELL_H as f64).floor() * CELL_H as f64;
    let crop = imageops::crop_imm(
        image,
        (PAD as f64 + x) as u32,
        (TOP as f64 + y) as u32,
        crop_w as u32,
        crop_h as u32,
    )
    .to_image();
    let zoomed = imageops::resize(&crop, width as u32, height as u32, FilterType::Lanczos3);
    let mut result = image.clone();
    imageops::replace(&mut result, &zoomed, PAD as i64, TOP as i64);
    Ok(result)
}

fn animate(scene: &Value, bases: &[RgbaImage]) -> Result<(Vec<RgbaImage>, Vec<u32>)> {
    let states = scene["frames"].as_array().context("scene frames")?;
    let mut frames = Vec::new();
    let mut durations = Vec::new();
    let mut position = (bases[0].width() as f32 * 0.78, TOP + 3.0 * CELL_H);
    let mut shape = "default".to_string();
    for (index, (state, base)) in states.iter().zip(bases).enumerate() {
        let mut ms = number(state, "duration")? as i64;
        let previous_index = index.saturating_sub(1);
        if let Some(target) = state.get("cursor").filter(|c| c.is_object()) {
            let destination = (
                PAD + (number(target, "x")? + 0.5) * CELL_W,
                TOP + (number(target, "y")? + 0.5) * CELL_H,
            );
            for step in 1..=6 {
                let t = step as f32 / 6.0;
                let ease = t * t * (3.0 - 2.0 * t);
                let point = (
                    position.0 + (destination.0 - position.0) * ease,
                    position.1 + (destination.1 - position.1) * ease,
                );
                let moved = pointer(&bases[previous_index], point, &shape, 0.0)?;
                frames.push(camera(&moved, &states[previous_index])?);
                durations.push(60);
            }
            position = destination;
            shape = target["shape"].as_str().unwrap_or("default").to_string();
            ms -= 360;
            if target["click"].as_bool().unwrap_or(false) {
                for pulse in [0.2, 0.5, 0.8, 1.0] {
                    frames.push(camera(&pointer(base, position, &shape, pulse)?, state)?);
                    durations.push(60);
                }
                ms -= 240;
            }
        }
        frames.push(camera(&pointer(base, position, &shape, 0.0)?, state)?);
        durations.push(ms.max(100) as u32);
    }
    Ok((frames, durations))
}

fn median_cut(image: &RgbaImage, colors: usize) -> Vec<[u8; 3]> {
    let mut histogram: HashMap<[u8; 3], u64> = HashMap::new();
    for pixel in image.pixels() {
        *histogram.entry([pixel[0], pixel[1], pixel[2]]).or_default() += 1;
    }
    let mut boxes: Vec<Vec<([u8; 3], u64)>> = vec![histogram.into_iter().collect()];
    while boxes.len() < colors {
        let Some((index, _)) = boxes
            .iter()
            .enumerate()
            .filter(|(_, entries)| entries.len() > 1)
            .max_by_key(|(_, entries)| entries.iter().map(|(_, n)| n).sum::<u64>())
        else {
            break;
        };
        let mut entries = boxes.swap_remove(index);
        let axis = (0..3)
            .max_by_key(|&axis| {
                let values = entries.iter().map(|(rgb, _)| rgb[axis]);
                values.clone().max().unwrap_or(0) - values.min().unwrap_or(0)
            })
            .unwrap_or(0);
        entries.sort_by_key(|(rgb, _)| (rgb[axis], *rgb));
        let total: u64 = entries.iter().map(|(_, n)| n).sum();
        let mut running = 0;
        let mut split = entries.len() - 1;
        for (at, (_, n)) in entries.iter().enumerate() {
            running += n;
            if running * 2 >= total {
                split = (at + 1).clamp(1, entries.len() - 1);
                break;
            }
        }
        let upper = entries.split_off(split);
        boxes.push(entries);
        boxes.push(upper);
    }
    boxes
        .iter()
        .map(|entries| {
            let total: u64 = entries.iter().map(|(_, n)| n).sum();
            let mut rgb = [0u8; 3];
            for (axis, channel) in rgb.iter_mut().enumerate() {
                let sum: u64 = entries.iter().map(|(c, n)| c[axis] as u64 * n).sum();
                *channel = ((sum + total / 2) / total) as u8;
            }
            rgb
        })
        .collect()
}

fn index_frame(
    image: &RgbaImage,
    palette: &[[u8; 3]],
    cache: &mut HashMap<[u8; 3], u8>,
) -> Vec<u8> {
    image
        .pixels()
        .map(|pixel| {
            let rgb = [pixel[0], pixel[1], pixel[2]];
            *cache.entry(rgb).or_insert_with(|| {
                palette
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, entry)| {
                        (0..3)
                            .map(|axis| (entry[axis] as i32 - rgb[axis] as i32).pow(2))
                            .sum::<i32>()
                    })
                    .map_or(0, |(index, _)| index as u8)
            })
        })
        .collect()
}

fn changed_box(
    previous: &[u8],
    current: &[u8],
    width: usize,
) -> Option<(usize, usize, usize, usize)> {
    let mut bounds: Option<(usize, usize, usize, usize)> = None;
    for (at, (a, b)) in previous.iter().zip(current).enumerate() {
        if a != b {
            let (x, y) = (at % width, at / width);
            bounds = Some(match bounds {
                None => (x, y, x, y),
                Some((x0, y0, x1, y1)) => (x0.min(x), y0.min(y), x1.max(x), y1.max(y)),
            });
        }
    }
    bounds
}

struct Encoded {
    left: usize,
    top: usize,
    width: usize,
    height: usize,
    pixels: Vec<u8>,
    delay_ms: u32,
}

fn write_gif(
    path: &Path,
    width: usize,
    height: usize,
    palette: &[[u8; 3]],
    indexed: &[Vec<u8>],
    durations: &[u32],
) -> Result<()> {
    let mut encoded: Vec<Encoded> = Vec::new();
    for (index, (pixels, &delay_ms)) in indexed.iter().zip(durations).enumerate() {
        let region = if index == 0 {
            Some((0, 0, width - 1, height - 1))
        } else {
            changed_box(&indexed[index - 1], pixels, width)
        };
        let Some((x0, y0, x1, y1)) = region else {
            if let Some(last) = encoded.last_mut() {
                last.delay_ms += delay_ms;
            }
            continue;
        };
        let mut cropped = Vec::with_capacity((x1 - x0 + 1) * (y1 - y0 + 1));
        for y in y0..=y1 {
            cropped.extend_from_slice(&pixels[y * width + x0..=y * width + x1]);
        }
        encoded.push(Encoded {
            left: x0,
            top: y0,
            width: x1 - x0 + 1,
            height: y1 - y0 + 1,
            pixels: cropped,
            delay_ms,
        });
    }
    let flat: Vec<u8> = palette.iter().flatten().copied().collect();
    let file = BufWriter::new(File::create(path)?);
    let mut encoder = gif::Encoder::new(file, width as u16, height as u16, &flat)?;
    encoder.write_raw_extension(gif::Extension::Comment.into(), &[COMMENT])?;
    encoder.set_repeat(gif::Repeat::Infinite)?;
    for frame in encoded {
        let mut gif_frame = gif::Frame::from_indexed_pixels(
            frame.width as u16,
            frame.height as u16,
            frame.pixels,
            None,
        );
        gif_frame.left = frame.left as u16;
        gif_frame.top = frame.top as u16;
        gif_frame.delay = (frame.delay_ms / 10) as u16;
        gif_frame.dispose = gif::DisposalMethod::Keep;
        encoder.write_frame(&gif_frame)?;
    }
    Ok(())
}

fn verify(path: &Path) -> Result<(usize, u16, u16)> {
    let mut options = gif::DecodeOptions::new();
    options.set_color_output(gif::ColorOutput::Indexed);
    let mut decoder = options.read_info(File::open(path)?)?;
    let (width, height) = (decoder.width(), decoder.height());
    let mut frames = 0;
    while decoder.read_next_frame()?.is_some() {
        frames += 1;
    }
    ensure!(
        frames >= 5,
        "{} is not animated: {frames} frames",
        path.display()
    );
    ensure!(
        decoder.repeat() == gif::Repeat::Infinite,
        "{} does not loop",
        path.display()
    );
    let bytes = std::fs::metadata(path)?.len();
    ensure!(bytes < MAX_BYTES, "{} is {bytes} bytes", path.display());
    Ok((frames, width, height))
}

pub fn render(root: &Path) -> Result<()> {
    let source = root.join("target").join("gif-frames");
    let dest = root.join("docs").join("media");
    std::fs::create_dir_all(&dest)?;
    let fonts = Fonts::load()?;
    for name in SCENES {
        let scene_path = source.join(format!("{name}.json"));
        let scene: Value = serde_json::from_str(
            &std::fs::read_to_string(&scene_path)
                .with_context(|| format!("read {}; run cargo test -p concordia --lib write_gif_frames -- --ignored first", scene_path.display()))?,
        )?;
        let title = scene["title"].as_str().context("scene title")?;
        let states = scene["frames"].as_array().context("scene frames")?;
        if states.is_empty() {
            bail!("{name} has no frames");
        }
        let bases = states
            .iter()
            .map(|frame| render_frame(&fonts, title, frame))
            .collect::<Result<Vec<_>>>()?;
        let (frames, durations) = animate(&scene, &bases)?;
        let bg = color(BG)?;
        let mut samples = RgbaImage::from_pixel(
            256,
            180 * bases.len() as u32,
            Rgba([bg[0], bg[1], bg[2], 255]),
        );
        for (index, base) in bases.iter().enumerate() {
            imageops::replace(
                &mut samples,
                &thumbnail(base, 256, 180, Some(2.0)),
                0,
                index as i64 * 180,
            );
        }
        let palette = median_cut(&samples, 256);
        let mut cache = HashMap::new();
        let indexed: Vec<Vec<u8>> = frames
            .iter()
            .map(|frame| index_frame(frame, &palette, &mut cache))
            .collect();
        let out = dest.join(format!("{name}.gif"));
        let (width, height) = (frames[0].width() as usize, frames[0].height() as usize);
        write_gif(&out, width, height, &palette, &indexed, &durations)?;
        let mut sheet = RgbaImage::from_pixel(
            width as u32 * 2,
            height as u32 * 2,
            Rgba([bg[0], bg[1], bg[2], 255]),
        );
        for (slot, index) in [0, 2, 4, bases.len() - 1].into_iter().enumerate() {
            let index = index.min(bases.len() - 1);
            let shot = camera(&bases[index], &states[index])?;
            imageops::replace(
                &mut sheet,
                &shot,
                ((slot % 2) * width) as i64,
                ((slot / 2) * height) as i64,
            );
        }
        std::fs::write(
            source.join(format!("{name}-review.png")),
            png_bytes(&sheet)?,
        )?;
        let (count, gif_width, gif_height) = verify(&out)?;
        let relative = out.strip_prefix(root).unwrap_or(&out).display().to_string();
        let duration_ms: f64 = states
            .iter()
            .filter_map(|frame| frame["duration"].as_f64())
            .sum();
        println!(
            "{{\"file\": {}, \"frames\": {count}, \"size\": [{gif_width}, {gif_height}], \"bytes\": {}, \"duration_ms\": {duration_ms}}}",
            serde_json::to_string(&relative)?,
            std::fs::metadata(&out)?.len()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn median_cut_keeps_distinct_colors_apart() {
        let mut image = RgbaImage::from_pixel(4, 1, Rgba([0, 0, 0, 255]));
        image.put_pixel(3, 0, Rgba([255, 255, 255, 255]));
        let palette = median_cut(&image, 4);
        assert!(palette.contains(&[0, 0, 0]));
        assert!(palette.contains(&[255, 255, 255]));
    }

    #[test]
    fn unchanged_frames_have_no_delta_box() {
        assert_eq!(changed_box(&[1, 2, 3, 4], &[1, 2, 3, 4], 2), None);
        assert_eq!(
            changed_box(&[1, 2, 3, 4], &[1, 9, 3, 4], 2),
            Some((1, 0, 1, 0))
        );
    }

    #[test]
    fn colors_parse_hex_and_names() {
        assert_eq!(color("#65d9cb").unwrap(), [0x65, 0xd9, 0xcb]);
        assert_eq!(color("white").unwrap(), [255, 255, 255]);
        assert!(color("teal-ish").is_err());
    }
}
