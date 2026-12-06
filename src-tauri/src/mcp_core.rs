//! Núcleo do MCP do Letra: o que as IAs podem consultar (fase M1, só leitura).
//!
//! Usado por dois lados: o binário `letra-mcp` (servidor stdio que as IAs abrem) e o app
//! (interruptor, nível e registro na aba MCP). Nada aqui altera, move ou apaga fontes.

#![allow(dead_code)] // cada lado usa uma parte

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::path::PathBuf;

/// Chaves na tabela settings.
pub const KEY_ENABLED: &str = "mcp_enabled";
pub const KEY_LEVEL: &str = "mcp_level";

/// Registro de tudo o que as IAs pediram (a aba MCP mostra ao vivo).
pub const LOG_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS mcp_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
    client TEXT NOT NULL DEFAULT '',
    tool TEXT NOT NULL,
    args TEXT NOT NULL DEFAULT '',
    ok INTEGER NOT NULL DEFAULT 1,
    summary TEXT NOT NULL DEFAULT ''
)";

/// Propostas da IA (fase M2): nada é gravado até a pessoa aprovar no Letra.
pub const PROPOSALS_SCHEMA: &str = "CREATE TABLE IF NOT EXISTS mcp_proposals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    client TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,              -- copy | convert
    face_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    payload TEXT NOT NULL,           -- JSON: changes, glyph_edits, format(s)
    status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected | expired | failed
    result TEXT NOT NULL DEFAULT '', -- caminhos gerados ou motivo
    decided_at TEXT
)";

