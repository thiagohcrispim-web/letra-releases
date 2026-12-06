//! Ativação de fontes via AddFontResourceExW + WM_FONTCHANGE

use anyhow::{Context, Result};
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tracing::{error, info};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{LPARAM, WPARAM};
use windows::Win32::Graphics::Gdi::{
    AddFontResourceExW, RemoveFontResourceExW, FONT_RESOURCE_CHARACTERISTICS,
};
use windows::Win32::UI::WindowsAndMessaging::{
    SendNotifyMessageW, HWND_BROADCAST, WM_FONTCHANGE,
};

use crate::db::Database;

/// Estado em memória das ativações desta instância.
/// `paths` guarda as faces registradas no Windows (várias faces podem compartilhar um arquivo).
/// `pinned` é preferência do usuário: fixada não significa registrada agora.
pub struct ActivationManager {
    paths: Mutex<HashMap<i64, PathBuf>>,
    pinned: Mutex<HashSet<i64>>,
    operation: tokio::sync::Mutex<()>,
    closed: AtomicBool,
}

impl ActivationManager {
    pub fn new() -> Self {
        Self {
            paths: Mutex::new(HashMap::new()),
            pinned: Mutex::new(HashSet::new()),
            operation: tokio::sync::Mutex::new(()),
            closed: AtomicBool::new(false),
        }
    }

    #[cfg(test)]
    pub async fn activate_face(&self, db: &Database, face_id: i64, path: &str) -> Result<()> {
        self.activate_many(db, vec![(face_id, path.to_string())]).await
    }

    #[cfg(test)]
    pub async fn deactivate_face(&self, db: &Database, face_id: i64, _path: &str) -> Result<()> {
        self.deactivate_many(db, vec![face_id]).await
    }

    /// Ativa várias faces com um único WM_FONTCHANGE no final.
    ///
    /// Os arquivos são registrados em paralelo (o Windows pode levar ~300 ms para ler um
    /// arquivo que ainda não está em cache) e o banco é gravado numa única transação.
    pub async fn activate_many(&self, db: &Database, faces: Vec<(i64, String)>) -> Result<()> {
        let _operation = self.operation.lock().await;
        anyhow::ensure!(!self.closed.load(Ordering::SeqCst), "Ativação encerrada");
        let mut errors = Vec::new();

        // 1. Resolver caminhos das faces ainda inativas (fora da thread async).
        let pending: Vec<(i64, String)> = faces.into_iter().filter(|(id, _)| !self.is_active(*id)).collect();
        let resolved = tokio::task::spawn_blocking(move || {
            use rayon::prelude::*;
            pending
                .into_par_iter()
                .map(|(id, path)| (id, std::fs::canonicalize(&path).map_err(|_| path)))
                .collect::<Vec<_>>()
        })
        .await?;

        // 2. Cada arquivo é registrado uma vez, mesmo com várias faces nele.
        let mut faces_ok: Vec<(i64, PathBuf)> = Vec::new();
        let mut to_register: Vec<PathBuf> = Vec::new();
        for (id, path) in resolved {
            match path {
                Ok(path) => {
                    if !self.file_loaded(&path, None) && !to_register.contains(&path) {
                        to_register.push(path.clone());
                    }
                    faces_ok.push((id, path));
                }
                Err(original) => errors.push(format!("Face {id}: Arquivo de fonte não encontrado: {original}")),
            }
        }
        let results = tokio::task::spawn_blocking(move || {
            use rayon::prelude::*;
            to_register
                .into_par_iter()
                .map(|path| { let ok = register_font(&path, true); (path, ok) })
                .collect::<Vec<_>>()
        })
        .await?;
        let mut registered: Vec<PathBuf> = Vec::new();
        let mut failed: HashSet<PathBuf> = HashSet::new();
        for (path, ok) in results {
            match ok {
                Ok(()) => registered.push(path),
                Err(e) => { errors.push(format!("{e:#}")); failed.insert(path); }
            }
        }
        faces_ok.retain(|(_, p)| !failed.contains(p));

        // 3. Uma transação para todas as faces; se falhar, desfaz o registro no Windows.
        let rows: Vec<(i64, bool)> = faces_ok.iter().map(|(id, _)| (*id, self.is_pinned(*id))).collect();
        if let Err(err) = db.set_activations(rows).await {
            for path in &registered { let _ = register_font(path, false); }
            return Err(err);
        }
        {
            let mut paths = self.paths.lock().unwrap();
            for (id, path) in faces_ok { paths.insert(id, path); }
        }
        if !registered.is_empty() {
            notify_font_change().await;
        }
        anyhow::ensure!(errors.is_empty(), "{}", errors.join("; "));
        Ok(())
    }

