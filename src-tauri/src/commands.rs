//! Comandos Tauri expostos para o frontend

use std::path::PathBuf;
use tauri::{command, AppHandle, State, Emitter};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_clipboard_manager::ClipboardExt;

use crate::AppState;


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
pub async fn add_folder(state: State<'_, AppState>, path: String, watch: bool, kind: Option<String>) -> Result<i64, String> {
    let kind = kind.unwrap_or_else(|| "user".into());
    if !matches!(kind.as_str(), "user" | "system") { return Err("Tipo de pasta inválido".into()); }
    let canonical = std::fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !canonical.is_dir() { return Err("Selecione uma pasta".into()); }
    let path = canonical.to_string_lossy().into_owned();
    let existing = state.db.list_folders().await.map_err(|e|e.to_string())?;
    let id = if let Some(folder) = existing.iter().find(|f|f.path == path) { folder.id }
        else { state.db.add_folder(&path, watch).await.map_err(|e|e.to_string())? };
    if kind == "system" { state.db.set_folder_kind(id, "system").await.map_err(|e|e.to_string())?; }
    refresh_watchers(&state).await?;
    state.indexer.start_indexing().await.map_err(|e|e.to_string())?;
    Ok(id)
}

/// Lugar sugerido na primeira abertura, com uma contagem rápida (só pela extensão).
#[derive(serde::Serialize)]
pub struct FontLocation {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: String,
    pub count: usize,
    /// A contagem parou no limite de tempo: o número real é maior.
    pub partial: bool,
    pub added: bool,
}

#[command]
pub async fn suggest_font_locations(state: State<'_, AppState>) -> Result<Vec<FontLocation>, String> {
    let added: Vec<String> = state.db.list_folders().await.map_err(|e| e.to_string())?.into_iter().map(|f| f.path.to_lowercase()).collect();
    tauri::async_runtime::spawn_blocking(move || {
        let env = |k: &str| std::env::var(k).ok().map(PathBuf::from);
        let mut candidates: Vec<(&str, &str, Option<PathBuf>, &str)> = vec![
            ("windows", "Fontes instaladas no Windows", env("WINDIR").map(|p| p.join("Fonts")), "system"),
            ("windows_user", "Fontes instaladas só para você", env("LOCALAPPDATA").map(|p| p.join("Microsoft").join("Windows").join("Fonts")), "system"),
            ("downloads", "Downloads", env("USERPROFILE").map(|p| p.join("Downloads")), "user"),
            ("documents_fonts", "Documentos\\Fontes", env("USERPROFILE").map(|p| p.join("Documents").join("Fontes")), "user"),
            ("documents", "Documentos", env("USERPROFILE").map(|p| p.join("Documents")), "user"),
        ];
        let mut out = Vec::new();
        for (id, name, path, kind) in candidates.drain(..) {
            let Some(path) = path else { continue };
            if !path.is_dir() { continue; }
            let (count, partial) = quick_count(&path, std::time::Duration::from_millis(700));
            // Pastas do usuário sem nenhuma fonte só atrapalham a escolha.
            if count == 0 && kind == "user" { continue; }
            let shown = std::fs::canonicalize(&path).unwrap_or(path.clone()).to_string_lossy().into_owned();
            let is_added = added.contains(&shown.to_lowercase());
            out.push(FontLocation { id: id.into(), name: name.into(), path: shown, kind: kind.into(), count, partial, added: is_added });
        }
        out
    }).await.map_err(|e| e.to_string())
}

/// Conta arquivos de fonte sem abri-los, parando no limite de tempo.
fn quick_count(root: &std::path::Path, budget: std::time::Duration) -> (usize, bool) {
    let start = std::time::Instant::now();
    let mut count = 0;
    for entry in walkdir::WalkDir::new(root).follow_links(false).into_iter().flatten() {
        if start.elapsed() > budget { return (count, true); }
        if entry.file_type().is_file() && crate::indexer::is_font(entry.path()) { count += 1; }
    }
    (count, false)
}

