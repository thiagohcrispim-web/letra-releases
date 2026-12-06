//! Banco de dados SQLite + FTS5

use std::path::Path;
use std::sync::Arc;
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, Transaction};
use rusqlite::params;

pub struct Database {
    conn: Arc<tokio::sync::Mutex<Connection>>,
}

impl Database {
    /// Tudo o que a tela Saúde mostra, numa consulta só. Só lê: nada é apagado aqui.
    pub async fn health_lists(&self) -> Result<serde_json::Value> {
        use serde_json::json;
        self.with_connection(move |conn| {
            let group = |sql: &str, key: usize, map: &dyn Fn(&rusqlite::Row<'_>) -> rusqlite::Result<serde_json::Value>| -> Result<Vec<serde_json::Value>> {
                let mut stmt = conn.prepare(sql)?;
                let mut rows = stmt.query([])?;
                let mut groups: Vec<(String, Vec<serde_json::Value>)> = Vec::new();
                while let Some(r) = rows.next()? {
                    let k: String = r.get(key)?;
                    let item = map(r)?;
                    match groups.last_mut() { Some((last, items)) if *last == k => items.push(item), _ => groups.push((k, vec![item])) }
                }
                Ok(groups.into_iter().map(|(k, items)| json!({"key": k, "items": items})).collect())
            };
            // Cópias idênticas (mesmo hash). A mais nova vem primeiro.
            let duplicates = group(
                "SELECT hash, id, path, mtime, size, status FROM files WHERE status IN ('ok','duplicate')
                 AND hash IN (SELECT hash FROM files WHERE status IN ('ok','duplicate') GROUP BY hash HAVING COUNT(*) > 1)
                 ORDER BY hash, mtime DESC", 0,
                &|r| Ok(json!({"fileId": r.get::<_, i64>(1)?, "path": r.get::<_, String>(2)?, "mtime": r.get::<_, i64>(3)?, "size": r.get::<_, i64>(4)?, "status": r.get::<_, String>(5)?})))?;
            // Mesmo PostScript, arquivos diferentes: a causa clássica de "a fonte mudou sozinha".
            let conflicts = group(
                "SELECT f.postscript_name, f.id, fi.path, COALESCE(f.version,''), fi.mtime FROM faces f JOIN files fi ON fi.id = f.file_id
                 WHERE fi.status IN ('ok','duplicate') AND f.postscript_name IN (
                   SELECT f2.postscript_name FROM faces f2 JOIN files x ON x.id = f2.file_id WHERE x.status IN ('ok','duplicate')
                   GROUP BY f2.postscript_name HAVING COUNT(DISTINCT x.hash) > 1)
                 ORDER BY f.postscript_name, fi.mtime DESC", 0,
                &|r| Ok(json!({"faceId": r.get::<_, i64>(1)?, "path": r.get::<_, String>(2)?, "version": r.get::<_, String>(3)?, "mtime": r.get::<_, i64>(4)?})))?;
            let mut stmt = conn.prepare("SELECT id, path, COALESCE(error,'') FROM files WHERE status='corrupt' ORDER BY path")?;
            let corrupt = stmt.query_map([], |r| Ok(json!({"fileId": r.get::<_, i64>(0)?, "path": r.get::<_, String>(1)?, "error": r.get::<_, String>(2)?})))?.collect::<Result<Vec<_>, _>>()?;
            // Faltando: o arquivo sumiu do disco. Mostra em quantas coleções a fonte estava.
            let mut stmt = conn.prepare("SELECT f.id, f.full_name, fi.path, (SELECT COUNT(*) FROM collection_faces cf WHERE cf.face_id = f.id)
                FROM faces f JOIN files fi ON fi.id = f.file_id WHERE fi.status='missing' ORDER BY f.full_name")?;
            let missing = stmt.query_map([], |r| Ok(json!({"faceId": r.get::<_, i64>(0)?, "fullName": r.get::<_, String>(1)?, "path": r.get::<_, String>(2)?, "collections": r.get::<_, i64>(3)?})))?.collect::<Result<Vec<_>, _>>()?;
            let mut stmt = conn.prepare("SELECT id, path FROM files WHERE status='ignored' ORDER BY path")?;
            let ignored = stmt.query_map([], |r| Ok(json!({"fileId": r.get::<_, i64>(0)?, "path": r.get::<_, String>(1)?})))?.collect::<Result<Vec<_>, _>>()?;
            Ok(json!({"duplicates": duplicates, "conflicts": conflicts, "corrupt": corrupt, "missing": missing, "ignored": ignored}))
        }).await
    }

    pub async fn health_report(&self) -> Result<serde_json::Value> {
        self.with_connection(move |conn| {
            let duplicate_groups: i64 = conn.query_row("SELECT COUNT(*) FROM (SELECT hash FROM files WHERE status='duplicate' GROUP BY hash)", [], |r| r.get(0))?;
            let corrupt: i64 = conn.query_row("SELECT COUNT(*) FROM files WHERE status='corrupt'", [], |r| r.get(0))?;
            let missing: i64 = conn.query_row("SELECT COUNT(*) FROM files WHERE status='missing'", [], |r| r.get(0))?;
            let origins: i64 = conn.query_row("SELECT COUNT(*) FROM font_origins", [], |r| r.get(0))?;
            let mut files_stmt = conn.prepare("SELECT path,status,COALESCE(error,'') FROM files WHERE status IN ('corrupt','missing','ignored') ORDER BY indexed_at DESC")?;
            let affected_files = files_stmt.query_map([], |r| Ok(serde_json::json!({"path":r.get::<_,String>(0)?,"status":r.get::<_,String>(1)?,"error":r.get::<_,String>(2)?})))?.collect::<Result<Vec<_>,_>>()?;
            let mut dup_stmt = conn.prepare("SELECT hash, GROUP_CONCAT(path, char(10)) FROM files WHERE status IN ('ok','duplicate') GROUP BY hash HAVING COUNT(*) > 1")?;
            let duplicate_details = dup_stmt.query_map([], |r| Ok(serde_json::json!({"hash":r.get::<_,String>(0)?,"paths":r.get::<_,String>(1)?.lines().collect::<Vec<_>>() })))?.collect::<Result<Vec<_>,_>>()?;
            let mut conflict_stmt = conn.prepare("SELECT f.postscript_name, GROUP_CONCAT(fi.path, char(10)) FROM faces f JOIN files fi ON fi.id=f.file_id WHERE fi.status IN ('ok','duplicate') GROUP BY f.postscript_name HAVING COUNT(DISTINCT fi.hash) > 1")?;
            let conflict_details = conflict_stmt.query_map([], |r| Ok(serde_json::json!({"postscriptName":r.get::<_,String>(0)?,"paths":r.get::<_,String>(1)?.lines().collect::<Vec<_>>() })))?.collect::<Result<Vec<_>,_>>()?;
            Ok(serde_json::json!({"duplicateGroups":duplicate_groups,"corrupt":corrupt,"missing":missing,"trackedImports":origins,"details":{"duplicates":duplicate_details,"conflicts":conflict_details,"affectedFiles":affected_files},"generatedAt":chrono::Utc::now()}))
        }).await
    }
    pub async fn set_font_origin(&self, path: String, source: String, license_hint: String) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO font_origins(path,source,license_hint) VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET source=excluded.source,license_hint=excluded.license_hint", params![path,source,license_hint])?; Ok(()) }).await
    }
    pub async fn audit_import(&self, source: String, archive_path: Option<String>, imported: i64, ignored: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO import_audit(source,archive_path,imported_count,ignored_count) VALUES(?,?,?,?)", params![source,archive_path,imported,ignored])?; Ok(()) }).await
    }
    pub async fn import_history(&self, source: String) -> Result<Vec<serde_json::Value>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT source,archive_path,imported_count,ignored_count,variant,file_path,result,license_hint,official_url,created_at FROM import_audit WHERE source=? ORDER BY id DESC LIMIT 50")?;
            let items = stmt.query_map(params![source], |r| Ok(serde_json::json!({"source":r.get::<_,String>(0)?,"archivePath":r.get::<_,Option<String>>(1)?,"imported":r.get::<_,i64>(2)?,"ignored":r.get::<_,i64>(3)?,"variant":r.get::<_,Option<String>>(4)?,"filePath":r.get::<_,Option<String>>(5)?,"result":r.get::<_,Option<String>>(6)?,"license":r.get::<_,Option<String>>(7)?,"officialUrl":r.get::<_,Option<String>>(8)?,"createdAt":r.get::<_,String>(9)?})))?.collect::<Result<Vec<_>,_>>()?;
            Ok(items)
        }).await
    }
    pub async fn imported_font_license(&self, path: String) -> Result<Option<String>> {
        self.with_connection(move |conn| {
            conn.query_row("SELECT f.license FROM faces f JOIN files fi ON fi.id=f.file_id WHERE fi.path=? AND f.license IS NOT NULL AND f.license<>'' LIMIT 1", params![path], |r| r.get(0)).optional().map_err(Into::into)
        }).await
    }
    pub async fn new(path: &Path) -> Result<Self> {
        let path = path.to_path_buf();
        let conn = tokio::task::spawn_blocking(move || {
            let mut conn = Connection::open(&path)
                .context("Falha ao abrir banco de dados")?;
            // Migrar a restrição antiga sem perder IDs, pins ou coleções.
            let old: Option<String> = conn.query_row(
                "SELECT sql FROM sqlite_master WHERE type='table' AND name='faces'", [], |r| r.get(0)
            ).optional()?;
            if let Some(sql) = old.filter(|sql| sql.contains("postscript_name TEXT NOT NULL UNIQUE")) {
                conn.pragma_update(None, "foreign_keys", false)?;
                let tx = conn.transaction()?;
                tx.execute_batch("DROP VIEW IF EXISTS v_family_summary;")?;
                let replacement = sql.replacen("CREATE TABLE faces", "CREATE TABLE faces_new", 1)
                    .replace("postscript_name TEXT NOT NULL UNIQUE", "postscript_name TEXT NOT NULL");
                tx.execute_batch(&replacement)?;
                tx.execute_batch("INSERT INTO faces_new SELECT * FROM faces; DROP TABLE faces; ALTER TABLE faces_new RENAME TO faces;")?;
                tx.commit()?;
                conn.pragma_update(None, "foreign_keys", true)?;
            }
            conn.execute_batch(include_str!("../migrations/schema.sql"))
                .context("Falha ao executar migrações")?;
            // Colunas acrescentadas após a primeira versão: ignorar se já existirem.
            // Melhorias pós-Fase 9: cor das tags e marcação automática.
            let _ = conn.execute("ALTER TABLE tags ADD COLUMN color TEXT", []);
            let _ = conn.execute("ALTER TABLE face_tags ADD COLUMN auto INTEGER NOT NULL DEFAULT 0", []);
            // Primeira abertura: pastas do Windows entram como 'system' (somente leitura, sem ativar).
            let _ = conn.execute("ALTER TABLE folders ADD COLUMN kind TEXT NOT NULL DEFAULT 'user'", []);
            // Nomes gravados antes do corte de espaços: corrige sem reindexar.
            let _ = conn.execute("UPDATE faces SET family = trim(family), full_name = trim(full_name) WHERE family <> trim(family) OR full_name <> trim(full_name)", []);
            let _ = fill_blank_families(&conn);
            for column in ["variant TEXT", "file_path TEXT", "result TEXT", "license_hint TEXT", "official_url TEXT"] {
                let _ = conn.execute(&format!("ALTER TABLE import_audit ADD COLUMN {column}"), []);
            }
            Ok::<_, anyhow::Error>(conn)
        }).await??;

        Ok(Self { conn: Arc::new(tokio::sync::Mutex::new(conn)) })
    }

    pub async fn with_connection<F, R>(&self, f: F) -> Result<R>
    where
        F: FnOnce(&Connection) -> Result<R> + Send + 'static,
        R: Send + 'static,
    {
        let conn = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || {
            let conn = conn.blocking_lock();
            f(&conn)
        }).await?
    }

    pub async fn with_transaction<F, R>(&self, f: F) -> Result<R>
    where
        F: FnOnce(&Transaction) -> Result<R> + Send + 'static,
        R: Send + 'static,
    {
        let conn = Arc::clone(&self.conn);
        tokio::task::spawn_blocking(move || {
            let mut conn = conn.blocking_lock();
            let tx = conn.transaction()?;
            let result = f(&tx)?;
            tx.commit()?;
            Ok(result)
        }).await?
    }
}

