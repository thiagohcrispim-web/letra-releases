//! Mover para a Lixeira: a ÚNICA exceção à regra nº 1 do CLAUDE.md.
//!
//! - Só para a Lixeira do Windows (restaurável), nunca exclusão definitiva.
//! - Nunca fontes do sistema (pastas de tipo "system") nem arquivos fora das pastas adicionadas.
//! - Nunca uma fonte ativa nem a fonte de um projeto do Studio.
//! - Nas duplicadas, só vai um arquivo se outra cópia idêntica (mesmo hash) continua na biblioteca.
//!
//! O planejamento (o que pode ir) é separado do ato de mover, para ser testado sem tocar em disco.

use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::Path;

/// Um arquivo que pode ir para a Lixeira.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate {
    pub file_id: i64,
    pub path: String,
}

/// Resultado para a interface: o que foi, o que ficou e por quê.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashReport {
    pub moved: Vec<String>,
    pub refused: Vec<Refusal>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Refusal {
    pub path: String,
    pub reason: String,
}

/// Verdadeiro se `path` está dentro de `folder` (comparação sem diferenciar maiúsculas, barras normalizadas).
fn inside(path: &str, folder: &str) -> bool {
    let norm = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    let (p, f) = (norm(path), norm(folder));
    p.starts_with(&format!("{f}/"))
}

