//! Fase 13 — Fonte por imagem.
//!
//! Para cada fonte guardamos o "desenho" pequeno de A–Z, a–z e 0–9: a caixa da tinta da letra
//! (em milésimos do em), o avanço e um bitmap 16×16 de 1 bit com a letra esticada para ocupar a caixa.
//! Letras coladas (script) são comparadas como palavra inteira, montada com esses mesmos desenhos.
//! A busca compara as letras recortadas da imagem com essas, sem reabrir os arquivos de fonte.
//! Os arquivos são só lidos.

use anyhow::Result;
use rayon::prelude::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use skrifa_outlines::outline::{DrawSettings, OutlinePen};
use skrifa_outlines::prelude::{LocationRef, Size};
use skrifa_outlines::{FontRef, MetadataProvider};

pub const CHARS: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
pub const GRID: usize = 16;
const BITS_BYTES: usize = GRID * GRID / 8; // 32
const SLOT: usize = 10 + BITS_BYTES; // caixa (4 × i16) + avanço (i16) + bitmap
/// Altura da palavra no modo palavra inteira.
pub const WORD_ROWS: usize = 32;
const RASTER: usize = 32;
const MISSING: i16 = i16::MIN;

pub fn char_index(c: char) -> Option<usize> { CHARS.chars().position(|x| x == c) }

/// Coleta o contorno já achatado em segmentos de reta.
#[derive(Default)]
struct Flatten { segs: Vec<[f32; 4]>, start: (f32, f32), cur: (f32, f32) }

impl Flatten {
    fn line(&mut self, x: f32, y: f32) { self.segs.push([self.cur.0, self.cur.1, x, y]); self.cur = (x, y); }
}

impl OutlinePen for Flatten {
    fn move_to(&mut self, x: f32, y: f32) { self.close(); self.start = (x, y); self.cur = (x, y); }
    fn line_to(&mut self, x: f32, y: f32) { self.line(x, y); }
    fn quad_to(&mut self, cx: f32, cy: f32, x: f32, y: f32) {
        let (x0, y0) = self.cur;
        for i in 1..=6 {
            let t = i as f32 / 6.0; let u = 1.0 - t;
            self.line(u * u * x0 + 2.0 * u * t * cx + t * t * x, u * u * y0 + 2.0 * u * t * cy + t * t * y);
        }
    }
    fn curve_to(&mut self, c1x: f32, c1y: f32, c2x: f32, c2y: f32, x: f32, y: f32) {
        let (x0, y0) = self.cur;
        for i in 1..=8 {
            let t = i as f32 / 8.0; let u = 1.0 - t;
            let (a, b, c, d) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
            self.line(a * x0 + b * c1x + c * c2x + d * x, a * y0 + b * c1y + c * c2y + d * y);
        }
    }
    fn close(&mut self) { if self.cur != self.start { let (x, y) = self.start; self.line(x, y); } }
}

/// Bitmap 16×16 de 1 bit de uma lista de segmentos (regra non-zero), esticado para a caixa da tinta.
/// `y` cresce para cima (unidades da fonte); a linha 0 do bitmap é o topo.
pub fn rasterize(segs: &[[f32; 4]], bbox: [f32; 4]) -> [u8; BITS_BYTES] {
    let [x0, y0, x1, y1] = bbox;
    let (w, h) = ((x1 - x0).max(1e-3), (y1 - y0).max(1e-3));
    let mut cov = [0u16; GRID * GRID];
    let mut xs: Vec<(f32, i32)> = Vec::new();
    for row in 0..RASTER {
        let y = y1 - (row as f32 + 0.5) / RASTER as f32 * h;
        xs.clear();
        for s in segs {
            let (ax, ay, bx, by) = (s[0], s[1], s[2], s[3]);
            if (ay <= y) == (by <= y) { continue; }
            let x = ax + (y - ay) / (by - ay) * (bx - ax);
            xs.push((x, if by > ay { 1 } else { -1 }));
        }
        xs.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut wind = 0;
        for i in 0..xs.len() {
            let before = wind;
            wind += xs[i].1;
            if before == 0 && wind != 0 {
                // Início de um trecho cheio até o próximo ponto onde a volta zera.
                let start = xs[i].0;
                let mut k = i + 1; let mut wk = wind;
                while k < xs.len() { wk += xs[k].1; if wk == 0 { break; } k += 1; }
                let end = if k < xs.len() { xs[k].0 } else { x1 };
                let c0 = (((start - x0) / w) * RASTER as f32 - 0.5).ceil().max(0.0) as usize;
                let c1 = (((end - x0) / w) * RASTER as f32 - 0.5).floor().min(RASTER as f32 - 1.0);
                if c1 < 0.0 { continue; }
                for col in c0..=(c1 as usize) { cov[(row / 2) * GRID + col / 2] += 1; }
            }
        }
    }
    let mut bits = [0u8; BITS_BYTES];
    for (i, c) in cov.iter().enumerate() { if *c >= 2 { bits[i / 8] |= 1 << (i % 8); } } // ≥ metade dos 4 pontos
    bits
}

