//! Indexação de fontes em background

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use rayon::prelude::*;
use tracing::{debug, info, warn, error};
use walkdir::WalkDir;
use xxhash_rust::xxh3::xxh3_64;

use crate::db::Database;
use crate::activation::ActivationManager;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct IndexingStatus {
    pub running: bool,
    pub total_files: usize,
    pub processed_files: usize,
    pub current_file: Option<String>,
    pub errors: Vec<String>,
}

pub struct Indexer {
    db: Arc<Database>,
    activation: Arc<ActivationManager>,
    status: Arc<tokio::sync::RwLock<IndexingStatus>>,
    watchers: Arc<tokio::sync::Mutex<Vec<RecommendedWatcher>>>,
    cancel_flag: Arc<tokio::sync::Mutex<bool>>,
}

impl Indexer {
    pub fn new(db: Arc<Database>, activation: Arc<ActivationManager>) -> Self {
        Self {
            db,
            activation,
            status: Arc::new(tokio::sync::RwLock::new(IndexingStatus {
                running: false,
                total_files: 0,
                processed_files: 0,
                current_file: None,
                errors: Vec::new(),
            })),
            watchers: Arc::new(tokio::sync::Mutex::new(Vec::new())),
            cancel_flag: Arc::new(tokio::sync::Mutex::new(false)),
        }
    }

    pub async fn get_status(&self) -> IndexingStatus {
        self.status.read().await.clone()
    }

    pub async fn start_indexing(&self, folder_paths: Vec<String>) -> Result<()> {
        let mut status = self.status.write().await;
        if status.running {
            return Err(anyhow::anyhow!("Indexação já em andamento"));
        }
        status.running = true;
        status.total_files = 0;
        status.processed_files = 0;
        status.current_file = None;
        status.errors.clear();
        drop(status);

        *self.cancel_flag.lock().await = false;

        let db = Arc::clone(&self.db);
        let activation = Arc::clone(&self.activation);
        let status = Arc::clone(&self.status);
        let cancel_flag = Arc::clone(&self.cancel_flag);

        tokio::task::spawn_blocking(move || {
            let rt = tokio::runtime::Handle::current();
            rt.block_on(async {
                if let Err(e) = Self::run_indexing(db, activation, status, cancel_flag, folder_paths).await {
                    error!("Erro na indexação: {}", e);
                }
            });
        });

        Ok(())
    }

    pub async fn stop_indexing(&self) -> Result<()> {
        *self.cancel_flag.lock().await = true;
        Ok(())
    }

    async fn run_indexing(
        db: Arc<Database>,
        _activation: Arc<ActivationManager>,
        status: Arc<tokio::sync::RwLock<IndexingStatus>>,
        cancel_flag: Arc<tokio::sync::Mutex<bool>>,
        folder_paths: Vec<String>,
    ) -> Result<()> {
        // Coletar todos os arquivos
        let mut all_files = Vec::new();
        for path_str in &folder_paths {
            let path = Path::new(path_str);
            if path.is_dir() {
                for entry in WalkDir::new(path).into_iter().filter_map(|e| e.ok()) {
                    if entry.file_type().is_file() {
                        let ext = entry.path().extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
                        if matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "woff" | "woff2") {
                            all_files.push(entry.path().to_path_buf());
                        }
                    }
                }
            }
        }

        let total = all_files.len();
        status.write().await.total_files = total;
        info!("Iniciando indexação de {} arquivos", total);

        // Processar em paralelo
        let results: Vec<_> = all_files.par_iter()
            .map(|path| {
                // Verificar cancelamento
                if *cancel_flag.blocking_lock() {
                    return None;
                }

                let result = Self::process_font_file(&db, path).await;
                status.write().await.processed_files += 1;
                status.write().await.current_file = Some(path.display().to_string());

                if let Err(e) = &result {
                    status.write().await.errors.push(format!("{}: {}", path.display(), e));
                }
                result
            })
            .filter_map(|r| r)
            .collect();

        // Atualizar FTS
        Self::update_fts(&db).await?;

        status.write().await.running = false;
        status.write().await.current_file = None;
        info!("Indexação concluída: {} processados, {} erros", results.len(), status.read().await.errors.len());

