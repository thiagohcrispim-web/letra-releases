//! Fontes usadas por um documento (PDF, AI, PSD, IDML, INDD), comparadas com a biblioteca.
//!
//! Só lê o documento: nunca grava nele. Arquivo estranho ou estragado vira erro, nunca pânico.

use anyhow::{Context, Result};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::{BTreeSet, HashMap};
use std::io::Read;
use std::path::Path;

/// Maior documento aceito (PSDs grandes passam de 1 GB; acima disso é melhor não ler tudo na memória).
const MAX_BYTES: u64 = 1_500_000_000;
/// Maior stream de PDF descompactado (evita "zip bomb").
const MAX_STREAM: u64 = 64 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DocFont {
    /// Nome como está no documento (normalmente o PostScript).
    pub name: String,
    /// in_library, active ou missing.
    pub status: String,
    pub faces: Vec<DocFace>,
}

#[derive(Debug, Serialize, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DocFace {
    pub id: i64,
    pub family: String,
    pub subfamily: String,
    pub active: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocReport {
    pub file_name: String,
    pub format: String,
    /// "alta" ou "media" (INDD: só dá para achar as que a biblioteca conhece).
    pub confidence: String,
    pub fonts: Vec<DocFont>,
}

/// Tira o prefixo de subconjunto do PDF ("ABCDEF+Arial-Bold" → "Arial-Bold").
fn strip_subset(name: &str) -> &str {
    match name.split_once('+') {
        Some((tag, rest)) if tag.len() == 6 && tag.chars().all(|c| c.is_ascii_uppercase()) => rest,
        _ => name,
    }
}

