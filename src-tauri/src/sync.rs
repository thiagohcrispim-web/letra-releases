//! Fase 12 — Sync de coleções, tags e favoritos por uma pasta (ex.: Google Drive).
//!
//! Cada PC grava só o próprio arquivo `<pc>.letra-sync.json` (atômico) e lê o dos outros.
//! O estado é uma lista de "átomos" (uma coleção, uma fonte numa coleção, uma tag, um favorito),
//! cada um com presente/apagado e a hora da última mudança: vence a mais recente.
//! As fontes são reconhecidas pelo hash do arquivo (o caminho muda de um PC para outro), com
//! família + estilo como reserva. Arquivos de fonte nunca são tocados.

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

pub const FILE_SUFFIX: &str = ".letra-sync.json";
const SEP: char = '\t';

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Atom {
    pub present: bool,
    pub value: String,
    pub ts: i64,
}

#[derive(Debug, Serialize, Deserialize)]
struct SyncFile {
    version: u32,
    device: String,
    updated: i64,
    atoms: Vec<(String, bool, String, i64)>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub at: i64,
    /// Mudanças deste PC enviadas.
    pub sent: usize,
    /// Mudanças de outros PCs aplicadas aqui.
    pub received: usize,
    /// Fontes de outros PCs que esta biblioteca ainda não tem.
    pub pending: usize,
    pub devices: Vec<String>,
    pub error: Option<String>,
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Nome de arquivo seguro para o PC.
pub fn safe_device(name: &str) -> String {
    let s: String = name.trim().chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '-' }).collect();
    let s = s.trim_matches('-').to_string();
    if s.is_empty() { "pc".into() } else { s.chars().take(40).collect() }
}

pub fn default_device() -> String {
    safe_device(&std::env::var("COMPUTERNAME").unwrap_or_else(|_| "pc".into()).to_lowercase())
}

/// Fontes da biblioteca: chave por hash e por nome → face.
struct Faces {
    by_key: HashMap<String, i64>,
    by_name: HashMap<String, i64>,
    key_of: HashMap<i64, (String, String)>,
}

fn load_faces(conn: &Connection) -> Result<Faces> {
    let mut stmt = conn.prepare("SELECT f.id, fi.hash, f.face_index, f.family, f.subfamily FROM faces f JOIN files fi ON fi.id = f.file_id ORDER BY f.id")?;
    let mut faces = Faces { by_key: HashMap::new(), by_name: HashMap::new(), key_of: HashMap::new() };
    let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?)))?;
    for row in rows {
        let (id, hash, index, family, sub) = row?;
        let key = format!("h:{hash}:{index}");
        let name = format!("{}|{}", family.to_lowercase(), sub.to_lowercase());
        faces.by_key.entry(key.clone()).or_insert(id);
        faces.by_name.entry(name.clone()).or_insert(id);
        faces.key_of.insert(id, (key, name));
    }
    Ok(faces)
}

impl Faces {
    fn resolve(&self, key: &str, value: &str) -> Option<i64> {
        self.by_key.get(key).copied().or_else(|| {
            let v: serde_json::Value = serde_json::from_str(value).ok()?;
            self.by_name.get(v.get("n")?.as_str()?).copied()
        })
    }
}

/// Compara pelo conteúdo do JSON (espaços e ordem das chaves não contam).
fn same_value(a: &str, b: &str) -> bool {
    a == b || matches!((serde_json::from_str::<serde_json::Value>(a), serde_json::from_str::<serde_json::Value>(b)), (Ok(x), Ok(y)) if x == y)
}

fn member_value(name: &str) -> String { serde_json::json!({ "n": name }).to_string() }

/// Átomos de membro (fonte numa coleção/tag, favorito): só a presença conta, o valor é dica de nome.
fn is_member(atom: &str) -> bool { atom.starts_with("cm\t") || atom.starts_with("tm\t") || atom.starts_with("f\t") }

