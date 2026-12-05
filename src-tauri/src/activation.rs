//! Ativação de fontes via AddFontResourceExW + WM_FONTCHANGE

use anyhow::{Context, Result};
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tracing::{error, info};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::Graphics::Gdi::{
    AddFontResourceExW, RemoveFontResourceExW, FONT_RESOURCE_CHARACTERISTICS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_FONTCHANGE,
};

use crate::db::Database;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ActivatedFont {
    pub face_id: i64,
    pub path: String,
    pub pinned: bool,
}

pub struct ActivationManager {
    pub active_fonts: Arc<Mutex<HashSet<i64>>>,
    pinned_fonts: Arc<Mutex<HashSet<i64>>>,
    paths: Mutex<HashMap<i64, PathBuf>>,
    operation: tokio::sync::Mutex<()>,
    closed: std::sync::atomic::AtomicBool,
}

impl ActivationManager {
    pub fn new() -> Self {
        Self {
            active_fonts: Arc::new(Mutex::new(HashSet::new())),
            pinned_fonts: Arc::new(Mutex::new(HashSet::new())),
            paths: Mutex::new(HashMap::new()),
            operation: tokio::sync::Mutex::new(()),
            closed: std::sync::atomic::AtomicBool::new(false),
        }
    }

    pub async fn activate_face(&self, db: &Database, face_id: i64, path: &str) -> Result<()> {
        let _operation = self.operation.lock().await;
        anyhow::ensure!(
            !self.closed.load(std::sync::atomic::Ordering::SeqCst),
            "Ativação encerrada"
        );
        self.activate_face_locked(db, face_id, path).await
    }

    async fn activate_face_locked(&self, db: &Database, face_id: i64, path: &str) -> Result<()> {
        anyhow::ensure!(
            !self.closed.load(std::sync::atomic::Ordering::SeqCst),
            "Ativação encerrada"
        );
        if self.is_active(face_id) {
            return Ok(());
        }
        let path = std::fs::canonicalize(path).context("Arquivo de fonte não encontrado")?;
        let already_loaded = self.paths.lock().unwrap().values().any(|p| p == &path);
        if !already_loaded {
            register_font(&path, true)?;
        }
        let pinned = self.is_pinned(face_id);
        if let Err(err) = db.set_activation(face_id, pinned).await {
            if !already_loaded {
                let _ = register_font(&path, false);
            }
            return Err(err);
        }
        self.paths.lock().unwrap().insert(face_id, path);
        self.active_fonts.lock().unwrap().insert(face_id);
        if !already_loaded {
            self.notify_font_change().await?;
        }
        Ok(())
    }

    pub async fn deactivate_face(&self, db: &Database, face_id: i64, _path: &str) -> Result<()> {
        let _operation = self.operation.lock().await;
        let path = self.paths.lock().unwrap().get(&face_id).cloned();
        let Some(path) = path else {
            return Ok(());
        };
        let shared = self
            .paths
            .lock()
            .unwrap()
            .iter()
            .any(|(id, p)| *id != face_id && p == &path);
        if !shared {
            register_font(&path, false)?;
        }
        if !self.is_pinned(face_id) {
            if let Err(err) = db.remove_activation(face_id).await {
                if !shared {
                    let _ = register_font(&path, true);
                }
                return Err(err);
            }
        }
        self.paths.lock().unwrap().remove(&face_id);
        self.active_fonts.lock().unwrap().remove(&face_id);
        if !shared {
            self.notify_font_change().await?;
        }
        Ok(())
    }

    pub async fn activate_family(&self, db: &Database, faces: Vec<(i64, String)>) -> Result<()> {
        let mut errors = Vec::new();
        for (face_id, path) in faces {
            if let Err(e) = self.activate_face(db, face_id, &path).await {
                errors.push(format!("Face {}: {}", face_id, e));
            }
        }
        anyhow::ensure!(errors.is_empty(), "{}", errors.join("; "));
        Ok(())
    }