#[command]
pub async fn get_library_summary(state: State<'_, AppState>) -> Result<crate::db::LibrarySummary, String> {
    state.db.library_summary().await.map_err(|e| e.to_string())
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
    // Fontes do Windows já estão instaladas: pular em vez de carregar de novo.
    let system = state.db.system_face_ids(face_ids.clone()).await.map_err(|e| e.to_string())?;
    let face_ids: Vec<i64> = face_ids.into_iter().filter(|id| !system.contains(id)).collect();
    if face_ids.is_empty() { return Ok(()); }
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
pub async fn add_faces_to_collection(state: State<'_, AppState>, collection_id: i64, face_ids: Vec<i64>) -> Result<usize, String> {
    state.db.add_faces_to_collection(collection_id, face_ids).await.map_err(|e| e.to_string())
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
pub async fn health_lists(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    state.db.health_lists().await.map_err(|e| e.to_string())
}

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

/// Exporta cópias dos arquivos das faces num .zip (coleção). Os originais só são lidos.
#[command]
pub async fn export_faces_zip(state: State<'_, AppState>, face_ids: Vec<i64>, dest: String) -> Result<usize, String> {
    let mut paths: Vec<String> = Vec::new();
    for id in face_ids {
        if let Some(p) = state.db.face_path(id).await.map_err(|e| e.to_string())? {
            if !paths.contains(&p) { paths.push(p); }
        }
    }
    if paths.is_empty() { return Err("Nenhum arquivo para exportar".into()); }
    tokio::task::spawn_blocking(move || write_fonts_zip(&paths, std::path::Path::new(&dest)))
        .await.map_err(|e| e.to_string())?
}

/// Grava o .zip em .tmp e renomeia no fim (escrita atômica). Nomes repetidos ganham " (2)".
pub(crate) fn write_fonts_zip(paths: &[String], dest: &std::path::Path) -> Result<usize, String> {
    use std::io::Write;
    let tmp = dest.with_extension("zip.tmp");
    let result = (|| -> Result<usize, String> {
        let file = std::fs::File::create(&tmp).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipWriter::new(file);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        let mut used = std::collections::HashSet::new();
        let mut count = 0;
        for p in paths {
            let Ok(bytes) = std::fs::read(p) else { continue }; // sumiu do disco: pula
            let path = std::path::Path::new(p);
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("fonte");
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("");
            let mut name = format!("{stem}.{ext}");
            let mut n = 2;
            while !used.insert(name.to_lowercase()) { name = format!("{stem} ({n}).{ext}"); n += 1; }
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
            count += 1;
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(count)
    })();
    match result {
        Ok(count) => { std::fs::rename(&tmp, dest).map_err(|e| e.to_string())?; Ok(count) }
        Err(e) => { let _ = std::fs::remove_file(&tmp); Err(e) }
    }
}

#[cfg(test)]
mod export_tests {
    #[test]
    fn zip_keeps_originals_and_renames_repeated_names() {
        let tmp = tempfile::tempdir().unwrap();
        let (a, b) = (tmp.path().join("a"), tmp.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        let fa = a.join("Fonte.ttf");
        let fb = b.join("Fonte.ttf");
        std::fs::write(&fa, b"um").unwrap();
        std::fs::write(&fb, b"dois").unwrap();
        let dest = tmp.path().join("colecao.zip");
        let paths = vec![fa.to_string_lossy().into_owned(), fb.to_string_lossy().into_owned(), "sumiu.ttf".into()];
        assert_eq!(super::write_fonts_zip(&paths, &dest).unwrap(), 2);
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&dest).unwrap()).unwrap();
        let names: Vec<_> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().to_string()).collect();
        assert_eq!(names, vec!["Fonte.ttf", "Fonte (2).ttf"]);
        assert_eq!(std::fs::read(&fa).unwrap(), b"um");
        assert!(!tmp.path().join("colecao.zip.tmp").exists());
    }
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
pub async fn list_glyph_projects(state: State<'_, AppState>) -> Result<Vec<serde_json::Value>, String> {
    state.db.list_glyph_projects().await.map_err(|e| e.to_string())
}

#[command]
pub async fn delete_glyph_project(state: State<'_, AppState>, id: i64) -> Result<(), String> {
    state.db.delete_glyph_project(id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn get_glyph_edits(state: State<'_, AppState>, project_id: i64) -> Result<Vec<crate::db::GlyphEdit>, String> {
    state.db.glyph_edits(project_id).await.map_err(|e| e.to_string())
}

#[command]
pub async fn delete_glyph_edit(state: State<'_, AppState>, project_id: i64, glyph_id: String) -> Result<(), String> {
    state.db.delete_glyph_edit(project_id, glyph_id).await.map_err(|e| e.to_string())
}

/// Contornos, métricas e licença da fonte base (lidos pelo fontTools).
#[command]
pub async fn studio_glyphs(state: State<'_, AppState>, face_id: i64) -> Result<serde_json::Value, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?.dump_glyphs(PathBuf::from(path), face.face_index as i64).await.map_err(|e| format!("{e:#}"))
}

/// Kerning da fonte base (pares com estes caracteres; vazio = letras básicas). Leitura pelo fontTools.
#[command]
pub async fn studio_kerning(state: State<'_, AppState>, face_id: i64, characters: String) -> Result<serde_json::Value, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    let chars: String = characters.chars().take(400).collect();
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .font_spacing(PathBuf::from(path), face.face_index as i64, chars, 3000).await.map_err(|e| format!("{e:#}"))
}

#[command]
pub async fn get_kern_edits(state: State<'_, AppState>, project_id: i64) -> Result<Vec<(String, String, i32)>, String> {
    state.db.kern_edits(project_id).await.map_err(|e| e.to_string())
}

/// Grava o valor final de um par; `value` vazio volta ao kerning original da fonte.
#[command]
pub async fn set_kern_edit(state: State<'_, AppState>, project_id: i64, left: String, right: String, value: Option<i32>) -> Result<(), String> {
    if left.is_empty() || right.is_empty() || left.chars().count() > 64 || right.chars().count() > 64 { return Err("Par inválido".into()); }
    if value.is_some_and(|v| v.abs() > 2000) { return Err("Valor fora do razoável (máx. ±2000)".into()); }
    state.db.set_kern_edit(project_id, left, right, value).await.map_err(|e| e.to_string())
}

/// Template de desenho: salva SVG (Illustrator) e PNG (Photoshop) na pasta escolhida.
#[command]
pub async fn studio_template_save(state: State<'_, AppState>, face_id: i64, name: String, dir: String) -> Result<serde_json::Value, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    let payload = serde_json::json!({"source_font": path, "index": face.face_index, "output_dir": dir, "name": name});
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .run_with_progress("template-make", payload, |_| {}).await.map_err(|e| format!("{e:#}"))
}

/// Lê o template preenchido (SVG ou imagem). Só lê o arquivo; devolve um desenho por caractere.
#[command]
pub async fn studio_template_read(app: AppHandle, state: State<'_, AppState>, face_id: i64, file: String) -> Result<serde_json::Value, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    let payload = serde_json::json!({"source_font": path, "index": face.face_index, "file": file});
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .run_with_progress("template-read", payload, move |p| { let _ = app.emit("template-progress", serde_json::json!({"done": p.done, "total": p.total})); })
        .await.map_err(|e| format!("{e:#}"))
}

/// Gera a fonte nova na pasta do Letra. O arquivo original nunca é tocado.
#[command]
pub async fn generate_edited_font(state: State<'_, AppState>, project_id: i64) -> Result<String, String> {
    let project = state.db.get_glyph_project(project_id).await.map_err(|e| e.to_string())?.ok_or("Projeto não encontrado")?;
    let face = state.db.get_face(project.source_face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte base não encontrada")?;
    let source = state.db.face_path(project.source_face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo da fonte base não encontrado")?;
    let output = crate::online::data_dir().map_err(|e| e.to_string())?.join("Studio").join(crate::online::safe_name(&project.new_family_name));
    let edits = state.db.glyph_edits(project_id).await.map_err(|e| e.to_string())?.into_iter()
        .map(|e| crate::sidecar::GlyphEdit { glyph_id: e.glyph_id, unicode: e.unicode.max(0) as u32, path_data: e.path_data, advance_width: e.advance_width, lsb: e.lsb }).collect();
    let kerning = state.db.kern_edits(project_id).await.map_err(|e| e.to_string())?.into_iter()
        .map(|(left, right, value)| serde_json::json!({"left": left, "right": right, "value": value})).collect();
    let path = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .build_edited_font(crate::sidecar::GlyphProjectBuild { project_id, source_font_path: PathBuf::from(source), glyph_edits: edits, new_family_name: project.new_family_name, output_path: output, index: face.face_index as i64, kerning })
        .await.map_err(|e| format!("{e:#}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/// "Ativar para testar": indexa a fonte gerada e ativa na hora.
#[command]
pub async fn activate_generated_font(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let folder = crate::online::data_dir().map_err(|e| e.to_string())?.join("Studio");
    if !path.starts_with(&folder) { return Err("Só fontes geradas pelo Studio".into()); }
    let faces = crate::online::import_files(&state.db, &folder, vec![path], "Studio", "Verificar licença").await.map_err(|e| format!("{e:#}"))?;
    if faces.is_empty() { return Err("A fonte gerada não pôde ser lida".into()); }
    state.activation.activate_many(&state.db, faces).await.map_err(|e| format!("{e:#}"))?;
    let _ = app.emit("activation-changed", ());
    Ok(())
}

/// Lê os .svg de uma pasta (importar fonte em SVG).
#[command]
pub async fn read_svg_dir(dir: String) -> Result<Vec<(String, String)>, String> {
    tokio::task::spawn_blocking(move || {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("svg")) && entry.metadata().map(|m| m.len() < 4 * 1024 * 1024).unwrap_or(false) {
                if let Ok(text) = std::fs::read_to_string(&p) { out.push((p.file_name().unwrap_or_default().to_string_lossy().into_owned(), text)); }
            }
            if out.len() >= 5000 { break; }
        }
        Ok(out)
    }).await.map_err(|e| e.to_string())?
}

/// Grava SVGs (exportar fonte em SVG), um arquivo por glifo, de forma atômica.
#[command]
pub async fn write_svg_files(dir: String, files: Vec<(String, String)>) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || {
        let dir = PathBuf::from(dir);
        for (name, content) in &files {
            let safe = crate::online::safe_name(name.trim_end_matches(".svg")).replace(' ', "_");
            crate::online::write_atomic(&dir.join(format!("{safe}.svg")), content.as_bytes()).map_err(|e| e.to_string())?;
        }
        Ok(files.len())
    }).await.map_err(|e| e.to_string())?
}

/// Teste de clipboard (7a): nomes dos formatos que o app de origem colocou na área de transferência.
#[command]
pub async fn clipboard_formats() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(crate::system::clipboard_formats).await.map_err(|e| e.to_string())?
}

/// SVG da área de transferência: texto com <svg, depois formatos "image/svg+xml"/"SVG".
#[command]
pub async fn clipboard_svg() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(crate::system::clipboard_svg).await.map_err(|e| e.to_string())?
}

// Converter / Sidecar
/// Conversão em lote, em segundo plano. Emite `conversion-progress` {jobId, done, total, file}.
#[command]
#[allow(clippy::too_many_arguments)]
pub async fn convert_fonts(app: AppHandle, state: State<'_, AppState>, job_id: String, face_ids: Vec<i64>, formats: Vec<String>, subset: Option<String>,
    custom_chars: Option<String>, output_dir: Option<String>, web_kit: bool) -> Result<crate::sidecar::ConversionResult, String> {
    if face_ids.is_empty() || (formats.is_empty() && !web_kit) { return Err("Escolha fontes e ao menos um formato".into()); }
    let mut items = Vec::new();
    for id in face_ids {
        let face = state.db.get_face(id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada")?;
        let path = state.db.face_path(id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
        items.push(crate::sidecar::ConversionItem { path: PathBuf::from(path), index: face.face_index as i64 });
    }
    let job = crate::sidecar::ConversionJob {
        id: job_id.clone(), items, formats, web_kit,
        output_dir: output_dir.filter(|p| !p.trim().is_empty()).map(PathBuf::from),
        subset: subset.filter(|s| !s.is_empty()),
        custom_chars: custom_chars.filter(|s| !s.trim().is_empty()),
    };
    let emitter = app.clone();
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .convert_fonts(job, move |p| { let _ = emitter.emit("conversion-progress", serde_json::json!({"jobId": job_id, "done": p.done, "total": p.total, "file": p.file})); })
        .await.map_err(|e| format!("{e:#}"))
}

#[command]
pub async fn cancel_conversion(job_id: String) -> Result<bool, String> {
    Ok(crate::sidecar::cancel_conversion(&job_id))
}

// Online (Google Fonts, Fontsource) — só APIs oficiais.
#[command]
pub async fn online_catalog(source: String, refresh: Option<bool>) -> Result<Vec<crate::online::CatalogItem>, String> {
    if !matches!(source.as_str(), "google" | "fontsource") { return Err("Origem desconhecida".into()); }
    crate::online::catalog(&source, refresh.unwrap_or(false)).await.map_err(|e| format!("{e:#}"))
}

/// Um clique: baixa a família inteira, indexa e ativa. Emite `download-progress`.
#[command]
pub async fn install_online_family(app: AppHandle, state: State<'_, AppState>, source: String, id: String) -> Result<Vec<i64>, String> {
    if !matches!(source.as_str(), "google" | "fontsource") { return Err("Origem desconhecida".into()); }
    let key = format!("{source}:{id}");
    let faces = crate::online::download_family(&state.db, &source, &id, |done, total| {
        let _ = app.emit("download-progress", serde_json::json!({"key": key, "done": done, "total": total}));
    }).await.map_err(|e| format!("{e:#}"))?;
    if faces.is_empty() { return Err("Nenhum arquivo legível na família".into()); }
    let ids = faces.iter().map(|(id, _)| *id).collect();
    state.activation.activate_many(&state.db, faces).await.map_err(|e| format!("{e:#}"))?;
    let _ = app.emit("activation-changed", ());
    let _ = app.emit("library-changed", ());
    Ok(ids)
}

// DaFont — o site abre numa janela do Letra; só o download que o usuário clicar é importado.
#[command]
pub async fn open_dafont_window(app: AppHandle, query: Option<String>) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, webview::DownloadEvent};
    let url = match query.filter(|q| !q.trim().is_empty()) {
        Some(q) => format!("https://www.dafont.com/search.php?q={}", urlencoding_min(&q)),
        None => "https://www.dafont.com/".into(),
    };
    let url: tauri::Url = url.parse().map_err(|e: url::ParseError| e.to_string())?;
    if let Some(win) = app.get_webview_window("dafont") {
        win.navigate(url).map_err(|e| e.to_string())?;
        return win.set_focus().map_err(|e| e.to_string());
    }
    let pending: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, PathBuf>>> = Default::default();
    let handle = app.clone();
    WebviewWindowBuilder::new(&app, "dafont", WebviewUrl::External(url))
        .title("DaFont — Letra").inner_size(1100.0, 800.0)
        .on_download(move |_webview, event| match event {
            DownloadEvent::Requested { url, destination } => {
                // Só arquivos do próprio DaFont; o resto é recusado.
                if !url.host_str().is_some_and(|h| h == "dafont.com" || h.ends_with(".dafont.com")) { return false; }
                let dir = std::env::temp_dir().join("letra-dafont");
                let _ = std::fs::create_dir_all(&dir);
                let name = url.query_pairs().find(|(k, _)| k == "f").map(|(_, v)| v.into_owned()).unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
                *destination = dir.join(format!("{}.zip", crate::online::safe_name(&name)));
                pending.lock().unwrap().insert(url.to_string(), destination.clone());
                true
            }
            DownloadEvent::Finished { url, path, success } => {
                let path = path.or_else(|| pending.lock().unwrap().remove(url.as_str()));
                let app = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let result = match (success, path) {
                        (true, Some(zip)) => {
                            let state = app.state::<AppState>();
                            let r = crate::online::import_dafont_zip(&state.db, zip.clone()).await;
                            let _ = std::fs::remove_file(&zip); // o .zip temporário é do Letra, não do usuário
                            r.map_err(|e| format!("{e:#}"))
                        }
                        _ => Err("O download não terminou".to_string()),
                    };
                    let payload = match result {
                        Ok((faces, license)) => serde_json::json!({"ok": true, "faces": faces, "license": license}),
                        Err(e) => serde_json::json!({"ok": false, "error": e}),
                    };
                    let _ = app.emit("dafont-imported", payload);
                    let _ = app.emit("activation-changed", ());
                });
                true
            }
            _ => true,
        })
        .build().map_err(|e| e.to_string())?;
    Ok(())
}

/// Importar um .zip já baixado (botão "Importar .zip").
#[command]
pub async fn import_dafont_zip(app: AppHandle, state: State<'_, AppState>, zip_path: String) -> Result<serde_json::Value, String> {
    let (faces, license) = crate::online::import_dafont_zip(&state.db, PathBuf::from(zip_path)).await.map_err(|e| format!("{e:#}"))?;
    let _ = app.emit("activation-changed", ());
    Ok(serde_json::json!({"faces": faces, "license": license}))
}

fn urlencoding_min(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

// System
/// Pergunta nativa do Windows (sim/não). `window.confirm` não é confiável na webview do Tauri.
#[command]
pub async fn confirm_dialog(app: AppHandle, message: String, ok_label: Option<String>) -> Result<bool, String> {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let ok = ok_label.unwrap_or_else(|| "OK".into());
    Ok(app
        .dialog()
        .message(message)
        .title("Letra")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(ok, "Cancelar".into()))
        .blocking_show())
}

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

/// Versão nova disponível no canal de atualização.
#[derive(serde::Serialize)]
pub struct UpdateInfo {
    pub version: String,
    pub current: String,
    pub notes: Option<String>,
}

/// Procura atualização no endpoint configurado. `None` quando já está na última versão.
#[command]
pub async fn check_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(update.map(|u| UpdateInfo { version: u.version.clone(), current: u.current_version.clone(), notes: u.body.clone() }))
}

