//! draws the marks a person made on a picture into the picture itself, so the agent sees them.

use ab_glyph::{Font, FontRef, Point, PxScale, ScaleFont};
use anyhow::{Context, Result, ensure};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbaImage};
use serde::Deserialize;
use std::path::Path;

/// the attachment type the app gives marks for a picture it already sent (gui/interface/tm/markup/marks.ts).
pub(crate) const MARKUP_MIME: &str = "application/vnd.team-machine.markup";

// Inter SemiBold (SIL Open Font License), cut to Latin, Greek and Cyrillic.
const LABEL_FONT: &[u8] = include_bytes!("../vendor/inter/label.ttf");
const JPEG_QUALITY: u8 = 90;

type Color = [u8; 3];

/// marks in a space of the app's choosing that covers the whole upright picture.
#[derive(Deserialize)]
pub(crate) struct Markup {
    pub(crate) source: String,
    width: f32,
    marks: Vec<Mark>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Mark {
    Label {
        text: String,
        at: [f32; 2],
        size: f32,
        color: Color,
        ink: Color,
    },
    Line {
        points: Vec<[f32; 2]>,
        width: f32,
        color: Color,
    },
}

impl Markup {
    pub(crate) fn parse(bytes: &[u8]) -> Result<Self> {
        let markup: Self = serde_json::from_slice(bytes).context("read the marks")?;
        ensure!(markup.width >= 1.0, "the marks have no size");
        Ok(markup)
    }

    /// the picture with the marks in it, a photo as JPEG and anything else as PNG.
    pub(crate) fn draw(&self, source: &Path) -> Result<(Vec<u8>, ImageFormat)> {
        let reader = ImageReader::open(source)?.with_guessed_format()?;
        let format = match reader.format() {
            Some(ImageFormat::Jpeg) => ImageFormat::Jpeg,
            _ => ImageFormat::Png,
        };
        let mut decoder = reader
            .into_decoder()
            .context("this picture can't be marked up")?;
        let orientation = decoder.orientation()?;
        let mut picture = DynamicImage::from_decoder(decoder).context("open the picture")?;
        picture.apply_orientation(orientation);
        let mut picture = picture.into_rgba8();
        let scale = picture.width() as f32 / self.width;
        let place = |[x, y]: [f32; 2]| [x * scale, y * scale];
        for mark in &self.marks {
            match mark {
                Mark::Line {
                    points,
                    width,
                    color,
                } => {
                    let points: Vec<_> = points.iter().copied().map(place).collect();
                    stroke(&mut picture, &points, width * scale / 2.0, *color);
                }
                Mark::Label {
                    text,
                    at,
                    size,
                    color,
                    ink,
                } => {
                    label(&mut picture, text, place(*at), size * scale, *color, *ink)?;
                }
            }
        }
        let mut bytes = std::io::Cursor::new(Vec::new());
        if format == ImageFormat::Jpeg {
            let encoder =
                image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, JPEG_QUALITY);
            DynamicImage::from(picture)
                .into_rgb8()
                .write_with_encoder(encoder)?;
        } else {
            picture.write_to(&mut bytes, format)?;
        }
        Ok((bytes.into_inner(), format))
    }
}

fn blend(picture: &mut RgbaImage, x: u32, y: u32, color: Color, cover: f32) {
    let pixel = picture.get_pixel_mut(x, y);
    for (channel, ink) in pixel.0.iter_mut().zip(color) {
        *channel =
            (f32::from(*channel) + (f32::from(ink) - f32::from(*channel)) * cover).round() as u8;
    }
    pixel.0[3] = pixel.0[3].max((cover * 255.0).round() as u8);
}

