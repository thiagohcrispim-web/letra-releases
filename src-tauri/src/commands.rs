//! Comandos Tauri expostos para o frontend

use std::path::PathBuf;
use tauri::{command, State, AppHandle, Manager};
use tracing::{info, error};

use crate::db::Database;
use crate::indexer::Indexer;
use crate::activation::ActivationManager;
use crate::AppState;

#[command]
async fn get_version() -> Result<String, String> {
    Ok(env!("CARGO_PKG_VERSION").to_string())
}

#[command]
async fn open_external(url: String) -> Result<(), String> {
    tauri::plugin_opener::open_url(url, None::<&str>).map_err(|e| e.to_string())
}

// Library / Indexing
#[command]
async fn add_folder(state: State<'_, AppState>, path: String, watch: bool) -> Result<i64, String> {
    state.db.add_folder(&path, watch).await.map_err(|e| e.to_string())
}

#[command]
async fn remove_folder(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.remove_folder(id).await.map_err(|e| e.to_string())
}

#[command]
async fn list_folders(state: State<'_, AppState>) -> Result<Vec<crate::db::Folder>, String> {
    state.db.list_folders().await.map_err(|e| e.to_string())
}

#[command]
async fn start_indexing(state: State<'_, AppState>) -> Result<(), String> {
    let folders = state.db.list_folders().await.map_err(|e| e.to_string())?;
    let paths: Vec<String> = folders.into_iter().map(|f| f.path).collect();
    state.indexer.start_indexing(paths).await.map_err(|e| e.to_string())
}

#[command]
async fn stop_indexing(state: State<'_, AppState>) -> Result<(), String> {
    state.indexer.stop_indexing().await.map_err(|e| e.to_string())
}

#[command]
async fn get_indexing_status(state: State<'_, AppState>) -> Result<crate::indexer::IndexingStatus, String> {
    Ok(state.indexer.get_status().await)
}

// Fonts / Faces
#[command]
async fn list_families(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.db.list_families().await.map_err(|e| e.to_string())
}

#[command]
async fn list_faces(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.list_faces().await.map_err(|e| e.to_string())
}

#[command]
async fn get_face(state: State<'_, AppState>, id: i64) -> Result<Option<crate::db::FontFace>, String> {
    // Implementar busca por ID
    Ok(None)
}

#[command]
async fn search_faces(state: State<'_, AppState>, query: String) -> Result<Vec<crate::db::FontFace>, String> {
    state.db.search_faces_fts(&query).await.map_err(|e| e.to_string())
}

// Activation
#[command]
async fn activate_face(state: State<'_, AppState>, face_id: i64, path: String) -> Result<(), String> {
    state.activation.activate_face(&state.db, face_id, &path).await.map_err(|e| e.to_string())
}

#[command]
async fn deactivate_face(state: State<'_, AppState>, face_id: i64, path: String) -> Result<(), String> {
    state.activation.deactivate_face(&state.db, face_id, &path).await.map_err(|e| e.to_string())
}

#[command]
async fn activate_family(state: State<'_, AppState>, faces: Vec<(i64, String)>) -> Result<(), String> {
    state.activation.activate_family(&state.db, faces).await.map_err(|e| e.to_string())
}

#[command]
async fn deactivate_family(state: State<'_, AppState>, faces: Vec<(i64, String)>) -> Result<(), String> {
    state.activation.deactivate_family(&state.db, faces).await.map_err(|e| e.to_string())
}

#[command]
async fn activate_collection(state: State<'_, AppState>, collection_id: i64) -> Result<(), String> {
    // Buscar faces da coleção e ativar
    Ok(())
}

#[command]
async fn deactivate_collection(state: State<'_, AppState>, collection_id: i64) -> Result<(), String> {
    Ok(())
}

#[command]
async fn get_active_faces(state: State<'_, AppState>) -> Result<Vec<i64>, String> {
    Ok(state.activation.active_fonts.lock().unwrap().iter().copied().collect())
}