/// Confere um arquivo; devolve o motivo da recusa ou None se pode ir.
fn check_file(conn: &Connection, file_id: i64) -> Result<(String, Option<String>)> {
    let row: Option<(String, String, String)> = conn.query_row(
        "SELECT fi.path, fo.path, fo.kind FROM files fi JOIN folders fo ON fo.id = fi.folder_id WHERE fi.id = ?",
        params![file_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    ).optional()?;
    let Some((path, folder, kind)) = row else { return Ok((String::new(), Some("Arquivo não está na biblioteca".into()))) };
    if kind == "system" {
        return Ok((path, Some("Fonte do sistema: o Letra não mexe nas fontes do Windows".into())));
    }
    if !inside(&path, &folder) {
        return Ok((path, Some("Arquivo fora das pastas adicionadas".into())));
    }
    let active: i64 = conn.query_row(
        "SELECT COUNT(*) FROM activations a JOIN faces f ON f.id = a.face_id WHERE f.file_id = ?",
        params![file_id], |r| r.get(0))?;
    if active > 0 {
        return Ok((path, Some("Fonte ativa: desative antes".into())));
    }
    let studio: i64 = conn.query_row(
        "SELECT COUNT(*) FROM glyph_projects g JOIN faces f ON f.id = g.source_face_id WHERE f.file_id = ?",
        params![file_id], |r| r.get(0))?;
    if studio > 0 {
        return Ok((path, Some("Usada num projeto do Studio".into())));
    }
    Ok((path, None))
}

/// Arquivos das faces pedidas que podem ir para a Lixeira, e os recusados com o motivo.
pub fn plan_faces(conn: &Connection, face_ids: &[i64]) -> Result<(Vec<Candidate>, Vec<Refusal>)> {
    let mut files = BTreeMap::new();
    for id in face_ids {
        if let Some(file_id) = conn.query_row("SELECT file_id FROM faces WHERE id = ?", params![id], |r| r.get::<_, i64>(0)).optional()? {
            files.insert(file_id, ());
        }
    }
    let (mut ok, mut refused) = (Vec::new(), Vec::new());
    for file_id in files.into_keys() {
        match check_file(conn, file_id)? {
            (path, None) => ok.push(Candidate { file_id, path }),
            (path, Some(reason)) => refused.push(Refusal { path, reason }),
        }
    }
    Ok((ok, refused))
}

/// Cópias duplicadas que podem ir. Em cada grupo de cópias idênticas (mesmo hash), a mais nova que
/// ainda existe no disco é a que fica, mesmo se pedida. Se nenhuma outra existe, nada vai.
pub fn plan_duplicates(conn: &Connection, file_ids: &[i64], exists: &dyn Fn(&str) -> bool) -> Result<(Vec<Candidate>, Vec<Refusal>)> {
    let (mut ok, mut refused) = (Vec::new(), Vec::new());
    for &file_id in file_ids {
        let (path, reason) = check_file(conn, file_id)?;
        if let Some(reason) = reason { refused.push(Refusal { path, reason }); continue; }
        let hash: String = conn.query_row("SELECT hash FROM files WHERE id = ?", params![file_id], |r| r.get(0))?;
        let mut stmt = conn.prepare(
            "SELECT id, path FROM files WHERE hash = ? AND status IN ('ok','duplicate') ORDER BY mtime DESC, id ASC")?;
        let copies: Vec<(i64, String)> = stmt.query_map(params![hash], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        let keeper = copies.iter().find(|(_, p)| exists(p)).map(|(id, _)| *id);
        match keeper {
            Some(k) if k != file_id => ok.push(Candidate { file_id, path }),
            _ => refused.push(Refusal { path, reason: "É a cópia mais nova (ou a única que sobrou): fica".into() }),
        }
    }
    Ok((ok, refused))
}

/// Move cada candidato para a Lixeira e tira o registro do banco (as faces, tags e coleções saem junto).
pub fn execute(conn: &Connection, plan: (Vec<Candidate>, Vec<Refusal>), mover: &dyn Fn(&Path) -> Result<()>) -> Result<TrashReport> {
    let (ok, refused) = plan;
    let mut report = TrashReport { moved: Vec::new(), refused };
    for c in ok {
        match mover(Path::new(&c.path)) {
            Ok(()) => {
                conn.execute("DELETE FROM files WHERE id = ?", params![c.file_id])?;
                report.moved.push(c.path);
            }
            Err(e) => report.refused.push(Refusal { path: c.path, reason: format!("O Windows não deixou mover: {e}") }),
        }
    }
    Ok(report)
}

/// A Lixeira de verdade (restaurável pelo Windows).
pub fn to_recycle_bin(path: &Path) -> Result<()> {
    trash::delete(path).map_err(|e| anyhow::anyhow!(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/schema.sql")).unwrap();
        let _ = conn.execute("ALTER TABLE folders ADD COLUMN kind TEXT NOT NULL DEFAULT 'user'", []);
        conn.execute("INSERT INTO folders (id, path) VALUES (1, 'C:/Fontes'), (2, 'C:/Windows/Fonts')", []).unwrap();
        conn.execute("UPDATE folders SET kind = 'system' WHERE id = 2", []).unwrap();
        conn
    }
    fn file(conn: &Connection, id: i64, folder: i64, path: &str, hash: &str, mtime: i64) {
        conn.execute("INSERT INTO files (id, folder_id, path, size, mtime, hash, format) VALUES (?, ?, ?, 1, ?, ?, 'ttf')", params![id, folder, path, mtime, hash]).unwrap();
        conn.execute("INSERT INTO faces (id, file_id, face_index, family, subfamily, full_name, postscript_name) VALUES (?, ?, 0, 'F', 'R', 'F R', 'F-R')", params![id, id]).unwrap();
    }
    const ALL: &dyn Fn(&str) -> bool = &|_| true;

    #[test]
    fn recusa_sistema_ativa_e_studio() {
        let c = db();
        file(&c, 1, 1, "C:/Fontes/a.ttf", "h1", 1);
        file(&c, 2, 2, "C:/Windows/Fonts/arial.ttf", "h2", 1);
        file(&c, 3, 1, "C:/Fontes/b.ttf", "h3", 1);
        file(&c, 4, 1, "C:/Fontes/c.ttf", "h4", 1);
        file(&c, 5, 1, "D:/Outra/d.ttf", "h5", 1);
        c.execute("INSERT INTO activations (face_id) VALUES (3)", []).unwrap();
        c.execute("INSERT INTO glyph_projects (source_face_id, new_family_name) VALUES (4, 'X')", []).unwrap();
        let (ok, refused) = plan_faces(&c, &[1, 2, 3, 4, 5]).unwrap();
        assert_eq!(ok, vec![Candidate { file_id: 1, path: "C:/Fontes/a.ttf".into() }]);
        assert_eq!(refused.len(), 4);
    }

    #[test]
    fn duplicada_mais_nova_sempre_fica() {
        let c = db();
        file(&c, 1, 1, "C:/Fontes/novo/a.ttf", "same", 200);
        file(&c, 2, 1, "C:/Fontes/velho/a.ttf", "same", 100);
        // Pedir as duas: só a velha vai.
        let (ok, refused) = plan_duplicates(&c, &[1, 2], ALL).unwrap();
        assert_eq!(ok.iter().map(|x| x.file_id).collect::<Vec<_>>(), vec![2]);
        assert_eq!(refused.len(), 1);
        // Se a nova sumiu do disco, a velha também fica.
        let (ok, _) = plan_duplicates(&c, &[2], &|p| !p.contains("novo")).unwrap();
        assert!(ok.is_empty());
    }

    #[test]
    fn executar_tira_do_banco_so_o_que_foi_movido() {
        let c = db();
        file(&c, 1, 1, "C:/Fontes/a.ttf", "h1", 1);
        file(&c, 2, 1, "C:/Fontes/b.ttf", "h2", 1);
        let plan = plan_faces(&c, &[1, 2]).unwrap();
        let r = execute(&c, plan, &|p| if p.ends_with("b.ttf") { anyhow::bail!("em uso") } else { Ok(()) }).unwrap();
        assert_eq!(r.moved, vec!["C:/Fontes/a.ttf"]);
        assert_eq!(r.refused.len(), 1);
        let left: i64 = c.query_row("SELECT COUNT(*) FROM faces", [], |r| r.get(0)).unwrap();
        assert_eq!(left, 1);
    }
}