/// Desenhos de uma face (CHARS.len() × SLOT bytes). `None` se a fonte não abre.
pub fn face_shapes(bytes: &[u8], index: u32) -> Option<Vec<u8>> {
    let font = FontRef::from_index(bytes, index).ok()?;
    let upem = font.metrics(Size::unscaled(), LocationRef::default()).units_per_em.max(1) as f32;
    let charmap = font.charmap();
    let outlines = font.outline_glyphs();
    let glyph_metrics = font.glyph_metrics(Size::unscaled(), LocationRef::default());
    let mut out = Vec::with_capacity(CHARS.len() * SLOT);
    for ch in CHARS.chars() {
        let mut pen = Flatten::default();
        let gid = charmap.map(ch);
        let drawn = gid.and_then(|gid| outlines.get(gid))
            .and_then(|g| g.draw(DrawSettings::unhinted(Size::unscaled(), LocationRef::default()), &mut pen).ok());
        pen.close();
        if drawn.is_none() || pen.segs.is_empty() {
            for _ in 0..5 { out.extend_from_slice(&MISSING.to_le_bytes()); }
            out.extend_from_slice(&[0u8; BITS_BYTES]);
            continue;
        }
        let mut b = [f32::MAX, f32::MAX, f32::MIN, f32::MIN];
        for s in &pen.segs { b[0] = b[0].min(s[0]); b[1] = b[1].min(s[1]); b[2] = b[2].max(s[0]); b[3] = b[3].max(s[1]); }
        let advance = gid.and_then(|g| glyph_metrics.advance_width(g)).unwrap_or(b[2]);
        for v in [b[0], b[1], b[2], b[3], advance] { out.extend_from_slice(&((v / upem * 1000.0).round().clamp(-30000.0, 30000.0) as i16).to_le_bytes()); }
        out.extend_from_slice(&rasterize(&pen.segs, b));
    }
    Some(out)
}

/// Uma letra recortada da imagem. Caixa em pixels (y para baixo); bits como em `rasterize`.
#[derive(Debug, Clone, Deserialize)]
pub struct Letter { pub ch: String, pub bbox: [f32; 4], pub bits: Vec<u8> }

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match { pub face_id: i64, pub score: f32 }

fn slot(data: &[u8], i: usize) -> Option<([f32; 4], &[u8])> { slot_full(data, i).map(|(b, _, bits)| (b, bits)) }

/// Caixa, avanço e bitmap de uma letra guardada.
fn slot_full(data: &[u8], i: usize) -> Option<([f32; 4], f32, &[u8])> {
    let s = data.get(i * SLOT..(i + 1) * SLOT)?;
    let v = |k: usize| i16::from_le_bytes([s[k * 2], s[k * 2 + 1]]);
    if v(0) == MISSING { return None; }
    Some(([v(0) as f32, v(1) as f32, v(2) as f32, v(3) as f32], v(4) as f32, &s[10..]))
}

/// A palavra recortada inteira (modo para letras coladas): WORD_ROWS linhas, `width` colunas, 1 bit por ponto.
#[derive(Debug, Clone, Deserialize)]
pub struct Word { pub text: String, pub width: usize, pub bits: Vec<u8> }

fn bit(bits: &[u8], i: usize) -> bool { bits.get(i / 8).is_some_and(|b| b >> (i % 8) & 1 == 1) }