    pub async fn deactivate_family(&self, db: &Database, faces: Vec<(i64, String)>) -> Result<()> {
        let mut errors = Vec::new();
        for (face_id, path) in faces {
            if let Err(e) = self.deactivate_face(db, face_id, &path).await {
                errors.push(format!("Face {}: {}", face_id, e));
            }
        }
        anyhow::ensure!(errors.is_empty(), "{}", errors.join("; "));
        Ok(())
    }

    pub async fn pin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        let _operation = self.operation.lock().await;
        db.set_activation(face_id, true).await?;
        self.pinned_fonts.lock().unwrap().insert(face_id);
        Ok(())
    }

    pub async fn unpin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        let _operation = self.operation.lock().await;
        // Se não está ativa, remover ativação
        if !self.active_fonts.lock().unwrap().contains(&face_id) {
            db.remove_activation(face_id).await?;
        } else {
            db.set_activation(face_id, false).await?;
        }
        self.pinned_fonts.lock().unwrap().remove(&face_id);
        Ok(())
    }

    pub async fn restore_pinned(&self, db: &Database) -> Result<()> {
        let _operation = self.operation.lock().await;
        let pinned = db.get_pinned_faces().await?;
        info!("Restaurando {} fontes fixadas", pinned.len());

        self.pinned_fonts
            .lock()
            .unwrap()
            .extend(pinned.iter().copied());
        for face_id in pinned {
            // Buscar caminho do arquivo
            if let Some(path) = self.get_face_path(db, face_id).await? {
                if let Err(e) = self.activate_face_locked(db, face_id, &path).await {
                    error!("Erro ao restaurar face {}: {}", face_id, e);
                } else {
                    self.pinned_fonts.lock().unwrap().insert(face_id);
                }
            }
        }
        Ok(())
    }

    pub(crate) async fn get_face_path(
        &self,
        db: &Database,
        face_id: i64,
    ) -> Result<Option<String>> {
        db.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT f.path FROM faces fa JOIN files f ON fa.file_id = f.id WHERE fa.id = ?",
            )?;
            let path = match stmt.query_row(params![face_id], |row| row.get(0)) {
                Ok(p) => Some(p),
                Err(rusqlite::Error::QueryReturnedNoRows) => None,
                Err(e) => return Err(e.into()),
            };
            Ok(path)
        })
        .await
    }

    async fn notify_font_change(&self) -> Result<()> {
        tokio::task::spawn_blocking(|| unsafe {
            let mut result = 0;
            SendMessageTimeoutW(
                HWND_BROADCAST,
                WM_FONTCHANGE,
                WPARAM(0),
                LPARAM(0),
                SMTO_ABORTIFHUNG,
                1000,
                Some(&mut result),
            );
        })
        .await?;
        Ok(())
    }

    pub fn is_active(&self, face_id: i64) -> bool {
        self.active_fonts.lock().unwrap().contains(&face_id)
    }

    pub fn is_pinned(&self, face_id: i64) -> bool {
        self.pinned_fonts.lock().unwrap().contains(&face_id)
    }

    pub fn get_active_count(&self) -> usize {
        self.active_fonts.lock().unwrap().len()
    }

    pub fn get_pinned_count(&self) -> usize {
        self.pinned_fonts.lock().unwrap().len()
    }

    pub fn get_active_face_ids(&self) -> Vec<i64> {
        self.active_fonts.lock().unwrap().iter().copied().collect()
    }
}

impl Default for ActivationManager {
    fn default() -> Self {
        Self::new()
    }
}
// Flags zero: registro enumerável na sessão, visível a outros processos.
// A API não oferece GetLastError para estas operações.
fn register_font(path: &std::path::Path, add: bool) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let ok = unsafe {
        if add {
            AddFontResourceExW(
                PCWSTR(wide.as_ptr()),
                FONT_RESOURCE_CHARACTERISTICS(0),
                None,
            ) != 0
        } else {
            RemoveFontResourceExW(PCWSTR(wide.as_ptr()), 0, None).as_bool()
        }
    };
    anyhow::ensure!(
        ok,
        "Falha ao {} fonte: {}",
        if add { "registrar" } else { "remover" },
        path.display()
    );
    Ok(())
}

