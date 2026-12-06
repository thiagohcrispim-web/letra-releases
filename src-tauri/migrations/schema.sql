-- Letra Database Schema
-- SQLite + FTS5 para busca rápida

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -32768; -- 32MB
PRAGMA temp_store = MEMORY;
PRAGMA foreign_keys = ON;

-- Pastas monitoradas
CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    path TEXT NOT NULL UNIQUE,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    watch INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_folders_path ON folders(path);

-- Arquivos de fonte encontrados
CREATE TABLE IF NOT EXISTS files (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_id INTEGER NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    path TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL,
    mtime INTEGER NOT NULL,
    hash TEXT NOT NULL, -- xxHash64 hex
    format TEXT NOT NULL, -- TTF, OTF, TTC, WOFF, WOFF2
    status TEXT NOT NULL DEFAULT 'ok', -- ok, corrupt, duplicate, missing
    error TEXT,
    indexed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_files_folder ON files(folder_id);
CREATE INDEX IF NOT EXISTS idx_files_hash ON files(hash);
CREATE INDEX IF NOT EXISTS idx_files_status ON files(status);

CREATE TABLE IF NOT EXISTS font_origins (
    path TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    license_hint TEXT NOT NULL DEFAULT 'Verificar licença',
    imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS import_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    archive_path TEXT,
    imported_count INTEGER NOT NULL,
    ignored_count INTEGER NOT NULL,
    variant TEXT,
    file_path TEXT,
    result TEXT,
    license_hint TEXT,
    official_url TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Faces (cada face em um arquivo, ex: .ttc pode ter várias)
CREATE TABLE IF NOT EXISTS faces (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    face_index INTEGER NOT NULL DEFAULT 0,

    -- Nomes
    family TEXT NOT NULL,
    subfamily TEXT NOT NULL,
    full_name TEXT NOT NULL,
    postscript_name TEXT NOT NULL,

    -- Classificação
    weight INTEGER NOT NULL DEFAULT 400, -- 100-900
    width INTEGER NOT NULL DEFAULT 100,  -- 50-200
    italic INTEGER NOT NULL DEFAULT 0,   -- boolean
    classification TEXT, -- serif, sans, script, display, mono, handwriting
    is_variable INTEGER NOT NULL DEFAULT 0,

    -- Métricas
    glyph_count INTEGER NOT NULL DEFAULT 0,

    -- Metadados
    designer TEXT,
    foundry TEXT,
    version TEXT,
    license TEXT,
    embedding_flags INTEGER, -- bits: installable, preview/print, editable, no-subsetting

    -- Suporte
    scripts TEXT NOT NULL DEFAULT '[]', -- JSON array: ["Latn", "Cyrl", ...]
    axes_json TEXT NOT NULL DEFAULT '{}', -- JSON: { "wght": {"min":100,"max":900,"default":400} }
    features_json TEXT NOT NULL DEFAULT '{}', -- JSON: { "liga": true, "kern": true, ... }

    status TEXT NOT NULL DEFAULT 'ok', -- ok, corrupt

    UNIQUE(file_id, face_index)
);

CREATE INDEX IF NOT EXISTS idx_faces_family ON faces(family);
CREATE INDEX IF NOT EXISTS idx_faces_postscript ON faces(postscript_name);
CREATE INDEX IF NOT EXISTS idx_faces_classification ON faces(classification);
CREATE INDEX IF NOT EXISTS idx_faces_variable ON faces(is_variable);
CREATE INDEX IF NOT EXISTS idx_faces_status ON faces(status);

-- Coleções do usuário
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#e87d1a',
    icon TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Fontes nas coleções (many-to-many)
CREATE TABLE IF NOT EXISTS collection_faces (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    face_id INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (collection_id, face_id)
);

-- Tags livres
CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS face_tags (
    face_id INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (face_id, tag_id)
);

-- Favoritos
CREATE TABLE IF NOT EXISTS favorites (
    face_id INTEGER PRIMARY KEY REFERENCES faces(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Ativações (para restaurar ao abrir)
CREATE TABLE IF NOT EXISTS activations (
    face_id INTEGER PRIMARY KEY REFERENCES faces(id) ON DELETE CASCADE,
    activated_at TEXT NOT NULL DEFAULT (datetime('now')),
    pinned INTEGER NOT NULL DEFAULT 0 -- boolean: fixada para restaurar na inicialização
);

-- Projetos de edição de glifos (Letra Studio)
CREATE TABLE IF NOT EXISTS glyph_projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_face_id INTEGER NOT NULL REFERENCES faces(id) ON DELETE CASCADE,
    new_family_name TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS glyph_edits (
    project_id INTEGER NOT NULL REFERENCES glyph_projects(id) ON DELETE CASCADE,
    glyph_id TEXT NOT NULL, -- ex: "gid65" ou "A"
    unicode INTEGER NOT NULL,
    path_data TEXT NOT NULL, -- SVG path data
    advance_width INTEGER NOT NULL,
    lsb INTEGER NOT NULL,
    edited_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (project_id, glyph_id)
);

-- Kerning ajustado no Studio (valor final do par; vai para a fonte gerada).
CREATE TABLE IF NOT EXISTS kern_edits (
    project_id INTEGER NOT NULL REFERENCES glyph_projects(id) ON DELETE CASCADE,
    left_glyph TEXT NOT NULL,
    right_glyph TEXT NOT NULL,
    value INTEGER NOT NULL,
    edited_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (project_id, left_glyph, right_glyph)
);

-- Views úteis
CREATE VIEW IF NOT EXISTS v_family_summary AS
SELECT
    f.family,
    COUNT(DISTINCT f.id) as face_count,
    COUNT(DISTINCT f.file_id) as file_count,
    GROUP_CONCAT(DISTINCT fi.format) as formats,
    MAX(f.is_variable) as has_variable,
    SUM(CASE WHEN a.face_id IS NOT NULL THEN 1 ELSE 0 END) as active_count,
    SUM(CASE WHEN fav.face_id IS NOT NULL THEN 1 ELSE 0 END) as favorite_count
FROM faces f
JOIN files fi ON fi.id = f.file_id
LEFT JOIN activations a ON f.id = a.face_id
LEFT JOIN favorites fav ON f.id = fav.face_id
WHERE f.status = 'ok'
GROUP BY f.family;

-- Coleções inteligentes: regras (busca + filtros) salvas em JSON e avaliadas ao vivo
CREATE TABLE IF NOT EXISTS smart_collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#e87d1a',
    rules_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Configurações do app (key-value)
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Inserir configurações padrão
INSERT OR IGNORE INTO settings (key, value) VALUES
    ('theme', 'system'),
    ('auto_start', 'false'),
    ('watch_folders', 'true'),
    ('lazy_preview', 'true'),
    ('show_adobe_warning', 'true'),
    ('close_to_tray', 'true');

-- Índice real de busca; manter sincronizado também para importações individuais.
CREATE VIRTUAL TABLE IF NOT EXISTS faces_fts USING fts5(
 family, full_name, designer, foundry, postscript_name, tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER IF NOT EXISTS faces_fts_insert AFTER INSERT ON faces BEGIN
 INSERT INTO faces_fts(rowid,family,full_name,designer,foundry,postscript_name)
 VALUES(new.id,new.family,new.full_name,new.designer,new.foundry,new.postscript_name);
END;
CREATE TRIGGER IF NOT EXISTS faces_fts_delete AFTER DELETE ON faces BEGIN
 DELETE FROM faces_fts WHERE rowid=old.id;
END;
CREATE TRIGGER IF NOT EXISTS faces_fts_update AFTER UPDATE ON faces BEGIN
 UPDATE faces_fts SET family=new.family,full_name=new.full_name,designer=new.designer,
 foundry=new.foundry,postscript_name=new.postscript_name WHERE rowid=new.id;
END;
INSERT INTO faces_fts(rowid,family,full_name,designer,foundry,postscript_name)
 SELECT id,family,full_name,designer,foundry,postscript_name FROM faces
 WHERE id NOT IN (SELECT rowid FROM faces_fts);

-- Fase 12: sync por pasta (Google Drive). Estado de cada item sincronizado (presente/apagado + hora).
CREATE TABLE IF NOT EXISTS sync_state (
    atom TEXT PRIMARY KEY,
    present INTEGER NOT NULL,
    value TEXT NOT NULL DEFAULT '',
    ts INTEGER NOT NULL,
    applied INTEGER NOT NULL DEFAULT 1 -- 0 = a fonte ainda não está nesta biblioteca
);
CREATE TABLE IF NOT EXISTS sync_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL);
INSERT OR IGNORE INTO sync_meta (k, v) VALUES ('dirty', 0);
CREATE TRIGGER IF NOT EXISTS sync_dirty_c_i AFTER INSERT ON collections BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_c_u AFTER UPDATE ON collections BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_c_d AFTER DELETE ON collections BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_cf_i AFTER INSERT ON collection_faces BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_cf_d AFTER DELETE ON collection_faces BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_t_i AFTER INSERT ON tags BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_t_u AFTER UPDATE ON tags BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_t_d AFTER DELETE ON tags BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_ft_i AFTER INSERT ON face_tags BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_ft_d AFTER DELETE ON face_tags BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_fav_i AFTER INSERT ON favorites BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;
CREATE TRIGGER IF NOT EXISTS sync_dirty_fav_d AFTER DELETE ON favorites BEGIN UPDATE sync_meta SET v = v + 1 WHERE k = 'dirty'; END;

-- Fase 13: desenho pequeno de A–Z, a–z, 0–9 de cada fonte (busca por imagem). Refeito se o arquivo mudar (hash).
CREATE TABLE IF NOT EXISTS font_shapes (
    face_id INTEGER PRIMARY KEY REFERENCES faces(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    data BLOB NOT NULL
);