// Tipos de domínio
#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: i64,
    pub path: String,
    pub added_at: DateTime<Utc>,
    pub watch: bool,
    /// 'user' (pasta do usuário) ou 'system' (fontes já instaladas no Windows).
    pub kind: String,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct FontFile {
    pub id: i64,
    pub folder_id: i64,
    pub path: String,
    pub size: i64,
    pub mtime: i64,
    pub hash: String,
    pub format: String,
    pub status: String,
    pub error: Option<String>,
}

fn file_from_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<FontFile> {
    Ok(FontFile { id: r.get(0)?, folder_id: r.get(1)?, path: r.get(2)?, size: r.get(3)?, mtime: r.get(4)?, hash: r.get(5)?, format: r.get(6)?, status: r.get(7)?, error: r.get(8)? })
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFace {
    pub id: i64,
    pub file_id: i64,
    pub face_index: i32,
    pub family: String,
    pub subfamily: String,
    pub full_name: String,
    pub postscript_name: String,
    pub weight: i32,
    pub width: i32,
    pub italic: bool,
    pub classification: Option<String>,
    pub is_variable: bool,
    pub glyph_count: i32,
    pub designer: Option<String>,
    pub foundry: Option<String>,
    pub version: Option<String>,
    pub license: Option<String>,
    pub embedding_flags: Option<i32>,
    pub scripts: String,
    pub axes_json: String,
    pub features_json: String,
}

/// Cada termo vira prefixo entre aspas: "ins"* casa "Inter", sem sintaxe FTS solta.
fn fts_query(query: &str) -> String {
    query.split_whitespace().map(|term| format!("\"{}\"*", term.replace('"', "\"\""))).collect::<Vec<_>>().join(" AND ")
}

const FACE_COLS: &str = "f.id,f.file_id,f.face_index,f.family,f.subfamily,f.full_name,f.postscript_name,f.weight,f.width,f.italic,f.classification,f.is_variable,f.glyph_count,f.designer,f.foundry,f.version,f.license,f.embedding_flags,f.scripts,f.axes_json,f.features_json";

fn face_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<FontFace> {
    Ok(FontFace { id: row.get(0)?, file_id: row.get(1)?, face_index: row.get(2)?, family: row.get(3)?, subfamily: row.get(4)?, full_name: row.get(5)?, postscript_name: row.get(6)?, weight: row.get(7)?, width: row.get(8)?, italic: row.get(9)?, classification: row.get(10)?, is_variable: row.get(11)?, glyph_count: row.get(12)?, designer: row.get(13)?, foundry: row.get(14)?, version: row.get(15)?, license: row.get(16)?, embedding_flags: row.get(17)?, scripts: row.get(18)?, axes_json: row.get(19)?, features_json: row.get(20)? })
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub icon: Option<String>,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionWithFaces {
    #[serde(flatten)] pub collection: Collection,
    pub face_ids: Vec<i64>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    /// Cor em hex (#rrggbb) ou None para a cor padrão.
    pub color: Option<String>,
    /// Quantas faces têm a tag.
    pub count: i64,
    /// Alguma marcação desta tag veio das tags automáticas.
    pub auto: bool,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct SmartCollection {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub rules: serde_json::Value,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlyphProject {
    pub id: i64,
    pub source_face_id: i64,
    pub new_family_name: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct GlyphEdit {
    pub project_id: i64,
    pub glyph_id: String,
    pub unicode: i32,
    pub path_data: String,
    pub advance_width: i32,
    pub lsb: i32,
    pub edited_at: DateTime<Utc>,
}

// Queries básicas
impl Database {
    // Pastas
    pub async fn add_folder(&self, path: &str, watch: bool) -> Result<i64> {
        let path = path.to_string();
        self.with_connection(move |conn| {
            conn.execute(
                "INSERT INTO folders (path, added_at, watch) VALUES (?, datetime('now'), ?)",
                params![path, watch],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn remove_folder(&self, id: i64) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("DELETE FROM folders WHERE id = ?", params![id])?;
            Ok(())
        }).await
    }

    pub async fn list_folders(&self) -> Result<Vec<Folder>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT id, path, added_at, watch, kind FROM folders ORDER BY added_at")?;
            let rows = stmt.query_map([], |row| Ok(Folder {
                id: row.get(0)?,
                path: row.get(1)?,
                added_at: row.get(2)?,
                watch: row.get(3)?,
                kind: row.get(4)?,
            }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    pub async fn list_families(&self) -> Result<Vec<String>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT family FROM faces WHERE status = 'ok' ORDER BY family"
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    pub async fn list_faces(&self) -> Result<Vec<FontFace>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(&format!("SELECT {FACE_COLS} FROM faces f WHERE f.status = 'ok' ORDER BY f.family, f.weight, f.width, f.italic"))?;
            let rows = stmt.query_map([], face_from_row)?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn get_face(&self, id: i64) -> Result<Option<FontFace>> {
        self.with_connection(move |conn| {
            Ok(conn.query_row(&format!("SELECT {FACE_COLS} FROM faces f WHERE f.id = ?"), params![id], face_from_row).optional()?)
        }).await
    }

    pub async fn set_folder_kind(&self, folder_id: i64, kind: &str) -> Result<()> {
        let kind = kind.to_string();
        self.with_connection(move |conn| {
            conn.execute("UPDATE folders SET kind = ? WHERE id = ?", params![kind, folder_id])?;
            Ok(())
        }).await
    }

    /// Fontes de pastas 'system' já estão instaladas no Windows: nunca passam pela ativação.
    pub async fn system_face_ids(&self, face_ids: Vec<i64>) -> Result<std::collections::HashSet<i64>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT 1 FROM faces f JOIN files fi ON fi.id = f.file_id JOIN folders d ON d.id = fi.folder_id WHERE f.id = ? AND d.kind = 'system'")?;
            let mut out = std::collections::HashSet::new();
            for id in face_ids { if stmt.exists([id])? { out.insert(id); } }
            Ok(out)
        }).await
    }

    /// Resumo mostrado ao fim da primeira leitura.
    pub async fn library_summary(&self) -> Result<LibrarySummary> {
        self.with_connection(|conn| {
            let faces: i64 = conn.query_row("SELECT count(*) FROM faces x JOIN files f ON f.id = x.file_id WHERE f.status IN ('ok','duplicate')", [], |r| r.get(0))?;
            let families: i64 = conn.query_row("SELECT count(DISTINCT x.family) FROM faces x JOIN files f ON f.id = x.file_id WHERE f.status IN ('ok','duplicate')", [], |r| r.get(0))?;
            let warnings: i64 = conn.query_row("SELECT count(*) FROM files WHERE status IN ('corrupt','duplicate')", [], |r| r.get(0))?;
            Ok(LibrarySummary { faces, families, warnings })
        }).await
    }

    pub async fn face_path(&self, face_id: i64) -> Result<Option<String>> {
        self.with_connection(move |conn| {
            Ok(conn.query_row("SELECT fi.path FROM faces f JOIN files fi ON fi.id = f.file_id WHERE f.id = ?", params![face_id], |r| r.get(0)).optional()?)
        }).await
    }

    pub async fn face_ids_in_folder(&self, folder_id: i64) -> Result<Vec<i64>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT f.id FROM faces f JOIN files fi ON fi.id = f.file_id WHERE fi.folder_id = ?")?;
            let rows = stmt.query_map(params![folder_id], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    /// (id, caminho, índice) de todas as faces legíveis, agrupadas por arquivo.
    pub async fn face_locations(&self) -> Result<Vec<(i64, String, i64)>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT f.id, fi.path, f.face_index FROM faces f JOIN files fi ON fi.id = f.file_id WHERE fi.status = 'ok' ORDER BY fi.path")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    /// Ids das faces que casam com a busca (nome, designer, foundry, PostScript, tags).
    pub async fn search_face_ids(&self, query: String) -> Result<Vec<i64>> {
        let fts_query = fts_query(&query);
        if fts_query.is_empty() { return Ok(Vec::new()); }
        let like = format!("%{}%", query.trim().replace(['%', '_'], ""));
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT rowid FROM faces_fts WHERE faces_fts MATCH ?1
                 UNION SELECT ft.face_id FROM face_tags ft JOIN tags t ON t.id = ft.tag_id WHERE t.name LIKE ?2")?;
            let rows = stmt.query_map(params![fts_query, like], |r| r.get(0))?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn search_faces_fts(&self, query: String) -> Result<Vec<FontFace>> {
        let fts_query = fts_query(&query);
        if fts_query.is_empty() { return Ok(Vec::new()); }
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(&format!(
                "SELECT {FACE_COLS} FROM faces f JOIN files fi ON fi.id = f.file_id
                 WHERE f.status = 'ok' AND fi.status IN ('ok','duplicate')
                   AND f.id IN (SELECT rowid FROM faces_fts WHERE faces_fts MATCH ?)
                 ORDER BY f.family, f.weight, f.width, f.italic LIMIT 100"))?;
            let rows = stmt.query_map(params![fts_query], face_from_row)?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn create_collection(&self, name: &str, color: &str, icon: Option<&str>) -> Result<i64> {
        let name = name.to_string();
        let color = color.to_string();
        let icon = icon.map(|s| s.to_string());
        self.with_connection(move |conn| {
            let sort_order: i32 = conn.query_row(
                "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM collections",
                [],
                |r| r.get(0),
            )?;
            conn.execute(
                "INSERT INTO collections (name, color, icon, sort_order, created_at) VALUES (?, ?, ?, ?, datetime('now'))",
                params![name, color, icon, sort_order],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn list_collections_with_faces(&self) -> Result<Vec<CollectionWithFaces>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT id, name, color, icon, sort_order, created_at FROM collections ORDER BY sort_order")?;
            let collections = stmt.query_map([], |row| Ok(Collection { id: row.get(0)?, name: row.get(1)?, color: row.get(2)?, icon: row.get(3)?, sort_order: row.get(4)?, created_at: row.get(5)? }))?
                .collect::<Result<Vec<_>, _>>()?;
            let mut faces = conn.prepare("SELECT face_id FROM collection_faces WHERE collection_id = ? ORDER BY added_at")?;
            collections.into_iter().map(|collection| {
                let face_ids = faces.query_map(params![collection.id], |row| row.get(0))?.collect::<Result<Vec<i64>, _>>()?;
                Ok(CollectionWithFaces { collection, face_ids })
            }).collect()
        }).await
    }

    pub async fn update_collection(&self, id: i64, name: Option<String>, color: Option<String>, icon: Option<String>) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("UPDATE collections SET name = COALESCE(?, name), color = COALESCE(?, color), icon = COALESCE(?, icon) WHERE id = ?", params![name, color, icon, id])?; Ok(()) }).await
    }
    pub async fn delete_collection(&self, id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM collections WHERE id = ?", params![id])?; Ok(()) }).await
    }
    pub async fn add_face_to_collection(&self, collection_id: i64, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT OR IGNORE INTO collection_faces (collection_id, face_id) VALUES (?, ?)", params![collection_id, face_id])?; Ok(()) }).await
    }
    /// Várias faces de uma vez, numa transação só (coleções automáticas com milhares de fontes).
    pub async fn add_faces_to_collection(&self, collection_id: i64, face_ids: Vec<i64>) -> Result<usize> {
        self.with_transaction(move |tx| {
            let mut stmt = tx.prepare("INSERT OR IGNORE INTO collection_faces (collection_id, face_id) VALUES (?, ?)")?;
            let mut n = 0;
            for id in face_ids { n += stmt.execute(params![collection_id, id])?; }
            Ok(n)
        }).await
    }
    pub async fn remove_face_from_collection(&self, collection_id: i64, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM collection_faces WHERE collection_id = ? AND face_id = ?", params![collection_id, face_id])?; Ok(()) }).await
    }
    pub async fn collection_face_ids(&self, collection_id: i64) -> Result<Vec<i64>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT face_id FROM collection_faces WHERE collection_id = ? ORDER BY added_at")?;
            let ids = stmt.query_map(params![collection_id], |row| row.get(0))?.collect::<Result<Vec<i64>, _>>()?;
            Ok(ids)
        }).await
    }

    pub async fn create_glyph_project(&self, source_face_id: i64, new_family_name: String) -> Result<i64> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO glyph_projects (source_face_id,new_family_name,created_at,updated_at) VALUES (?, ?, datetime('now'), datetime('now'))", params![source_face_id, new_family_name])?; Ok(conn.last_insert_rowid()) }).await
    }
    /// Projetos do Studio, mais recentes primeiro, com o nome da fonte base.
    pub async fn list_glyph_projects(&self) -> Result<Vec<serde_json::Value>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT p.id, p.source_face_id, p.new_family_name, p.updated_at, f.full_name,
                (SELECT COUNT(*) FROM glyph_edits e WHERE e.project_id = p.id)
                FROM glyph_projects p JOIN faces f ON f.id = p.source_face_id ORDER BY p.updated_at DESC")?;
            let rows = stmt.query_map([], |r| Ok(serde_json::json!({"id": r.get::<_, i64>(0)?, "sourceFaceId": r.get::<_, i64>(1)?,
                "newFamilyName": r.get::<_, String>(2)?, "updatedAt": r.get::<_, String>(3)?, "sourceName": r.get::<_, String>(4)?, "edits": r.get::<_, i64>(5)?})))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn delete_glyph_project(&self, id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM glyph_projects WHERE id = ?", params![id])?; Ok(()) }).await
    }

    pub async fn delete_glyph_edit(&self, project_id: i64, glyph_id: String) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("DELETE FROM glyph_edits WHERE project_id = ? AND glyph_id = ?", params![project_id, glyph_id])?;
            conn.execute("UPDATE glyph_projects SET updated_at = datetime('now') WHERE id = ?", params![project_id])?;
            Ok(())
        }).await
    }

    pub async fn get_glyph_project(&self, id: i64) -> Result<Option<GlyphProject>> {
        self.with_connection(move |conn| Ok(conn.query_row("SELECT id,source_face_id,new_family_name,created_at,updated_at FROM glyph_projects WHERE id=?", params![id], |r| Ok(GlyphProject { id:r.get(0)?, source_face_id:r.get(1)?, new_family_name:r.get(2)?, created_at:r.get(3)?, updated_at:r.get(4)? })).optional()?)).await
    }
    pub async fn upsert_glyph_edit(&self, edit: GlyphEdit) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO glyph_edits (project_id,glyph_id,unicode,path_data,advance_width,lsb,edited_at) VALUES (?,?,?,?,?,?,datetime('now')) ON CONFLICT(project_id,glyph_id) DO UPDATE SET unicode=excluded.unicode,path_data=excluded.path_data,advance_width=excluded.advance_width,lsb=excluded.lsb,edited_at=datetime('now')", params![edit.project_id,edit.glyph_id,edit.unicode,edit.path_data,edit.advance_width,edit.lsb])?; conn.execute("UPDATE glyph_projects SET updated_at = datetime('now') WHERE id = ?", params![edit.project_id])?; Ok(()) }).await
    }
    /// Pares de kerning ajustados num projeto do Studio: (esquerda, direita, valor final).
    pub async fn kern_edits(&self, project_id: i64) -> Result<Vec<(String, String, i32)>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT left_glyph, right_glyph, value FROM kern_edits WHERE project_id = ? ORDER BY left_glyph, right_glyph")?;
            let rows = stmt.query_map(params![project_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    /// Grava (ou apaga, com None) o valor de um par no projeto.
    pub async fn set_kern_edit(&self, project_id: i64, left: String, right: String, value: Option<i32>) -> Result<()> {
        self.with_connection(move |conn| {
            match value {
                Some(v) => conn.execute("INSERT INTO kern_edits (project_id, left_glyph, right_glyph, value) VALUES (?, ?, ?, ?)
                    ON CONFLICT(project_id, left_glyph, right_glyph) DO UPDATE SET value = excluded.value, edited_at = datetime('now')",
                    params![project_id, left, right, v])?,
                None => conn.execute("DELETE FROM kern_edits WHERE project_id = ? AND left_glyph = ? AND right_glyph = ?", params![project_id, left, right])?,
            };
            conn.execute("UPDATE glyph_projects SET updated_at = datetime('now') WHERE id = ?", params![project_id])?;
            Ok(())
        }).await
    }

    pub async fn glyph_edits(&self, project_id: i64) -> Result<Vec<GlyphEdit>> {
        self.with_connection(move |conn| { let mut stmt=conn.prepare("SELECT project_id,glyph_id,unicode,path_data,advance_width,lsb,edited_at FROM glyph_edits WHERE project_id=?")?; let edits = stmt.query_map(params![project_id], |r| Ok(GlyphEdit { project_id:r.get(0)?,glyph_id:r.get(1)?,unicode:r.get(2)?,path_data:r.get(3)?,advance_width:r.get(4)?,lsb:r.get(5)?,edited_at:r.get(6)? }))?.collect::<Result<Vec<_>,_>>()?; Ok(edits) }).await
    }

    // Ativações
    pub async fn get_pinned_faces(&self) -> Result<Vec<i64>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT face_id FROM activations WHERE pinned = 1")?;
            let rows = stmt.query_map([], |row| row.get(0))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    pub async fn set_activation(&self, face_id: i64, pinned: bool) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute(
                "INSERT INTO activations (face_id, activated_at, pinned) VALUES (?, datetime('now'), ?)
                 ON CONFLICT(face_id) DO UPDATE SET activated_at = datetime('now'), pinned = excluded.pinned",
                params![face_id, pinned],
            )?;
            Ok(())
        }).await
    }

    /// Grava várias ativações numa única transação.
    pub async fn set_activations(&self, rows: Vec<(i64, bool)>) -> Result<()> {
        if rows.is_empty() { return Ok(()); }
        self.with_transaction(move |tx| {
            let mut stmt = tx.prepare(
                "INSERT INTO activations (face_id, activated_at, pinned) VALUES (?, datetime('now'), ?)
                 ON CONFLICT(face_id) DO UPDATE SET activated_at = datetime('now'), pinned = excluded.pinned",
            )?;
            for (face_id, pinned) in rows { stmt.execute(params![face_id, pinned])?; }
            Ok(())
        }).await
    }

    pub async fn remove_activation(&self, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("DELETE FROM activations WHERE face_id = ?", params![face_id])?;
            Ok(())
        }).await
    }

    // Favoritos
    pub async fn set_favorites(&self, face_ids: Vec<i64>, favorite: bool) -> Result<()> {
        self.with_transaction(move |tx| {
            let sql = if favorite { "INSERT OR IGNORE INTO favorites (face_id) VALUES (?)" } else { "DELETE FROM favorites WHERE face_id = ?" };
            let mut stmt = tx.prepare(sql)?;
            for id in face_ids { stmt.execute(params![id])?; }
            Ok(())
        }).await
    }

    pub async fn toggle_favorite(&self, face_id: i64) -> Result<bool> {
        self.with_connection(move |conn| {
            let exists = match conn.query_row(
                "SELECT 1 FROM favorites WHERE face_id = ?",
                params![face_id],
                |_| Ok(true),
            ) {
                Ok(_) => true,
                Err(rusqlite::Error::QueryReturnedNoRows) => false,
                Err(e) => return Err(e.into()),
            };

            if exists {
                conn.execute("DELETE FROM favorites WHERE face_id = ?", params![face_id])?;
                Ok(false)
            } else {
                conn.execute("INSERT INTO favorites (face_id) VALUES (?)", params![face_id])?;
                Ok(true)
            }
        }).await
    }

    // Tags
    pub async fn add_tag(&self, name: &str) -> Result<i64> {
        let name = name.to_string();
        self.with_connection(move |conn| {
            conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", params![name])?;
            Ok(conn.query_row("SELECT id FROM tags WHERE name = ?", params![name], |r| r.get(0))?)
        }).await
    }

    pub async fn list_tags(&self) -> Result<Vec<Tag>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare(
                "SELECT t.id, t.name, t.color, COUNT(ft.face_id), COALESCE(MAX(ft.auto), 0)
                 FROM tags t LEFT JOIN face_tags ft ON ft.tag_id = t.id
                 GROUP BY t.id ORDER BY t.name COLLATE NOCASE")?;
            let rows = stmt.query_map([], |r| Ok(Tag { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, count: r.get(3)?, auto: r.get::<_, i64>(4)? != 0 }))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    /// Renomeia; se já existir uma tag com o nome novo, junta as duas.
    pub async fn rename_tag(&self, tag_id: i64, name: String) -> Result<()> {
        self.with_transaction(move |tx| {
            let existing: Option<i64> = tx.query_row("SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id <> ?", params![name, tag_id], |r| r.get(0)).optional()?;
            if let Some(other) = existing {
                tx.execute("INSERT OR IGNORE INTO face_tags (face_id, tag_id, auto) SELECT face_id, ?, auto FROM face_tags WHERE tag_id = ?", params![other, tag_id])?;
                tx.execute("DELETE FROM tags WHERE id = ?", params![tag_id])?;
            } else {
                tx.execute("UPDATE tags SET name = ? WHERE id = ?", params![name, tag_id])?;
            }
            Ok(())
        }).await
    }

    pub async fn set_tag_color(&self, tag_id: i64, color: Option<String>) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("UPDATE tags SET color = ? WHERE id = ?", params![color, tag_id])?; Ok(()) }).await
    }

    /// Aplica tags automáticas: (face, nome da tag). Marcações manuais existentes não mudam.
    pub async fn apply_auto_tags(&self, pairs: Vec<(i64, String)>) -> Result<usize> {
        self.with_transaction(move |tx| {
            let mut ids = std::collections::HashMap::<String, i64>::new();
            let mut new_tag = tx.prepare("INSERT OR IGNORE INTO tags (name) VALUES (?)")?;
            let mut get_tag = tx.prepare("SELECT id FROM tags WHERE name = ? COLLATE NOCASE")?;
            let mut mark = tx.prepare("INSERT OR IGNORE INTO face_tags (face_id, tag_id, auto) VALUES (?, ?, 1)")?;
            let mut added = 0;
            for (face_id, name) in pairs {
                let tag_id = match ids.get(&name) {
                    Some(id) => *id,
                    None => {
                        let existing: Option<i64> = get_tag.query_row(params![name], |r| r.get(0)).optional()?;
                        let id = match existing { Some(id) => id, None => { new_tag.execute(params![name])?; tx.last_insert_rowid() } };
                        ids.insert(name.clone(), id);
                        id
                    }
                };
                added += mark.execute(params![face_id, tag_id])?;
            }
            Ok(added)
        }).await
    }

    /// Remove só as marcações automáticas (as manuais ficam).
    pub async fn clear_auto_tags(&self) -> Result<usize> {
        self.with_transaction(|tx| {
            let n = tx.execute("DELETE FROM face_tags WHERE auto = 1", [])?;
            tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM face_tags)", [])?;
            Ok(n)
        }).await
    }

    /// Dados para as tags automáticas: (face, índice, classificação, variável, arquivo, pasta raiz).
    pub async fn auto_tag_sources(&self) -> Result<Vec<(i64, i64, Option<String>, bool, String, String)>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare(
                "SELECT fa.id, fa.face_index, fa.classification, fa.is_variable, f.path, fo.path
                 FROM faces fa JOIN files f ON f.id = fa.file_id JOIN folders fo ON fo.id = f.folder_id
                 WHERE fa.status = 'ok'")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, bool>(3)?, r.get(4)?, r.get(5)?)))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn remove_tag(&self, tag_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM tags WHERE id = ?", params![tag_id])?; Ok(()) }).await
    }

    /// Marca ou desmarca a tag em várias faces de uma vez; tags sem uso somem.
    pub async fn set_face_tag(&self, face_ids: Vec<i64>, tag_id: i64, tagged: bool) -> Result<()> {
        self.with_transaction(move |tx| {
            let sql = if tagged { "INSERT OR IGNORE INTO face_tags (face_id, tag_id) VALUES (?, ?)" } else { "DELETE FROM face_tags WHERE face_id = ? AND tag_id = ?" };
            let mut stmt = tx.prepare(sql)?;
            for id in face_ids { stmt.execute(params![id, tag_id])?; }
            drop(stmt);
            tx.execute("DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM face_tags)", [])?;
            Ok(())
        }).await
    }

    pub async fn list_face_tags(&self) -> Result<Vec<(i64, i64)>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT face_id, tag_id FROM face_tags")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    // Coleções inteligentes
    pub async fn list_smart_collections(&self) -> Result<Vec<SmartCollection>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT id, name, color, rules_json FROM smart_collections ORDER BY name COLLATE NOCASE")?;
            let rows = stmt.query_map([], |r| {
                let rules: String = r.get(3)?;
                Ok(SmartCollection { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, rules: serde_json::from_str(&rules).unwrap_or_default() })
            })?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn save_smart_collection(&self, id: Option<i64>, name: String, color: String, rules: serde_json::Value) -> Result<i64> {
        let rules = rules.to_string();
        self.with_connection(move |conn| {
            match id {
                Some(id) => {
                    conn.execute("UPDATE smart_collections SET name = ?, color = ?, rules_json = ? WHERE id = ?", params![name, color, rules, id])?;
                    Ok(id)
                }
                None => {
                    conn.execute("INSERT INTO smart_collections (name, color, rules_json) VALUES (?, ?, ?)", params![name, color, rules])?;
                    Ok(conn.last_insert_rowid())
                }
            }
        }).await
    }

    pub async fn delete_smart_collection(&self, id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM smart_collections WHERE id = ?", params![id])?; Ok(()) }).await
    }

    // Configurações
    pub async fn get_settings(&self) -> Result<std::collections::HashMap<String, String>> {
        self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT key, value FROM settings")?;
            let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
            Ok(rows)
        }).await
    }

    pub async fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let key = key.to_string();
        self.with_connection(move |conn| Ok(conn.query_row("SELECT value FROM settings WHERE key = ?", params![key], |r| r.get(0)).optional()?)).await
    }

    pub async fn set_setting(&self, key: String, value: String) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')", params![key, value])?;
            Ok(())
        }).await
    }

    // Health
    pub async fn find_duplicates(&self) -> Result<Vec<Vec<FontFile>>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT hash FROM files WHERE status IN ('ok','duplicate') GROUP BY hash HAVING COUNT(*) > 1"
            )?;
            let hashes: Vec<String> = stmt.query_map([], |row| row.get(0))?.collect::<Result<Vec<_>, _>>()?;

            let mut groups = Vec::new();
            for hash in hashes {
                let mut stmt = conn.prepare(
                    "SELECT id, folder_id, path, size, mtime, hash, format, status, error FROM files WHERE hash = ? AND status IN ('ok','duplicate')"
                )?;
                let files = stmt.query_map(params![hash], file_from_row)?.collect::<Result<Vec<_>, _>>()?;
                groups.push(files);
            }
            Ok(groups)
        }).await
    }

    pub async fn find_conflicts(&self) -> Result<Vec<Vec<FontFace>>> {
        self.with_connection(move |conn| {
            let mut groups = conn.prepare("SELECT postscript_name FROM faces JOIN files ON files.id = faces.file_id WHERE files.status IN ('ok','duplicate') GROUP BY postscript_name HAVING COUNT(DISTINCT files.hash) > 1")?;
            let names = groups.query_map([], |row| row.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            let mut faces = conn.prepare(&format!("SELECT {FACE_COLS} FROM faces f WHERE f.postscript_name = ?"))?;
            names.into_iter().map(|name| faces.query_map(params![name], face_from_row)?.collect::<Result<Vec<_>, _>>().map_err(Into::into)).collect()
        }).await
    }

    pub async fn faces_with_file_status(&self, status: String) -> Result<Vec<FontFace>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(&format!("SELECT {FACE_COLS} FROM faces f JOIN files fi ON fi.id=f.file_id WHERE fi.status = ?"))?;
            let rows = stmt.query_map(params![status], face_from_row)?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        }).await
    }
    pub async fn remove_missing_face_references(&self, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("DELETE FROM collection_faces WHERE face_id = ? AND face_id IN (SELECT f.id FROM faces f JOIN files fi ON fi.id=f.file_id WHERE fi.status='missing')", params![face_id])?; Ok(()) }).await
    }
    pub async fn ignore_duplicate_file(&self, file_id: i64) -> Result<()> {
        self.with_transaction(move |tx| { tx.execute("UPDATE files SET status='ignored',error='Ignorada pelo usuário' WHERE id=?", params![file_id])?; tx.execute("UPDATE faces SET status='ignored' WHERE file_id=?", params![file_id])?; Ok(()) }).await
    }
    pub async fn restore_ignored_file(&self, file_id: i64) -> Result<()> {
        self.with_transaction(move |tx| { tx.execute("UPDATE files SET status='ok',error=NULL,mtime=-1 WHERE id=? AND status='ignored'", params![file_id])?; tx.execute("UPDATE faces SET status='ok' WHERE file_id=?", params![file_id])?; Ok(()) }).await
    }
    pub async fn list_ignored_files(&self) -> Result<Vec<FontFile>> {
        self.with_connection(move |conn| { let mut stmt=conn.prepare("SELECT id,folder_id,path,size,mtime,hash,format,status,error FROM files WHERE status='ignored'")?; let rows=stmt.query_map([], file_from_row)?.collect::<Result<Vec<_>,_>>()?; Ok(rows) }).await
    }
    pub async fn request_reindex_face(&self, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("UPDATE files SET mtime=-1,status='ok',error=NULL WHERE id=(SELECT file_id FROM faces WHERE id=?)", params![face_id])?; Ok(()) }).await
    }
}