impl ActivationManager {
    pub async fn shutdown(&self) {
        let _operation = self.operation.lock().await;
        self.closed.store(true, std::sync::atomic::Ordering::SeqCst);
        let paths: HashSet<_> = self.paths.lock().unwrap().values().cloned().collect();
        for path in paths {
            match register_font(&path, false) {
                Ok(()) => {
                    let mut paths = self.paths.lock().unwrap();
                    let ids: Vec<_> = paths
                        .iter()
                        .filter(|(_, p)| **p == path)
                        .map(|(id, _)| *id)
                        .collect();
                    for id in ids {
                        paths.remove(&id);
                        self.active_fonts.lock().unwrap().remove(&id);
                    }
                }
                Err(err) => error!("Erro ao encerrar ativação: {}", err),
            }
        }
        let _ = self.notify_font_change().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, DeleteDC, EnumFontFamiliesExW, DEFAULT_CHARSET, HDC, LOGFONTW,
        TEXTMETRICW,
    };

    // Este teste também é iniciado como outro processo pelo teste de ciclo de vida.
    #[test]
    fn probe_child() {
        let Ok(expected) = std::env::var("LETRA_PROBE_EXPECTED") else {
            return;
        };
        unsafe extern "system" fn found(
            _: *const LOGFONTW,
            _: *const TEXTMETRICW,
            _: u32,
            data: LPARAM,
        ) -> i32 {
            *(data.0 as *mut bool) = true;
            0
        }
        let mut query = LOGFONTW::default();
        query.lfCharSet = DEFAULT_CHARSET;
        for (i, c) in "LetraProbe9F32C1".encode_utf16().enumerate() {
            query.lfFaceName[i] = c;
        }
        let mut visible = false;
        unsafe {
            let dc = CreateCompatibleDC(HDC::default());
            assert!(!dc.is_invalid());
            EnumFontFamiliesExW(
                dc,
                &query,
                Some(found),
                LPARAM(&mut visible as *mut bool as isize),
                0,
            );
            let _ = DeleteDC(dc);
        }
        assert_eq!(visible, expected == "1");
    }