/// Baixa, confere a assinatura, instala e reinicia o app.
#[command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    use tauri_plugin_updater::UpdaterExt;
    let update = app.updater().map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?
        .ok_or_else(|| "Nenhuma atualização disponível.".to_string())?;
    let progress = app.clone();
    let mut received: usize = 0;
    update
        .download_and_install(
            move |chunk, total| {
                received += chunk;
                let _ = progress.emit("update-progress", serde_json::json!({ "received": received, "total": total }));
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
}

#[command]
pub async fn rename_tag(state: State<'_, AppState>, tag_id: i64, name: String) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() { return Err("O nome da tag não pode ficar vazio.".into()); }
    state.db.rename_tag(tag_id, name).await.map_err(|e| e.to_string())
}

#[command]
pub async fn set_tag_color(state: State<'_, AppState>, tag_id: i64, color: Option<String>) -> Result<(), String> {
    state.db.set_tag_color(tag_id, color).await.map_err(|e| e.to_string())
}

/// Prévia das tags automáticas (não grava nada).
#[command]
pub async fn auto_tag_preview(state: State<'_, AppState>) -> Result<Vec<crate::autotag::AutoTagPreview>, String> {
    let pairs = crate::autotag::compute(&state.db).await.map_err(|e| e.to_string())?;
    Ok(crate::autotag::summarize(&pairs))
}

/// Aplica as tags automáticas escolhidas (nomes da prévia). Devolve quantas marcações entraram.
#[command]
pub async fn apply_auto_tags(state: State<'_, AppState>, names: Vec<String>) -> Result<usize, String> {
    let wanted: std::collections::HashSet<String> = names.into_iter().collect();
    let pairs = crate::autotag::compute(&state.db).await.map_err(|e| e.to_string())?;
    let pairs = pairs.into_iter().filter(|(_, n, _)| wanted.contains(n)).map(|(id, n, _)| (id, n)).collect();
    state.db.apply_auto_tags(pairs).await.map_err(|e| e.to_string())
}

#[command]
pub async fn clear_auto_tags(state: State<'_, AppState>) -> Result<usize, String> {
    state.db.clear_auto_tags().await.map_err(|e| e.to_string())
}

/// Move para a Lixeira do Windows os arquivos das faces (com as recusas de segurança de trash.rs).
#[command]
pub async fn trash_faces(state: State<'_, AppState>, face_ids: Vec<i64>) -> Result<crate::trash::TrashReport, String> {
    state.db.with_connection(move |c| {
        let plan = crate::trash::plan_faces(c, &face_ids)?;
        crate::trash::execute(c, plan, &crate::trash::to_recycle_bin)
    }).await.map_err(|e| e.to_string())
}

/// Move para a Lixeira cópias duplicadas; a cópia idêntica mais nova sempre fica.
#[command]
pub async fn trash_duplicate_copies(state: State<'_, AppState>, file_ids: Vec<i64>) -> Result<crate::trash::TrashReport, String> {
    state.db.with_connection(move |c| {
        let plan = crate::trash::plan_duplicates(c, &file_ids, &|p| std::path::Path::new(p).exists())?;
        crate::trash::execute(c, plan, &crate::trash::to_recycle_bin)
    }).await.map_err(|e| e.to_string())
}

/// Pasta das cópias editadas na Font Info: Documentos\Letra – Editadas.
fn edited_fonts_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("USERPROFILE").ok_or("Pasta do usuário não encontrada")?;
    Ok(PathBuf::from(home).join("Documents").join("Letra – Editadas"))
}

