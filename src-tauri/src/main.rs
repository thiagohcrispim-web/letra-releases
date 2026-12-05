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
use tauri::Manager;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

struct AppState {
    db: Arc<db::Database>,
    indexer: Arc<indexer::Indexer>,
    activation: Arc<activation::ActivationManager>,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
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

    let db = Arc::new(tauri::async_runtime::block_on(db::Database::new(&db_path))?);
    let activation = Arc::new(activation::ActivationManager::new());
    let indexer = Arc::new(indexer::Indexer::new(Arc::clone(&db)));

    let shutdown_started = std::sync::atomic::AtomicBool::new(false);
    let shutdown_complete = Arc::new(std::sync::atomic::AtomicBool::new(false));
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_clipboard_manager::init())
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
            commands::list_library_faces,
            commands::get_face,
            commands::search_faces,
            commands::search_face_ids,
            commands::read_face_bytes,
            // Activation
            commands::activate_face,
            commands::deactivate_face,
            commands::activate_family,
            commands::deactivate_family,
            commands::activate_collection,
            commands::deactivate_collection,
            commands::get_active_faces,
            commands::list_activation_entries,
            commands::import_activation_font,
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
            commands::set_favorites,
            // Health
            commands::find_duplicates,
            commands::find_conflicts,
            commands::list_corrupt,
            commands::list_missing,
            commands::remove_missing_face_references,
            commands::get_health_report,
            commands::ignore_duplicate_file,
            commands::reindex_face,
            commands::show_face_in_folder,
            commands::restore_ignored_file,
            commands::list_ignored_files,
            commands::export_health_report,
            commands::list_import_history,
            commands::get_imported_font_license,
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
            let state=app.state::<AppState>();
            state.indexer.attach_app(app.handle().clone());
            let indexer=Arc::clone(&state.indexer);
            let activation=Arc::clone(&state.activation);
            let db=Arc::clone(&state.db);
            let handle=app.handle().clone();
            // Fora da thread principal: a janela abre sem esperar a restauração nem a varredura.
            tauri::async_runtime::spawn(async move {
                if let Err(err)=activation.restore_pinned(&db).await {
                    tracing::error!("Erro ao restaurar fontes fixadas: {}",err);
                }
                use tauri::Emitter;
                let _=handle.emit("activation-changed",());
                if let Ok(folders)=db.list_folders().await {
                    if let Err(err)=indexer.start_watching(folders.iter().filter(|f|f.watch).map(|f|std::path::PathBuf::from(&f.path)).collect()).await {
                        tracing::warn!("Monitoramento indisponível: {}",err);
                    }
                    // Pega mudanças feitas com o app fechado (incremental: só relê o que mudou).
                    if !folders.is_empty() { let _=indexer.start_indexing().await; }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Erro ao executar aplicação Tauri")
        .run(move |app, event| {
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                use std::sync::atomic::Ordering;
                if shutdown_complete.load(Ordering::SeqCst) {
                    return;
                }
                // Manter o event loop livre durante a remoção e o WM_FONTCHANGE.
                // Bloquear aqui pode causar reentrada no loop nativo do Windows.
                api.prevent_exit();
                if !shutdown_started.swap(true, Ordering::SeqCst) {
                    let handle = app.clone();
                    let complete = Arc::clone(&shutdown_complete);
                    tauri::async_runtime::spawn(async move {
                        handle.state::<AppState>().activation.shutdown().await;
                        complete.store(true, Ordering::SeqCst);
                        handle.exit(0);
                    });
                }
            }
        });

    Ok(())
}
