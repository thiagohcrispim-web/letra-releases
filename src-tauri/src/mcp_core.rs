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
    setting(conn, KEY_LEVEL).filter(|l| l == "propose").unwrap_or_else(|| "read".into())
}

pub fn ensure_can_propose(conn: &Connection) -> Result<()> {
    if level(conn) == "propose" { return Ok(()); }
    anyhow::bail!("O Letra está em \"Só ver\". Para propor fontes, a pessoa precisa escolher \"Ver e propor fontes\" na aba MCP.")
}

pub fn create_proposal(conn: &Connection, client: &str, kind: &str, face_id: i64, title: &str, payload: &serde_json::Value) -> Result<i64> {
    if !matches!(kind, "copy" | "convert") { anyhow::bail!("Tipo de proposta inválido"); }
    face_file(conn, face_id)?;
    conn.execute("INSERT INTO mcp_proposals (client, kind, face_id, title, payload) VALUES (?, ?, ?, ?, ?)",
        params![client, kind, face_id, title.chars().take(200).collect::<String>(), payload.to_string()])?;
    Ok(conn.last_insert_rowid())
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