/// O estado atual da biblioteca, em átomos (sem hora).
fn snapshot(conn: &Connection, faces: &Faces) -> Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    let mut stmt = conn.prepare("SELECT id, name, color, icon FROM collections ORDER BY id")?;
    let mut names: HashMap<i64, String> = HashMap::new();
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?)))? {
        let (id, name, color, icon) = row?;
        let atom = format!("c{SEP}{name}");
        if out.contains_key(&atom) { continue; } // nomes repetidos: vale a primeira
        names.insert(id, name);
        out.insert(atom, serde_json::json!({ "color": color, "icon": icon }).to_string());
    }
    let mut stmt = conn.prepare("SELECT collection_id, face_id FROM collection_faces")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
        let (cid, fid) = row?;
        if let (Some(name), Some((key, n))) = (names.get(&cid), faces.key_of.get(&fid)) {
            out.insert(format!("cm{SEP}{name}{SEP}{key}"), member_value(n));
        }
    }
    let mut stmt = conn.prepare("SELECT id, name, color FROM tags")?;
    let mut tags: HashMap<i64, String> = HashMap::new();
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?)))? {
        let (id, name, color) = row?;
        out.insert(format!("t{SEP}{name}"), serde_json::json!({ "color": color }).to_string());
        tags.insert(id, name);
    }
    // Tags automáticas (pasta/conteúdo) cada PC gera sozinho: não viajam.
    let mut stmt = conn.prepare("SELECT tag_id, face_id FROM face_tags WHERE auto = 0")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
        let (tid, fid) = row?;
        if let (Some(name), Some((key, n))) = (tags.get(&tid), faces.key_of.get(&fid)) {
            out.insert(format!("tm{SEP}{name}{SEP}{key}"), member_value(n));
        }
    }
    let mut stmt = conn.prepare("SELECT face_id FROM favorites")?;
    for row in stmt.query_map([], |r| r.get::<_, i64>(0))? {
        if let Some((key, n)) = faces.key_of.get(&row?) { out.insert(format!("f{SEP}{key}"), member_value(n)); }
    }
    Ok(out)
}

fn collection_id(conn: &Connection, name: &str, create: bool) -> Result<Option<i64>> {
    if let Some(id) = conn.query_row("SELECT id FROM collections WHERE name = ? ORDER BY id LIMIT 1", [name], |r| r.get(0)).optional()? { return Ok(Some(id)); }
    if !create { return Ok(None); }
    conn.execute("INSERT INTO collections (name) VALUES (?)", [name])?;
    Ok(Some(conn.last_insert_rowid()))
}

fn tag_id(conn: &Connection, name: &str, create: bool) -> Result<Option<i64>> {
    if create { conn.execute("INSERT OR IGNORE INTO tags (name) VALUES (?)", [name])?; }
    Ok(conn.query_row("SELECT id FROM tags WHERE name = ?", [name], |r| r.get(0)).optional()?)
}

/// Aplica um átomo vindo de outro PC. `false` = a fonte ainda não está nesta biblioteca (pendente).
fn apply(conn: &Connection, faces: &Faces, atom: &str, a: &Atom) -> Result<bool> {
    let parts: Vec<&str> = atom.split(SEP).collect();
    let v: serde_json::Value = serde_json::from_str(&a.value).unwrap_or(serde_json::Value::Null);
    let s = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::to_string);
    match parts.as_slice() {
        ["c", name] => {
            if a.present {
                let id = collection_id(conn, name, true)?.unwrap_or_default();
                conn.execute("UPDATE collections SET color = COALESCE(?, color), icon = ? WHERE id = ?", params![s("color"), s("icon"), id])?;
            } else {
                conn.execute("DELETE FROM collections WHERE name = ?", [name])?;
            }
        }
        ["t", name] => {
            if a.present {
                let id = tag_id(conn, name, true)?.unwrap_or_default();
                conn.execute("UPDATE tags SET color = ? WHERE id = ?", params![s("color"), id])?;
            } else {
                conn.execute("DELETE FROM tags WHERE name = ?", [name])?;
            }
        }
        ["cm", name, key] => {
            let Some(face) = faces.resolve(key, &a.value) else { return Ok(!a.present) };
            if a.present {
                let cid = collection_id(conn, name, true)?.unwrap_or_default();
                conn.execute("INSERT OR IGNORE INTO collection_faces (collection_id, face_id) VALUES (?, ?)", params![cid, face])?;
            } else if let Some(cid) = collection_id(conn, name, false)? {
                conn.execute("DELETE FROM collection_faces WHERE collection_id = ? AND face_id = ?", params![cid, face])?;
            }
        }
        ["tm", name, key] => {
            let Some(face) = faces.resolve(key, &a.value) else { return Ok(!a.present) };
            if a.present {
                let tid = tag_id(conn, name, true)?.unwrap_or_default();
                conn.execute("INSERT OR IGNORE INTO face_tags (face_id, tag_id) VALUES (?, ?)", params![face, tid])?;
            } else if let Some(tid) = tag_id(conn, name, false)? {
                conn.execute("DELETE FROM face_tags WHERE face_id = ? AND tag_id = ?", params![face, tid])?;
            }
        }
        ["f", key] => {
            let Some(face) = faces.resolve(key, &a.value) else { return Ok(!a.present) };
            if a.present { conn.execute("INSERT OR IGNORE INTO favorites (face_id) VALUES (?)", [face])?; }
            else { conn.execute("DELETE FROM favorites WHERE face_id = ?", [face])?; }
        }
        _ => {} // átomo de versão futura: ignora
    }
    Ok(true)
}

