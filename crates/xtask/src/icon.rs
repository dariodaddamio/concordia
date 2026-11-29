use anyhow::{Context, Result};
use image::codecs::ico::{IcoEncoder, IcoFrame};
use image::codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder};
use image::imageops::{self, FilterType};
use image::{ExtendedColorType, ImageBuffer, ImageEncoder, Rgba, RgbaImage};
use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

const ICON_SIZES: [u32; 7] = [16, 24, 32, 48, 64, 128, 256];

fn round_aspect(number: f64, key: impl Fn(f64) -> f64) -> u32 {
    let (floor, ceil) = (number.floor(), number.ceil());
    let best = if key(ceil) < key(floor) { ceil } else { floor };
    best.max(1.0) as u32
}

pub fn fitted_size(width: u32, height: u32, max_width: u32, max_height: u32) -> (u32, u32) {
    if max_width >= width && max_height >= height {
        return (width, height);
    }
    let aspect = width as f64 / height as f64;
    let (x, y) = (max_width as f64, max_height as f64);
    if x / y >= aspect {
        (
            round_aspect(y * aspect, |n| (aspect - n / y).abs()),
            max_height,
        )
    } else {
        let fitted = round_aspect(x / aspect, |n| {
            if n == 0.0 {
                0.0
            } else {
                (aspect - x / n).abs()
            }
        });
        (max_width, fitted)
    }
}

type Premultiplied = ImageBuffer<Rgba<f32>, Vec<f32>>;

fn premultiply(image: &RgbaImage) -> Premultiplied {
    ImageBuffer::from_fn(image.width(), image.height(), |x, y| {
        let [r, g, b, a] = image.get_pixel(x, y).0.map(|c| c as f32 / 255.0);
        Rgba([r * a, g * a, b * a, a])
    })
}

fn unpremultiply(image: &Premultiplied) -> RgbaImage {
    ImageBuffer::from_fn(image.width(), image.height(), |x, y| {
        let [r, g, b, a] = image.get_pixel(x, y).0;
        let a = a.clamp(0.0, 1.0);
        let channel = |c: f32| {
            if a <= 0.0 {
                0
            } else {
                ((c / a).clamp(0.0, 1.0) * 255.0).round() as u8
            }
        };
        Rgba([
            channel(r),
            channel(g),
            channel(b),
            (a * 255.0).round() as u8,
        ])
    })
}

fn reduce(image: &Premultiplied, factor_x: u32, factor_y: u32) -> Premultiplied {
    let width = image.width().div_ceil(factor_x);
    let height = image.height().div_ceil(factor_y);
    ImageBuffer::from_fn(width, height, |x, y| {
        let mut sum = [0f32; 4];
        let mut count = 0.0;
        for sy in y * factor_y..((y + 1) * factor_y).min(image.height()) {
            for sx in x * factor_x..((x + 1) * factor_x).min(image.width()) {
                for (total, channel) in sum.iter_mut().zip(image.get_pixel(sx, sy).0) {
                    *total += channel;
                }
                count += 1.0;
            }
        }
        Rgba(sum.map(|total| total / count))
    })
}

pub fn thumbnail(
    image: &RgbaImage,
    max_width: u32,
    max_height: u32,
    reducing_gap: Option<f64>,
) -> RgbaImage {
    let (width, height) = fitted_size(image.width(), image.height(), max_width, max_height);
    if (width, height) == image.dimensions() {
        return image.clone();
    }
    let mut source = premultiply(image);
    if let Some(gap) = reducing_gap {
        let factor_x = ((image.width() as f64 / width as f64) / gap)
            .floor()
            .max(1.0) as u32;
        let factor_y = ((image.height() as f64 / height as f64) / gap)
            .floor()
            .max(1.0) as u32;
        if factor_x > 1 || factor_y > 1 {
            source = reduce(&source, factor_x, factor_y);
        }
    }
    unpremultiply(&imageops::resize(
        &source,
        width,
        height,
        FilterType::Lanczos3,
    ))
}

pub fn png_bytes(image: &RgbaImage) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    PngEncoder::new_with_quality(&mut bytes, CompressionType::Best, PngFilter::Adaptive)
        .write_image(
            image.as_raw(),
            image.width(),
            image.height(),
            ExtendedColorType::Rgba8,
        )?;
    Ok(bytes)
}

pub fn render(assets: &Path) -> Result<()> {
    let master_path = assets.join("concordia-portrait.png");
    let master = image::open(&master_path)
        .with_context(|| format!("open {}", master_path.display()))?
        .into_rgba8();
    let portrait = thumbnail(&master, 256, 256, Some(2.0));
    std::fs::write(assets.join("concordia.png"), png_bytes(&portrait)?)?;
    let frames = ICON_SIZES
        .iter()
        .filter(|&&size| size <= portrait.width() && size <= portrait.height())
        .map(|&size| {
            let frame = thumbnail(&portrait, size, size, None);
            IcoFrame::with_encoded(
                png_bytes(&frame)?,
                frame.width(),
                frame.height(),
                ExtendedColorType::Rgba8,
            )
            .map_err(anyhow::Error::from)
        })
        .collect::<Result<Vec<_>>>()?;
    let file = BufWriter::new(File::create(assets.join("concordia.ico"))?);
    IcoEncoder::new(file).encode_images(&frames)?;
    println!("Exported transparent portrait PNG and seven Windows icon sizes.");
    Ok(())
}