/// Distância da palavra (0 = igual): a palavra da fonte é montada com os desenhos guardados no mesmo
/// tamanho da imagem e comparada ponto a ponto, mais a diferença de proporção.
pub fn score_word(chars: &[usize], word: &Word, data: &[u8]) -> Option<f32> {
    let mut placed = Vec::with_capacity(chars.len());
    let mut x = 0.0f32;
    let (mut x0, mut y0, mut x1, mut y1) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for &i in chars {
        let (b, adv, bits) = slot_full(data, i)?;
        let bx = [x + b[0], b[1], x + b[2], b[3]];
        x0 = x0.min(bx[0]); y0 = y0.min(bx[1]); x1 = x1.max(bx[2]); y1 = y1.max(bx[3]);
        placed.push((bx, bits));
        x += adv;
    }
    let (fw, fh) = ((x1 - x0).max(1.0), (y1 - y0).max(1.0));
    let (w, h) = (word.width, WORD_ROWS);
    let mut grid = vec![false; w * h];
    for (bx, bits) in &placed {
        // Pinta os pontos de cada letra no grid da palavra (topo = y1).
        let c0 = ((bx[0] - x0) / fw * w as f32).floor().max(0.0) as usize;
        let c1 = (((bx[2] - x0) / fw * w as f32).ceil() as usize).min(w);
        let r0 = ((y1 - bx[3]) / fh * h as f32).floor().max(0.0) as usize;
        let r1 = (((y1 - bx[1]) / fh * h as f32).ceil() as usize).min(h);
        for r in r0..r1 {
            let gr = (((r as f32 + 0.5 - r0 as f32) / (r1 - r0).max(1) as f32) * GRID as f32) as usize;
            for c in c0..c1 {
                let gc = (((c as f32 + 0.5 - c0 as f32) / (c1 - c0).max(1) as f32) * GRID as f32) as usize;
                if bit(bits, gr.min(GRID - 1) * GRID + gc.min(GRID - 1)) { grid[r * w + c] = true; }
            }
        }
    }
    let (mut diff, mut union) = (0u32, 0u32);
    for (i, on) in grid.iter().enumerate() {
        let img = bit(&word.bits, i);
        if *on != img { diff += 1; }
        if *on || img { union += 1; }
    }
    let aspect = ((fw / fh) / (w as f32 / h as f32)).ln().abs();
    Some(diff as f32 / union.max(1) as f32 + 0.5 * aspect)
}

/// Distância (0 = igual) entre as letras da imagem e uma fonte. `None` se faltam letras na fonte.
pub fn score(letters: &[(usize, &Letter)], data: &[u8]) -> Option<f32> {
    // Caixa da palavra inteira, para comparar altura e posição relativa (maiúscula × minúscula, descendentes).
    let mut font_boxes = Vec::with_capacity(letters.len());
    for (i, _) in letters { font_boxes.push(slot(data, *i)?); }
    let (ft, fb) = font_boxes.iter().fold((f32::MIN, f32::MAX), |(t, b), (bx, _)| (t.max(bx[3]), b.min(bx[1])));
    let (it, ib) = letters.iter().fold((f32::MAX, f32::MIN), |(t, b), (_, l)| (t.min(l.bbox[1]), b.max(l.bbox[3])));
    let (fh, ih) = ((ft - fb).max(1.0), (ib - it).max(1.0));
    let (mut shape, mut aspect, mut layout) = (0.0, 0.0, 0.0);
    for ((_, l), (bx, bits)) in letters.iter().zip(&font_boxes) {
        let diff: u32 = bits.iter().zip(&l.bits).map(|(a, b)| (a ^ b).count_ones()).sum();
        shape += diff as f32 / (GRID * GRID) as f32;
        let fa = ((bx[2] - bx[0]).max(1.0)) / ((bx[3] - bx[1]).max(1.0));
        let ia = ((l.bbox[2] - l.bbox[0]).max(1.0)) / ((l.bbox[3] - l.bbox[1]).max(1.0));
        aspect += (fa / ia).ln().abs();
        // Topo e base da letra na altura da palavra (0 = topo da palavra, 1 = base).
        let (ftop, fbot) = ((ft - bx[3]) / fh, (ft - bx[1]) / fh);
        let (itop, ibot) = ((l.bbox[1] - it) / ih, (l.bbox[3] - it) / ih);
        layout += (ftop - itop).abs() + (fbot - ibot).abs();
    }
    let n = letters.len() as f32;
    Some(shape / n + 0.25 * aspect / n + 0.5 * layout / n)
}