fn rank(atom: &str) -> u8 { if atom.starts_with("c\t") || atom.starts_with("t\t") { 0 } else { 1 } }

/// Lê os arquivos dos outros PCs (arquivo quebrado ou a meio caminho do Drive: pula).
type Remote = Vec<(String, HashMap<String, Atom>)>;

fn read_others(folder: &Path, device: &str) -> (Remote, Vec<String>) {
    let mut out = Vec::new();
    let mut names = Vec::new();
    let Ok(dir) = std::fs::read_dir(folder) else { return (out, names) };
    for entry in dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(dev) = name.strip_suffix(FILE_SUFFIX) else { continue };
        if dev.eq_ignore_ascii_case(device) { continue; }
        let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
        let Ok(file) = serde_json::from_str::<SyncFile>(&text) else { continue };
        names.push(file.device.clone());
        out.push((file.device, file.atoms.into_iter().map(|(k, p, v, ts)| (k, Atom { present: p, value: v, ts })).collect()));
    }
    (out, names)
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes).with_context(|| format!("Não deu para gravar {}", tmp.display()))?;
    std::fs::rename(&tmp, path).with_context(|| format!("Não deu para gravar {}", path.display()))?;
    Ok(())
}

/// Uma rodada completa: registra mudanças locais, aplica as dos outros e grava o arquivo deste PC.
pub fn sync_once(conn: &Connection, folder: &Path, device: &str, now: i64) -> Result<Report> {
    std::fs::create_dir_all(folder).with_context(|| format!("Pasta de sync indisponível: {}", folder.display()))?;
    let tx = conn.unchecked_transaction()?;
    let faces = load_faces(&tx)?;
    let local = snapshot(&tx, &faces)?;

    let mut state: HashMap<String, (Atom, bool)> = HashMap::new();
    {
        let mut stmt = tx.prepare("SELECT atom, present, value, ts, applied FROM sync_state")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, Atom { present: r.get(1)?, value: r.get(2)?, ts: r.get(3)? }, r.get::<_, bool>(4)?)))? {
            let (k, a, applied) = row?;
            state.insert(k, (a, applied));
        }
    }
    // Mesma fonte com hash diferente em cada PC (casou pelo nome): usa a chave que já circula.
    let mut known: HashMap<(String, i64), String> = HashMap::new();
    for (k, (a, _)) in &state {
        if !is_member(k) { continue; }
        if let Some((prefix, key)) = k.rsplit_once(SEP) {
            if let Some(face) = faces.resolve(key, &a.value) { known.entry((prefix.to_string(), face)).or_insert_with(|| k.clone()); }
        }
    }
    let local: HashMap<String, String> = local.into_iter().map(|(k, v)| {
        if is_member(&k) {
            if let Some((prefix, key)) = k.rsplit_once(SEP) {
                if let Some(face) = faces.by_key.get(key) {
                    if let Some(alias) = known.get(&(prefix.to_string(), *face)) { return (alias.clone(), v); }
                }
            }
        }
        (k, v)
    }).collect();
    let mut changed: Vec<String> = Vec::new();
    let mut report = Report { at: now, ..Default::default() };

    // 1. Mudanças feitas aqui desde a última rodada.
    for (atom, value) in &local {
        match state.get_mut(atom) {
            Some((a, applied)) if a.present && (is_member(atom) || same_value(&a.value, value)) => { if !*applied { *applied = true; changed.push(atom.clone()); } }
            Some((a, applied)) => { *a = Atom { present: true, value: value.clone(), ts: now }; *applied = true; changed.push(atom.clone()); report.sent += 1; }
            None => { state.insert(atom.clone(), (Atom { present: true, value: value.clone(), ts: now }, true)); changed.push(atom.clone()); report.sent += 1; }
        }
    }
    for (atom, (a, applied)) in state.iter_mut() {
        // Pendente (fonte ainda não chegou) não conta como apagado.
        if a.present && *applied && !local.contains_key(atom) {
            // A fonte saiu desta biblioteca (pasta removida): fica pendente aqui, sem apagar no outro PC.
            if is_member(atom) && atom.rsplit(SEP).next().is_some_and(|key| faces.resolve(key, &a.value).is_none()) {
                *applied = false; changed.push(atom.clone()); continue;
            }
            a.present = false; a.ts = now; changed.push(atom.clone()); report.sent += 1;
        }
    }

    // 2. Mudanças dos outros PCs: vence a mais recente.
    let (others, devices) = read_others(folder, device);
    report.devices = devices;
    let mut incoming: HashMap<String, Atom> = HashMap::new();
    for (_, atoms) in others {
        for (k, a) in atoms {
            let newer_than_local = state.get(&k).is_none_or(|(s, _)| a.ts > s.ts);
            let newer_than_other = incoming.get(&k).is_none_or(|b| a.ts > b.ts);
            if newer_than_local && newer_than_other { incoming.insert(k, a); }
        }
    }
    let mut keys: Vec<String> = incoming.keys().cloned().collect();
    keys.sort_by_key(|k| rank(k));
    for k in keys {
        let a = incoming.remove(&k).unwrap_or_else(|| Atom { present: false, value: String::new(), ts: 0 });
        let had = local.contains_key(&k);
        let ok = apply(&tx, &faces, &k, &a)?;
        if had != a.present && ok { report.received += 1; }
        state.insert(k.clone(), (a, ok));
        changed.push(k);
    }
    // Pendentes de antes: a fonte pode ter chegado agora.
    for (k, (a, applied)) in state.iter_mut() {
        if a.present && !*applied && !changed.contains(k) && apply(&tx, &faces, k, a)? {
            *applied = true; changed.push(k.clone()); report.received += 1;
        }
    }
    report.pending = state.values().filter(|(a, applied)| a.present && !applied).count();

    {
        let mut up = tx.prepare("INSERT INTO sync_state (atom, present, value, ts, applied) VALUES (?, ?, ?, ?, ?) ON CONFLICT(atom) DO UPDATE SET present = excluded.present, value = excluded.value, ts = excluded.ts, applied = excluded.applied")?;
        changed.sort(); changed.dedup();
        for k in &changed {
            if let Some((a, applied)) = state.get(k) { up.execute(params![k, a.present, a.value, a.ts, applied])?; }
        }
    }
    tx.commit()?;

    // 3. Arquivo deste PC (tudo, inclusive apagados, para o outro lado saber).
    let mut atoms: Vec<(String, bool, String, i64)> = state.into_iter().map(|(k, (a, _))| (k, a.present, a.value, a.ts)).collect();
    atoms.sort_by(|a, b| a.0.cmp(&b.0));
    let file = SyncFile { version: 1, device: device.to_string(), updated: now, atoms };
    write_atomic(&folder.join(format!("{device}{FILE_SUFFIX}")), &serde_json::to_vec(&file)?)?;
    Ok(report)
}