#[command]
async fn pin_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.activation.pin_face(&state.db, face_id).await.map_err(|e| e.to_string())
}

#[command]
async fn unpin_face(state: State<'_, AppState>, face_id: i64) -> Result<(), String> {
    state.activation.unpin_face(&state.db, face_id).await.map_err(|e| e.to_string())
}

// Collections
#[command]
async fn create_collection(state: State<'_, AppState>, name: String, color: String, icon: Option<String>) -> Result<i64, String> {
    state.db.create_collection(&name, &color, icon.as_deref()).await.map_err(|e| e.to_string())
}

#[command]
async fn update_collection(state: State<'_, AppState>, id: i64, name: Option<String>, color: Option<String>, icon: Option<String>) -> Result<(), String> {
    // Implementar
    Ok(())
}

#[command]
async fn delete_collection(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    // Implementar
    Ok(())
}

#[command]
async fn list_collections(state: State<'_, AppState>) -> Result<Vec<crate::db::Collection>, String> {
    state.db.list_collections().await.map_err(|e| e.to_string())
}

#[command]
async fn add_face_to_collection(state: State<'_, AppState>, collection_id: i64, face_id: i64) -> Result<(), String> {
    // Implementar
    Ok(())
}

#[command]
async fn remove_face_from_collection(state: State<'_, AppState>, collection_id: i64, face_id: i64) -> Result<(), String> {
    Ok(())
}

// Tags / Favorites
#[command]
async fn add_tag(state: State<'_, AppState>, name: String) -> Result<i64, String> {
    state.db.add_tag(&name).await.map_err(|e| e.to_string())
}

#[command]
async fn remove_tag(state: State<'_, AppState>, tag_id: i64) -> Result<(), String> {
    Ok(())
}

#[command]
async fn list_tags(state: State<'_, AppState>) -> Result<Vec<crate::db::Tag>, String> {
    // Implementar
    Ok(Vec::new())
}

#[command]
async fn toggle_favorite(state: State<'_, AppState>, face_id: i64) -> Result<bool, String> {
    state.db.toggle_favorite(face_id).await.map_err(|e| e.to_string())
}

// Health
#[command]
async fn find_duplicates(state: State<'_, AppState>) -> Result<Vec<Vec<crate::db::FontFile>>, String> {
    state.db.find_duplicates().await.map_err(|e| e.to_string())
}

#[command]
async fn find_conflicts(state: State<'_, AppState>) -> Result<Vec<Vec<crate::db::FontFace>>, String> {
    // Implementar: mesmo postscript_name, arquivos diferentes
    Ok(Vec::new())
}

#[command]
async fn list_corrupt(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    Ok(Vec::new())
}

#[command]
async fn list_missing(state: State<'_, AppState>) -> Result<Vec<crate::db::FontFace>, String> {
    Ok(Vec::new())
}

// Preview / Glyphs
#[command]
async fn get_glyphs(state: State<'_, AppState>, face_id: i64) -> Result<Vec<String>, String> {
    // Retornar lista de IDs de glifos/unicodes
    Ok(Vec::new())
}

#[command]
async fn get_glyph_svg(state: State<'_, AppState>, face_id: i64, glyph_id: String) -> Result<String, String> {
    // Extrair SVG do glifo via skrifa
    Ok(String::new())
}

#[command]
async fn get_font_metadata(state: State<'_, AppState>, face_id: i64) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({}))
}

#[command]
async fn get_variable_axes(state: State<'_, AppState>, face_id: i64) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({}))
}

#[command]
async fn get_named_instances(state: State<'_, AppState>, face_id: i64) -> Result<Vec<serde_json::Value>, String> {
    Ok(Vec::new())
}

#[command]
async fn get_opentype_features(state: State<'_, AppState>, face_id: i64) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({}))
}

