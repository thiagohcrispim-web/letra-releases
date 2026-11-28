//! Banco de dados SQLite + FTS5

use std::path::Path;
use std::sync::Arc;
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use uuid::Uuid;

pub struct Database {
    conn: Arc<tokio::sync::Mutex<Connection>>,
}

impl Database {
    pub async fn new(path: &Path) -> Result<Self> {
        let path = path.to_path_buf();
        let conn = tokio::task::spawn_blocking(move || {
            let conn = Connection::open(&path)
                .context("Falha ao abrir banco de dados")?;
            conn.execute_batch(include_str!("../migrations/schema.sql"))
                .context("Falha ao executar migrações")?;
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

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct Collection {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub icon: Option<String>,
    pub sort_order: i32,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct Tag {
    pub id: i64,
    pub name: String,
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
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
                params![file.folder_id, file.path, file.size, file.mtime, file.hash, file.format, file.status, file.error],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn get_font_file_by_hash(&self, hash: &str) -> Result<Option<FontFile>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare("SELECT id, folder_id, path, size, mtime, hash, format, status, error FROM files WHERE hash = ?")?;
            let row = stmt.query_row(params![hash], |row| Ok(FontFile {
                id: row.get(0)?,
                folder_id: row.get(1)?,
                path: row.get(2)?,
                size: row.get(3)?,
                mtime: row.get(4)?,
                hash: row.get(5)?,
                format: row.get(6)?,
                status: row.get(7)?,
                error: row.get(8)?,
            })).optional()?;
            Ok(row)
        }).await
    }

    // Faces
    pub async fn insert_face(&self, face: &FontFace) -> Result<i64> {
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
                    face.file_id, face.face_index, face.family, face.subfamily, face.full_name,
                    face.postscript_name, face.weight, face.width, face.italic, face.classification,
                    face.is_variable, face.glyph_count, face.designer, face.foundry, face.version,
                    face.license, face.embedding_flags, face.scripts, face.axes_json, face.features_json
                ],
            )?;
            Ok(conn.last_insert_rowid())
        }).await
    }

    pub async fn list_families(&self) -> Result<Vec<FontFace>> {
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

    pub async fn search_faces_fts(&self, query: &str) -> Result<Vec<FontFace>> {
        self.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                r#"
                SELECT f.id, f.file_id, f.face_index, f.family, f.subfamily, f.full_name, f.postscript_name,
                    f.weight, f.width, f.italic, f.classification, f.is_variable, f.glyph_count,
                    f.designer, f.foundry, f.version, f.license, f.embedding_flags,
                    f.scripts, f.axes_json, f.features_json
                FROM faces_fts ft
                JOIN faces f ON f.id = ft.rowid
                WHERE faces_fts MATCH ?
                ORDER BY rank
                LIMIT 100
                "#
            )?;
            let rows = stmt.query_map(params![query], |row| Ok(FontFace {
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
            let exists: bool = conn.query_row(
                "SELECT 1 FROM favorites WHERE face_id = ?",
                params![face_id],
                |_| Ok(true),
            ).optional()?.is_some();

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
}