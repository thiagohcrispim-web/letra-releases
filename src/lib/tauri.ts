import { invoke, convertFileSrc } from '@tauri-apps/api/core'
import { listen, EventCallback, UnlistenFn } from '@tauri-apps/api/event'

export interface TauriError extends Error {
  code?: string
  __tauri_error?: true
}

export function isTauriError(error: unknown): error is TauriError {
  return error instanceof Error && '__tauri_error' in error
}

export async function invokeSafe<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    // Comandos Rust rejeitam com string, não com Error: registrar sempre.
    console.error(`[Tauri] ${command} falhou:`, error)
    throw error
  }
}

export function createEventListener<T>(event: string, handler: EventCallback<T>): Promise<UnlistenFn> {
  return listen<T>(event, handler)
}

export function toFileUrl(path: string): string {
  return convertFileSrc(path)
}

export const COMMANDS = {
  // App
  get_version: 'get_version',
  rename_tag: 'rename_tag',
  set_tag_color: 'set_tag_color',
  auto_tag_preview: 'auto_tag_preview',
  apply_auto_tags: 'apply_auto_tags',
  clear_auto_tags: 'clear_auto_tags',
  check_update: 'check_update',
  install_update: 'install_update',
  open_external: 'open_external',

  // Library / Indexing
  add_folder: 'add_folder',
  remove_folder: 'remove_folder',
  list_folders: 'list_folders',
  export_faces_zip: 'export_faces_zip',
  start_indexing: 'start_indexing',
  stop_indexing: 'stop_indexing',
  get_indexing_status: 'get_indexing_status',

  // Fonts / Faces
  list_families: 'list_families',
  list_faces: 'list_faces',
  list_library_faces: 'list_library_faces',
  suggest_font_locations: 'suggest_font_locations',
  get_library_summary: 'get_library_summary',
  get_face: 'get_face',
  search_faces: 'search_faces',
  search_face_ids: 'search_face_ids',
  set_favorites: 'set_favorites',
  set_face_tag: 'set_face_tag',
  list_face_tags: 'list_face_tags',
  list_smart_collections: 'list_smart_collections',
  save_smart_collection: 'save_smart_collection',
  delete_smart_collection: 'delete_smart_collection',
  deactivate_all: 'deactivate_all',
  adobe_apps_running: 'adobe_apps_running',
  get_settings: 'get_settings',
  set_setting: 'set_setting',
  get_autostart: 'get_autostart',
  set_autostart: 'set_autostart',

  // Activation
  activate_face: 'activate_face',
  deactivate_face: 'deactivate_face',
  activate_family: 'activate_family',
  document_fonts: 'document_fonts',
  studio_kerning: 'studio_kerning',
  get_kern_edits: 'get_kern_edits',
  set_kern_edit: 'set_kern_edit',
  deactivate_family: 'deactivate_family',
  activate_collection: 'activate_collection',
  deactivate_collection: 'deactivate_collection',
  get_active_faces: 'get_active_faces',
  list_activation_entries: 'list_activation_entries',
  import_activation_font: 'import_activation_font',
  pin_face: 'pin_face',
  unpin_face: 'unpin_face',

  // Collections
  create_collection: 'create_collection',
  add_faces_to_collection: 'add_faces_to_collection',
  trash_faces: 'trash_faces',
  get_font_info: 'get_font_info',
  mcp_state: 'mcp_state',
  mcp_connect: 'mcp_connect',
  mcp_log: 'mcp_log',
  mcp_open_claude_config: 'mcp_open_claude_config',
  mcp_test: 'mcp_test',
  mcp_proposals: 'mcp_proposals',
  mcp_decide: 'mcp_decide',
  save_font_info_copy: 'save_font_info_copy',
  trash_duplicate_copies: 'trash_duplicate_copies',
  update_collection: 'update_collection',
  delete_collection: 'delete_collection',
  list_collections: 'list_collections',
  add_face_to_collection: 'add_face_to_collection',
  remove_face_from_collection: 'remove_face_from_collection',

  // Tags / Favorites
  add_tag: 'add_tag',
  remove_tag: 'remove_tag',
  list_tags: 'list_tags',
  toggle_favorite: 'toggle_favorite',

  // Health
  health_lists: 'health_lists',
  find_duplicates: 'find_duplicates',
  find_conflicts: 'find_conflicts',
  list_corrupt: 'list_corrupt',
  list_missing: 'list_missing',
  remove_missing_face_references: 'remove_missing_face_references',
  get_health_report: 'get_health_report',
  ignore_duplicate_file: 'ignore_duplicate_file',
  reindex_face: 'reindex_face',
  show_face_in_folder: 'show_face_in_folder',
  restore_ignored_file: 'restore_ignored_file',
  list_ignored_files: 'list_ignored_files',
  export_health_report: 'export_health_report',
  list_import_history: 'list_import_history',
  get_imported_font_license: 'get_imported_font_license',

  // Preview / Glyphs
  get_font_details: 'get_font_details',
  faces_supporting_text: 'faces_supporting_text',

  // Studio / Glyph Editing
  create_glyph_project: 'create_glyph_project',
  get_glyph_project: 'get_glyph_project',
  update_glyph_edit: 'update_glyph_edit',
  generate_edited_font: 'generate_edited_font',
  list_glyph_projects: 'list_glyph_projects',
  delete_glyph_project: 'delete_glyph_project',
  get_glyph_edits: 'get_glyph_edits',
  delete_glyph_edit: 'delete_glyph_edit',
  studio_glyphs: 'studio_glyphs',
  studio_template_save: 'studio_template_save',
  studio_template_read: 'studio_template_read',
  activate_generated_font: 'activate_generated_font',
  read_svg_dir: 'read_svg_dir',
  write_svg_files: 'write_svg_files',
  clipboard_formats: 'clipboard_formats',
  clipboard_svg: 'clipboard_svg',

  // Converter / Sidecar
  convert_fonts: 'convert_fonts',
  cancel_conversion: 'cancel_conversion',

  // Online (Google Fonts, Fontsource)
  online_catalog: 'online_catalog',
  install_online_family: 'install_online_family',

  // DaFont
  open_dafont_window: 'open_dafont_window',
  import_dafont_zip: 'import_dafont_zip',

  // System
  open_folder_dialog: 'open_folder_dialog',
  open_file_dialog: 'open_file_dialog',
  confirm_dialog: 'confirm_dialog',
  save_file_dialog: 'save_file_dialog',
  show_in_folder: 'show_in_folder',
  copy_to_clipboard: 'copy_to_clipboard',
  // Sync (Fase 12)
  sync_status: 'sync_status',
  sync_configure: 'sync_configure',
  sync_now: 'sync_now',
  // Fonte por imagem (Fase 13)
  shapes_status: 'shapes_status',
  shapes_build: 'shapes_build',
  shapes_search: 'shapes_search',
  read_image_file: 'read_image_file',
} as const

export type CommandName = keyof typeof COMMANDS