/// Nome de PDF com escapes #xx.
fn pdf_name(raw: &[u8]) -> String {
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'#' && i + 2 < raw.len() {
            if let Ok(b) = u8::from_str_radix(&String::from_utf8_lossy(&raw[i + 1..i + 3]), 16) { out.push(b); i += 3; continue; }
        }
        out.push(raw[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_delim(b: u8) -> bool { b.is_ascii_whitespace() || b"/[]<>()%{}".contains(&b) }

/// Procura `/BaseFont /Nome` e `/FontName /Nome` num pedaço de PDF.
fn scan_pdf_names(data: &[u8], out: &mut BTreeSet<String>) {
    for key in [&b"/BaseFont"[..], &b"/FontName"[..]] {
        let mut from = 0;
        while let Some(pos) = find(&data[from..], key) {
            let mut i = from + pos + key.len();
            from = i;
            while i < data.len() && data[i].is_ascii_whitespace() { i += 1; }
            if i >= data.len() || data[i] != b'/' { continue; }
            let start = i + 1;
            let mut end = start;
            while end < data.len() && !is_delim(data[end]) { end += 1; }
            let name = pdf_name(&data[start..end]);
            let name = strip_subset(&name).trim().to_string();
            if name.len() >= 2 && name.len() <= 120 { out.insert(name); }
        }
    }
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() { return None; }
    hay.windows(needle.len()).position(|w| w == needle)
}

/// PDF e AI: nomes soltos e os que estão dentro de streams compactados (object streams).
pub fn pdf_fonts(data: &[u8]) -> BTreeSet<String> {
    let mut names = BTreeSet::new();
    scan_pdf_names(data, &mut names);
    let mut from = 0;
    while let Some(pos) = find(&data[from..], b"stream") {
        let at = from + pos;
        let mut start = at + 6;
        from = start;
        // "endstream" também contém "stream": pula.
        if at >= 3 && &data[at - 3..at] == b"end" { continue; }
        if data.get(start) == Some(&b'\r') { start += 1; }
        if data.get(start) == Some(&b'\n') { start += 1; }
        let Some(len) = find(&data[start..], b"endstream") else { break };
        let chunk = &data[start..start + len];
        let mut dec = flate2::read::ZlibDecoder::new(chunk).take(MAX_STREAM);
        let mut buf = Vec::new();
        // Stream que não é zlib (imagem, outro filtro) só não rende nada; o que veio até o erro ainda vale.
        let _ = dec.read_to_end(&mut buf);
        if find(&buf, b"/BaseFont").is_some() || find(&buf, b"/FontName").is_some() { scan_pdf_names(&buf, &mut names); }
        from = start + len + 9;
    }
    names
}

/// Texto de string PostScript/engine data: UTF-16BE com BOM ou bytes simples, com escapes \.
fn engine_string(raw: &[u8]) -> String {
    let mut bytes = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == b'\\' && i + 1 < raw.len() { bytes.push(raw[i + 1]); i += 2; } else { bytes.push(raw[i]); i += 1; }
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..].as_chunks::<2>().0.iter().map(|c| u16::from_be_bytes(*c)).collect();
        String::from_utf16_lossy(&units)
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    }
}

/// PSD: em cada camada de texto, o engine data traz `/FontSet [ << /Name (…) >> … ]`.
pub fn psd_fonts(data: &[u8]) -> Result<BTreeSet<String>> {
    if !data.starts_with(b"8BPS") { anyhow::bail!("Não parece um arquivo PSD"); }
    let mut names = BTreeSet::new();
    let mut from = 0;
    while let Some(pos) = find(&data[from..], b"/FontSet") {
        let start = from + pos;
        let end = (start + 64 * 1024).min(data.len());
        let region = &data[start..end];
        // Até o fim da lista: o primeiro "]" fora de string.
        let mut i = 0;
        while i < region.len() {
            if region[i] == b']' { break; }
            if region[i..].starts_with(b"/Name") {
                let mut j = i + 5;
                while j < region.len() && region[j].is_ascii_whitespace() { j += 1; }
                if region.get(j) == Some(&b'(') {
                    let s = j + 1;
                    let mut k = s;
                    while k < region.len() && !(region[k] == b')' && region[k - 1] != b'\\') { k += 1; }
                    let name = engine_string(&region[s..k]).trim_matches(char::from(0)).trim().to_string();
                    if !name.is_empty() && name != "AdobeInvisFont" && name.len() <= 120 { names.insert(name); }
                    i = k;
                }
            } else if region[i] == b'(' {
                // pula strings que não são nomes (podem ter "]")
                let mut k = i + 1;
                while k < region.len() && !(region[k] == b')' && region[k - 1] != b'\\') { k += 1; }
                i = k;
            }
            i += 1;
        }
        from = start + 8;
    }
    Ok(names)
}

/// IDML: Resources/Fonts.xml lista cada fonte com PostScriptName.
pub fn idml_fonts(path: &Path) -> Result<BTreeSet<String>> {
    let file = std::fs::File::open(path)?;
    let mut zip = zip::ZipArchive::new(file).context("IDML inválido (não é um pacote zip)")?;
    let mut xml = String::new();
    zip.by_name("Resources/Fonts.xml").context("O IDML não tem a lista de fontes")?.take(32 * 1024 * 1024).read_to_string(&mut xml)?;
    let mut names = BTreeSet::new();
    let mut rest = xml.as_str();
    while let Some(p) = rest.find("PostScriptName=\"") {
        rest = &rest[p + 16..];
        if let Some(e) = rest.find('"') {
            let n = rest[..e].replace("&amp;", "&").trim().to_string();
            if !n.is_empty() && n != "$ID/" { names.insert(n); }
            rest = &rest[e..];
        }
    }
    Ok(names)
}

/// INDD (formato fechado): o InDesign guarda cada fonte duas vezes, com o nome completo ("Aktiv Grotesk Bold")
/// e o PostScript ("AktivGrotesk-Bold"). Um nome PostScript só conta se o nome completo correspondente também
/// aparece no arquivo: assim palavras soltas do texto não viram fonte.
pub fn indd_fonts(data: &[u8]) -> BTreeSet<String> {
    let ok = |c: u8| c.is_ascii_alphanumeric() || c == b' ' || c == b'-';
    let mut runs: Vec<String> = Vec::new();
    let push = |s: &[u8], runs: &mut Vec<String>| {
        if s.len() >= 4 && runs.len() < 400_000 { runs.push(String::from_utf8_lossy(s).into_owned()); }
    };
    let mut cur = Vec::new();
    for &b in data { if ok(b) { cur.push(b) } else { push(&cur, &mut runs); cur.clear(); } }
    push(&cur, &mut runs);
    for odd in [0usize, 1] {
        cur.clear();
        let mut i = odd;
        while i + 1 < data.len() {
            if data[i + 1] == 0 && ok(data[i]) { cur.push(data[i]) } else { push(&cur, &mut runs); cur.clear(); }
            i += 2;
        }
        push(&cur, &mut runs);
    }
    // Nomes completos: pedaços com espaço. Guardamos a forma compacta (sem espaços, minúscula).
    let full: std::collections::HashSet<String> = runs.iter().filter(|r| r.contains(' '))
        .flat_map(|r| r.split("  ").map(compact).collect::<Vec<_>>()).filter(|c| c.len() >= 4).collect();
    let mut out = BTreeSet::new();
    for r in &runs {
        for token in r.split(' ') {
            let t = token.trim_matches('-');
            let hyphens = t.matches('-').count();
            if hyphens != 1 || !(5..=63).contains(&t.len()) || !t.starts_with(|c: char| c.is_ascii_uppercase()) { continue; }
            if full.contains(&compact(t)) { out.insert(t.to_string()); }
        }
    }
    out
}

/// Lê o documento e devolve os nomes de fonte, o formato e a confiança.
pub fn extract(path: &Path) -> Result<(String, String, BTreeSet<String>)> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let size = std::fs::metadata(path)?.len();
    if size > MAX_BYTES { anyhow::bail!("Documento grande demais ({} MB)", size / 1_000_000); }
    match ext.as_str() {
        "idml" => Ok(("IDML".into(), "alta".into(), idml_fonts(path)?)),
        "pdf" | "ai" | "eps" => {
            let data = std::fs::read(path)?;
            if find(&data[..data.len().min(2048)], b"%PDF").is_none() && find(&data[..data.len().min(2048)], b"%!PS").is_none() {
                anyhow::bail!("Este arquivo não guarda as fontes num formato que o Letra lê (salve como PDF compatível)");
            }
            Ok((ext.to_uppercase(), "alta".into(), pdf_fonts(&data)))
        }
        "psd" | "psb" => { let data = std::fs::read(path)?; Ok(("PSD".into(), "alta".into(), psd_fonts(&data)?)) }
        "indd" | "indt" => { let data = std::fs::read(path)?; Ok(("INDD".into(), "media".into(), indd_fonts(&data))) }
        _ => anyhow::bail!("Formato não suportado. Use PDF, AI, PSD, IDML ou INDD"),
    }
}

