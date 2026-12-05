//! Banco de dados SQLite + FTS5

use std::path::Path;
use std::sync::Arc;
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use rusqlite::{Connection, OptionalExtension, Transaction};
use rusqlite::params;
use uuid::Uuid;

pub struct Database {
    conn: Arc<tokio::sync::Mutex<Connection>>,
}

impl Database {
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
    pub async fn audit_online_import(&self, source: String, variant: String, file_path: String, result: String, license_hint: String, official_url: String) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO import_audit(source,archive_path,imported_count,ignored_count,variant,file_path,result,license_hint,official_url) VALUES(?,NULL,?,?,?,?,?,?,?)", params![source, if result == "imported" { 1 } else { 0 }, if result == "already_imported" { 1 } else { 0 }, variant, file_path, result, license_hint, official_url])?; Ok(()) }).await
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
            f(&*conn)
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
            let mut stmt = conn.prepare("SELECT id, path, added_at, watch FROM folders ORDER BY added_at")?;
            let rows = stmt.query_map([], |row| Ok(Folder {
                id: row.get(0)?,
                path: row.get(1)?,
                added_at: row.get(2)?,
                watch: row.get(3)?,
            }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    // Fontes
    pub async fn upsert_font_file(&self, file: &FontFile) -> Result<i64> {
        let folder_id = file.folder_id;
        let path = file.path.clone();
        let size = file.size;
        let mtime = file.mtime;
        let hash = file.hash.clone();
        let format = file.format.clone();
        let status = file.status.clone();
        let error = file.error.clone();

        self.with_connection(move |conn| {
            conn.execute(
                r#"
                INSERT INTO files (folder_id, path, size, mtime, hash, format, status, error)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    size = excluded.size,
                    mtime = excluded.mtime,
                    hash = excluded.hash,
                    format = excluded.format,
                    status = excluded.status,
                    error = excluded.error
                "#,
                params![folder_id, path, size, mtime, hash, format, status, error],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn get_font_file_by_hash(&self, hash: String) -> Result<Option<FontFile>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT id, folder_id, path, size, mtime, hash, format, status, error FROM files WHERE hash = ?")?;
            let result = stmt.query_row(params![hash], |row| Ok(FontFile {
                id: row.get(0)?,
                folder_id: row.get(1)?,
                path: row.get(2)?,
                size: row.get(3)?,
                mtime: row.get(4)?,
                hash: row.get(5)?,
                format: row.get(6)?,
                status: row.get(7)?,
                error: row.get(8)?,
            }));
            match result {
                Ok(file) => Ok(Some(file)),
                Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
                Err(e) => Err(e.into()),
            }
        }).await
    }

    // Faces
    pub async fn insert_face(&self, face: &FontFace) -> Result<i64> {
        let file_id = face.file_id;
        let face_index = face.face_index;
        let family = face.family.clone();
        let subfamily = face.subfamily.clone();
        let full_name = face.full_name.clone();
        let postscript_name = face.postscript_name.clone();
        let weight = face.weight;
        let width = face.width;
        let italic = face.italic;
        let classification = face.classification.clone();
        let is_variable = face.is_variable;
        let glyph_count = face.glyph_count;
        let designer = face.designer.clone();
        let foundry = face.foundry.clone();
        let version = face.version.clone();
        let license = face.license.clone();
        let embedding_flags = face.embedding_flags;
        let scripts = face.scripts.clone();
        let axes_json = face.axes_json.clone();
        let features_json = face.features_json.clone();

        self.with_connection(move |conn| {
            conn.execute(
                r#"
                INSERT INTO faces (file_id, face_index, family, subfamily, full_name, postscript_name,
                    weight, width, italic, classification, is_variable, glyph_count,
                    designer, foundry, version, license, embedding_flags,
                    scripts, axes_json, features_json)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                "#,
                params![
                    file_id, face_index, family, subfamily, full_name,
                    postscript_name, weight, width, italic, classification,
                    is_variable, glyph_count, designer, foundry, version,
                    license, embedding_flags, scripts, axes_json, features_json
                ],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn list_families(&self) -> Result<Vec<String>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT family FROM faces WHERE status = 'ok' ORDER BY family"
            )?;
            let rows = stmt.query_map([], |row| Ok(row.get::<_, String>(0)?))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    pub async fn list_faces(&self) -> Result<Vec<FontFace>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, file_id, face_index, family, subfamily, full_name, postscript_name,
                    weight, width, italic, classification, is_variable, glyph_count,
                    designer, foundry, version, license, embedding_flags,
                    scripts, axes_json, features_json
                FROM faces WHERE status = 'ok' ORDER BY family, weight, width, italic
                "#
            )?;
            let rows = stmt.query_map([], |row| Ok(FontFace {
                id: row.get(0)?,
                file_id: row.get(1)?,
                face_index: row.get(2)?,
                family: row.get(3)?,
                subfamily: row.get(4)?,
                full_name: row.get(5)?,
                postscript_name: row.get(6)?,
                weight: row.get(7)?,
                width: row.get(8)?,
                italic: row.get(9)?,
                classification: row.get(10)?,
                is_variable: row.get(11)?,
                glyph_count: row.get(12)?,
                designer: row.get(13)?,
                foundry: row.get(14)?,
                version: row.get(15)?,
                license: row.get(16)?,
                embedding_flags: row.get(17)?,
                scripts: row.get(18)?,
                axes_json: row.get(19)?,
                features_json: row.get(20)?,
            }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    pub async fn search_faces_fts(&self, query: String) -> Result<Vec<FontFace>> {
        let fts_query = query.split_whitespace().map(|term| format!("\"{}\"*", term.replace('"', "\"\""))).collect::<Vec<_>>().join(" AND ");
        if fts_query.is_empty() { return Ok(Vec::new()); }
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT id, file_id, face_index, family, subfamily, full_name, postscript_name,
                    weight, width, italic, classification, is_variable, glyph_count,
                    designer, foundry, version, license, embedding_flags,
                    scripts, axes_json, features_json
                FROM faces
                WHERE status = 'ok' AND id IN (SELECT rowid FROM faces_fts WHERE faces_fts MATCH ?) AND file_id IN (SELECT id FROM files WHERE status IN ('ok','duplicate'))
                ORDER BY family, weight, width, italic
                LIMIT 100
                "#
            )?;
            let rows = stmt.query_map(params![fts_query], |row| Ok(FontFace {
                id: row.get(0)?,
                file_id: row.get(1)?,
                face_index: row.get(2)?,
                family: row.get(3)?,
                subfamily: row.get(4)?,
                full_name: row.get(5)?,
                postscript_name: row.get(6)?,
                weight: row.get(7)?,
                width: row.get(8)?,
                italic: row.get(9)?,
                classification: row.get(10)?,
                is_variable: row.get(11)?,
                glyph_count: row.get(12)?,
                designer: row.get(13)?,
                foundry: row.get(14)?,
                version: row.get(15)?,
                license: row.get(16)?,
                embedding_flags: row.get(17)?,
                scripts: row.get(18)?,
                axes_json: row.get(19)?,
                features_json: row.get(20)?,
            }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    // Coleções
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

    pub async fn list_collections(&self) -> Result<Vec<Collection>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT id, name, color, icon, sort_order, created_at FROM collections ORDER BY sort_order")?;
            let rows = stmt.query_map([], |row| Ok(Collection {
                id: row.get(0)?,
                name: row.get(1)?,
                color: row.get(2)?,
                icon: row.get(3)?,
                sort_order: row.get(4)?,
                created_at: row.get(5)?,
            }))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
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
    pub async fn get_glyph_project(&self, id: i64) -> Result<Option<GlyphProject>> {
        self.with_connection(move |conn| Ok(conn.query_row("SELECT id,source_face_id,new_family_name,created_at,updated_at FROM glyph_projects WHERE id=?", params![id], |r| Ok(GlyphProject { id:r.get(0)?, source_face_id:r.get(1)?, new_family_name:r.get(2)?, created_at:r.get(3)?, updated_at:r.get(4)? })).optional()?)).await
    }
    pub async fn upsert_glyph_edit(&self, edit: GlyphEdit) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("INSERT INTO glyph_edits (project_id,glyph_id,unicode,path_data,advance_width,lsb,edited_at) VALUES (?,?,?,?,?,?,datetime('now')) ON CONFLICT(project_id,glyph_id) DO UPDATE SET unicode=excluded.unicode,path_data=excluded.path_data,advance_width=excluded.advance_width,lsb=excluded.lsb,edited_at=datetime('now')", params![edit.project_id,edit.glyph_id,edit.unicode,edit.path_data,edit.advance_width,edit.lsb])?; Ok(()) }).await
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

    pub async fn remove_activation(&self, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("DELETE FROM activations WHERE face_id = ?", params![face_id])?;
            Ok(())
        }).await
    }

    // Favoritos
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

    pub async fn list_favorites(&self) -> Result<Vec<i64>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT face_id FROM favorites")?;
            let rows = stmt.query_map([], |row| row.get(0))?;
            Ok(rows.collect::<Result<Vec<_>, _>>()?)
        }).await
    }

    // Tags
    pub async fn add_tag(&self, name: &str) -> Result<i64> {
        let name = name.to_string();
        self.with_connection(move |conn| {
            conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", params![name])?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn tag_face(&self, face_id: i64, tag_id: i64) -> Result<()> {
        self.with_connection(move |conn| {
            conn.execute("INSERT OR IGNORE INTO face_tags (face_id, tag_id) VALUES (?, ?)", params![face_id, tag_id])?;
            Ok(())
        }).await
    }

    // Health
    pub async fn find_duplicates(&self) -> Result<Vec<Vec<FontFile>>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT hash FROM files WHERE status = 'ok' GROUP BY hash HAVING COUNT(*) > 1"
            )?;
            let hashes: Vec<String> = stmt.query_map([], |row| row.get(0))?.collect::<Result<Vec<_>, _>>()?;

            let mut groups = Vec::new();
            for hash in hashes {
                let mut stmt = conn.prepare(
                    "SELECT id, folder_id, path, size, mtime, hash, format, status, error FROM files WHERE hash = ?"
                )?;
                let files = stmt.query_map(params![hash], |row| Ok(FontFile {
                    id: row.get(0)?,
                    folder_id: row.get(1)?,
                    path: row.get(2)?,
                    size: row.get(3)?,
                    mtime: row.get(4)?,
                    hash: row.get(5)?,
                    format: row.get(6)?,
                    status: row.get(7)?,
                    error: row.get(8)?,
                }))?.collect::<Result<Vec<_>, _>>()?;
                groups.push(files);
            }
            Ok(groups)
        }).await
    }

