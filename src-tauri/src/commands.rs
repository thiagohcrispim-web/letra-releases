//! Comandos Tauri expostos para o frontend

use std::path::PathBuf;
use tauri::{command, AppHandle, State, Emitter};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::AppState;

fn google_fonts_key() -> Result<String, String> {
    if let Ok(key) = std::env::var("GOOGLE_FONTS_API_KEY") { return Ok(key); }
    #[cfg(debug_assertions)]
    {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../Chaves/GOOGLE DEV API KEY.txt");
        if let Ok(key) = std::fs::read_to_string(path) {
            let key = key.trim().to_string();
            if !key.is_empty() { return Ok(key); }
        }
    }
    Err("Defina GOOGLE_FONTS_API_KEY para usar o catálogo Google Fonts".into())
}

async fn download_with_progress(app: &AppHandle, source: &str, key: &str, url: &str) -> Result<Vec<u8>, String> {
    let response = reqwest::get(url).await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?;
    let total = response.content_length();
    let _ = app.emit("download-progress", serde_json::json!({"source":source,"key":key,"stage":"downloading","received":0,"total":total}));
    let mut response = response;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > 128 * 1024 * 1024 { return Err("Fonte excede 128 MB".into()); }
        let _ = app.emit("download-progress", serde_json::json!({"source":source,"key":key,"stage":"downloading","received":bytes.len(),"total":total}));
    }
    let _ = app.emit("download-progress", serde_json::json!({"source":source,"key":key,"stage":"indexing","received":bytes.len(),"total":total}));
    Ok(bytes)
}

#[command]
pub async fn get_version() -> Result<String, String> {
    Ok(env!("CARGO_PKG_VERSION").to_string())
}

#[command]
pub async fn open_external(url: String, _app: AppHandle) -> Result<(), String> {
    opener::open(url).map_err(|e| e.to_string())
}

// Library / Indexing
#[command]
pub async fn add_folder(state: State<'_, AppState>, path: String, watch: bool) -> Result<i64, String> {
    let canonical = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !canonical.is_dir() { return Err("Selecione uma pasta".into()); }
    let path = canonical.to_string_lossy().into_owned();
    let existing = state.db.list_folders().await.map_err(|e|e.to_string())?;
    let id = if let Some(folder) = existing.iter().find(|f|f.path == path) { folder.id }
        else { state.db.add_folder(&path, watch).await.map_err(|e|e.to_string())? };
    refresh_watchers(&state).await?;
    state.indexer.start_indexing().await.map_err(|e|e.to_string())?;
    Ok(id)
}

#[command]
pub async fn remove_folder(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    // Desativar antes: a exclusão em cascata apagaria os registros, mas as fontes
    // continuariam carregadas no Windows.
    let face_ids = state.db.face_ids_in_folder(id).await.map_err(|e| e.to_string())?;
    state.activation.forget_faces(&state.db, face_ids).await.map_err(|e| e.to_string())?;
    state.db.remove_folder(id).await.map_err(|e| e.to_string())?;
    refresh_watchers(&state).await
}

#[command]
pub async fn list_folders(state: State<'_, AppState>) -> Result<Vec<crate::db::Folder>, String> {
    state.db.list_folders().await.map_err(|e| e.to_string())
}

#[command]
pub async fn start_indexing(state: State<'_, AppState>) -> Result<(), String> {
    state.indexer.start_indexing().await.map_err(|e| e.to_string())
}

#[command]
pub async fn stop_indexing(state: State<'_, AppState>) -> Result<(), String> {
    state.indexer.cancel_indexing().await;
    Ok(())
}

#[command]
pub async fn get_indexing_status(state: State<'_, AppState>) -> Result<crate::indexer::IndexingStatus, String> {
    Ok(state.indexer.get_status().await)
}

// Fonts / Faces
#[command]
pub async fn list_families(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.list_families().await.map_err(|e| e.to_string())
}