// Studio / Glyph Editing
#[command]
async fn create_glyph_project(state: State<'_, AppState>, source_face_id: i64, new_family_name: String) -> Result<i64, String> {
    // Implementar
    Ok(0)
}

#[command]
async fn get_glyph_project(state: State<'_, AppState>, id: i64) -> Result<Option<crate::db::GlyphProject>, String> {
    Ok(None)
}

#[command]
async fn update_glyph_edit(state: State<'_, AppState>, project_id: i64, glyph_id: String, unicode: i32, path_data: String, advance_width: i32, lsb: i32) -> Result<(), String> {
    Ok(())
}

#[command]
async fn generate_edited_font(state: State<'_, AppState>, project_id: i64) -> Result<String, String> {
    // Chamar sidecar Python
    Ok(String::new())
}

#[command]
async fn export_glyphs_svg(state: State<'_, AppState>, project_id: i64, output_dir: String) -> Result<(), String> {
    Ok(())
}

#[command]
async fn import_glyphs_svg(state: State<'_, AppState>, project_id: i64, input_dir: String) -> Result<(), String> {
    Ok(())
}

// Converter / Sidecar
#[command]
async fn convert_fonts(state: State<'_, AppState>, face_ids: Vec<i64>, formats: Vec<String>, subset: Option<String>, custom_chars: Option<String>) -> Result<String, String> {
    // Chamar sidecar
    Ok("job-id".to_string())
}

#[command]
async fn get_conversion_status(state: State<'_, AppState>, job_id: String) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({}))
}

#[command]
async fn generate_web_kit(state: State<'_, AppState>, face_ids: Vec<i64>, output_dir: String) -> Result<(), String> {
    Ok(())
}

// Online (Google Fonts, Fontsource)
#[command]
async fn search_google_fonts(state: State<'_, AppState>, query: String) -> Result<Vec<serde_json::Value>, String> {
    // HTTP request para Google Fonts API
    Ok(Vec::new())
}

#[command]
async fn search_fontsource(state: State<'_, AppState>, query: String) -> Result<Vec<serde_json::Value>, String> {
    Ok(Vec::new())
}

#[command]
async fn download_and_activate_google_font(state: State<'_, AppState>, family: String, variant: String) -> Result<(), String> {
    Ok(())
}

#[command]
async fn download_and_activate_fontsource(state: State<'_, AppState>, package: String) -> Result<(), String> {
    Ok(())
}

// DaFont
#[command]
async fn intercept_dafont_download(state: State<'_, AppState>, zip_path: String) -> Result<(), String> {
    // Extrair ZIP, indexar, detectar licença
    Ok(())
}

// System
#[command]
async fn open_folder_dialog(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let path = app.dialog().file().pick_folder().blocking_get();
    Ok(path.map(|p| p.to_string()))
}

#[command]
async fn open_file_dialog(app: AppHandle, filters: Vec<(String, Vec<String>)>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    for (name, exts) in filters {
        dialog = dialog.add_filter(name, &exts);
    }
    let path = dialog.pick_file().blocking_get();
    Ok(path.map(|p| p.to_string()))
}

#[command]
async fn save_file_dialog(app: AppHandle, default_name: String, filters: Vec<(String, Vec<String>)>) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    for (name, exts) in filters {
        dialog = dialog.add_filter(name, &exts);
    }
    let path = dialog.save_file().blocking_get();
    Ok(path.map(|p| p.to_string()))
}

#[command]
async fn show_in_folder(path: String) -> Result<(), String> {
    tauri::plugin_shell::open(&std::path::Path::new(&path).parent().unwrap(), None).map_err(|e| e.to_string())
}

#[command]
async fn copy_to_clipboard(text: String) -> Result<(), String> {
    use tauri_plugin_clipboard::ClipboardExt;
    tauri::plugin_clipboard::ClipboardManager::write_text(text).map_err(|e| e.to_string())
}