#[derive(serde::Serialize)]
pub struct LibrarySummary {
    pub faces: i64,
    pub families: i64,
    pub warnings: i64,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryFace {
    #[serde(flatten)]
    pub face: FontFace,
    pub file_path: String,
    pub file_size: i64,
    pub file_mtime: i64,
    pub file_hash: String,
    pub format: String,
    pub status: String,
    pub error: Option<String>,
    pub favorite: bool,
    pub source: Option<String>,
    pub license_hint: Option<String>,
    /// Fonte de uma pasta do Windows: aparece na biblioteca, mas sem ativar.
    pub system: bool,
}

impl Database {
    pub async fn library_faces(&self) -> Result<Vec<LibraryFace>> {
        let faces = self.list_faces().await?;
        let (files, favorites) = self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT f.id,f.path,f.size,f.mtime,f.hash,f.format,f.status,f.error,o.source,o.license_hint,(SELECT kind FROM folders d WHERE d.id=f.folder_id)='system' FROM files f LEFT JOIN font_origins o ON o.path=f.path WHERE f.status IN ('ok','duplicate')")?;
            let files = stmt.query_map([], |r| Ok((r.get::<_,i64>(0)?, (
                r.get::<_,String>(1)?,r.get::<_,i64>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?,r.get::<_,Option<String>>(7)?,r.get::<_,Option<String>>(8)?,r.get::<_,Option<String>>(9)?,r.get::<_,Option<bool>>(10)?.unwrap_or(false)
            ))))?.collect::<std::result::Result<std::collections::HashMap<_,_>,_>>()?;
            let mut stmt = conn.prepare("SELECT face_id FROM favorites")?;
            let favorites = stmt.query_map([], |r| r.get::<_,i64>(0))?.collect::<std::result::Result<std::collections::HashSet<_>,_>>()?;
            Ok((files, favorites))
        }).await?;
        Ok(faces.into_iter().filter_map(|face| {
            files.get(&face.file_id).map(|file| LibraryFace {
                favorite: favorites.contains(&face.id), file_path:file.0.clone(), file_size:file.1,
                file_mtime:file.2,file_hash:file.3.clone(),format:file.4.clone(),status:file.5.clone(),error:file.6.clone(),source:file.7.clone(),license_hint:file.8.clone(),system:file.9,face
            })
        }).collect())
    }
}