    /// Desativa várias faces com um único WM_FONTCHANGE no final.
    pub async fn deactivate_many(&self, db: &Database, face_ids: Vec<i64>) -> Result<()> {
        let _operation = self.operation.lock().await;
        let mut changed = false;
        let mut errors = Vec::new();
        for face_id in face_ids {
            match self.deactivate_locked(db, face_id).await {
                Ok(unregistered) => changed |= unregistered,
                Err(e) => errors.push(format!("Face {face_id}: {e:#}")),
            }
        }
        if changed {
            notify_font_change().await;
        }
        anyhow::ensure!(errors.is_empty(), "{}", errors.join("; "));
        Ok(())
    }

    /// Retorna `true` se o arquivo foi removido agora do Windows.
    async fn deactivate_locked(&self, db: &Database, face_id: i64) -> Result<bool> {
        let Some(path) = self.paths.lock().unwrap().get(&face_id).cloned() else {
            return Ok(false);
        };
        let shared = self.file_loaded(&path, Some(face_id));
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
        Ok(!shared)
    }

    pub async fn pin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        let _operation = self.operation.lock().await;
        db.set_activation(face_id, true).await?;
        self.pinned.lock().unwrap().insert(face_id);
        Ok(())
    }

    pub async fn unpin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        let _operation = self.operation.lock().await;
        if self.is_active(face_id) {
            db.set_activation(face_id, false).await?;
        } else {
            db.remove_activation(face_id).await?;
        }
        self.pinned.lock().unwrap().remove(&face_id);
        Ok(())
    }

    /// "Desativar tudo": tira do Windows tudo o que esta instância registrou.
    /// Fixações continuam salvas e voltam na próxima abertura.
    pub async fn deactivate_all(&self, db: &Database) -> Result<()> {
        let ids = self.paths.lock().unwrap().keys().copied().collect();
        self.deactivate_many(db, ids).await
    }

    /// Desativa e esquece as faces (ex.: pasta removida da biblioteca).
    pub async fn forget_faces(&self, db: &Database, face_ids: Vec<i64>) -> Result<()> {
        {
            let mut pinned = self.pinned.lock().unwrap();
            for id in &face_ids {
                pinned.remove(id);
            }
        }
        self.deactivate_many(db, face_ids).await
    }

    /// Reativa as fontes fixadas. Registros não fixados que sobraram de um
    /// encerramento forçado são descartados, pois não estão mais ativos.
    pub async fn restore_pinned(&self, db: &Database) -> Result<()> {
        db.with_connection(|conn| {
            conn.execute("DELETE FROM activations WHERE pinned = 0", [])?;
            Ok(())
        })
        .await?;
        let pinned = db.get_pinned_faces().await?;
        info!("Restaurando {} fontes fixadas", pinned.len());
        self.pinned.lock().unwrap().extend(pinned.iter().copied());
        let mut faces = Vec::new();
        for face_id in pinned {
            match self.get_face_path(db, face_id).await {
                Ok(Some(path)) => faces.push((face_id, path)),
                Ok(None) => {}
                Err(e) => error!("Erro ao localizar face fixada {}: {}", face_id, e),
            }
        }
        if let Err(e) = self.activate_many(db, faces).await {
            error!("Erro ao restaurar fontes fixadas: {}", e);
        }
        Ok(())
    }

    pub(crate) async fn get_face_path(&self, db: &Database, face_id: i64) -> Result<Option<String>> {
        db.face_path(face_id).await
    }

    pub async fn shutdown(&self) {
        let _operation = self.operation.lock().await;
        self.closed.store(true, Ordering::SeqCst);
        let files: HashSet<_> = self.paths.lock().unwrap().values().cloned().collect();
        if files.is_empty() {
            return;
        }
        for path in files {
            match register_font(&path, false) {
                Ok(()) => self.paths.lock().unwrap().retain(|_, p| *p != path),
                Err(err) => error!("Erro ao encerrar ativação: {}", err),
            }
        }
        notify_font_change_now();
    }

    /// Algum registro (exceto `except`) usa este arquivo?
    fn file_loaded(&self, path: &Path, except: Option<i64>) -> bool {
        self.paths
            .lock()
            .unwrap()
            .iter()
            .any(|(id, p)| Some(*id) != except && p == path)
    }

    pub fn is_active(&self, face_id: i64) -> bool {
        self.paths.lock().unwrap().contains_key(&face_id)
    }

    pub fn is_pinned(&self, face_id: i64) -> bool {
        self.pinned.lock().unwrap().contains(&face_id)
    }

    #[cfg(test)]
    pub fn get_active_count(&self) -> usize {
        self.paths.lock().unwrap().len()
    }

    pub fn get_active_face_ids(&self) -> Vec<i64> {
        self.paths.lock().unwrap().keys().copied().collect()
    }
}

impl Default for ActivationManager {
    fn default() -> Self {
        Self::new()
    }
}

/// Geração do último pedido de aviso; só o mais recente chega a avisar.
static NOTIFY_GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// Espera sem mudanças antes de avisar os outros programas.
const NOTIFY_DEBOUNCE: std::time::Duration = std::time::Duration::from_millis(300);

