//! Ativação de fontes via AddFontResourceExW + WM_FONTCHANGE

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use anyhow::{Context, Result};
use tracing::{info, warn, error};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM, BOOL};
use windows::Win32::Graphics::Gdi::{
    AddFontResourceExW, RemoveFontResourceExW, FR_PRIVATE, FR_NOT_ENUM,
};
use windows::Win32::UI::WindowsAndMessaging::{
    HWND_BROADCAST, WM_FONTCHANGE, SendMessageTimeoutW, SMTO_ABORTIFHUNG,
};
use windows::core::PCWSTR;

use crate::db::Database;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ActivatedFont {
    pub face_id: i64,
    pub path: String,
    pub pinned: bool,
}

pub struct ActivationManager {
    active_fonts: Arc<Mutex<HashSet<i64>>>,
    pinned_fonts: Arc<Mutex<HashSet<i64>>>,
}

impl ActivationManager {
    pub fn new() -> Self {
        Self {
            active_fonts: Arc::new(Mutex::new(HashSet::new())),
            pinned_fonts: Arc::new(Mutex::new(HashSet::new())),
        }
    }

    pub async fn activate_face(&self, db: &Database, face_id: i64, path: &str) -> Result<()> {
        info!("Ativando fonte face_id={} path={}", face_id, path);

        // Converter para wide string
        let wide_path: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();

        unsafe {
            let result = AddFontResourceExW(
                PCWSTR(wide_path.as_ptr()),
                FR_PRIVATE | FR_NOT_ENUM,
                None,
            );

            if result == 0 {
                let err = windows::core::Error::from_win32();
                anyhow::bail!("AddFontResourceExW falhou: {}", err);
            }
        }

        // Notificar mudança de fontes
        self.notify_font_change().await?;

        // Registrar no estado
        self.active_fonts.lock().unwrap().insert(face_id);

        // Persistir ativação (não fixada)
        db.set_activation(face_id, false).await?;

        info!("Fonte ativada com sucesso: face_id={}", face_id);
        Ok(())
    }

    pub async fn deactivate_face(&self, db: &Database, face_id: i64, path: &str) -> Result<()> {
        info!("Desativando fonte face_id={} path={}", face_id, path);

        let wide_path: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();

        unsafe {
            let result = RemoveFontResourceExW(
                PCWSTR(wide_path.as_ptr()),
                FR_PRIVATE | FR_NOT_ENUM,
                None,
            );

            if result == 0 {
                let err = windows::core::Error::from_win32();
                warn!("RemoveFontResourceExW falhou (pode já estar removida): {}", err);
            }
        }

        self.notify_font_change().await?;
        self.active_fonts.lock().unwrap().remove(&face_id);

        // Remover ativação temporária, manter pin se houver
        let is_pinned = self.pinned_fonts.lock().unwrap().contains(&face_id);
        if !is_pinned {
            db.remove_activation(face_id).await?;
        }

        info!("Fonte desativada: face_id={}", face_id);
        Ok(())
    }

    pub async fn activate_family(&self, db: &Database, faces: Vec<(i64, String)>) -> Result<()> {
        for (face_id, path) in faces {
            if let Err(e) = self.activate_face(db, face_id, &path).await {
                error!("Erro ao ativar face {}: {}", face_id, e);
            }
        }
        Ok(())
    }

    pub async fn deactivate_family(&self, db: &Database, faces: Vec<(i64, String)>) -> Result<()> {
        for (face_id, path) in faces {
            if let Err(e) = self.deactivate_face(db, face_id, &path).await {
                error!("Erro ao desativar face {}: {}", face_id, e);
            }
        }
        Ok(())
    }

    pub async fn pin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        self.pinned_fonts.lock().unwrap().insert(face_id);
        db.set_activation(face_id, true).await?;
        Ok(())
    }

    pub async fn unpin_face(&self, db: &Database, face_id: i64) -> Result<()> {
        self.pinned_fonts.lock().unwrap().remove(&face_id);
        // Se não está ativa, remover ativação
        if !self.active_fonts.lock().unwrap().contains(&face_id) {
            db.remove_activation(face_id).await?;
        } else {
            db.set_activation(face_id, false).await?;
        }
        Ok(())
    }

    pub async fn restore_pinned(&self, db: &Database) -> Result<()> {
        let pinned = db.get_pinned_faces().await?;
        info!("Restaurando {} fontes fixadas", pinned.len());

        for face_id in pinned {
            // Buscar caminho do arquivo
            if let Some(path) = self.get_face_path(db, face_id).await? {
                if let Err(e) = self.activate_face(db, face_id, &path).await {
                    error!("Erro ao restaurar face {}: {}", face_id, e);
                } else {
                    self.pinned_fonts.lock().unwrap().insert(face_id);
                }
            }
        }
        Ok(())
    }

    async fn get_face_path(&self, db: &Database, face_id: i64) -> Result<Option<String>> {
        db.with_connection(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT f.path FROM faces fa JOIN files f ON fa.file_id = f.id WHERE fa.id = ?"
            )?;
            let path: Option<String> = stmt.query_row(params![face_id], |row| row.get(0)).optional()?;
            Ok(path)
        }).await
    }

    async fn notify_font_change(&self) -> Result<()> {
        unsafe {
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
        }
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
}

impl Default for ActivationManager {
    fn default() -> Self {
        Self::new()
    }
}