/// Contador que os gatilhos do banco sobem a cada mudança em coleções, tags e favoritos.
pub fn dirty_counter(conn: &Connection) -> i64 {
    conn.query_row("SELECT v FROM sync_meta WHERE k = 'dirty'", [], |r| r.get(0)).unwrap_or(0)
}

/// Hora de modificação dos arquivos dos outros PCs (para saber quando relê-los).
pub fn others_fingerprint(folder: &Path, device: &str) -> Vec<(String, u128)> {
    let mut out = Vec::new();
    if let Ok(dir) = std::fs::read_dir(folder) {
        for e in dir.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.ends_with(FILE_SUFFIX) || name.eq_ignore_ascii_case(&format!("{device}{FILE_SUFFIX}")) { continue; }
            let t = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_millis()).unwrap_or(0);
            out.push((name, t));
        }
    }
    out.sort();
    out
}

#[derive(Debug, Clone)]
pub struct Config { pub enabled: bool, pub folder: Option<PathBuf>, pub device: String }

pub fn read_config(conn: &Connection) -> Config {
    let get = |k: &str| conn.query_row("SELECT value FROM settings WHERE key = ?", [k], |r| r.get::<_, String>(0)).ok();
    Config {
        enabled: get("sync_enabled").as_deref() == Some("true"),
        folder: get("sync_folder").filter(|s| !s.trim().is_empty()).map(PathBuf::from),
        device: get("sync_device").map(|d| safe_device(&d)).unwrap_or_else(default_device),
    }
}