/// Font Info de uma face, lida do arquivo pelo fontTools.
#[command]
pub async fn get_font_info(state: State<'_, AppState>, face_id: i64) -> Result<serde_json::Value, String> {
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada no banco")?;
    let path = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .font_info(PathBuf::from(path), face.face_index as i64).await.map_err(|e| format!("{e:#}"))
}

/// Salva uma cópia com a Font Info mudada em Documentos\Letra – Editadas e põe na biblioteca.
/// O arquivo original nunca é alterado (regra nº 1).
#[command]
pub async fn save_font_info_copy(state: State<'_, AppState>, face_id: i64, format: String, changes: serde_json::Value) -> Result<String, String> {
    if !matches!(format.as_str(), "original" | "woff" | "woff2") { return Err("Formato inválido".into()); }
    let face = state.db.get_face(face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte não encontrada no banco")?;
    let source = state.db.face_path(face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo não encontrado")?;
    let folder = edited_fonts_dir()?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let out = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?
        .font_info_save(PathBuf::from(&source), face.face_index as i64, folder.clone(), format, changes, serde_json::json!({})).await.map_err(|e| format!("{e:#}"))?;
    if out == PathBuf::from(&source) { return Err("O destino não pode ser o original".into()); }
    let license = face.license.clone().unwrap_or_else(|| "Verificar licença".into());
    crate::online::import_files(&state.db, &folder, vec![out.clone()], "Font Info", &license).await.map_err(|e| format!("{e:#}"))?;
    refresh_watchers(&state).await?;
    Ok(out.to_string_lossy().into_owned())
}

/// Aba MCP: onde está o servidor, quais clientes já têm o Letra e o trecho de configuração de cada um.
#[command]
pub async fn mcp_state() -> Result<serde_json::Value, String> {
    use crate::mcp_setup::{is_connected, mcp_exe, snippet, Client};
    let exe = mcp_exe().map_err(|e| e.to_string())?;
    let exe_s = exe.to_string_lossy().into_owned();
    let clients: Vec<serde_json::Value> = [Client::ClaudeDesktop, Client::ClaudeCode, Client::Codex, Client::Gemini].into_iter().map(|c| serde_json::json!({
        "id": c, "connected": is_connected(c), "snippet": snippet(c, &exe_s),
        "configPath": c.config_path().ok().flatten().map(|p| p.to_string_lossy().into_owned()),
    })).collect();
    Ok(serde_json::json!({ "exe": exe_s, "exeFound": exe.is_file(), "clients": clients }))
}

/// Grava a configuração do Letra no cliente escolhido (só quando a pessoa clica em Conectar).
#[command]
pub async fn mcp_connect(client: String) -> Result<String, String> {
    let c = crate::mcp_setup::Client::parse(&client).ok_or("Cliente desconhecido")?;
    tokio::task::spawn_blocking(move || crate::mcp_setup::connect(c)).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// Últimas ações das IAs.
#[command]
pub async fn mcp_log(state: State<'_, AppState>, limit: Option<i64>) -> Result<Vec<serde_json::Value>, String> {
    let limit = limit.unwrap_or(100).clamp(1, 500);
    state.db.with_connection(move |c| {
        c.execute_batch(crate::mcp_core::LOG_SCHEMA)?;
        let mut s = c.prepare("SELECT id, at, client, tool, args, ok, summary FROM mcp_log ORDER BY id DESC LIMIT ?")?;
        let rows = s.query_map([limit], |r| Ok(serde_json::json!({
            "id": r.get::<_, i64>(0)?, "at": r.get::<_, String>(1)?, "client": r.get::<_, String>(2)?, "tool": r.get::<_, String>(3)?,
            "args": r.get::<_, String>(4)?, "ok": r.get::<_, i64>(5)? != 0, "summary": r.get::<_, String>(6)?,
        })))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }).await.map_err(|e| e.to_string())
}

/// Abre o claude_desktop_config.json no Bloco de Notas.
#[command]
pub async fn mcp_open_claude_config() -> Result<String, String> {
    crate::mcp_setup::open_claude_config().map_err(|e| format!("{e:#}"))
}

/// Testa a conexão com o Claude Desktop, passo a passo.
#[command]
pub async fn mcp_test(state: State<'_, AppState>) -> Result<Vec<crate::mcp_setup::Check>, String> {
    let enabled = state.db.with_connection(|c| Ok(c.query_row("SELECT value FROM settings WHERE key = 'mcp_enabled'", [], |r| r.get::<_, String>(0)).unwrap_or_default() == "true"))
        .await.map_err(|e| e.to_string())?;
    tokio::task::spawn_blocking(move || crate::mcp_setup::self_test(enabled)).await.map_err(|e| e.to_string())
}

/// Propostas das IAs (fase M2). Pendentes primeiro na interface.
#[command]
pub async fn mcp_proposals(state: State<'_, AppState>, only_pending: bool) -> Result<Vec<crate::mcp_core::Proposal>, String> {
    state.db.with_connection(move |c| {
        c.execute_batch(crate::mcp_core::PROPOSALS_SCHEMA)?;
        crate::mcp_core::list_proposals(c, only_pending)
    }).await.map_err(|e| e.to_string())
}

/// Aprovar gera a cópia (ou as conversões) em Documentos\Letra – Editadas e põe na biblioteca. Recusar só fecha.
/// O arquivo original nunca é alterado (regra nº 1).
#[command]
pub async fn mcp_decide(app: AppHandle, state: State<'_, AppState>, id: i64, approve: bool) -> Result<String, String> {
    let p = state.db.with_connection(move |c| { c.execute_batch(crate::mcp_core::PROPOSALS_SCHEMA)?; crate::mcp_core::get_proposal(c, id) })
        .await.map_err(|e| e.to_string())?;
    if p.status != "pending" { return Err(format!("Esta proposta já está como {}", p.status)); }
    if !approve {
        state.db.with_connection(move |c| crate::mcp_core::decide(c, id, "rejected", "Recusada pela pessoa")).await.map_err(|e| e.to_string())?;
        return Ok("Proposta recusada.".into());
    }
    if p.kind == "organize" {
        // Organização: uma transação só no banco; nada de arquivo, nada de ativação.
        let actions = p.payload["actions"].clone();
        let r = state.db.with_connection(move |c| {
            let valid = crate::mcp_core::validate_organize(c, &actions)?;
            crate::mcp_core::apply_organize(c, &valid)
        }).await.map_err(|e| format!("{e:#}"));
        return match r {
            Ok(summary) => {
                let result = serde_json::json!({"summary": summary}).to_string();
                state.db.with_connection(move |c| crate::mcp_core::decide(c, id, "approved", &result)).await.map_err(|e| e.to_string())?;
                let _ = app.emit("activation-changed", ());
                Ok(format!("Aprovada: {summary}."))
            }
            Err(e) => {
                let msg = e.clone();
                let _ = state.db.with_connection(move |c| crate::mcp_core::decide(c, id, "failed", &msg)).await;
                Err(e)
            }
        };
    }
    let generated: Result<Vec<String>, String> = async {
        let face = state.db.get_face(p.face_id).await.map_err(|e| e.to_string())?.ok_or("Fonte de origem não está mais na biblioteca")?;
        let source = state.db.face_path(p.face_id).await.map_err(|e| e.to_string())?.ok_or("Arquivo de origem não encontrado")?;
        let folder = edited_fonts_dir()?;
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let sidecar = crate::sidecar::SidecarManager::new().map_err(|e| e.to_string())?;
        let jobs: Vec<(String, serde_json::Value, serde_json::Value)> = if p.kind == "copy" {
            let extra = serde_json::json!({"glyph_edits": p.payload["glyph_edits"], "kerning": p.payload["kerning"],
                "spacing": p.payload["spacing"], "composites": p.payload["composites"]});
            vec![(p.payload["format"].as_str().unwrap_or("original").to_string(), p.payload["changes"].clone(), extra)]
        } else {
            p.payload["formats"].as_array().cloned().unwrap_or_default().into_iter()
                .filter_map(|f| f.as_str().map(String::from)).map(|f| (f, serde_json::json!({}), serde_json::json!({}))).collect()
        };
        let mut outs = Vec::new();
        for (format, changes, edits) in jobs {
            if !matches!(format.as_str(), "original" | "woff" | "woff2") { return Err("Formato inválido na proposta".into()); }
            let out = sidecar.font_info_save(PathBuf::from(&source), face.face_index as i64, folder.clone(), format, changes, edits).await.map_err(|e| format!("{e:#}"))?;
            if out == PathBuf::from(&source) { return Err("O destino não pode ser o original".into()); }
            outs.push(out);
        }
        let license = face.license.clone().unwrap_or_else(|| "Verificar licença".into());
        crate::online::import_files(&state.db, &folder, outs.clone(), "MCP", &license).await.map_err(|e| format!("{e:#}"))?;
        refresh_watchers(&state).await?;
        let _ = app.emit("activation-changed", ());
        Ok(outs.into_iter().map(|o| o.to_string_lossy().into_owned()).collect())
    }.await;
    match generated {
        Ok(paths) => {
            let result = serde_json::json!({"files": paths}).to_string();
            state.db.with_connection(move |c| crate::mcp_core::decide(c, id, "approved", &result)).await.map_err(|e| e.to_string())?;
            Ok(r"Aprovada: a fonte nova está em Documentos\Letra – Editadas e já na biblioteca.".into())
        }
        Err(e) => {
            let msg = e.clone();
            let _ = state.db.with_connection(move |c| crate::mcp_core::decide(c, id, "failed", &msg)).await;
            Err(e)
        }
    }
}

/// Fontes que um documento (PDF, AI, PSD, IDML, INDD) usa, comparadas com a biblioteca. Só lê o documento.
#[command]
pub async fn document_fonts(state: State<'_, AppState>, path: String) -> Result<crate::docfonts::DocReport, String> {
    let p = PathBuf::from(&path);
    let file_name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    // Leitura pesada fora da thread da interface.
    let (format, confidence, names) = tokio::task::spawn_blocking(move || crate::docfonts::extract(&p))
        .await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))?;
    let fonts = state.db.with_connection(move |c| crate::docfonts::match_library(c, &names, false))
        .await.map_err(|e| format!("{e:#}"))?;
    Ok(crate::docfonts::DocReport { file_name, format, confidence, fonts })
}

// ---------- Fase 12: sync pela pasta do Google Drive ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    enabled: bool,
    folder: Option<String>,
    device: String,
    last: Option<crate::sync::Report>,
}