/// Faces sem desenho (ou com arquivo mudado): (face, caminho, índice, hash).
pub fn missing(conn: &Connection) -> Result<Vec<(i64, String, u32, String)>> {
    let mut stmt = conn.prepare("SELECT f.id, fi.path, f.face_index, fi.hash FROM faces f JOIN files fi ON fi.id = f.file_id
        LEFT JOIN font_shapes s ON s.face_id = f.id WHERE fi.status <> 'corrupt' AND f.status = 'ok' AND (s.face_id IS NULL OR s.hash <> fi.hash) ORDER BY fi.path, f.face_index")?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? as u32, r.get(3)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn counts(conn: &Connection) -> Result<(i64, i64)> {
    let total: i64 = conn.query_row("SELECT count(*) FROM faces f JOIN files fi ON fi.id = f.file_id WHERE fi.status <> 'corrupt' AND f.status = 'ok'", [], |r| r.get(0))?;
    let done: i64 = conn.query_row("SELECT count(*) FROM font_shapes s JOIN faces f ON f.id = s.face_id JOIN files fi ON fi.id = f.file_id WHERE s.hash = fi.hash", [], |r| r.get(0))?;
    Ok((done, total))
}

/// Guardado comprimido (deflate): os bitmaps têm muito zero e o banco fica ~3× menor.
fn pack(data: &[u8]) -> Vec<u8> {
    use std::io::Write;
    let mut e = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = e.write_all(data);
    e.finish().unwrap_or_default()
}

fn unpack(data: &[u8]) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut out = Vec::with_capacity(CHARS.len() * SLOT);
    flate2::read::DeflateDecoder::new(data).read_to_end(&mut out).ok()?;
    (out.len() == CHARS.len() * SLOT).then_some(out)
}

/// Calcula um lote em paralelo (só leitura dos arquivos). Fonte ilegível vira um desenho vazio: não trava.
pub fn compute(batch: &[(i64, String, u32, String)]) -> Vec<(i64, String, Vec<u8>)> {
    batch.par_iter().map(|(id, path, index, hash)| {
        let data = std::fs::read(path).ok().and_then(|b| face_shapes(&b, *index)).map(|d| pack(&d)).unwrap_or_default();
        (*id, hash.clone(), data)
    }).collect()
}

pub fn store(conn: &Connection, rows: &[(i64, String, Vec<u8>)]) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    {
        let mut st = tx.prepare("INSERT INTO font_shapes (face_id, hash, data) VALUES (?, ?, ?) ON CONFLICT(face_id) DO UPDATE SET hash = excluded.hash, data = excluded.data")?;
        for (id, hash, data) in rows { st.execute(params![id, hash, data])?; }
    }
    tx.commit()?;
    Ok(())
}

