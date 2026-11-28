//! Manipulação de glifos: extração de contornos, SVG <-> path

use anyhow::{Context, Result};
use read_fonts::FontRef;
use skrifa::outline::{DrawSettings, OutlinePen};
use kurbo::{PathEl, Point, Affine};
use serde::{Serialize, Deserialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphOutline {
    pub glyph_id: String,
    pub unicode: u32,
    pub name: Option<String>,
    pub advance_width: f32,
    pub lsb: f32,
    pub path_data: String, // SVG path data
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FontMetrics {
    pub units_per_em: u16,
    pub ascender: i16,
    pub descender: i16,
    pub line_gap: i16,
    pub x_height: Option<i16>,
    pub cap_height: Option<i16>,
}

pub fn extract_glyph_outlines(font_data: &[u8], face_index: usize) -> Result<Vec<GlyphOutline>> {
    let font = FontRef::new(font_data).context("Falha ao ler fonte")?;
    let face = font.get(face_index).context("Face não encontrada")?;

    let outline_glyphs = face.outline_glyphs();
    let metrics = extract_font_metrics(&face)?;

    let mut glyphs = Vec::new();

    for gid in outline_glyphs.glyph_ids() {
        if let Some(glyph) = outline_glyphs.get(gid) {
            let unicode = glyph.unicode().map(|c| c as u32).unwrap_or(0);
            let name = glyph.name().map(|s| s.to_string());

            let advance = glyph.advance_width().unwrap_or(0.0);
            let lsb = glyph.left_side_bearing().unwrap_or(0.0);

            // Converter contorno para SVG path
            let path_data = glyph_to_svg_path(&glyph, &metrics)?;

            glyphs.push(GlyphOutline {
                glyph_id: format!("gid{}", gid.to_u16()),
                unicode,
                name,
                advance_width: advance,
                lsb,
                path_data,
            });
        }
    }

    Ok(glyphs)
}

fn extract_font_metrics(face: &read_fonts::FontRef<'_>) -> Result<FontMetrics> {
    let head = face.head_table()?;
    let hhea = face.hhea_table()?;

    let x_height = face.os2_table().ok().and_then(|os2| os2.sx_height());
    let cap_height = face.os2_table().ok().and_then(|os2| os2.s_cap_height());

    Ok(FontMetrics {
        units_per_em: head.units_per_em(),
        ascender: hhea.ascender(),
        descender: hhea.descender(),
        line_gap: hhea.line_gap(),
        x_height: x_height.map(|v| v as i16),
        cap_height: cap_height.map(|v| v as i16),
    })
}

fn glyph_to_svg_path(glyph: &read_fonts::GlyphRef<'_>, metrics: &FontMetrics) -> Result<String> {
    struct SvgPen {
        path: String,
        current_point: Option<Point>,
        first_point: Option<Point>,
        metrics: FontMetrics,
    }

    impl OutlinePen for SvgPen {
        fn move_to(&mut self, x: f32, y: f32) {
            // Inverter eixo Y (fonte: Y para cima -> SVG: Y para baixo)
            // Origem na baseline
            let svg_y = -y;
            self.path.push_str(&format!("M {:.3} {:.3} ", x, svg_y));
            self.current_point = Some(Point::new(x as f64, svg_y as f64));
            self.first_point = self.current_point;
        }

        fn line_to(&mut self, x: f32, y: f32) {
            let svg_y = -y;
            self.path.push_str(&format!("L {:.3} {:.3} ", x, svg_y));
            self.current_point = Some(Point::new(x as f64, svg_y as f64));
        }

        fn quad_to(&mut self, cx: f32, cy: f32, x: f32, y: f32) {
            let svg_cy = -cy;
            let svg_y = -y;
            self.path.push_str(&format!("Q {:.3} {:.3} {:.3} {:.3} ", cx, svg_cy, x, svg_y));
            self.current_point = Some(Point::new(x as f64, svg_y as f64));
        }

        fn curve_to(&mut self, c1x: f32, c1y: f32, c2x: f32, c2y: f32, x: f32, y: f32) {
            let svg_c1y = -c1y;
            let svg_c2y = -c2y;
            let svg_y = -y;
            self.path.push_str(&format!("C {:.3} {:.3} {:.3} {:.3} {:.3} {:.3} ",
                c1x, svg_c1y, c2x, svg_c2y, x, svg_y));
            self.current_point = Some(Point::new(x as f64, svg_y as f64));
        }

        fn close(&mut self) {
            self.path.push_str("Z ");
            self.current_point = self.first_point;
        }
    }

    let mut pen = SvgPen {
        path: String::new(),
        current_point: None,
        first_point: None,
        metrics: metrics.clone(),
    };

    glyph.draw(DrawSettings::default(), &mut pen)?;

    Ok(pen.path.trim().to_string())
}

pub fn svg_path_to_outline(path_data: &str, units_per_em: u16) -> Result<Vec<PathEl>> {
    // Parser simples de SVG path -> kurbo::PathEl
    // Para implementação completa, usar `svg-path` crate
    let mut elements = Vec::new();
    // TODO: implementar parser
    Ok(elements)
}

pub fn generate_svg_for_glyph(
    glyph: &GlyphOutline,
    metrics: &FontMetrics,
    include_guides: bool,
) -> Result<String> {
    let upem = metrics.units_per_em as f32;
    let ascender = metrics.ascender as f32;
    let descender = metrics.descender as f32;
    let x_height = metrics.x_height.unwrap_or((ascender as f32 * 0.5) as i16) as f32;
    let cap_height = metrics.cap_height.unwrap_or(ascender) as f32;

    // ViewBox: largura = advance_width, altura = ascender - descender
    // Origem (0,0) na baseline, esquerda no LSB
    let width = glyph.advance_width;
    let height = ascender - descender;

    let mut svg = String::new();
    svg.push_str(&format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 {} {} {}" width="{}" height="{}">"#,
        -ascender, width, height, width, height
    ));

    if include_guides {
        // Guias métricas
        svg.push_str(&format!(
            r#"<g id="guides" stroke="#ccc" stroke-width="0.5" stroke-dasharray="2,2">"#
        ));
        // Baseline
        svg.push_str(&format!(r#"<line x1="0" y1="0" x2="{}" y2="0" />"#, width));
        // x-height
        svg.push_str(&format!(r#"<line x1="0" y1="{}" x2="{}" y2="{}" />"#, -x_height, width, -x_height));
        // Cap height
        svg.push_str(&format!(r#"<line x1="0" y1="{}" x2="{}" y2="{}" />"#, -cap_height, width, -cap_height));
        // Ascender
        svg.push_str(&format!(r#"<line x1="0" y1="{}" x2="{}" y2="{}" />"#, -ascender, width, -ascender));
        // Descender
        svg.push_str(&format!(r#"<line x1="0" y1="{}" x2="{}" y2="{}" />"#, -descender, width, -descender));
        // Advance width (linha vertical no final)
        svg.push_str(&format!(r#"<line x1="{}" y1="{}" x2="{}" y2="{}" />"#, width, -descender, width, -ascender));
        // LSB (linha vertical no início)
        svg.push_str(&format!(r#"<line x1="0" y1="{}" x2="0" y2="{}" />"#, -descender, -ascender));
        svg.push_str("</g>");
    }

    // Glifo
    svg.push_str(&format!(
        r#"<g id="glyph" transform="translate(0,0)"><path d="{}" fill="currentColor" /></g>"#,
        glyph.path_data
    ));

    svg.push_str("</svg>");

    Ok(svg)
}