#[command]
pub async fn list_faces(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.list_faces().await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_face(state: State<'_, AppState>, id: i64) -> Result<Option<crate::db::FontFace>, String> {
    state.db.get_face(id).await.map_err(|e| e.to_string())
}

/// Bytes da fonte para a prévia, em binário puro (sem JSON). Só arquivos já indexados.
#[command]
pub async fn read_face_bytes(state: State<'_, AppState>, face_id: i64) -> Result<tauri::ipc::Response, String> {
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada no banco")?;
    let bytes = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let size = std::fs::metadata(&path).map_err(|e| e.to_string())?.len();
        if size > 64 * 1024 * 1024 { return Err("Arquivo grande demais para prévia".into()); }
        std::fs::read(&path).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[command]
pub async fn search_face_ids(state: State<'_, AppState>, query: String) -> Result<Vec<i64>, String> {
    state.db.search_face_ids(query).await.map_err(|e| e.to_string())
}

#[command]
pub async fn search_faces(state: State<'_, AppState>, query: String) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.search_faces_fts(query).await.map_err(|e| e.to_string())
}

// Activation — o caminho do arquivo sempre vem do banco, nunca da interface.
async fn face_paths(state: &AppState, face_ids: Vec<i64>) -> Result<Vec<(i64, String)>, String> {
    let mut faces = Vec::with_capacity(face_ids.len());
    for id in face_ids {
        let path = state.db.face_path(id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada no banco")?;
        faces.push((id, path));
    }
    Ok(faces)
}

#[command]
pub async fn activate_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    activate_faces(&state, vec![face_id]).await
}

#[command]
pub async fn deactivate_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.activation.deactivate_many(&state.db, vec![face_id]).await.map_err(|e| e.to_string())
}

#[command]
pub async fn activate_family(state: State<'_, AppState>, face_ids: Vec<i64>) -> Result<(), String> {
    activate_faces(&state, face_ids).await
}

#[command]
pub async fn deactivate_family(state: State<'_, AppState>, face_ids: Vec<i64>) -> Result<(), String> {
    state.activation.deactivate_many(&state.db, face_ids).await.map_err(|e| e.to_string())
}

#[command]
pub async fn activate_collection(state: State<'_, AppState>, collection_id: i64) -> Result<(), String> {
    let ids = state.db.collection_face_ids(collection_id).await.map_err(|e| e.to_string())?;
    activate_faces(&state, ids).await
}

#[command]
pub async fn deactivate_collection(state: State<'_, AppState>, collection_id: i64) -> Result<(), String> {
    let ids = state.db.collection_face_ids(collection_id).await.map_err(|e| e.to_string())?;
    state.activation.deactivate_many(&state.db, ids).await.map_err(|e| e.to_string())
}

async fn activate_faces(state: &AppState, face_ids: Vec<i64>) -> Result<(), String> {
    let faces = face_paths(state, face_ids).await?;
    state.activation.activate_many(&state.db, faces).await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_active_faces(state: State<'_, AppState>) -> Result<Vec<i64>, String> {
    Ok(state.activation.get_active_face_ids())
}

#[command]
pub async fn pin_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.activation.pin_face(&state.db, face_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn unpin_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.activation.unpin_face(&state.db, face_id).await.map_err(|e| e.to_string())
}

// Collections
#[command]
pub async fn create_collection(state: State<'_, AppState>, name: String, color: String, icon: Option<String>) -> Result<i64, String> {
    state.db.create_collection(&name, &color, icon.as_deref()).await.map_err(|e| e.to_string())
}

#[command]
pub async fn update_collection(state: State<'_, AppState>, id: i64, name: Option<String>, color: Option<String>, icon: Option<String>) -> Result<(), String> {
    state.db.update_collection(id, name, color, icon).await.map_err(|e| e.to_string())
}

#[command]
pub async fn delete_collection(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.delete_collection(id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn list_collections(state: State<'_, AppState>) -> Result<Vec<crate::db::CollectionWithFaces>, String> {
    state.db.list_collections_with_faces().await.map_err(|e| e.to_string())
}

#[command]
pub async fn add_face_to_collection(state: State<'_, AppState>, collection_id: i64, face_id: i64) -> Result<(), String> {
    state.db.add_face_to_collection(collection_id, face_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn remove_face_from_collection(state: State<'_, AppState>, collection_id: i64, face_id: i64) -> Result<(), String> {
    state.db.remove_face_from_collection(collection_id, face_id).await.map_err(|e| e.to_string())
}

// Tags / Favorites
#[command]
pub async fn add_tag(state: State<'_, AppState>, name: String) -> Result<i64, String> {
    let name = name.trim();
    if name.is_empty() { return Err("Tag vazia".into()); }
    state.db.add_tag(name).await.map_err(|e| e.to_string())
}

#[command]
pub async fn remove_tag(state: State<'_, AppState>, tag_id: i64) -> Result<(), String> {
    state.db.remove_tag(tag_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn set_face_tag(state: State<'_, AppState>, face_ids: Vec<i64>, tag_id: i64, tagged: bool) -> Result<(), String> {
    state.db.set_face_tag(face_ids, tag_id, tagged).await.map_err(|e| e.to_string())
}

#[command]
pub async fn list_face_tags(state: State<'_, AppState>) -> Result<Vec<(i64, i64)>, String> {
    state.db.list_face_tags().await.map_err(|e| e.to_string())
}

// Coleções inteligentes
#[command]
pub async fn list_smart_collections(state: State<'_, AppState>) -> Result<Vec<crate::db::SmartCollection>, String> {
    state.db.list_smart_collections().await.map_err(|e| e.to_string())
}

#[command]
pub async fn save_smart_collection(state: State<'_, AppState>, id: Option<i64>, name: String, color: String, rules: serde_json::Value) -> Result<i64, String> {
    let name = name.trim().to_string();
    if name.is_empty() { return Err("Dê um nome à coleção".into()); }
    state.db.save_smart_collection(id, name, color, rules).await.map_err(|e| e.to_string())
}

#[command]
pub async fn delete_smart_collection(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.delete_smart_collection(id).await.map_err(|e| e.to_string())
}

// Ativação: extras da Fase 4
#[command]
pub async fn deactivate_all(state: State<'_, AppState>) -> Result<(), String> {
    state.activation.deactivate_all(&state.db).await.map_err(|e| e.to_string())
}

/// Apps Adobe abertos, para a dica "reabra para ver a fonte". Vazio se o aviso estiver desligado.
#[command]
pub async fn adobe_apps_running(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    if state.db.get_setting("show_adobe_warning").await.map_err(|e| e.to_string())?.as_deref() == Some("false") {
        return Ok(Vec::new());
    }
    let apps = tokio::task::spawn_blocking(crate::system::adobe_apps_running).await.map_err(|e| e.to_string())?;
    Ok(apps.into_iter().map(String::from).collect())
}

// Configurações
#[command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<std::collections::HashMap<String, String>, String> {
    state.db.get_settings().await.map_err(|e| e.to_string())
}

#[command]
pub async fn set_setting(state: State<'_, AppState>, key: String, value: String) -> Result<(), String> {
    if key == "close_to_tray" {
        state.close_to_tray.store(value != "false", std::sync::atomic::Ordering::Relaxed);
    }
    state.db.set_setting(key, value).await.map_err(|e| e.to_string())
}

/// Iniciar com o Windows (minimizado na bandeja), pelo registro do usuário atual.
#[command]
pub async fn get_autostart(app: AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[command]
pub async fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    if enabled { launcher.enable() } else { launcher.disable() }.map_err(|e| e.to_string())
}

#[command]
pub async fn list_tags(state: State<'_, AppState>) -> Result<Vec<crate::db::Tag>, String> {
    state.db.list_tags().await.map_err(|e| e.to_string())
}

#[command]
pub async fn set_favorites(state: State<'_, AppState>, face_ids: Vec<i64>, favorite: bool) -> Result<(), String> {
    state.db.set_favorites(face_ids, favorite).await.map_err(|e| e.to_string())
}

#[command]
pub async fn toggle_favorite(state: State<'_, AppState>, face_id: i64) -> Result<bool, String> {
    state.db.toggle_favorite(face_id).await.map_err(|e| e.to_string())
}

// Health
#[command]
pub async fn find_duplicates(state: State<'_, AppState>) -> Result<Vec<Vec<crate::db::FontFile>>, String> {
    state.db.find_duplicates().await.map_err(|e| e.to_string())
}

#[command]
pub async fn find_conflicts(state: State<'_, AppState>) -> Result<Vec<Vec<crate::db::FontFace>>, String> {
    state.db.find_conflicts().await.map_err(|e| e.to_string())
}

#[command]
pub async fn list_corrupt(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.faces_with_file_status("corrupt".into()).await.map_err(|e| e.to_string())
}

#[command]
pub async fn list_missing(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.faces_with_file_status("missing".into()).await.map_err(|e| e.to_string())
}

#[command]
pub async fn remove_missing_face_references(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.db.remove_missing_face_references(face_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_health_report(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    state.db.health_report().await.map_err(|e| e.to_string())
}

#[command]
pub async fn ignore_duplicate_file(state: State<'_, AppState>, file_id: i64) -> Result<(), String> {
    state.db.ignore_duplicate_file(file_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn reindex_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.db.request_reindex_face(face_id).await.map_err(|e| e.to_string())?;
    state.indexer.start_indexing().await.map_err(|e| e.to_string())
}

#[command]
pub async fn show_face_in_folder(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Caminho indisponível")?;
    show_in_folder(path).await
}

#[command]
pub async fn restore_ignored_file(state: State<'_, AppState>, file_id: i64) -> Result<(), String> {
    state.db.restore_ignored_file(file_id).await.map_err(|e| e.to_string())?;
    state.indexer.start_indexing().await.map_err(|e| e.to_string())
}
#[command]
pub async fn list_ignored_files(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFile>, String> { state.db.list_ignored_files().await.map_err(|e| e.to_string()) }

#[command]
pub async fn export_health_report(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let report = state.db.health_report().await.map_err(|e| e.to_string())?;
    let target = std::path::PathBuf::from(path); let temp = target.with_extension("tmp");
    std::fs::write(&temp, serde_json::to_vec_pretty(&report).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(temp, target).map_err(|e| e.to_string())
}
#[command]
pub async fn list_import_history(state: State<'_, AppState>, source: String) -> Result<Vec<serde_json::Value>, String> { state.db.import_history(source).await.map_err(|e| e.to_string()) }
#[command]
pub async fn get_imported_font_license(state: State<'_, AppState>, path: String) -> Result<Option<String>, String> { state.db.imported_font_license(path).await.map_err(|e| e.to_string()) }

// Preview / Glyphs
/// Caracteres, eixos, instâncias e recursos OpenType de uma face (Fase 5).
#[command]
pub async fn get_font_details(state: State<'_, AppState>, face_id: i64) -> Result<crate::glyphs::FontDetails, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada no banco")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    tokio::task::spawn_blocking(move || {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        crate::glyphs::font_details(&bytes, face.face_index.max(0) as u32)
    }).await.map_err(|e| e.to_string())?
}

/// Filtro "suporta meu texto": faces que têm todos os caracteres. Lê os cmaps em paralelo.
#[command]
pub async fn faces_supporting_text(state: State<'_, AppState>, text: String) -> Result<Vec<i64>, String> {
    use rayon::prelude::*;
    let locations = state.db.face_locations().await.map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || {
        // Agrupa por arquivo para ler cada arquivo uma vez só (coleções .ttc têm várias faces).
        let mut by_file: std::collections::BTreeMap<String, Vec<(i64, i64)>> = Default::default();
        for (id, path, index) in locations { by_file.entry(path).or_default().push((id, index)); }
        by_file.into_par_iter().flat_map_iter(|(path, faces)| {
            let bytes = std::fs::read(&path).unwrap_or_default();
            faces.into_iter().filter(|(_, idx)| crate::glyphs::supports_text(&bytes, (*idx).max(0) as u32, &text)).map(|(id, _)| id).collect::<Vec<_>>()
        }).collect::<Vec<i64>>()
    }).await.map_err(|e| e.to_string())
}

// Studio / Glyph Editing
#[command]
pub async fn create_glyph_project(state: State<'_, AppState>, source_face_id: i64, new_family_name: String) -> Result<i64, String> {
    state.db.create_glyph_project(source_face_id, new_family_name).await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_glyph_project(state: State<'_, AppState>, id: i64) -> Result<Option<crate::db::GlyphProject>, String> {
    state.db.get_glyph_project(id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn update_glyph_edit(state: State<'_, AppState>, project_id: i64, glyph_id: String, unicode: i32, path_data: String, advance_width: i32, lsb: i32) -> Result<(), String> {
    state.db.upsert_glyph_edit(crate::db::GlyphEdit { project_id, glyph_id, unicode, path_data, advance_width, lsb, edited_at: chrono::Utc::now() }).await.map_err(|e| e.to_string())
}

#[command]
pub async fn generate_edited_font(state: State<'_, AppState>, project_id: i64) -> Result<String, String> {
    let project = state.db.get_glyph_project(project_id).await.map_err(|e| e.to_string())?.ok_or("Projeto não encontrado")?;
    let source = state.activation.get_face_path(&state.db, project.source_face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte base não encontrada")?;
    let safe = project.new_family_name.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect::<String>();
    let output = directories::ProjectDirs::from("com", "crispypixel", "letra").ok_or("Pasta de dados indisponível")?.data_dir().join("studio").join(format!("{}.otf", safe));
    let stored_edits = state.db.glyph_edits(project_id).await.map_err(|e| e.to_string())?;
    let edits = stored_edits.into_iter().map(|e| crate::sidecar::GlyphEdit { glyph_id:e.glyph_id, unicode:e.unicode as u32, path_data:e.path_data, advance_width:e.advance_width, lsb:e.lsb }).collect();
    let path = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.build_edited_font(crate::sidecar::GlyphProjectBuild { project_id, source_font_path: std::path::PathBuf::from(source), glyph_edits: edits, new_family_name: project.new_family_name, output_path: output }).await.map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[command]
pub async fn export_glyphs_svg(state: State<'_, AppState>, project_id: i64, output_dir: String) -> Result<(), String> {
    let project = state.db.get_glyph_project(project_id).await.map_err(|e| e.to_string())?.ok_or("Projeto não encontrado")?;
    let source = state.activation.get_face_path(&state.db, project.source_face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte base não encontrada")?;
    let edits = state.db.glyph_edits(project_id).await.map_err(|e| e.to_string())?.into_iter().map(|e| crate::sidecar::GlyphEdit { glyph_id:e.glyph_id, unicode:e.unicode as u32, path_data:e.path_data, advance_width:e.advance_width, lsb:e.lsb }).collect();
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.export_svg_font(project_id, std::path::PathBuf::from(source), edits, std::path::PathBuf::from(output_dir)).await.map_err(|e| e.to_string())
}

#[command]
pub async fn import_glyphs_svg(state: State<'_, AppState>, project_id: i64, input_dir: String) -> Result<(), String> {
    let project = state.db.get_glyph_project(project_id).await.map_err(|e| e.to_string())?.ok_or("Projeto não encontrado")?;
    let source = state.activation.get_face_path(&state.db, project.source_face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte base não encontrada")?;
    let edits = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.import_svg_font(project_id, std::path::PathBuf::from(input_dir), std::path::PathBuf::from(source)).await.map_err(|e| e.to_string())?;
    for edit in edits { state.db.upsert_glyph_edit(crate::db::GlyphEdit { project_id, glyph_id:edit.glyph_id, unicode:edit.unicode as i32, path_data:edit.path_data, advance_width:edit.advance_width, lsb:edit.lsb, edited_at:chrono::Utc::now() }).await.map_err(|e| e.to_string())?; }
    Ok(())
}

// Converter / Sidecar
#[command]
pub async fn convert_fonts(state: State<'_, AppState>, face_ids: Vec<i64>, formats: Vec<String>, subset: Option<String>, custom_chars: Option<String>, output_dir: Option<String>) -> Result<crate::sidecar::ConversionResult, String> {
    if face_ids.is_empty() || formats.is_empty() { return Err("Selecione fontes e formatos".into()); }
    let mut files = Vec::new();
    for id in face_ids { files.push(std::path::PathBuf::from(state.activation.get_face_path(&state.db, id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?)); }
    let output_dir = output_dir.filter(|p| !p.is_empty()).map(std::path::PathBuf::from).unwrap_or(files[0].parent().ok_or("Pasta de saída inválida")?.join("Letra Exports"));
    std::fs::create_dir_all(&output_dir).map_err(|e| e.to_string())?;
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.convert_fonts(crate::sidecar::ConversionJob { id: uuid::Uuid::new_v4().to_string(), input_files: files, output_dir, formats, subset, custom_chars, web_kit: false }).await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_conversion_status(state: State<'_, AppState>, job_id: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({}))
}

#[command]
pub async fn generate_web_kit(state: State<'_, AppState>, face_ids: Vec<i64>, output_dir: String) -> Result<(), String> {
    if face_ids.is_empty() { return Err("Selecione ao menos uma fonte".into()); }
    let mut fonts = Vec::new(); for id in face_ids { fonts.push(std::path::PathBuf::from(state.activation.get_face_path(&state.db, id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?)); }
    let output = if output_dir.is_empty() { fonts[0].parent().ok_or("Pasta inválida")?.join("Letra Web Kit") } else { std::path::PathBuf::from(output_dir) };
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.generate_web_kit(fonts, output, None).await.map_err(|e| e.to_string())
}

// Online (Google Fonts, Fontsource)
#[command]
pub async fn search_google_fonts(state: State<'_, AppState>, query: String) -> Result<Vec<serde_json::Value>, String> {
    let key = google_fonts_key()?;
    let response: serde_json::Value = reqwest::Client::new().get("https://www.googleapis.com/webfonts/v1/webfonts")
        .query(&[("key", key), ("sort", "popularity".to_string())]).send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let needle = query.to_lowercase();
    Ok(response["items"].as_array().into_iter().flatten().filter(|item| item["family"].as_str().unwrap_or_default().to_lowercase().contains(&needle)).take(50).cloned().collect())
}

#[command]
pub async fn search_fontsource(state: State<'_, AppState>, query: String) -> Result<Vec<serde_json::Value>, String> {
    let response: Vec<serde_json::Value> = reqwest::Client::new().get("https://api.fontsource.org/v1/fonts")
        .query(&[("family", query)]).send().await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    Ok(response.into_iter().take(50).collect())
}

#[command]
pub async fn download_and_activate_google_font(app: AppHandle, state: State<'_, AppState>, family: String, variant: String) -> Result<(), String> {
    let key = google_fonts_key()?;
    let response: serde_json::Value = reqwest::Client::new().get("https://www.googleapis.com/webfonts/v1/webfonts")
        .query(&[("key", key), ("family", family.clone())]).send().await.map_err(|e| e.to_string())?
        .error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let item = response["items"].as_array().and_then(|items| items.iter().find(|item| item["family"].as_str() == Some(&family))).ok_or("Família Google Fonts não encontrada")?;
    let files = item["files"].as_object().ok_or("Arquivos da família indisponíveis")?;
    let selected = if files.contains_key(&variant) { variant } else { "regular".into() };
    let url = files.get(&selected).and_then(|value| value.as_str()).ok_or("Variante indisponível")?;
    let data = directories::ProjectDirs::from("com", "crispypixel", "letra").ok_or("Pasta de dados indisponível")?.data_dir().join("imports").join("google");
    std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let safe = family.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect::<String>();
    let path = data.join(format!("{}-{}.ttf", safe, selected));
    let path_text = path.to_string_lossy().into_owned();
    let official_url = format!("https://fonts.google.com/specimen/{}", family.replace(' ', "+"));
    let license = item["license"].as_str().unwrap_or("SIL Open Font License 1.1 / Apache License 2.0 — consulte o texto oficial").to_string();
    if path.exists() { state.db.audit_online_import("Google Fonts".into(), selected.clone(), path_text, "already_imported".into(), license, official_url).await.map_err(|e| e.to_string())?; let _ = app.emit("download-progress", serde_json::json!({"source":"Google Fonts","key":format!("{}:{}", family, selected),"stage":"complete","received":0,"total":0})); return Ok(()); }
    let bytes = download_with_progress(&app, "Google Fonts", &format!("{}:{}", family, selected), url).await?;
    let temp = path.with_extension("tmp"); std::fs::write(&temp, &bytes).map_err(|e| e.to_string())?; std::fs::rename(&temp, &path).map_err(|e| e.to_string())?;
    state.db.set_font_origin(path_text.clone(), "Google Fonts".into(), license.clone()).await.map_err(|e| e.to_string())?;
    state.db.audit_online_import("Google Fonts".into(), selected, path_text, "imported".into(), license, official_url).await.map_err(|e| e.to_string())?;
    let folder = data.to_string_lossy().into_owned();
    if !state.db.list_folders().await.map_err(|e| e.to_string())?.iter().any(|f| f.path == folder) { state.db.add_folder(&folder, true).await.map_err(|e| e.to_string())?; }
    state.indexer.start_indexing().await.map_err(|e| e.to_string())
}

#[command]
pub async fn download_and_activate_fontsource(app: AppHandle, state: State<'_, AppState>, package: String, variant: Option<String>) -> Result<(), String> {
    let item: serde_json::Value = reqwest::get(format!("https://api.fontsource.org/v1/fonts/{package}")).await.map_err(|e| e.to_string())?.error_for_status().map_err(|e| e.to_string())?.json().await.map_err(|e| e.to_string())?;
    let variants = item["variants"].as_object().ok_or("Variantes Fontsource indisponíveis")?;
    let mut url = None;
    let preferred = variant.as_deref();
    'weights: for (weight_name, weight) in variants { if preferred.is_some() && preferred != Some(weight_name.as_str()) { continue; } if let Some(styles) = weight.as_object() { for style in styles.values() { if let Some(subsets) = style.as_object() { for subset in subsets.values() { if let Some(value) = subset["url"]["ttf"].as_str() { url = Some(value.to_string()); break 'weights; } } } } } }
    let data = directories::ProjectDirs::from("com", "crispypixel", "letra").ok_or("Pasta de dados indisponível")?.data_dir().join("imports").join("fontsource"); std::fs::create_dir_all(&data).map_err(|e| e.to_string())?;
    let selected = variant.unwrap_or_else(|| "regular".into());
    let path = data.join(format!("{}-{}.ttf", package, selected)); let path_text = path.to_string_lossy().into_owned();
    let official_url = format!("https://fontsource.org/fonts/{package}");
    let license = item["license"].as_str().unwrap_or("Consulte a licença oficial do pacote Fontsource").to_string();
    if path.exists() { state.db.audit_online_import("Fontsource".into(), selected.clone(), path_text, "already_imported".into(), license, official_url).await.map_err(|e| e.to_string())?; let _ = app.emit("download-progress", serde_json::json!({"source":"Fontsource","key":format!("{}:{}", package, selected),"stage":"complete","received":0,"total":0})); return Ok(()); }
    let url = url.ok_or("TTF não disponível no Fontsource")?;
    let bytes = download_with_progress(&app, "Fontsource", &format!("{}:{}", package, selected), &url).await?;
    let temp = path.with_extension("tmp"); std::fs::write(&temp, &bytes).map_err(|e| e.to_string())?; std::fs::rename(&temp, &path).map_err(|e| e.to_string())?;
    state.db.set_font_origin(path_text.clone(), "Fontsource".into(), license.clone()).await.map_err(|e| e.to_string())?;
    state.db.audit_online_import("Fontsource".into(), selected, path_text, "imported".into(), license, official_url).await.map_err(|e| e.to_string())?;
    let folder = data.to_string_lossy().into_owned(); if !state.db.list_folders().await.map_err(|e| e.to_string())?.iter().any(|f| f.path == folder) { state.db.add_folder(&folder, true).await.map_err(|e| e.to_string())?; }
    state.indexer.start_indexing().await.map_err(|e| e.to_string())
}

// DaFont
#[command]
pub async fn intercept_dafont_download(state: State<'_, AppState>, zip_path: String) -> Result<crate::sidecar::DaFontImportResult, String> {
    let output = directories::ProjectDirs::from("com", "crispypixel", "letra").ok_or("Pasta de dados indisponível")?.data_dir().join("imports").join("dafont");
    let imported = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.import_dafont_zip(std::path::PathBuf::from(zip_path.clone()), output.clone()).await.map_err(|e| e.to_string())?;
    let license = imported.license.as_deref().unwrap_or("Verificar licença").to_string();
    for path in &imported.imported { state.db.set_font_origin(path.clone(), "DaFont".into(), license.clone()).await.map_err(|e| e.to_string())?; }
    state.db.audit_import("DaFont".into(), Some(zip_path), imported.imported.len() as i64, imported.ignored.len() as i64).await.map_err(|e| e.to_string())?;
    let folder = output.to_string_lossy().into_owned(); if !state.db.list_folders().await.map_err(|e| e.to_string())?.iter().any(|f| f.path == folder) { state.db.add_folder(&folder, true).await.map_err(|e| e.to_string())?; }
    state.indexer.start_indexing().await.map_err(|e| e.to_string())?;
    Ok(imported)
}

// System
#[command]
pub async fn open_folder_dialog(app: AppHandle) -> Result<Option<String>, String> {
    let path = app.dialog().file().blocking_pick_folder();
    Ok(path.map(|p| p.to_string()))
}

#[command]
pub async fn open_file_dialog(app: AppHandle, filters: Vec<(String, Vec<String>)>) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file();
    for (name, exts) in filters {
        dialog = dialog.add_filter(name, &exts.iter().map(|s| s.as_str()).collect::<Vec<&str>>());
    }
    let path = dialog.blocking_pick_file();
    Ok(path.map(|p| p.to_string()))
}

#[command]
pub async fn save_file_dialog(app: AppHandle, default_name: String, filters: Vec<(String, Vec<String>)>) -> Result<Option<String>, String> {
    let mut dialog = app.dialog().file().set_file_name(default_name);
    for (name, exts) in filters {
        dialog = dialog.add_filter(name, &exts.iter().map(|s| s.as_str()).collect::<Vec<&str>>());
    }
    let path = dialog.blocking_save_file();
    Ok(path.map(|p| p.to_string()))
}

#[command]
pub async fn show_in_folder(path: String) -> Result<(), String> {
    let parent = std::path::Path::new(&path).parent().unwrap_or(std::path::Path::new("."));
    opener::open(parent).map_err(|e| e.to_string())
}

#[command]
pub async fn copy_to_clipboard(text: String, app: AppHandle) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}


#[command]
pub async fn list_activation_entries(state: State<'_, AppState>) -> Result<Vec<crate::activation::ActivationEntry>, String> {
    state.activation.list_entries(&state.db).await.map_err(|e| e.to_string())
}

#[command]
pub async fn import_activation_font(state: State<'_, AppState>, path: String) -> Result<i64, String> {
    crate::activation::import_activation_font(&state.db, path).await.map_err(|e| e.to_string())
}


async fn refresh_watchers(state: &AppState) -> Result<(), String> {
    let folders=state.db.list_folders().await.map_err(|e|e.to_string())?;
    state.indexer.start_watching(folders.into_iter().filter(|f|f.watch).map(|f|PathBuf::from(f.path)).collect()).await.map_err(|e|e.to_string())
}

#[command]
pub async fn list_library_faces(state: State<'_, AppState>) -> Result<Vec<crate::db::LibraryFace>, String> {
    state.db.library_faces().await.map_err(|e|e.to_string())
}