/// As `limit` fontes mais parecidas, lendo os desenhos guardados.
pub fn search(conn: &Connection, letters: &[Letter], word: Option<&Word>, limit: usize) -> Result<Vec<Match>> {
    let usable: Vec<(usize, &Letter)> = letters.iter()
        .filter_map(|l| { let c = l.ch.chars().next()?; Some((char_index(c)?, l)) })
        .filter(|(_, l)| l.bits.len() == BITS_BYTES)
        .collect();
    // Palavra inteira: letras sem acento que a busca conhece (as outras não entram na montagem).
    let word = word.filter(|w| w.width > 0 && w.bits.len() * 8 >= w.width * WORD_ROWS);
    let chars: Vec<usize> = word.map(|w| w.text.chars().filter_map(|c| c.to_string().as_str().chars().next()).filter_map(char_index).collect()).unwrap_or_default();
    if usable.is_empty() && chars.is_empty() { anyhow::bail!("Digite as letras da imagem (A–Z, a–z, 0–9) para comparar"); }
    let mut stmt = conn.prepare("SELECT face_id, data FROM font_shapes WHERE length(data) > 0")?;
    let mut rows = stmt.query([])?;
    let mut all: Vec<Match> = Vec::new();
    // Lê em blocos e compara cada bloco em paralelo.
    let mut block: Vec<(i64, Vec<u8>)> = Vec::with_capacity(4096);
    let flush = |block: &mut Vec<(i64, Vec<u8>)>, all: &mut Vec<Match>| {
        all.extend(block.par_iter().filter_map(|(id, packed)| {
            let data = unpack(packed)?;
            let s = match word { Some(w) if usable.is_empty() => score_word(&chars, w, &data), _ => score(&usable, &data) }?;
            Some(Match { face_id: *id, score: s })
        }).collect::<Vec<_>>());
        block.clear();
    };
    while let Some(r) = rows.next()? {
        block.push((r.get(0)?, r.get(1)?));
        if block.len() == 4096 { flush(&mut block, &mut all); }
    }
    flush(&mut block, &mut all);
    all.sort_by(|a, b| a.score.total_cmp(&b.score));
    all.truncate(limit);
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quadrado_preenche_o_bitmap() {
        let segs = vec![[0.0, 0.0, 10.0, 0.0], [10.0, 0.0, 10.0, 10.0], [10.0, 10.0, 0.0, 10.0], [0.0, 10.0, 0.0, 0.0]];
        let bits = rasterize(&segs, [0.0, 0.0, 10.0, 10.0]);
        assert!(bits.iter().all(|b| *b == 0xFF));
        // Moldura (buraco no meio, sentido contrário): o centro fica vazio.
        let mut ring = segs.clone();
        ring.extend([[3.0, 3.0, 3.0, 7.0], [3.0, 7.0, 7.0, 7.0], [7.0, 7.0, 7.0, 3.0], [7.0, 3.0, 3.0, 3.0]]);
        let bits = rasterize(&ring, [0.0, 0.0, 10.0, 10.0]);
        let on = |r: usize, c: usize| bits[(r * GRID + c) / 8] >> ((r * GRID + c) % 8) & 1 == 1;
        assert!(on(0, 0) && on(15, 15) && !on(8, 8));
    }

    /// A própria fonte desenhada é a mais parecida consigo mesma (distância 0) e outra fonte fica longe.
    #[test]
    fn mesma_fonte_vence() {
        // Fontes do Windows, só leitura.
        let fonts: Vec<Vec<u8>> = ["arial.ttf", "times.ttf", "georgia.ttf", "verdana.ttf"].iter()
            .filter_map(|f| std::fs::read(format!("C:/Windows/Fonts/{f}")).ok()).collect();
        assert!(fonts.len() >= 2, "precisa de 2 fontes de teste válidas");
        let shapes: Vec<Vec<u8>> = fonts.iter().map(|b| face_shapes(b, 0).unwrap()).collect();
        // Letras "da imagem" = desenho da fonte 0 (caixa em pixels, y para baixo).
        let letters: Vec<Letter> = "Hamburg".chars().filter_map(|c| {
            let (bx, bits) = slot(&shapes[0], char_index(c)?)?;
            Some(Letter { ch: c.to_string(), bbox: [bx[0], -bx[3], bx[2], -bx[1]], bits: bits.to_vec() })
        }).collect();
        let usable: Vec<(usize, &Letter)> = letters.iter().map(|l| (char_index(l.ch.chars().next().unwrap()).unwrap(), l)).collect();
        let own = score(&usable, &shapes[0]).unwrap();
        assert!(own < 1e-3, "própria fonte: {own}");
        for other in &shapes[1..] {
            if let Some(s) = score(&usable, other) { assert!(s > own, "outra fonte {s} ≤ {own}"); }
        }
    }
}

/// Testes com a biblioteca real (cópia do banco): `LETRA_DB_COPY=… cargo test --bin letra shapes_real -- --ignored --nocapture`.
#[cfg(test)]
mod real {
    use super::*;

    fn open() -> Option<Connection> {
        let path = std::env::var("LETRA_DB_COPY").ok()?;
        let c = Connection::open(path).ok()?;
        c.execute_batch("CREATE TABLE IF NOT EXISTS font_shapes (face_id INTEGER PRIMARY KEY, hash TEXT NOT NULL, data BLOB NOT NULL);").ok()?;
        Some(c)
    }

    #[test]
    #[ignore]
    fn shapes_real_build() {
        let Some(c) = open() else { return };
        let t = std::time::Instant::now();
        let todo = missing(&c).unwrap();
        println!("faltam {}", todo.len());
        for (i, chunk) in todo.chunks(500).enumerate() {
            let rows = compute(chunk);
            store(&c, &rows).unwrap();
            if i % 10 == 0 { println!("{} de {} em {:?}", (i + 1) * 500, todo.len(), t.elapsed()); }
        }
        println!("pronto em {:?}; {:?}", t.elapsed(), counts(&c).unwrap());
    }

    #[test]
    #[ignore]
    fn shapes_real_search() {
        let (Some(c), Ok(file)) = (open(), std::env::var("LETRA_LETTERS")) else { return };
        let cases: Vec<(String, Vec<Letter>, Option<Word>)> = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
        for (label, letters, word) in cases {
            let t = std::time::Instant::now();
            let found = search(&c, &letters, word.as_ref(), 5).unwrap();
            let names: Vec<String> = found.iter().map(|m| c.query_row("SELECT full_name FROM faces WHERE id = ?", [m.face_id], |r| r.get::<_, String>(0)).unwrap_or_default() + &format!(" ({:.3})", m.score)).collect();
            println!("{label} [{:?}]: {}", t.elapsed(), names.join(" | "));
        }
    }
}
