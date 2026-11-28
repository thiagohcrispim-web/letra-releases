//! Letra — Gerenciador, editor e conversor de fontes para Windows
//! Núcleo em Rust (Tauri 2)

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod activation;
mod db;
mod indexer;
mod glyphs;
mod sidecar;

use std::sync::Arc;
use tauri::{Manager, State};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

struct AppState {
    db: Arc<db::Database>,
    indexer: Arc<indexer::Indexer>,
    activation: Arc<activation::ActivationManager>,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Inicializar tracing
    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::new(
            std::env::var("RUST_LOG").unwrap_or_else(|_| "info,tauri=info".into()),
        ))
        .with(tracing_subscriber::fmt::layer())
        .init();

    // Inicializar banco de dados
    let app_data_dir = directories::ProjectDirs::from("com", "crispypixel", "letra")
        .ok_or_else(|| anyhow::anyhow!("Não foi possível determinar diretório de dados"))?;
    let db_path = app_data_dir.data_dir().join("letra.db");
    std::fs::create_dir_all(app_data_dir.data_dir())?;

    let db = Arc::new(db::Database::new(&db_path).await?);
    let activation = Arc::new(activation::ActivationManager::new());
    let indexer = Arc::new(indexer::Indexer::new(Arc::clone(&db), Arc::clone(&activation)));

    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_os::init())
        .manage(AppState {
            db,
            indexer,
            activation,
        })
        .invoke_handler(tauri::generate_handler![
            // App
            commands::get_version,
            commands::open_external,
            // Library / Indexing
            commands::add_folder,
            commands::remove_folder,
            commands::list_folders,
            commands::start_indexing,
            commands::stop_indexing,
            commands::get_indexing_status,
            // Fonts / Faces
            commands::list_families,
            commands::list_faces,
            commands::get_face,
            commands::search_faces,
            // Activation
            commands::activate_face,
            commands::deactivate_face,
            commands::activate_family,
            commands::deactivate_family,
            commands::activate_collection,
            commands::deactivate_collection,
            commands::get_active_faces,
            commands::pin_face,
            commands::unpin_face,
            // Collections
            commands::create_collection,
            commands::update_collection,
            commands::delete_collection,
            commands::list_collections,
            commands::add_face_to_collection,
            commands::remove_face_from_collection,
            // Tags / Favorites
            commands::add_tag,
            commands::remove_tag,
            commands::list_tags,
            commands::toggle_favorite,
            // Health
            commands::find_duplicates,
            commands::find_conflicts,
            commands::list_corrupt,
            commands::list_missing,
            // Preview / Glyphs
            commands::get_glyphs,
            commands::get_glyph_svg,
            commands::get_font_metadata,
            commands::get_variable_axes,
            commands::get_named_instances,
            commands::get_opentype_features,
            // Studio / Glyph Editing
            commands::create_glyph_project,
            commands::get_glyph_project,
            commands::update_glyph_edit,
            commands::generate_edited_font,
            commands::export_glyphs_svg,
            commands::import_glyphs_svg,
            // Converter / Sidecar
            commands::convert_fonts,
            commands::get_conversion_status,
            commands::generate_web_kit,
            // Online
            commands::search_google_fonts,
            commands::search_fontsource,
            commands::download_and_activate_google_font,
            commands::download_and_activate_fontsource,
            // DaFont
            commands::intercept_dafont_download,
            // System
            commands::open_folder_dialog,
            commands::open_file_dialog,
            commands::save_file_dialog,
            commands::show_in_folder,
            commands::copy_to_clipboard,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                // Restaurar fontes fixadas ao iniciar
                if let Some(state) = handle.try_state::<AppState>() {
                    if let Err(e) = state.activation.restore_pinned(&state.db).await {
                        tracing::error!("Erro ao restaurar fontes fixadas: {}", e);
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Erro ao executar aplicação Tauri");

    Ok(())
}