    pub async fn find_conflicts(&self) -> Result<Vec<Vec<FontFace>>> {
        self.with_connection(move |conn| {
            let mut groups = conn.prepare("SELECT postscript_name FROM faces JOIN files ON files.id = faces.file_id WHERE files.status IN ('ok','duplicate') GROUP BY postscript_name HAVING COUNT(DISTINCT files.hash) > 1")?;
            let names = groups.query_map([], |row| row.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            let mut faces = conn.prepare("SELECT f.id,f.file_id,f.face_index,f.family,f.subfamily,f.full_name,f.postscript_name,f.weight,f.width,f.italic,f.classification,f.is_variable,f.glyph_count,f.designer,f.foundry,f.version,f.license,f.embedding_flags,f.scripts,f.axes_json,f.features_json FROM faces f WHERE f.postscript_name = ?")?;
            names.into_iter().map(|name| faces.query_map(params![name], face_from_row)?.collect::<Result<Vec<_>, _>>().map_err(Into::into)).collect()
        }).await
    }

    pub async fn faces_with_file_status(&self, status: String) -> Result<Vec<FontFace>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT f.id,f.file_id,f.face_index,f.family,f.subfamily,f.full_name,f.postscript_name,f.weight,f.width,f.italic,f.classification,f.is_variable,f.glyph_count,f.designer,f.foundry,f.version,f.license,f.embedding_flags,f.scripts,f.axes_json,f.features_json FROM faces f JOIN files fi ON fi.id=f.file_id WHERE fi.status = ?")?;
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
        self.with_connection(move |conn| { let mut stmt=conn.prepare("SELECT id,folder_id,path,size,mtime,hash,format,status,error FROM files WHERE status='ignored'")?; let rows=stmt.query_map([], |r| Ok(FontFile { id:r.get(0)?,folder_id:r.get(1)?,path:r.get(2)?,size:r.get(3)?,mtime:r.get(4)?,hash:r.get(5)?,format:r.get(6)?,status:r.get(7)?,error:r.get(8)? }))?.collect::<Result<Vec<_>,_>>()?; Ok(rows) }).await
    }
    pub async fn request_reindex_face(&self, face_id: i64) -> Result<()> {
        self.with_connection(move |conn| { conn.execute("UPDATE files SET mtime=-1,status='ok',error=NULL WHERE id=(SELECT file_id FROM faces WHERE id=?)", params![face_id])?; Ok(()) }).await
    }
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
}