/// a line with round ends and corners. a pixel takes its nearest segment, so joints never blend twice.
fn stroke(picture: &mut RgbaImage, points: &[[f32; 2]], radius: f32, color: Color) {
    let reach = radius + 1.0;
    let span = |axis: usize, limit: u32| {
        let low = points.iter().map(|p| p[axis]).fold(f32::INFINITY, f32::min) - reach;
        let high = points
            .iter()
            .map(|p| p[axis])
            .fold(f32::NEG_INFINITY, f32::max)
            + reach;
        (
            low.clamp(0.0, limit as f32) as u32,
            high.clamp(0.0, limit as f32).ceil() as u32,
        )
    };
    let (left, right) = span(0, picture.width());
    let (top, bottom) = span(1, picture.height());
    if points.is_empty() || left >= right || top >= bottom {
        return;
    }
    let wide = (right - left) as usize;
    let mut cover = vec![0u8; wide * (bottom - top) as usize];
    for index in 0..points.len().max(2) - 1 {
        let [ax, ay] = points[index];
        let [bx, by] = points[(index + 1).min(points.len() - 1)];
        let (dx, dy) = (bx - ax, by - ay);
        let length = (dx * dx + dy * dy).max(f32::EPSILON);
        let within = |low: f32, high: f32, from: u32, to: u32| {
            (
                (low - reach).max(from as f32) as u32,
                ((high + reach).max(0.0).ceil() as u32).min(to),
            )
        };
        let (x0, x1) = within(ax.min(bx), ax.max(bx), left, right);
        let (y0, y1) = within(ay.min(by), ay.max(by), top, bottom);
        for y in y0..y1 {
            for x in x0..x1 {
                let (px, py) = (x as f32 + 0.5 - ax, y as f32 + 0.5 - ay);
                let along = ((px * dx + py * dy) / length).clamp(0.0, 1.0);
                let distance = (px - along * dx).hypot(py - along * dy);
                let share = ((radius + 0.5 - distance).clamp(0.0, 1.0) * 255.0) as u8;
                let cell = &mut cover[(y - top) as usize * wide + (x - left) as usize];
                *cell = share.max(*cell);
            }
        }
    }
    for (index, share) in cover
        .into_iter()
        .enumerate()
        .filter(|(_, share)| *share > 0)
    {
        let (x, y) = ((index % wide) as u32 + left, (index / wide) as u32 + top);
        blend(picture, x, y, color, f32::from(share) / 255.0);
    }
}

/// words in a pill that starts at the point, moved back when it would run off the picture.
fn label(
    picture: &mut RgbaImage,
    text: &str,
    [x, y]: [f32; 2],
    size: f32,
    color: Color,
    ink: Color,
) -> Result<()> {
    let font = FontRef::try_from_slice(LABEL_FONT)?;
    let em =
        PxScale::from(size * font.height_unscaled() / font.units_per_em().context("label font")?);
    let scaled = font.as_scaled(em);
    let mut glyphs = Vec::new();
    let mut end = 0.0;
    for letter in text.chars() {
        let id = scaled.glyph_id(letter);
        if let Some((last, _)) = glyphs.last() {
            end += scaled.kern(*last, id);
        }
        glyphs.push((id, end));
        end += scaled.h_advance(id);
    }
    // the pill is a thick line; its ends round past the words
    let radius = size * 0.8;
    let start = x.min(picture.width() as f32 - end - radius * 2.0).max(0.0) + radius;
    stroke(picture, &[[start, y], [start + end, y]], radius, color);
    let baseline = y + (scaled.ascent() + scaled.descent()) / 2.0;
    for (id, at) in glyphs {
        let glyph = id.with_scale_and_position(
            em,
            Point {
                x: start + at,
                y: baseline,
            },
        );
        let Some(outline) = scaled.outline_glyph(glyph) else {
            continue;
        };
        let corner = outline.px_bounds().min;
        outline.draw(|dx, dy, share| {
            let (px, py) = (corner.x + dx as f32, corner.y + dy as f32);
            if px >= 0.0
                && py >= 0.0
                && (px as u32) < picture.width()
                && (py as u32) < picture.height()
            {
                blend(picture, px as u32, py as u32, ink, share.min(1.0));
            }
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marks_land_where_they_were_drawn() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("shot.png");
        RgbaImage::from_pixel(400, 200, image::Rgba([255, 255, 255, 255]))
            .save(&source)
            .unwrap();
        let markup = Markup::parse(
            br#"{"source":"att-1.png","width":200,"marks":[
                {"points":[[10,50],[90,50]],"width":8,"color":[255,0,0]},
                {"text":"Here","at":[150,50],"size":16,"color":[0,0,255],"ink":[255,255,255]}]}"#,
        )
        .unwrap();
        let (bytes, format) = markup.draw(&source).unwrap();
        assert_eq!(format, ImageFormat::Png);
        let marked = image::load_from_memory(&bytes).unwrap().into_rgba8();
        assert_eq!(marked.dimensions(), (400, 200));
        assert_eq!(marked.get_pixel(100, 100).0, [255, 0, 0, 255]);
        assert_eq!(marked.get_pixel(100, 112).0, [255, 255, 255, 255]);
        // the label starts too far right for its words, so it ends at the edge
        assert_eq!(marked.get_pixel(395, 100).0, [0, 0, 255, 255]);
        let inked = marked.enumerate_pixels().filter(|(x, y, p)| {
            (300..380).contains(x) && (85..115).contains(y) && p.0 == [255, 255, 255, 255]
        });
        assert!(inked.count() > 100, "the words are drawn over the pill");
    }
}