/// Último resultado, para a tela de Ajustes.
pub fn last_report() -> &'static Mutex<Option<Report>> {
    static LAST: OnceLock<Mutex<Option<Report>>> = OnceLock::new();
    LAST.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(include_str!("../migrations/schema.sql")).unwrap();
        let _ = conn.execute("ALTER TABLE tags ADD COLUMN color TEXT", []);
        let _ = conn.execute("ALTER TABLE face_tags ADD COLUMN auto INTEGER NOT NULL DEFAULT 0", []);
        conn.execute("INSERT INTO folders (path) VALUES ('X')", []).unwrap();
        conn
    }
    /// Mesma fonte (mesmo hash) em caminhos diferentes em cada PC.
    fn font(conn: &Connection, path: &str, hash: &str, family: &str) -> i64 {
        conn.execute("INSERT INTO files (folder_id, path, size, mtime, hash, format) VALUES (1, ?, 1, 1, ?, 'TTF')", params![path, hash]).unwrap();
        let file = conn.last_insert_rowid();
        conn.execute("INSERT INTO faces (file_id, family, subfamily, full_name, postscript_name) VALUES (?, ?, 'Regular', ?, ?)", params![file, family, family, family]).unwrap();
        conn.last_insert_rowid()
    }
    fn names(conn: &Connection, sql: &str) -> Vec<String> {
        let mut s = conn.prepare(sql).unwrap();
        s.query_map([], |r| r.get::<_, String>(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn colecao_viaja_apaga_e_fica_pendente() {
        let dir = std::env::temp_dir().join(format!("letra-sync-{}", now_ms()));
        let a = db();
        let b = db();
        let a1 = font(&a, "C:/casa/Roboto.ttf", "aa", "Roboto");
        font(&a, "C:/casa/Inter.ttf", "bb", "Inter");
        let b1 = font(&b, "G:/agencia/fontes/Roboto.ttf", "aa", "Roboto"); // mesmo hash, outro caminho
        let b2 = font(&b, "G:/agencia/Inter-copia.ttf", "zz", "Inter"); // hash diferente: casa pelo nome

        a.execute("INSERT INTO collections (name, color) VALUES ('Cliente X', '#ff0000')", []).unwrap();
        a.execute("INSERT INTO collection_faces (collection_id, face_id) SELECT 1, id FROM faces", []).unwrap();
        a.execute("INSERT INTO favorites (face_id) VALUES (?)", [a1]).unwrap();
        a.execute("INSERT INTO tags (name, color) VALUES ('logo', '#00ff00')", []).unwrap();
        a.execute("INSERT INTO face_tags (face_id, tag_id) VALUES (?, 1)", [a1]).unwrap();

        let r = sync_once(&a, &dir, "casa", 1000).unwrap();
        assert!(r.sent >= 5);
        let r = sync_once(&b, &dir, "agencia", 2000).unwrap();
        assert_eq!(r.devices, vec!["casa".to_string()]);
        assert_eq!(names(&b, "SELECT name || color FROM collections"), vec!["Cliente X#ff0000"]);
        let mut members: Vec<i64> = b.prepare("SELECT face_id FROM collection_faces ORDER BY face_id").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        members.sort();
        assert_eq!(members, vec![b1, b2]);
        assert_eq!(b.query_row("SELECT face_id FROM favorites", [], |r| r.get::<_, i64>(0)).unwrap(), b1);
        assert_eq!(names(&b, "SELECT t.name FROM face_tags ft JOIN tags t ON t.id = ft.tag_id"), vec!["logo"]);

        // Segunda rodada sem mudança: nada vai nem volta (sem pingue-pongue).
        let r = sync_once(&b, &dir, "agencia", 2500).unwrap();
        assert_eq!((r.sent, r.received), (0, 0));
        let r = sync_once(&a, &dir, "casa", 2600).unwrap();
        assert_eq!((r.sent, r.received), (0, 0));

        // Apagar no B some no A.
        b.execute("DELETE FROM collections WHERE name = 'Cliente X'", []).unwrap();
        sync_once(&b, &dir, "agencia", 3000).unwrap();
        let r = sync_once(&a, &dir, "casa", 4000).unwrap();
        assert!(r.received >= 1);
        assert!(names(&a, "SELECT name FROM collections").is_empty());

        // Fonte que o B não tem: fica pendente e entra quando aparecer.
        let a3 = font(&a, "C:/casa/Lora.ttf", "cc", "Lora");
        a.execute("INSERT INTO favorites (face_id) VALUES (?)", [a3]).unwrap();
        sync_once(&a, &dir, "casa", 5000).unwrap();
        let r = sync_once(&b, &dir, "agencia", 6000).unwrap();
        assert_eq!(r.pending, 1);
        let r = sync_once(&b, &dir, "agencia", 6500).unwrap(); // continua pendente, não vira "apagado"
        assert_eq!((r.pending, r.sent), (1, 0));
        let b3 = font(&b, "G:/agencia/Lora.ttf", "cc", "Lora");
        let r = sync_once(&b, &dir, "agencia", 7000).unwrap();
        assert_eq!(r.pending, 0);
        assert!(b.query_row("SELECT 1 FROM favorites WHERE face_id = ?", [b3], |r| r.get::<_, i64>(0)).is_ok());

        // Mudança mais recente vence (cor da tag).
        a.execute("UPDATE tags SET color = '#111111'", []).unwrap();
        sync_once(&a, &dir, "casa", 8000).unwrap();
        b.execute("UPDATE tags SET color = '#222222'", []).unwrap();
        sync_once(&b, &dir, "agencia", 9000).unwrap();
        sync_once(&a, &dir, "casa", 9500).unwrap();
        assert_eq!(names(&a, "SELECT color FROM tags"), vec!["#222222"]);

        // Tags automáticas não viajam.
        a.execute("INSERT INTO tags (name) VALUES ('03 Script')", []).unwrap();
        a.execute("INSERT INTO face_tags (face_id, tag_id, auto) SELECT ?, id, 1 FROM tags WHERE name = '03 Script'", [a3]).unwrap();
        sync_once(&a, &dir, "casa", 10000).unwrap();
        sync_once(&b, &dir, "agencia", 11000).unwrap();
        assert_eq!(b.query_row("SELECT count(*) FROM face_tags ft JOIN tags t ON t.id = ft.tag_id WHERE t.name = '03 Script'", [], |r| r.get::<_, i64>(0)).unwrap(), 0);

        // Gatilhos marcam mudança.
        let before = dirty_counter(&b);
        b.execute("INSERT INTO favorites (face_id) VALUES (?)", [b2]).unwrap();
        assert!(dirty_counter(&b) > before);
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// Roda uma rodada se o sync estiver ligado. Avisa a interface quando algo chegou.
pub async fn run(db: &crate::db::Database, app: Option<&tauri::AppHandle>) -> Result<Option<Report>> {
    let report = db.with_connection(|conn| {
        let cfg = read_config(conn);
        let (true, Some(folder)) = (cfg.enabled, cfg.folder) else { return Ok(None) };
        Ok(Some(match sync_once(conn, &folder, &cfg.device, now_ms()) {
            Ok(r) => r,
            Err(e) => Report { at: now_ms(), error: Some(format!("{e:#}")), ..Default::default() },
        }))
    }).await?;
    if let Some(r) = &report {
        if let Ok(mut last) = last_report().lock() { *last = Some(r.clone()); }
        if let Some(app) = app {
            use tauri::Emitter;
            let _ = app.emit("sync-changed", r.clone());
        }
    }
    Ok(report)
}

type Probe = (i64, Vec<(String, u128)>, String);

fn probe_state(conn: &Connection) -> Result<Option<Probe>> {
    let cfg = read_config(conn);
    Ok(match (cfg.enabled, cfg.folder) {
        (true, Some(folder)) => Some((dirty_counter(conn), others_fingerprint(&folder, &cfg.device), format!("{}|{}", folder.display(), cfg.device))),
        _ => None,
    })
}

/// Laço leve: a cada 3 s olha o contador de mudanças e os arquivos dos outros PCs; só sincroniza se algo mudou.
pub fn spawn_loop(db: std::sync::Arc<crate::db::Database>, app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut seen: Option<Probe> = None;
        loop {
            let probe = db.with_connection(probe_state).await.ok().flatten();
            if let Some(now) = probe {
                if seen.as_ref() != Some(&now) {
                    // Espera um pouco para juntar mudanças seguidas (ex.: arrastar 30 fontes).
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    if let Err(e) = run(&db, Some(&app)).await { tracing::warn!("Sync: {e:#}"); }
                    if let Ok(Some(after)) = db.with_connection(probe_state).await { seen = Some(after); }
                }
            } else {
                seen = None;
            }
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        }
    });
}