/// Propostas pendentes expiram depois de 24 h.
pub fn expire_old(conn: &Connection) -> Result<()> {
    conn.execute("UPDATE mcp_proposals SET status = 'expired', decided_at = datetime('now')
                  WHERE status = 'pending' AND created_at < datetime('now', '-1 day')", [])?;
    Ok(())
}

/// Nível de acesso: "read" (só ver, padrão) ou "propose" (também propor fontes novas).
pub fn level(conn: &Connection) -> String {
    setting(conn, KEY_LEVEL).filter(|l| l == "propose" || l == "organize").unwrap_or_else(|| "read".into())
}

pub fn ensure_can_propose(conn: &Connection) -> Result<()> {
    if level(conn) != "read" { return Ok(()); }
    anyhow::bail!("O Letra está em \"Só ver\". Para propor fontes, a pessoa precisa escolher \"Ver e propor fontes\" na aba MCP.")
}

pub fn create_proposal(conn: &Connection, client: &str, kind: &str, face_id: i64, title: &str, payload: &serde_json::Value) -> Result<i64> {
    if !matches!(kind, "copy" | "convert" | "organize") { anyhow::bail!("Tipo de proposta inválido"); }
    if kind != "organize" { face_file(conn, face_id)?; }
    conn.execute("INSERT INTO mcp_proposals (client, kind, face_id, title, payload) VALUES (?, ?, ?, ?, ?)",
        params![client, kind, face_id, title.chars().take(200).collect::<String>(), payload.to_string()])?;
    Ok(conn.last_insert_rowid())
}

/// Letras do português como base + acento combinante (o mesmo par que o sidecar usa para compor).
pub const PT_COMPOSITIONS: &[(char, char, char)] = &[
    ('á','a','\u{301}'),('à','a','\u{300}'),('â','a','\u{302}'),('ã','a','\u{303}'),('ä','a','\u{308}'),
    ('é','e','\u{301}'),('ê','e','\u{302}'),('è','e','\u{300}'),('í','i','\u{301}'),('ó','o','\u{301}'),
    ('ô','o','\u{302}'),('õ','o','\u{303}'),('ú','u','\u{301}'),('ü','u','\u{308}'),('ç','c','\u{327}'),
    ('Á','A','\u{301}'),('À','A','\u{300}'),('Â','A','\u{302}'),('Ã','A','\u{303}'),('Ä','A','\u{308}'),
    ('É','E','\u{301}'),('Ê','E','\u{302}'),('È','E','\u{300}'),('Í','I','\u{301}'),('Ó','O','\u{301}'),
    ('Ô','O','\u{302}'),('Õ','O','\u{303}'),('Ú','U','\u{301}'),('Ü','U','\u{308}'),('Ç','C','\u{327}'),
];

/// Formas soltas do mesmo acento (espelha MARK_ALIASES do sidecar).
fn mark_present(mark: char, cps: &std::collections::HashSet<u32>) -> bool {
    let alts: &[u32] = match mark as u32 { 0x301 => &[0xB4, 0x2CA], 0x300 => &[0x60, 0x2CB], 0x302 => &[0x2C6, 0x5E],
        0x303 => &[0x2DC, 0x7E], 0x308 => &[0xA8], 0x327 => &[0xB8], _ => &[] };
    cps.contains(&(mark as u32)) || alts.iter().any(|a| cps.contains(a))
}

/// Letras do português que faltam e se dá para compor (base e acento existem na fonte).
pub fn missing_glyphs(codepoints: &[u32]) -> Vec<serde_json::Value> {
    let cps: std::collections::HashSet<u32> = codepoints.iter().copied().collect();
    PT_COMPOSITIONS.iter().filter(|(ch, _, _)| !cps.contains(&(*ch as u32))).map(|(ch, base, mark)| {
        let has_base = cps.contains(&(*base as u32));
        let has_mark = mark_present(*mark, &cps);
        serde_json::json!({"character": ch.to_string(), "base": base.to_string(), "mark": mark.to_string(),
            "composable": has_base && has_mark,
            "why_not": if has_base && has_mark { serde_json::Value::Null } else if !has_base { "falta a letra base".into() } else { "falta o acento solto: desenhe com path".into() }})
    }).collect()
}

pub fn ensure_can_organize(conn: &Connection) -> Result<()> {
    if level(conn) == "organize" { return Ok(()); }
    anyhow::bail!("Para propor coleções, tags e favoritos, a pessoa precisa escolher \"Ver, propor fontes e organizar\" na aba MCP.")
}

/// Operações de organização aceitas. Nunca ativa, nunca mexe em arquivo, nunca apaga coleção.
const ORGANIZE_OPS: &[&str] = &["create_collection", "add_to_collection", "remove_from_collection", "add_tag", "remove_tag", "favorite", "unfavorite"];

/// Confere e normaliza um pedido de organização: nomes limpos, faces que existem, no máximo 2000 faces.
pub fn validate_organize(conn: &Connection, actions: &serde_json::Value) -> Result<serde_json::Value> {
    let list = actions.as_array().ok_or_else(|| anyhow::anyhow!("actions precisa ser uma lista"))?;
    if list.is_empty() || list.len() > 100 { anyhow::bail!("Mande de 1 a 100 ações"); }
    let mut out = Vec::new();
    let mut total = 0usize;
    for a in list {
        let op = a["op"].as_str().unwrap_or("");
        if !ORGANIZE_OPS.contains(&op) { anyhow::bail!("Operação desconhecida: {op}. Use: {}", ORGANIZE_OPS.join(", ")); }
        let name_key = match op { "add_tag" | "remove_tag" => Some("tag"), "favorite" | "unfavorite" => None, _ => Some("collection") };
        let name = name_key.map(|k| a[k].as_str().unwrap_or("").trim().chars().take(80).collect::<String>());
        if let (Some(k), Some(n)) = (name_key, &name) { if n.is_empty() { anyhow::bail!("{op} precisa de \"{k}\""); } }
        let mut faces: Vec<i64> = a["face_ids"].as_array().map(|v| v.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
        faces.sort(); faces.dedup();
        if op != "create_collection" && faces.is_empty() { anyhow::bail!("{op} precisa de face_ids"); }
        for id in &faces {
            let ok: i64 = conn.query_row("SELECT COUNT(*) FROM faces WHERE id = ?", params![id], |r| r.get(0))?;
            if ok == 0 { anyhow::bail!("Fonte {id} não existe na biblioteca"); }
        }
        total += faces.len();
        if total > 2000 { anyhow::bail!("No máximo 2000 fontes por pedido"); }
        let mut v = serde_json::json!({ "op": op, "face_ids": faces });
        if let (Some(k), Some(n)) = (name_key, name) { v[k] = n.into(); }
        out.push(v);
    }
    Ok(serde_json::Value::Array(out))
}

/// Aplica a organização aprovada numa transação só (tudo ou nada). Coleções são achadas pelo nome
/// e criadas se faltarem. Devolve um resumo em português.
pub fn apply_organize(conn: &Connection, actions: &serde_json::Value) -> Result<String> {
    let tx = conn.unchecked_transaction()?;
    let (mut cols, mut added, mut removed) = (0, 0usize, 0usize);
    let collection = |tx: &rusqlite::Transaction, name: &str, cols: &mut i32| -> Result<i64> {
        if let Some(id) = tx.query_row("SELECT id FROM collections WHERE name = ? COLLATE NOCASE", params![name], |r| r.get(0)).optional()? { return Ok(id); }
        tx.execute("INSERT INTO collections (name) VALUES (?)", params![name])?;
        *cols += 1;
        Ok(tx.last_insert_rowid())
    };
    let tag = |tx: &rusqlite::Transaction, name: &str| -> Result<i64> {
        tx.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", params![name])?;
        Ok(tx.query_row("SELECT id FROM tags WHERE name = ?", params![name], |r| r.get(0))?)
    };
    for a in actions.as_array().into_iter().flatten() {
        let faces: Vec<i64> = a["face_ids"].as_array().map(|v| v.iter().filter_map(|x| x.as_i64()).collect()).unwrap_or_default();
        let name = a["collection"].as_str().or(a["tag"].as_str()).unwrap_or("");
        match a["op"].as_str().unwrap_or("") {
            "create_collection" => { collection(&tx, name, &mut cols)?; }
            "add_to_collection" => { let c = collection(&tx, name, &mut cols)?;
                for f in faces { added += tx.execute("INSERT OR IGNORE INTO collection_faces (collection_id, face_id) VALUES (?, ?)", params![c, f])?; } }
            "remove_from_collection" => { let c = collection(&tx, name, &mut cols)?;
                for f in faces { removed += tx.execute("DELETE FROM collection_faces WHERE collection_id = ? AND face_id = ?", params![c, f])?; } }
            "add_tag" => { let t = tag(&tx, name)?;
                for f in faces { added += tx.execute("INSERT OR IGNORE INTO face_tags (face_id, tag_id) VALUES (?, ?)", params![f, t])?; } }
            "remove_tag" => { let t = tag(&tx, name)?;
                for f in faces { removed += tx.execute("DELETE FROM face_tags WHERE face_id = ? AND tag_id = ?", params![f, t])?; } }
            "favorite" => for f in faces { added += tx.execute("INSERT OR IGNORE INTO favorites (face_id) VALUES (?)", params![f])?; },
            "unfavorite" => for f in faces { removed += tx.execute("DELETE FROM favorites WHERE face_id = ?", params![f])?; },
            other => anyhow::bail!("Operação desconhecida: {other}"),
        }
    }
    tx.commit()?;
    Ok(format!("{cols} coleção(ões) nova(s), {added} inclusão(ões), {removed} remoção(ões)"))
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Proposal {
    pub id: i64,
    pub created_at: String,
    pub client: String,
    pub kind: String,
    pub face_id: i64,
    pub title: String,
    pub payload: serde_json::Value,
    pub status: String,
    pub result: String,
}

fn row_to_proposal(r: &rusqlite::Row) -> rusqlite::Result<Proposal> {
    let payload: String = r.get(6)?;
    Ok(Proposal { id: r.get(0)?, created_at: r.get(1)?, client: r.get(2)?, kind: r.get(3)?, face_id: r.get(4)?, title: r.get(5)?,
        payload: serde_json::from_str(&payload).unwrap_or(serde_json::Value::Null), status: r.get(7)?, result: r.get(8)? })
}
const PROPOSAL_COLS: &str = "id, created_at, client, kind, face_id, title, payload, status, result";

pub fn get_proposal(conn: &Connection, id: i64) -> Result<Proposal> {
    expire_old(conn)?;
    conn.query_row(&format!("SELECT {PROPOSAL_COLS} FROM mcp_proposals WHERE id = ?"), [id], row_to_proposal)
        .optional()?.context("Proposta não encontrada")
}

pub fn list_proposals(conn: &Connection, only_pending: bool) -> Result<Vec<Proposal>> {
    expire_old(conn)?;
    let filter = if only_pending { "WHERE status = 'pending'" } else { "" };
    let mut s = conn.prepare(&format!("SELECT {PROPOSAL_COLS} FROM mcp_proposals {filter} ORDER BY id DESC LIMIT 50"))?;
    let v = s.query_map([], row_to_proposal)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(v)
}

/// Fecha uma proposta pendente (aprovada, recusada ou com falha). Não reabre propostas já decididas.
pub fn decide(conn: &Connection, id: i64, status: &str, result: &str) -> Result<()> {
    if !matches!(status, "approved" | "rejected" | "failed") { anyhow::bail!("Estado inválido"); }
    let n = conn.execute("UPDATE mcp_proposals SET status = ?, result = ?, decided_at = datetime('now') WHERE id = ? AND status = 'pending'",
        params![status, result, id])?;
    if n == 0 { anyhow::bail!("Esta proposta já foi decidida ou expirou"); }
    Ok(())
}

/// Caminho do banco do Letra (o mesmo do app).
pub fn db_path() -> Result<PathBuf> {
    Ok(directories::ProjectDirs::from("com", "crispypixel", "letra").context("Pasta de dados indisponível")?.data_dir().join("letra.db"))
}

/// Abre o banco do app sem criar nada além do registro do MCP.
pub fn open_db() -> Result<Connection> {
    let path = db_path()?;
    if !path.exists() { anyhow::bail!("O Letra ainda não foi aberto neste computador: abra o app e adicione uma pasta de fontes."); }
    let conn = Connection::open(path)?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    conn.execute_batch(LOG_SCHEMA)?;
    conn.execute_batch(PROPOSALS_SCHEMA)?;
    Ok(conn)
}

fn setting(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM settings WHERE key = ?", [key], |r| r.get(0)).optional().ok().flatten()
}

/// O acesso das IAs só vale com o interruptor da aba MCP ligado.
pub fn ensure_enabled(conn: &Connection) -> Result<()> {
    if setting(conn, KEY_ENABLED).as_deref() == Some("true") { return Ok(()); }
    anyhow::bail!("O acesso de IAs está desligado. Abra o Letra, vá na aba MCP e ligue \"Permitir que IAs acessem o Letra\".")
}

pub fn log(conn: &Connection, client: &str, tool: &str, args: &str, ok: bool, summary: &str) {
    let args: String = args.chars().take(400).collect();
    let summary: String = summary.chars().take(300).collect();
    let _ = conn.execute("INSERT INTO mcp_log (client, tool, args, ok, summary) VALUES (?, ?, ?, ?, ?)", params![client, tool, args, ok as i64, summary]);
    // Guarda só as 2000 mais recentes.
    let _ = conn.execute("DELETE FROM mcp_log WHERE id <= (SELECT MAX(id) - 2000 FROM mcp_log)", []);
}

#[derive(Debug, Serialize, PartialEq)]
pub struct FaceRow {
    pub face_id: i64,
    pub family: String,
    pub style: String,
    pub postscript_name: String,
    pub weight: i64,
    pub italic: bool,
    pub classification: Option<String>,
    pub variable: bool,
    pub glyphs: i64,
    pub accents_pt: bool,
    pub format: String,
    pub active: bool,
    pub path: String,
}

/// Busca na biblioteca (nome, designer, fabricante) com filtros simples.
pub fn search_faces(conn: &Connection, query: &str, classification: Option<&str>, active_only: bool, limit: usize) -> Result<(Vec<FaceRow>, i64)> {
    let q = query.trim();
    let mut sql = String::from(
        "SELECT fa.id, fa.family, fa.subfamily, fa.postscript_name, fa.weight, fa.italic, fa.classification, fa.is_variable,
                fa.glyph_count, fa.scripts, fi.format, (a.face_id IS NOT NULL), fi.path
         FROM faces fa JOIN files fi ON fi.id = fa.file_id LEFT JOIN activations a ON a.face_id = fa.id
         WHERE fi.status IN ('ok','duplicate')");
    let mut args: Vec<String> = Vec::new();
    if !q.is_empty() {
        sql.push_str(" AND (fa.family LIKE ?1 OR fa.full_name LIKE ?1 OR fa.postscript_name LIKE ?1 OR IFNULL(fa.designer,'') LIKE ?1 OR IFNULL(fa.foundry,'') LIKE ?1)");
        args.push(format!("%{q}%"));
    }
    if let Some(c) = classification.filter(|c| !c.is_empty()) {
        sql.push_str(&format!(" AND fa.classification = ?{}", args.len() + 1));
        args.push(c.to_string());
    }
    if active_only { sql.push_str(" AND a.face_id IS NOT NULL"); }
    let count_sql = format!("SELECT COUNT(*) FROM ({sql})");
    let total: i64 = conn.query_row(&count_sql, rusqlite::params_from_iter(args.iter()), |r| r.get(0))?;
    sql.push_str(&format!(" ORDER BY fa.family COLLATE NOCASE, fa.weight, fa.italic LIMIT {}", limit.clamp(1, 200)));
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(rusqlite::params_from_iter(args.iter()), |r| {
        let scripts: String = r.get::<_, Option<String>>(9)?.unwrap_or_default();
        Ok(FaceRow {
            face_id: r.get(0)?, family: r.get(1)?, style: r.get(2)?, postscript_name: r.get(3)?, weight: r.get(4)?,
            italic: r.get::<_, i64>(5)? != 0, classification: r.get(6)?, variable: r.get::<_, i64>(7)? != 0, glyphs: r.get(8)?,
            accents_pt: scripts.contains("pt-BR"), format: r.get(10)?, active: r.get::<_, i64>(11)? != 0, path: r.get(12)?,
        })
    })?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok((rows, total))
}

/// Caminho e índice do arquivo de uma face.
pub fn face_file(conn: &Connection, face_id: i64) -> Result<(String, u32, String)> {
    conn.query_row(
        "SELECT fi.path, fa.face_index, fa.full_name FROM faces fa JOIN files fi ON fi.id = fa.file_id WHERE fa.id = ?",
        [face_id], |r| Ok((r.get(0)?, r.get::<_, i64>(1)?.max(0) as u32, r.get(2)?)),
    ).optional()?.context("Fonte não encontrada na biblioteca (use library_search para achar o face_id)")
}

#[derive(Debug, Serialize)]
pub struct LibrarySummary {
    pub faces: i64,
    pub families: i64,
    pub active: i64,
    pub folders: Vec<String>,
    pub collections: Vec<(String, i64)>,
    pub tags: Vec<(String, i64)>,
    pub by_classification: Vec<(String, i64)>,
}

pub fn library_summary(conn: &Connection) -> Result<LibrarySummary> {
    let one = |sql: &str| -> Result<i64> { Ok(conn.query_row(sql, [], |r| r.get(0))?) };
    let pairs = |sql: &str| -> Result<Vec<(String, i64)>> {
        let mut s = conn.prepare(sql)?;
        let v = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(v)
    };
    let mut s = conn.prepare("SELECT path FROM folders ORDER BY path")?;
    let folders = s.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(LibrarySummary {
        faces: one("SELECT COUNT(*) FROM faces")?,
        families: one("SELECT COUNT(DISTINCT family) FROM faces")?,
        active: one("SELECT COUNT(*) FROM activations")?,
        folders,
        collections: pairs("SELECT c.name, COUNT(cf.face_id) FROM collections c LEFT JOIN collection_faces cf ON cf.collection_id = c.id GROUP BY c.id ORDER BY c.name")?,
        tags: pairs("SELECT t.name, COUNT(ft.face_id) FROM tags t LEFT JOIN face_tags ft ON ft.tag_id = t.id GROUP BY t.id ORDER BY 2 DESC LIMIT 60")?,
        by_classification: pairs("SELECT IFNULL(classification,'sem tipo'), COUNT(*) FROM faces GROUP BY 1 ORDER BY 2 DESC")?,
    })
}

#[derive(Debug, Serialize)]
pub struct HealthSummary {
    pub duplicates: i64,
    pub corrupt: Vec<(String, String)>,
    pub missing: Vec<String>,
    pub name_conflicts: Vec<(String, i64)>,
}

pub fn health_summary(conn: &Connection) -> Result<HealthSummary> {
    let mut s = conn.prepare("SELECT path, IFNULL(error,'') FROM files WHERE status = 'corrupt' ORDER BY path LIMIT 50")?;
    let corrupt = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let mut s = conn.prepare("SELECT path FROM files WHERE status = 'missing' ORDER BY path LIMIT 50")?;
    let missing = s.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    let mut s = conn.prepare(
        "SELECT fa.postscript_name, COUNT(DISTINCT fi.hash) n FROM faces fa JOIN files fi ON fi.id = fa.file_id
         WHERE fi.status IN ('ok','duplicate') GROUP BY fa.postscript_name HAVING n > 1 ORDER BY n DESC LIMIT 50")?;
    let name_conflicts = s.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(HealthSummary {
        duplicates: conn.query_row("SELECT COUNT(*) FROM files WHERE status = 'duplicate'", [], |r| r.get(0))?,
        corrupt, missing, name_conflicts,
    })
}

/// Blocos Unicode mais usados em fontes latinas, com nome em português.
pub const BLOCKS: &[(u32, u32, &str)] = &[
    (0x0020, 0x007F, "Latim básico"), (0x00A0, 0x00FF, "Latim-1 (acentos do português)"), (0x0100, 0x017F, "Latim estendido A"),
    (0x0180, 0x024F, "Latim estendido B"), (0x0250, 0x02AF, "Alfabeto fonético"), (0x02B0, 0x02FF, "Modificadores"),
    (0x0300, 0x036F, "Acentos combinantes"), (0x0370, 0x03FF, "Grego"), (0x0400, 0x04FF, "Cirílico"),
    (0x1E00, 0x1EFF, "Latim estendido adicional (vietnamita)"), (0x2000, 0x206F, "Pontuação geral"),
    (0x2070, 0x209F, "Sobrescritos e subscritos"), (0x20A0, 0x20CF, "Moedas"), (0x2100, 0x214F, "Símbolos de letra"),
    (0x2150, 0x218F, "Frações e números romanos"), (0x2190, 0x21FF, "Setas"), (0x2200, 0x22FF, "Operadores matemáticos"),
    (0x2500, 0x257F, "Desenho de caixas"), (0x25A0, 0x25FF, "Formas geométricas"), (0x2600, 0x26FF, "Símbolos diversos"),
    (0xE000, 0xF8FF, "Uso privado (ícones)"), (0xFB00, 0xFB4F, "Ligaduras prontas (fi, fl)"),
];

/// Quantos caracteres a fonte tem em cada bloco (só os blocos com algum).
pub fn coverage(codepoints: &[u32]) -> Vec<(String, String, usize, u32)> {
    let mut out = Vec::new();
    for &(a, b, name) in BLOCKS {
        let n = codepoints.iter().filter(|&&c| c >= a && c <= b).count();
        if n > 0 { out.push((name.to_string(), format!("U+{a:04X}–U+{b:04X}"), n, b - a + 1)); }
    }
    let others = codepoints.iter().filter(|&&c| !BLOCKS.iter().any(|&(a, b, _)| c >= a && c <= b)).count();
    if others > 0 { out.push(("Outros".into(), String::new(), others, 0)); }
    out
}

/// Caracteres do português que faltam na fonte.
pub fn missing_pt(codepoints: &[u32]) -> String {
    "ÁÀÂÃÉÊÍÓÔÕÚÜÇáàâãéêíóôõúüç".chars().filter(|c| !codepoints.contains(&(*c as u32))).collect()
}

/// Onde está o letra-tools.exe (fontTools): ao lado do executável ou, em desenvolvimento, em sidecar/dist.
pub fn sidecar_exe() -> Result<PathBuf> {
    let here = std::env::current_exe()?.parent().context("Pasta do executável")?.join("letra-tools.exe");
    if here.is_file() { return Ok(here); }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/dist/letra-tools.exe");
    if dev.is_file() { return Ok(dev); }
    anyhow::bail!("letra-tools.exe não encontrado")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(include_str!("../migrations/schema.sql")).unwrap();
        c.execute_batch(LOG_SCHEMA).unwrap();
        c.execute_batch(PROPOSALS_SCHEMA).unwrap();
        c.execute("INSERT INTO folders (id, path) VALUES (1, 'C:/F')", []).unwrap();
        for (id, fam, class, scripts) in [(1, "Inter", "sans", r#"["pt-BR"]"#), (2, "Lora", "serif", "[]")] {
            c.execute("INSERT INTO files (id, folder_id, path, size, mtime, hash, format) VALUES (?, 1, ?, 1, 1, ?, 'ttf')", params![id, format!("C:/F/{fam}.ttf"), fam]).unwrap();
            c.execute("INSERT INTO faces (id, file_id, family, subfamily, full_name, postscript_name, classification, scripts) VALUES (?, ?, ?, 'Regular', ?, ?, ?, ?)",
                params![id, id, fam, fam, fam, class, scripts]).unwrap();
        }
        c.execute("INSERT INTO activations (face_id) VALUES (2)", []).unwrap();
        c
    }

    #[test]
    fn faltantes_e_composicao() {
        let cps: Vec<u32> = "aAcC~".chars().map(|c| c as u32).collect();
        let m = missing_glyphs(&cps);
        let til = m.iter().find(|x| x["character"] == "ã").unwrap();
        assert_eq!(til["composable"], true);
        let agudo = m.iter().find(|x| x["character"] == "á").unwrap();
        assert_eq!(agudo["composable"], false);
        assert!(m.iter().all(|x| x["character"] != "a"));
    }

    #[test]
    fn organizar_numa_transacao() {
        let c = db();
        let bad = validate_organize(&c, &serde_json::json!([{"op": "activate", "face_ids": [1]}]));
        assert!(bad.is_err());
        assert!(validate_organize(&c, &serde_json::json!([{"op": "add_tag", "tag": "x", "face_ids": [99]}])).is_err());
        let ok = validate_organize(&c, &serde_json::json!([
            {"op": "add_to_collection", "collection": " Cliente X ", "face_ids": [1, 2, 1]},
            {"op": "add_tag", "tag": "títulos", "face_ids": [2]},
            {"op": "favorite", "face_ids": [1]}])).unwrap();
        let r = apply_organize(&c, &ok).unwrap();
        assert!(r.starts_with("1 coleção"), "{r}");
        let n: i64 = c.query_row("SELECT COUNT(*) FROM collection_faces cf JOIN collections co ON co.id = cf.collection_id WHERE co.name = 'Cliente X'", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 2);
        let t: i64 = c.query_row("SELECT COUNT(*) FROM face_tags", [], |r| r.get(0)).unwrap();
        assert_eq!(t, 1);
        // Ativação nunca muda.
        let a: i64 = c.query_row("SELECT COUNT(*) FROM activations", [], |r| r.get(0)).unwrap();
        assert_eq!(a, 1);
    }

    #[test]
    fn busca_e_filtros() {
        let c = db();
        let (all, total) = search_faces(&c, "", None, false, 50).unwrap();
        assert_eq!((all.len(), total), (2, 2));
        let (r, _) = search_faces(&c, "int", None, false, 50).unwrap();
        assert_eq!(r[0].family, "Inter");
        assert!(r[0].accents_pt);
        let (r, _) = search_faces(&c, "", Some("serif"), false, 50).unwrap();
        assert_eq!(r[0].family, "Lora");
        let (r, _) = search_faces(&c, "", None, true, 50).unwrap();
        assert_eq!(r.len(), 1);
        assert!(r[0].active);
    }

    #[test]
    fn desligado_por_padrao_e_registro() {
        let c = db();
        assert!(ensure_enabled(&c).is_err());
        c.execute("INSERT INTO settings (key, value) VALUES (?, 'true')", [KEY_ENABLED]).unwrap();
        assert!(ensure_enabled(&c).is_ok());
        log(&c, "claude", "library_search", "{}", true, "2 fontes");
        let n: i64 = c.query_row("SELECT COUNT(*) FROM mcp_log", [], |r| r.get(0)).unwrap();
        assert_eq!(n, 1);
    }

    #[test]
    fn propostas_pedem_nivel_e_so_decidem_uma_vez() {
        let c = db();
        assert!(ensure_can_propose(&c).is_err());
        c.execute("INSERT INTO settings (key, value) VALUES (?, 'propose')", [KEY_LEVEL]).unwrap();
        assert!(ensure_can_propose(&c).is_ok());
        assert!(create_proposal(&c, "claude", "copy", 999, "x", &serde_json::json!({})).is_err());
        let id = create_proposal(&c, "claude", "copy", 1, "Inter Livro", &serde_json::json!({"changes": {}})).unwrap();
        assert_eq!(list_proposals(&c, true).unwrap().len(), 1);
        decide(&c, id, "rejected", "não").unwrap();
        assert!(decide(&c, id, "approved", "").is_err());
        assert_eq!(get_proposal(&c, id).unwrap().status, "rejected");
        // Pendente velha expira.
        let old = create_proposal(&c, "claude", "convert", 1, "web", &serde_json::json!({})).unwrap();
        c.execute("UPDATE mcp_proposals SET created_at = datetime('now','-2 days') WHERE id = ?", [old]).unwrap();
        assert_eq!(get_proposal(&c, old).unwrap().status, "expired");
    }

    #[test]
    fn cobertura_e_acentos() {
        let cps: Vec<u32> = (0x20..0x7F).chain([0xE1, 0xE7]).collect();
        let cov = coverage(&cps);
        assert_eq!(cov[0].2, 95);
        assert_eq!(cov[1].2, 2);
        assert!(missing_pt(&cps).contains('ã'));
        assert!(!missing_pt(&cps).contains('ç'));
        let s = library_summary(&db()).unwrap();
        assert_eq!((s.faces, s.active), (2, 1));
        assert!(health_summary(&db()).unwrap().corrupt.is_empty());
    }
}