/// Avisa os outros programas sem esperar por eles, agrupando mudanças seguidas.
///
/// Cada WM_FONTCHANGE faz todos os programas abertos relerem a lista de fontes; enquanto
/// isso o registro de novas fontes fica lento (≈50 ms cada). Por isso: um único aviso
/// 300 ms depois da última mudança, e com SendNotifyMessageW, que entrega o aviso a
/// todas as janelas mas volta na hora (SendMessageTimeoutW esperava cada uma, ≈20 s
/// depois de ativar 200 fontes com vários apps abertos).
async fn notify_font_change() {
    let generation = NOTIFY_GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    tokio::spawn(async move {
        tokio::time::sleep(NOTIFY_DEBOUNCE).await;
        if NOTIFY_GENERATION.load(Ordering::SeqCst) != generation {
            return; // Chegou outra mudança; o aviso dela cobre esta.
        }
        let _ = tokio::task::spawn_blocking(|| unsafe {
            let _ = SendNotifyMessageW(HWND_BROADCAST, WM_FONTCHANGE, WPARAM(0), LPARAM(0));
        })
        .await;
    });
}

/// No encerramento não há depois: avisa já.
fn notify_font_change_now() {
    NOTIFY_GENERATION.fetch_add(1, Ordering::SeqCst);
    unsafe {
        let _ = SendNotifyMessageW(HWND_BROADCAST, WM_FONTCHANGE, WPARAM(0), LPARAM(0));
    }
}

// Flags zero: registro enumerável na sessão, visível a outros processos.
// A API não oferece GetLastError para estas operações.
fn register_font(path: &Path, add: bool) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let ok = unsafe {
        if add {
            AddFontResourceExW(PCWSTR(wide.as_ptr()), FONT_RESOURCE_CHARACTERISTICS(0), None) != 0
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
        let mut entries = db.with_connection(|conn| {
            let mut stmt = conn.prepare(
                "SELECT fa.id, f.path, fa.family, fa.subfamily, COALESCE(a.pinned, 0)
                 FROM faces fa JOIN files f ON f.id = fa.file_id
                 LEFT JOIN activations a ON a.face_id = fa.id
                 WHERE fa.status = 'ok'
                 ORDER BY fa.family, fa.subfamily",
            )?;
            let rows = stmt.query_map([], |row| {
                Ok(ActivationEntry {
                    face_id: row.get(0)?,
                    path: row.get(1)?,
                    family: row.get(2)?,
                    subfamily: row.get(3)?,
                    active: false,
                    pinned: row.get(4)?,
                })
            })?;
            Ok(rows.collect::<std::result::Result<Vec<_>, _>>()?)
        })
        .await?;
        for entry in &mut entries {
            entry.active = self.is_active(entry.face_id);
        }
        Ok(entries)
    }
}

/// Importa um único arquivo (fluxo da tela Ativação), usando o mesmo parser do indexador.
/// A pasta é registrada sem monitoramento; o arquivo original nunca é alterado.
pub async fn import_activation_font(db: &Database, path: String) -> Result<i64> {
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
    let parent = path
        .parent()
        .context("Pasta da fonte indisponível")?
        .to_string_lossy()
        .into_owned();
    let folder_id = db
        .with_connection(move |conn| {
            conn.execute(
                "INSERT INTO folders(path, watch) VALUES (?, 0) ON CONFLICT(path) DO NOTHING",
                [&parent],
            )?;
            Ok(conn.query_row("SELECT id FROM folders WHERE path = ?", [&parent], |r| r.get(0))?)
        })
        .await?;
    let parsed = tokio::task::spawn_blocking(move || crate::indexer::parse_file(folder_id, &path)).await?;
    if let Some(err) = &parsed.error {
        anyhow::bail!("Fonte inválida: {err}");
    }
    let file_path = parsed.path.clone();
    crate::indexer::persist_files(db, vec![parsed]).await?;
    db.with_connection(move |conn| {
        Ok(conn.query_row(
            "SELECT fa.id FROM faces fa JOIN files f ON f.id = fa.file_id
             WHERE f.path = ? AND fa.face_index = 0",
            params![file_path],
            |r| r.get(0),
        )?)
    })
    .await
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
        let mut query = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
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
        assert_eq!(
            visible,
            expected == "1",
            "LetraProbe9F32C1 visível={visible}, esperado={expected}"
        );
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
        // Se a fonte de teste já está visível, outro processo a ativou (normalmente o Letra
        // aberto com tests/fonts na biblioteca). Avisa em vez de falhar sem explicação.
        let before = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "activation::tests::probe_child", "--nocapture"])
            .env("LETRA_PROBE_EXPECTED", "0")
            .output()?;
        assert!(
            before.status.success(),
            "A fonte de teste LetraProbe9F32C1 já está ativa em outro processo. Feche o Letra (ou tire a pasta tests/fonts da biblioteca) e rode de novo."
        );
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