    fn probe(expected: bool) {
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "activation::tests::probe_child", "--nocapture"])
            .env("LETRA_PROBE_EXPECTED", if expected { "1" } else { "0" })
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stdout)
        );
    }

    #[tokio::test]
    async fn activation_lifecycle_between_processes_and_pin_restore() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("fonte própria.ttf");
        std::fs::write(&path, include_bytes!("../../tests/fonts/LetraProbe.ttf"))?;
        let db = Database::new(&tmp.path().join("test.db")).await?;
        let path_string = path.to_string_lossy().into_owned();
        let stored = path_string.clone();
        db.with_connection(move |conn| {
            conn.execute("INSERT INTO folders (id, path) VALUES (1, 'teste')", [])?;
            conn.execute("INSERT INTO files (id, folder_id, path, size, mtime, hash, format) VALUES (1, 1, ?, 0, 0, 'test', 'TTF')", [&stored])?;
            for id in [1, 2] {
                conn.execute("INSERT INTO faces (id, file_id, face_index, family, subfamily, full_name, postscript_name) VALUES (?, 1, ?, 'Teste', 'Regular', 'Teste', ?)", params![id, id - 1, format!("Teste{}", id)])?;
            }
            Ok(())
        }).await?;
        probe(false);
        let manager = ActivationManager::new();
        // Falha do banco precisa desfazer o registro no Windows.
        assert!(manager.activate_face(&db, 999, &path_string).await.is_err());
        probe(false);
        manager.activate_face(&db, 1, &path_string).await?;
        manager.activate_face(&db, 1, &path_string).await?;
        manager.activate_face(&db, 2, &path_string).await?;
        probe(true);
        manager.deactivate_face(&db, 1, "caminho ignorado").await?;
        probe(true);
        manager.deactivate_face(&db, 2, &path_string).await?;
        manager.deactivate_face(&db, 2, &path_string).await?;
        probe(false);
        manager.pin_face(&db, 1).await?;
        assert!(!manager.is_active(1));
        manager.restore_pinned(&db).await?;
        assert_eq!(db.get_pinned_faces().await?, vec![1]);
        probe(true);
        manager.shutdown().await;
        probe(false);
        assert_eq!(db.get_pinned_faces().await?, vec![1]);
        let restored = ActivationManager::new();
        restored.restore_pinned(&db).await?;
        probe(true);
        assert_eq!(db.get_pinned_faces().await?, vec![1]);
        restored.unpin_face(&db, 1).await?;
        assert!(restored.is_active(1));
        assert!(db.get_pinned_faces().await?.is_empty());
        restored.shutdown().await;
        probe(false);
        std::fs::write(&path, b"invalid font")?;
        let invalid = ActivationManager::new();
        assert!(invalid.activate_face(&db, 1, &path_string).await.is_err());
        assert_eq!(invalid.get_active_count(), 0);
        assert!(manager.activate_face(&db, 1, &path_string).await.is_err());
        Ok(())
    }

    #[test]
    fn sqlite_fts5_capability() -> Result<()> {
        let conn = rusqlite::Connection::open_in_memory()?;
        let version: String = conn.query_row("SELECT sqlite_version()", [], |r| r.get(0))?;
        conn.execute_batch("CREATE VIRTUAL TABLE probe USING fts5(name, tokenize='porter unicode61'); INSERT INTO probe VALUES ('Testing');")?;
        let count: i64 = conn.query_row(
            "SELECT count(*) FROM probe WHERE probe MATCH 'test'",
            [],
            |r| r.get(0),
        )?;
        assert_eq!(count, 1);
        println!(
            "SQLite {}: FTS5 com porter unicode61 disponível; busca atual do app continua LIKE.",
            version
        );
        Ok(())
    }
}

#[derive(serde::Serialize)]
pub struct ActivationEntry {
    face_id: i64,
    path: String,
    family: String,
    subfamily: String,
    active: bool,
    pinned: bool,
}

impl ActivationManager {
    pub async fn list_entries(&self, db: &Database) -> Result<Vec<ActivationEntry>> {
        let _operation = self.operation.lock().await;
        let mut entries = db.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT fa.id, f.path, fa.family, fa.subfamily, COALESCE(a.pinned, 0) FROM faces fa JOIN files f ON f.id = fa.file_id LEFT JOIN activations a ON a.face_id = fa.id ORDER BY fa.family, fa.subfamily")?;
            let rows = stmt.query_map([], |row| Ok(ActivationEntry {
                face_id: row.get(0)?, path: row.get(1)?, family: row.get(2)?,
                subfamily: row.get(3)?, active: false, pinned: row.get(4)?,
            }))?;
            Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
        }).await?;
        for entry in &mut entries {
            entry.active = self.is_active(entry.face_id);
        }
        Ok(entries)
    }
}

