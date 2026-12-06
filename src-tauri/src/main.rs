//! Letra — Gerenciador, editor e conversor de fontes para Windows
//! Núcleo em Rust (Tauri 2)

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod activation;
mod db;
mod indexer;
mod glyphs;
mod sidecar;
mod system;
mod online;
mod autotag;
mod trash;
mod docfonts;
mod sync;
mod shapes;
mod mcp_core;
mod mcp_setup;
#[cfg(test)]
mod perf_bench;

use std::sync::Arc;
use tauri::{Emitter, Manager};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

/// Argumento passado pelo início automático com o Windows.
const MINIMIZED_ARG: &str = "--minimized";

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Ícone na bandeja: abrir, desativar tudo e sair.
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir o Letra", true, None::<&str>)?;
    let deactivate = MenuItem::with_id(app, "deactivate_all", "Desativar todas as fontes", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &deactivate, &PredefinedMenuItem::separator(app)?, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Letra")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "deactivate_all" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let state = app.state::<AppState>();
                    if let Err(err) = state.activation.deactivate_all(&state.db).await {
                        tracing::error!("Erro ao desativar tudo: {}", err);
                    }
                    let _ = app.emit("activation-changed", ());
                });
            }
            // Passa pelo ExitRequested, que remove os registros antes de sair.
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

struct AppState {
    db: Arc<db::Database>,
    indexer: Arc<indexer::Indexer>,
    activation: Arc<activation::ActivationManager>,
    /// Cópia em memória da opção: o evento de fechar roda na thread da janela e não pode esperar o banco.
    close_to_tray: std::sync::atomic::AtomicBool,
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
    let close_to_tray = tauri::async_runtime::block_on(db.get_setting("close_to_tray"))
        .ok().flatten().as_deref() != Some("false");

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
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![MINIMIZED_ARG]),
        ))
        .manage(AppState {
            db,
            indexer,
            activation,
            close_to_tray: std::sync::atomic::AtomicBool::new(close_to_tray),
        })
        .invoke_handler(tauri::generate_handler![
            // App
            commands::get_version,
            commands::check_update,
            commands::install_update,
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
            commands::suggest_font_locations,
            commands::get_library_summary,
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
            commands::add_faces_to_collection,
            commands::trash_faces,
            commands::get_font_info,
            commands::mcp_state,
            commands::mcp_connect,
            commands::mcp_log,
            commands::mcp_open_claude_config,
            commands::mcp_test,
            commands::mcp_proposals,
            commands::mcp_decide,
            commands::document_fonts,
            commands::studio_kerning,
            commands::get_kern_edits,
            commands::set_kern_edit,
            commands::save_font_info_copy,
            commands::trash_duplicate_copies,
            commands::remove_face_from_collection,
            // Tags / Favorites
            commands::add_tag,
            commands::remove_tag,
            commands::list_tags,
            commands::set_face_tag,
            commands::list_face_tags,
            commands::rename_tag,
            commands::set_tag_color,
            commands::auto_tag_preview,
            commands::apply_auto_tags,
            commands::clear_auto_tags,
            commands::list_smart_collections,
            commands::save_smart_collection,
            commands::delete_smart_collection,
            commands::deactivate_all,
            commands::adobe_apps_running,
            commands::get_settings,
            commands::set_setting,
            commands::get_autostart,
            commands::set_autostart,
            commands::toggle_favorite,
            commands::set_favorites,
            // Health
            commands::health_lists,
            commands::online_catalog,
            commands::install_online_family,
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
            commands::get_font_details,
            commands::faces_supporting_text,
            // Studio / Glyph Editing
            commands::create_glyph_project,
            commands::get_glyph_project,
            commands::update_glyph_edit,
            commands::generate_edited_font,
            commands::list_glyph_projects,
            commands::delete_glyph_project,
            commands::get_glyph_edits,
            commands::delete_glyph_edit,
            commands::studio_glyphs,
            commands::studio_template_save,
            commands::studio_template_read,
            commands::activate_generated_font,
            commands::read_svg_dir,
            commands::write_svg_files,
            commands::clipboard_formats,
            commands::clipboard_svg,
            // Converter / Sidecar
            commands::convert_fonts,
            commands::cancel_conversion,
            // Online
            // DaFont
            commands::open_dafont_window,
            commands::import_dafont_zip,
            // System
            commands::confirm_dialog,
            commands::open_folder_dialog,
            commands::open_file_dialog,
            commands::save_file_dialog,
            commands::show_in_folder,
            commands::copy_to_clipboard,
            commands::sync_status,
            commands::sync_configure,
            commands::sync_now,
            commands::shapes_status,
            commands::shapes_build,
            commands::shapes_search,
            commands::read_image_file,
            commands::export_faces_zip,
        ])
        .setup(|app| {
            build_tray(app)?;
            // Aberto pelo Windows no login: fica só na bandeja.
            // Ajustes → "Iniciar escondido" (start_hidden, ligado por padrão) decide se fica só na bandeja.
            let start_hidden = {
                let db = Arc::clone(&app.state::<AppState>().db);
                tauri::async_runtime::block_on(db.get_setting("start_hidden")).ok().flatten().as_deref() != Some("false")
            };
            if !std::env::args().any(|a| a == MINIMIZED_ARG) || !start_hidden {
                show_main_window(app.handle());
            }
            let state=app.state::<AppState>();
            state.indexer.attach_app(app.handle().clone());
            let indexer=Arc::clone(&state.indexer);
            let activation=Arc::clone(&state.activation);
            let db=Arc::clone(&state.db);
            let handle=app.handle().clone();
            sync::spawn_loop(Arc::clone(&db),app.handle().clone());
            // Fora da thread principal: a janela abre sem esperar a restauração nem a varredura.
            tauri::async_runtime::spawn(async move {
                if let Err(err)=activation.restore_pinned(&db).await {
                    tracing::error!("Erro ao restaurar fontes fixadas: {}",err);
                }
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
        // Fechar a janela esconde na bandeja (as fontes continuam ativas), se a opção estiver ligada.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<AppState>().close_to_tray.load(std::sync::atomic::Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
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