fn compact(s: &str) -> String { s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect() }

/// Compara os nomes com a biblioteca: PostScript primeiro, depois nome completo, depois sem espaços e hífens.
/// `strict` (INDD): só nome exato, com maiúsculas, e com cara de nome de fonte ("Família-Estilo" ou "Família Estilo").
pub fn match_library(conn: &Connection, names: &BTreeSet<String>, strict: bool) -> Result<Vec<DocFont>> {
    let active: std::collections::HashSet<i64> = conn.prepare("SELECT face_id FROM activations")?
        .query_map([], |r| r.get(0))?.collect::<Result<_, _>>()?;
    let mut loose: HashMap<String, Vec<DocFace>> = HashMap::new();
    let mut exact: HashMap<String, Vec<DocFace>> = HashMap::new();
    let mut stmt = conn.prepare(
        "SELECT f.id, f.family, f.subfamily, f.postscript_name, f.full_name FROM faces f JOIN files fi ON fi.id = f.file_id
         WHERE fi.status IN ('ok','duplicate')")?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?,
        r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?)))?;
    for row in rows {
        let (id, family, subfamily, ps, full) = row?;
        let face = DocFace { id, family, subfamily, active: active.contains(&id) };
        let mut keys: BTreeSet<String> = BTreeSet::new();
        for n in [ps, full].into_iter().flatten() {
            exact.entry(n.clone()).or_default().push(face.clone());
            keys.insert(compact(&n));
        }
        for k in keys { if !k.is_empty() { loose.entry(k).or_default().push(face.clone()); } }
    }
    let looks_like_font = |n: &str| n.len() >= 5 && (n.contains('-') || n.contains(' ')) && n.chars().next().is_some_and(|c| c.is_ascii_uppercase());
    let mut out = Vec::new();
    for name in names {
        let mut faces = if strict {
            if !looks_like_font(name) { continue; }
            exact.get(name).cloned().unwrap_or_default()
        } else {
            loose.get(&compact(name)).cloned().unwrap_or_default()
        };
        // Quando várias fontes usam o mesmo nome interno, vem primeiro a ativa e a de família parecida com o nome.
        let key = compact(name);
        faces.sort_by_key(|f| (!f.active, !key.starts_with(&compact(&f.family)), f.id));
        // Uma face por estilo: as duplicadas aparecem uma vez só.
        let mut seen = BTreeSet::new();
        faces.retain(|f| seen.insert((f.family.clone(), f.subfamily.clone())));
        if faces.is_empty() && strict { continue; }
        let status = if faces.is_empty() { "missing" } else if faces.iter().any(|f| f.active) { "active" } else { "in_library" };
        out.push(DocFont { name: name.clone(), status: status.into(), faces });
    }
    out.sort_by(|a, b| a.status.cmp(&b.status).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pdf_solto_e_compactado() {
        use std::io::Write;
        let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        enc.write_all(b"<< /Type /Font /BaseFont /ABCDEF+Montserrat-Bold >>").unwrap();
        let z = enc.finish().unwrap();
        let mut pdf = b"%PDF-1.7\n1 0 obj << /Type /Font /BaseFont /Arial#20Black >> endobj\n2 0 obj << /Length 9 /Filter /FlateDecode >>\nstream\n".to_vec();
        pdf.extend_from_slice(&z);
        pdf.extend_from_slice(b"\nendstream\nendobj\n%%EOF");
        let names = pdf_fonts(&pdf);
        assert!(names.contains("Arial Black"), "{names:?}");
        assert!(names.contains("Montserrat-Bold"), "{names:?}");
    }

    #[test]
    fn psd_fontset_utf16() {
        let mut d = b"8BPS....../EngineDict << >> /ResourceDict << /FontSet [ << /Name (".to_vec();
        d.extend_from_slice(&[0xFE, 0xFF, 0, b'I', 0, b'n', 0, b't', 0, b'e', 0, b'r']);
        d.extend_from_slice(b") /Type 1 >> << /Name (AdobeInvisFont) >> << /Name (Lora-Bold) >> ] >>");
        let names = psd_fonts(&d).unwrap();
        assert_eq!(names.into_iter().collect::<Vec<_>>(), vec!["Inter".to_string(), "Lora-Bold".to_string()]);
        assert!(psd_fonts(b"nada").is_err());
    }

    #[test]
    fn indd_so_com_nome_completo() {
        let mut d = b"Montserrat BoldMontserrat-BoldEnglish-Text".to_vec();
        for c in "Lora-Italic".bytes() { d.push(c); d.push(0); }
        d.extend_from_slice(&[0xFF, 0xFF]);
        for c in "Lora Italic".bytes() { d.push(c); d.push(0); }
        d.extend_from_slice(&[0xFF, 0xFF]);
        let f = indd_fonts(&d);
        assert!(f.contains("Montserrat-Bold"), "{f:?}");
        assert!(f.contains("Lora-Italic"), "{f:?}");
        assert!(!f.contains("English-Text"));
    }

    #[test]
    fn compara_com_a_biblioteca() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/schema.sql")).unwrap();
        c.execute("INSERT INTO folders (id, path) VALUES (1, 'C:/F')", []).unwrap();
        c.execute("INSERT INTO files (id, folder_id, path, size, mtime, hash, format) VALUES (1, 1, 'C:/F/m.otf', 1, 1, 'h', 'otf')", []).unwrap();
        c.execute("INSERT INTO faces (id, file_id, family, subfamily, full_name, postscript_name) VALUES (7, 1, 'Montserrat', 'Bold', 'Montserrat Bold', 'Montserrat-Bold')", []).unwrap();
        let names: BTreeSet<String> = ["Montserrat-Bold", "Montserrat Bold", "Comic Neue"].iter().map(|s| s.to_string()).collect();
        let r = match_library(&c, &names, false).unwrap();
        let st: Vec<(&str, &str)> = r.iter().map(|f| (f.name.as_str(), f.status.as_str())).collect();
        assert!(st.contains(&("Comic Neue", "missing")));
        assert!(st.contains(&("Montserrat-Bold", "in_library")));
        c.execute("INSERT INTO activations (face_id) VALUES (7)", []).unwrap();
        let r = match_library(&c, &names, true).unwrap();
        assert_eq!(r.len(), 2);
        assert!(r.iter().all(|f| f.status == "active"));
    }

    /// Teste manual com documentos reais: LETRA_DOCS="a.pdf;b.psd" cargo test --bin letra docs_reais -- --ignored --nocapture
    #[test]
    #[ignore]
    fn docs_reais() {
        let db = directories::ProjectDirs::from("com", "crispypixel", "letra").unwrap().data_dir().join("letra.db");
        let c = Connection::open_with_flags(db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
        for p in std::env::var("LETRA_DOCS").unwrap_or_default().split(';').filter(|p| !p.is_empty()) {
            let t = std::time::Instant::now();
            match extract(Path::new(p)) {
                Ok((fmt, conf, names)) => {
                    let r = match_library(&c, &names, false).unwrap();
                    println!("== {fmt} ({conf}) {:?} — {} nomes lidos, {} mostrados", t.elapsed(), names.len(), r.len());
                    for f in r.iter().take(14) { println!("   {:11} {} -> {}", f.status, f.name, f.faces.first().map(|x| format!("{} {}", x.family, x.subfamily)).unwrap_or_default()); }
                }
                Err(e) => println!("== ERRO {p}: {e:#}"),
            }
        }
    }
}