        Ok(())
    }

    async fn process_font_file(db: &Database, path: &Path) -> Result<()> {
        let metadata = std::fs::metadata(path)?;
        let size = metadata.len() as i64;
        let mtime = metadata.modified()?.duration_since(SystemTime::UNIX_EPOCH)?.as_secs() as i64;

        // Hash do arquivo
        let bytes = std::fs::read(path)?;
        let hash = format!("{:016x}", xxh3_64(&bytes));

        // Verificar se já existe com mesmo hash
        if let Some(existing) = db.get_font_file_by_hash(&hash).await? {
            // Marcar como duplicata
            debug!("Duplicata encontrada: {} == {}", path.display(), existing.path);
            // TODO: atualizar status
        }

        // Ler fonte com skrifa
        let font_data = read_fonts::FontRef::new(&bytes)
            .context("Falha ao ler fonte")?;

        // Determinar formato
        let format = match path.extension().and_then(|e| e.to_str()) {
            Some("ttf") | Some("otf") | Some("ttc") => "TTF/OTF",
            Some("woff") => "WOFF",
            Some("woff2") => "WOFF2",
            _ => "UNKNOWN",
        }.to_string();

        // Processar cada face
        let face_count = font_data.font_count();
        for face_index in 0..face_count {
            let face = font_data.get(face_index as usize)
                .context("Falha ao obter face")?;

            // Extrair metadados
            let family = face.family_name().unwrap_or("Unknown").to_string();
            let subfamily = face.subfamily_name().unwrap_or("Regular").to_string();
            let full_name = face.full_name().unwrap_or(&format!("{} {}", family, subfamily)).to_string();
            let postscript_name = face.postscript_name().unwrap_or(&full_name).to_string();

            let weight = face.weight().map(|w| w.to_u16().unwrap_or(400) as i32).unwrap_or(400);
            let width = face.width().map(|w| w.to_u16().unwrap_or(100) as i32).unwrap_or(100);
            let italic = face.is_italic().unwrap_or(false);
            let is_variable = face.is_variable().unwrap_or(false);

            // TODO: extrair axes, features, scripts, designer, foundry, version, license, embedding_flags

            // Inserir no banco
            // db.insert_font_file(...).await?;
            // db.insert_face(...).await?;
        }

        Ok(())
    }

    async fn update_fts(db: &Database) -> Result<()> {
        db.with_connection(|conn| {
            conn.execute_batch(
                "INSERT INTO faces_fts (rowid, family, full_name, designer, foundry, tags)
                 SELECT id, family, full_name, COALESCE(designer, ''), COALESCE(foundry, ''), ''
                 FROM faces WHERE status = 'ok'
                 ON CONFLICT(rowid) DO UPDATE SET
                    family = excluded.family,
                    full_name = excluded.full_name,
                    designer = excluded.designer,
                    foundry = excluded.foundry"
            )?;
            Ok(())
        }).await
    }

    // Watcher de pastas
    pub async fn watch_folders(&self, folders: Vec<String>) -> Result<()> {
        let mut watchers = self.watchers.lock().await;
        for watcher in watchers.drain(..) {
            drop(watcher);
        }

        let db = Arc::clone(&self.db);
        let status = Arc::clone(&self.status);

        for folder in folders {
            let path = PathBuf::from(folder);
            if !path.is_dir() { continue; }

            let (tx, mut rx) = tokio::sync::mpsc::channel(100);
            let db_clone = Arc::clone(&db);
            let status_clone = Arc::clone(&status);

            let mut watcher = RecommendedWatcher::new(
                move |res: Result<Event, notify::Error>| {
                    if let Ok(event) = res {
                        let _ = tx.blocking_send(event);
                    }
                },
                Config::default(),
            )?;

            watcher.watch(&path, RecursiveMode::Recursive)?;

            tokio::spawn(async move {
                while let Some(event) = rx.recv().await {
                    Self::handle_fs_event(&db_clone, &status_clone, event).await;
                }
            });

            watchers.push(watcher);
        }

        Ok(())
    }

    async fn handle_fs_event(db: &Database, _status: &Arc<tokio::sync::RwLock<IndexingStatus>>, event: Event) {
        match event.kind {
            EventKind::Create(_) | EventKind::Modify(_) => {
                for path in event.paths {
                    if path.is_file() {
                        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
                        if matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "woff" | "woff2") {
                            debug!("Arquivo novo/modificado: {}", path.display());
                            // Reindexar este arquivo
                            if let Err(e) = Self::process_font_file(db, &path).await {
                                error!("Erro ao reindexar {}: {}", path.display(), e);
                            }
                        }
                    }
                }
            }
            EventKind::Remove(_) => {
                for path in event.paths {
                    debug!("Arquivo removido: {}", path.display());
                    // Marcar como missing
                    // db.mark_file_missing(&path).await?;
                }
            }
            _ => {}
        }
    }
}