/// Família vazia (fonte só com espaços no nome): usa o nome do arquivo.
fn fill_blank_families(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    let mut stmt = conn.prepare("SELECT x.id, f.path, x.subfamily FROM faces x JOIN files f ON f.id = x.file_id WHERE x.family = ''")?;
    let rows: Vec<(i64, String, String)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    for (id, path, sub) in rows {
        let stem = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().trim().to_string()).unwrap_or_default();
        if stem.is_empty() { continue; }
        conn.execute("UPDATE faces SET family = ?1, full_name = CASE WHEN full_name = '' THEN trim(?1 || ' ' || trim(?2)) ELSE full_name END WHERE id = ?3", rusqlite::params![stem, sub, id])?;
    }
    Ok(())
}

#[cfg(test)]
mod first_run_tests {
    use super::*;

    #[tokio::test]
    async fn pasta_do_sistema_fica_marcada_e_fora_da_ativacao() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = Database::new(&tmp.path().join("test.db")).await?;
        let user = db.add_folder("C:/usuario", true).await?;
        let system = db.add_folder("C:/Windows/Fonts", true).await?;
        db.set_folder_kind(system, "system").await?;
        let folders = db.list_folders().await?;
        assert_eq!(folders.iter().find(|f| f.id == user).unwrap().kind, "user");
        assert_eq!(folders.iter().find(|f| f.id == system).unwrap().kind, "system");
        let face_ids = db.with_connection(move |conn| {
            let mut ids = Vec::new();
            for (folder, name) in [(user, "a.ttf"), (system, "b.ttf")] {
                conn.execute("INSERT INTO files (folder_id, path, size, mtime, hash, format, status) VALUES (?, ?, 1, 1, ?, 'ttf', 'ok')", params![folder, name, name])?;
                let file = conn.last_insert_rowid();
                conn.execute("INSERT INTO faces (file_id, face_index, family, subfamily, full_name, postscript_name) VALUES (?, 0, ?, 'Regular', ?, ?)", params![file, name, name, name])?;
                ids.push(conn.last_insert_rowid());
            }
            Ok(ids)
        }).await?;
        let system_ids = db.system_face_ids(face_ids.clone()).await?;
        assert!(!system_ids.contains(&face_ids[0]));
        assert!(system_ids.contains(&face_ids[1]));
        let summary = db.library_summary().await?;
        assert_eq!((summary.faces, summary.families, summary.warnings), (2, 2, 0));
        Ok(())
    }

    #[tokio::test]
    async fn varias_faces_entram_numa_colecao_de_uma_vez() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let db = Database::new(&tmp.path().join("test.db")).await?;
        let folder = db.add_folder("C:/f", true).await?;
        let ids = db.with_connection(move |conn| {
            let mut ids = Vec::new();
            for name in ["a.ttf", "b.ttf", "c.ttf"] {
                conn.execute("INSERT INTO files (folder_id, path, size, mtime, hash, format, status) VALUES (?, ?, 1, 1, ?, 'ttf', 'ok')", params![folder, name, name])?;
                let file = conn.last_insert_rowid();
                conn.execute("INSERT INTO faces (file_id, face_index, family, subfamily, full_name, postscript_name) VALUES (?, 0, ?, 'Regular', ?, ?)", params![file, name, name, name])?;
                ids.push(conn.last_insert_rowid());
            }
            Ok(ids)
        }).await?;
        let c = db.create_collection("01. Serif", "#000000", None).await?;
        assert_eq!(db.add_faces_to_collection(c, ids.clone()).await?, 3);
        // Repetir não duplica.
        assert_eq!(db.add_faces_to_collection(c, ids).await?, 0);
        assert_eq!(db.collection_face_ids(c).await?.len(), 3);
        Ok(())
    }
}