impl Database {
    pub async fn library_faces(&self) -> Result<Vec<LibraryFace>> {
        let faces = self.list_faces().await?;
        let (files, favorites) = self.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT f.id,f.path,f.size,f.mtime,f.hash,f.format,f.status,f.error,o.source,o.license_hint FROM files f LEFT JOIN font_origins o ON o.path=f.path WHERE f.status IN ('ok','duplicate')")?;
            let files = stmt.query_map([], |r| Ok((r.get::<_,i64>(0)?, (
                r.get::<_,String>(1)?,r.get::<_,i64>(2)?,r.get::<_,i64>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?,r.get::<_,Option<String>>(7)?,r.get::<_,Option<String>>(8)?,r.get::<_,Option<String>>(9)?
            ))))?.collect::<std::result::Result<std::collections::HashMap<_,_>,_>>()?;
            let mut stmt = conn.prepare("SELECT face_id FROM favorites")?;
            let favorites = stmt.query_map([], |r| r.get::<_,i64>(0))?.collect::<std::result::Result<std::collections::HashSet<_>,_>>()?;
            Ok((files, favorites))
        }).await?;
        Ok(faces.into_iter().filter_map(|face| {
            files.get(&face.file_id).map(|file| LibraryFace {
                favorite: favorites.contains(&face.id), file_path:file.0.clone(), file_size:file.1,
                file_mtime:file.2,file_hash:file.3.clone(),format:file.4.clone(),status:file.5.clone(),error:file.6.clone(),source:file.7.clone(),license_hint:file.8.clone(),face
            })
        }).collect())
    }
}