#[command]
pub async fn sync_status(state: State<'_, AppState>) -> Result<SyncStatus, String> {
    let cfg = state.db.with_connection(|conn| Ok(crate::sync::read_config(conn))).await.map_err(|e| e.to_string())?;
    let last = crate::sync::last_report().lock().ok().and_then(|l| l.clone());
    Ok(SyncStatus { enabled: cfg.enabled, folder: cfg.folder.map(|f| f.to_string_lossy().into_owned()), device: cfg.device, last })
}

/// Liga/desliga e escolhe a pasta e o nome deste PC. Só grava configuração; o laço faz o resto.
#[command]
pub async fn sync_configure(state: State<'_, AppState>, enabled: bool, folder: Option<String>, device: Option<String>) -> Result<(), String> {
    if enabled && folder.as_deref().is_none_or(|f| f.trim().is_empty()) { return Err("Escolha a pasta de sync primeiro".into()); }
    if let Some(f) = &folder {
        let p = PathBuf::from(f);
        if !p.is_dir() { return Err("Pasta não encontrada".into()); }
        state.db.set_setting("sync_folder".into(), f.clone()).await.map_err(|e| e.to_string())?;
    }
    if let Some(d) = device { state.db.set_setting("sync_device".into(), crate::sync::safe_device(&d)).await.map_err(|e| e.to_string())?; }
    state.db.set_setting("sync_enabled".into(), enabled.to_string()).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[command]
pub async fn sync_now(app: AppHandle, state: State<'_, AppState>) -> Result<Option<crate::sync::Report>, String> {
    crate::sync::run(&state.db, Some(&app)).await.map_err(|e| format!("{e:#}"))
}

// ---------- Fase 13: fonte por imagem ----------

static SHAPES_BUILDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(serde::Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ShapesStatus { done: i64, total: i64, building: bool }

#[command]
pub async fn shapes_status(state: State<'_, AppState>) -> Result<ShapesStatus, String> {
    let (done, total) = state.db.with_connection(crate::shapes::counts).await.map_err(|e| e.to_string())?;
    Ok(ShapesStatus { done, total, building: SHAPES_BUILDING.load(std::sync::atomic::Ordering::SeqCst) })
}

/// Guarda o desenho das letras das fontes que ainda não têm, em segundo plano, com progresso.
#[command]
pub async fn shapes_build(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    if SHAPES_BUILDING.swap(true, Ordering::SeqCst) { return Ok(()); }
    let db = std::sync::Arc::clone(&state.db);
    tauri::async_runtime::spawn(async move {
        let result: anyhow::Result<()> = async {
            let todo = db.with_connection(crate::shapes::missing).await?;
            let (mut done, total) = db.with_connection(crate::shapes::counts).await?;
            for chunk in todo.chunks(200) {
                let chunk = chunk.to_vec();
                let rows = tokio::task::spawn_blocking(move || crate::shapes::compute(&chunk)).await?;
                done += rows.len() as i64;
                db.with_connection(move |c| crate::shapes::store(c, &rows)).await?;
                let _ = app.emit("shapes-progress", ShapesStatus { done, total, building: true });
            }
            Ok(())
        }.await;
        if let Err(e) = result { tracing::warn!("Desenho das letras: {e:#}"); }
        SHAPES_BUILDING.store(false, Ordering::SeqCst);
        let (done, total) = db.with_connection(crate::shapes::counts).await.unwrap_or((0, 0));
        let _ = app.emit("shapes-progress", ShapesStatus { done, total, building: false });
    });
    Ok(())
}

#[command]
pub async fn shapes_search(state: State<'_, AppState>, letters: Vec<crate::shapes::Letter>, word: Option<crate::shapes::Word>) -> Result<Vec<crate::shapes::Match>, String> {
    state.db.with_connection(move |c| crate::shapes::search(c, &letters, word.as_ref(), 30)).await.map_err(|e| format!("{e:#}"))
}

/// Imagem solta na janela ou escolhida no Ctrl+K, como data URL (só leitura; até 40 MB).
#[command]
pub async fn read_image_file(path: String) -> Result<String, String> {
    use base64::Engine;
    let p = PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let mime = match ext.as_str() { "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "webp" => "image/webp", "bmp" => "image/bmp", "gif" => "image/gif", _ => return Err("Formato de imagem não suportado".into()) };
    let bytes = tokio::task::spawn_blocking(move || {
        if std::fs::metadata(&p).map(|m| m.len() > 40 * 1024 * 1024).unwrap_or(true) { return Err("Imagem grande demais (máx. 40 MB)".to_string()); }
        std::fs::read(&p).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())??;
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}