// Importação de um arquivo para a prova da Fase 1, sem varrer pastas.
pub async fn import_activation_font(db: &Database, path: String) -> Result<i64> {
    let metadata = tokio::task::spawn_blocking(move || -> Result<_> {
        use read_fonts::TableProvider;
        let path = std::fs::canonicalize(path).context("Fonte não encontrada")?;
        let extension = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        anyhow::ensure!(
            matches!(extension.as_str(), "ttf" | "otf"),
            "Escolha um arquivo TTF ou OTF"
        );
        let bytes = std::fs::read(&path)?;
        let font = read_fonts::FontRef::new(&bytes)
            .context("Fonte inválida ou coleção não suportada neste fluxo")?;
        let name = font.name().context("Fonte sem tabela de nomes válida")?;
        let get_name = |id: read_fonts::types::NameId| -> Option<String> {
            name.name_record()
                .iter()
                .filter(|r| r.name_id() == id)
                .filter_map(|r| r.string(name.string_data()).ok())
                .map(|s| s.to_string())
                .find(|s| !s.is_empty())
        };
        let family = get_name(read_fonts::types::NameId::FAMILY_NAME)
            .context("Fonte sem nome de família")?;
        let subfamily =
            get_name(read_fonts::types::NameId::SUBFAMILY_NAME).unwrap_or_else(|| "Regular".into());
        let full_name =
            get_name(read_fonts::types::NameId::FULL_NAME).unwrap_or_else(|| family.clone());
        let postscript = get_name(read_fonts::types::NameId::POSTSCRIPT_NAME)
            .context("Fonte sem nome PostScript")?;
        let hash = format!("{:016x}", xxhash_rust::xxh3::xxh3_64(&bytes));
        let size = bytes.len() as i64;
        let parent = path
            .parent()
            .context("Pasta da fonte indisponível")?
            .to_string_lossy()
            .into_owned();
        Ok((
            path.to_string_lossy().into_owned(),
            parent,
            family,
            subfamily,
            full_name,
            postscript,
            hash,
            size,
            extension,
        ))
    })
    .await??;
    db.with_transaction(move |tx| {
        let (path, parent, family, subfamily, full_name, postscript, hash, size, format) = metadata;
        tx.execute("INSERT INTO folders(path, watch) VALUES (?, 0) ON CONFLICT(path) DO NOTHING", [&parent])?;
        let folder_id: i64 = tx.query_row("SELECT id FROM folders WHERE path = ?", [&parent], |r| r.get(0))?;
        tx.execute("INSERT INTO files(folder_id, path, size, mtime, hash, format) VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT(path) DO NOTHING", params![folder_id, path, size, hash, format])?;
        let file_id: i64 = tx.query_row("SELECT id FROM files WHERE path = ?", [&path], |r| r.get(0))?;
        tx.execute("INSERT INTO faces(file_id, face_index, family, subfamily, full_name, postscript_name) VALUES (?, 0, ?, ?, ?, ?) ON CONFLICT(file_id, face_index) DO NOTHING", params![file_id, family, subfamily, full_name, postscript])?;
        Ok(tx.query_row("SELECT id FROM faces WHERE file_id = ? AND face_index = 0", [file_id], |r| r.get(0))?)
    }).await
}

#[cfg(test)]
mod import_tests {
    use super::*;
    #[tokio::test]
    async fn direct_import_is_idempotent_and_persists_names() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let path = tmp.path().join("fonte própria.ttf");
        let bytes = include_bytes!("../../tests/fonts/LetraProbe.ttf");
        std::fs::write(&path, bytes)?;
        let db = Database::new(&tmp.path().join("test.db")).await?;
        let id = import_activation_font(&db, path.to_string_lossy().into_owned()).await?;
        assert_eq!(
            import_activation_font(&db, path.to_string_lossy().into_owned()).await?,
            id
        );
        let manager = ActivationManager::new();
        let entries = manager.list_entries(&db).await?;
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].family, "LetraProbe9F32C1");
        assert!(!entries[0].active);
        manager.pin_face(&db, id).await?;
        assert!(manager.list_entries(&db).await?[0].pinned);
        assert_eq!(std::fs::read(&path)?, bytes);
        let corrupt = tmp.path().join("corrompida.ttf");
        std::fs::write(&corrupt, b"invalid")?;
        assert!(
            import_activation_font(&db, corrupt.to_string_lossy().into_owned())
                .await
                .is_err()
        );
        assert_eq!(manager.list_entries(&db).await?.len(), 1);
        Ok(())
    }
}
