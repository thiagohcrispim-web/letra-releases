//! Varredura e parse fora da interface; persistência transacional e cache incremental.
use anyhow::{Context, Result};
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use rayon::prelude::*;
use rusqlite::params;
use std::{collections::{HashMap, HashSet}, path::{Path, PathBuf}, sync::{Arc, Mutex, atomic::{AtomicBool,Ordering}}, time::UNIX_EPOCH};
use tauri::Emitter;
use crate::db::{Database, FontFace};
use read_fonts::{TableProvider, types::NameId};

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct IndexingStatus {
    pub running: bool,
    pub total_files: usize,
    pub processed_files: usize,
    pub parsed_files: usize,
    pub skipped_files: usize,
    pub cancelled: bool,
    pub current_file: Option<String>,
    pub errors: Vec<String>,
    /// Últimas famílias lidas (até 12), para a tela da primeira abertura mostrar ao vivo.
    pub recent_families: Vec<String>,
}

pub struct Indexer {
    db: Arc<Database>,
    status: tokio::sync::RwLock<IndexingStatus>,
    watchers: Mutex<Vec<RecommendedWatcher>>,
    app: Mutex<Option<tauri::AppHandle>>,
    cancel: AtomicBool,
    rescan: AtomicBool,
}

pub(crate) struct ParsedFile {
    folder_id: i64, pub(crate) path: String, size: i64, mtime: i64, hash: String,
    format: String, faces: Vec<FontFace>, pub(crate) error: Option<String>,
}

impl Indexer {
    pub fn new(db: Arc<Database>) -> Self {
        Self { db, status: Default::default(), watchers: Default::default(), app: Default::default(), cancel: AtomicBool::new(false), rescan: AtomicBool::new(false) }
    }
    pub fn attach_app(&self, app: tauri::AppHandle) { *self.app.lock().unwrap() = Some(app); }
    pub async fn get_status(&self) -> IndexingStatus { self.status.read().await.clone() }
    async fn emit(&self) {
        let status = self.get_status().await;
        if let Some(app) = self.app.lock().unwrap().as_ref() { let _ = app.emit("indexing-progress", status); }
    }
    /// Indexa todas as pastas cadastradas. Se já estiver rodando, agenda uma nova passada.
    pub async fn start_indexing(self: &Arc<Self>) -> Result<()> {
        let mut status = self.status.write().await;
        if status.running { self.rescan.store(true, Ordering::SeqCst); return Ok(()); }
        *status = IndexingStatus { running: true, ..Default::default() };
        self.cancel.store(false, Ordering::SeqCst);
        self.rescan.store(false, Ordering::SeqCst);
        drop(status);
        self.emit().await;
        let this = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                if let Err(err) = this.run_once().await {
                    this.status.write().await.errors.push(err.to_string());
                }
                let mut status = this.status.write().await;
                if !this.cancel.load(Ordering::SeqCst) && this.rescan.swap(false,Ordering::SeqCst) {
                    *status = IndexingStatus { running: true, ..Default::default() };
                    continue;
                }
                status.running = false;
                status.cancelled = this.cancel.load(Ordering::SeqCst);
                status.current_file = None;
                drop(status);
                this.emit().await;
                break;
            }
        });
        Ok(())
    }
    pub async fn cancel_indexing(&self) { self.cancel.store(true,Ordering::SeqCst); }

    async fn run_once(&self) -> Result<()> {
        self.db.with_connection(|conn| {
            let current:Option<String>=conn.query_row("SELECT value FROM settings WHERE key='parser_version'",[],|r|r.get(0)).ok();
            if current.as_deref()!=Some(PARSER_VERSION) {
                conn.execute("UPDATE files SET mtime=-1 WHERE status IN ('ok','duplicate')",[])?;
                conn.execute("INSERT INTO settings(key,value) VALUES('parser_version',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')",[PARSER_VERSION])?;
            }
            Ok(())
        }).await?;
        let folders = self.db.list_folders().await?;
        let snapshot = self.db.with_connection(|conn| {
            let mut stmt = conn.prepare("SELECT path,size,mtime,status FROM files")?;
            let rows = stmt.query_map([],|r| Ok((r.get::<_,String>(0)?,(r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,String>(3)?))))?;
            Ok(rows.collect::<std::result::Result<HashMap<_,_>,_>>()?)
        }).await?;
        let (paths, scanned, scan_errors) = tokio::task::spawn_blocking(move || {
            let mut paths = Vec::new(); let mut seen = HashSet::new(); let mut scanned = Vec::new(); let mut errors = Vec::new();
            for folder in folders {
                let root = PathBuf::from(folder.path);
                if root.exists() && std::fs::read_dir(&root).is_err() { errors.push(format!("Sem acesso à pasta {}",root.display())); continue; }
                let mut complete = true;
                for entry in walkdir::WalkDir::new(&root).follow_links(false) {
                    match entry {
                        Ok(entry) if entry.file_type().is_file() && is_font(entry.path()) => {
                            match std::fs::canonicalize(entry.path()) {
                                Ok(path) if seen.insert(path.clone()) => paths.push((folder.id,path)),
                                Ok(_) => {}, Err(err) => { complete=false; errors.push(err.to_string()); }
                            }
                        }
                        Err(err) if root.exists() => { complete=false; errors.push(err.to_string()); }, _=>{}
                    }
                }
                if complete { scanned.push(folder.id); }
            }
            paths.sort_by(|a,b|a.1.cmp(&b.1));
            (paths, scanned, errors)
        }).await?;
        {
            let mut status = self.status.write().await;
            status.total_files=paths.len(); status.errors=scan_errors.into_iter().take(100).collect();
        }
        self.emit().await;
        let mut seen = HashSet::new();
        for batch in paths.chunks(256) {
            if self.cancel.load(Ordering::SeqCst) { return Ok(()); }
            let mut changed=Vec::new(); let mut skipped=0;
            for (folder_id,path) in batch {
                let key = path.to_string_lossy().into_owned(); seen.insert(key.clone());
                let stamp = file_stamp(path);
                let unchanged = stamp.as_ref().ok().zip(snapshot.get(&key)).map(|((size,mtime),(old_size,old_mtime,status))| size==old_size && mtime==old_mtime && matches!(status.as_str(),"ok"|"duplicate"|"ignored"|"corrupt")).unwrap_or(false);
                if unchanged { skipped+=1; } else { changed.push((*folder_id,path.clone())); }
            }
            let parsed=tokio::task::spawn_blocking(move || changed.par_iter().map(|(folder,path)| {
                // Não deixar um panic de parser interromper toda a biblioteca.
                std::panic::catch_unwind(|| parse_file(*folder,path)).unwrap_or_else(|_| failed_file(*folder,path,"Falha inesperada ao ler a fonte".into()))
            }).collect::<Vec<_>>()).await?;
            let count=parsed.len();
            let recent:Vec<String>=parsed.iter().flat_map(|p|p.faces.iter().map(|f|f.family.clone())).filter(|f|!f.is_empty()).collect();
            let errors:Vec<_>=parsed.iter().filter_map(|p|p.error.as_ref().map(|e|format!("{}: {}",p.path,e))).collect();
            persist_files(&self.db, parsed).await?;
            {
                let mut status=self.status.write().await;
                status.processed_files+=batch.len(); status.parsed_files+=count; status.skipped_files+=skipped;
                status.current_file=batch.last().map(|(_,p)|p.to_string_lossy().into_owned());
                let remaining=100usize.saturating_sub(status.errors.len()); status.errors.extend(errors.into_iter().take(remaining));
                for family in recent { if !status.recent_families.contains(&family) { status.recent_families.push(family); } }
                let extra=status.recent_families.len().saturating_sub(12); status.recent_families.drain(..extra);
            }
            self.emit().await;
        }
        if self.cancel.load(Ordering::SeqCst) { return Ok(()); }
        // Ausência mantém IDs e vínculos, sem apagar arquivos ou registros do usuário.
        self.db.with_transaction(move |tx| {
            let mut stmt=tx.prepare("SELECT id,path,folder_id FROM files")?;
            let files=stmt.query_map([],|r|Ok((r.get::<_,i64>(0)?,r.get::<_,String>(1)?,r.get::<_,i64>(2)?)))?.collect::<std::result::Result<Vec<_>,_>>()?;
            drop(stmt);
            for (id,path,folder) in files {
                if scanned.contains(&folder) && !seen.contains(&path) {
                    tx.execute("UPDATE files SET status='missing',error='Arquivo não encontrado' WHERE id=?",[id])?;
                    tx.execute("UPDATE faces SET status='missing' WHERE file_id=?",[id])?;
                }
            }
            tx.execute("UPDATE files SET status=CASE WHEN id=(SELECT min(f.id) FROM files f WHERE f.hash=files.hash AND f.status IN ('ok','duplicate')) THEN 'ok' ELSE 'duplicate' END WHERE status IN ('ok','duplicate')",[])?;
            Ok(())
        }).await?;
        Ok(())
    }

    pub async fn start_watching(self:&Arc<Self>, folders:Vec<PathBuf>) -> Result<()> {
        self.stop_watching().await;
        if folders.is_empty(){return Ok(());}
        let (tx,mut rx)=tokio::sync::mpsc::channel(128);
        let mut watcher=RecommendedWatcher::new(move |event:notify::Result<notify::Event>| {
            if let Ok(event)=event {
                if !matches!(event.kind,notify::EventKind::Access(_)) && event.paths.iter().any(|p|is_font(p)||p.extension().is_none()) {
                    let _=tx.try_send(());
                }
            }
        },Config::default())?;
        for folder in folders {
            if let Err(err)=watcher.watch(&folder,RecursiveMode::Recursive) { tracing::warn!("Não foi possível monitorar {}: {}",folder.display(),err); }
        }
        self.watchers.lock().unwrap().push(watcher);
        let weak=Arc::downgrade(self);
        tokio::spawn(async move {
            while rx.recv().await.is_some() {
                tokio::time::sleep(std::time::Duration::from_millis(350)).await;
                while rx.try_recv().is_ok(){}
                let Some(this)=weak.upgrade() else {break;};
                let _=this.start_indexing().await;
            }
        });
        Ok(())
    }
    pub async fn stop_watching(&self){self.watchers.lock().unwrap().clear();}
}

/// Grava arquivos e faces numa única transação.
pub(crate) async fn persist_files(db:&Database, parsed:Vec<ParsedFile>) -> Result<()> {
        db.with_transaction(move |tx| {
            for file in parsed {
                let status=if file.error.is_some(){"corrupt"}else{"ok"};
                tx.execute("INSERT INTO files(folder_id,path,size,mtime,hash,format,status,error) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime=excluded.mtime,hash=excluded.hash,format=excluded.format,status=excluded.status,error=excluded.error,indexed_at=datetime('now')",params![file.folder_id,file.path,file.size,file.mtime,file.hash,file.format,status,file.error])?;
                let id:i64=tx.query_row("SELECT id FROM files WHERE path=?",[&file.path],|r|r.get(0))?;
                if file.error.is_some() { tx.execute("UPDATE faces SET status='corrupt' WHERE file_id=?",[id])?; continue; }
                tx.execute("UPDATE faces SET status='missing' WHERE file_id=?",[id])?;
                for face in file.faces {
                    tx.execute("INSERT INTO faces(file_id,face_index,family,subfamily,full_name,postscript_name,weight,width,italic,classification,is_variable,glyph_count,designer,foundry,version,license,embedding_flags,scripts,axes_json,features_json,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'ok') ON CONFLICT(file_id,face_index) DO UPDATE SET family=excluded.family,subfamily=excluded.subfamily,full_name=excluded.full_name,postscript_name=excluded.postscript_name,weight=excluded.weight,width=excluded.width,italic=excluded.italic,classification=excluded.classification,is_variable=excluded.is_variable,glyph_count=excluded.glyph_count,designer=excluded.designer,foundry=excluded.foundry,version=excluded.version,license=excluded.license,embedding_flags=excluded.embedding_flags,scripts=excluded.scripts,axes_json=excluded.axes_json,features_json=excluded.features_json,status='ok'",params![id,face.face_index,face.family,face.subfamily,face.full_name,face.postscript_name,face.weight,face.width,face.italic,face.classification,face.is_variable,face.glyph_count,face.designer,face.foundry,face.version,face.license,face.embedding_flags,face.scripts,face.axes_json,face.features_json])?;
                }
            }
            Ok(())
        }).await
}

pub(crate) fn is_font(path:&Path)->bool {path.extension().and_then(|s|s.to_str()).map(|s|matches!(s.to_ascii_lowercase().as_str(),"ttf"|"otf"|"ttc"|"woff"|"woff2")).unwrap_or(false)}
fn file_stamp(path:&Path)->Result<(i64,i64)> {
    let metadata=std::fs::metadata(path)?;
    Ok((metadata.len() as i64,metadata.modified()?.duration_since(UNIX_EPOCH)?.as_nanos().min(i64::MAX as u128) as i64))
}
fn failed_file(folder_id:i64,path:&Path,error:String)->ParsedFile {
    let(size,mtime)=file_stamp(path).unwrap_or((0,0));
    ParsedFile{folder_id,path:path.to_string_lossy().into_owned(),size,mtime,hash:String::new(),format:path.extension().unwrap_or_default().to_string_lossy().to_uppercase(),faces:vec![],error:Some(error)}
}
pub(crate) fn parse_file(folder_id:i64,path:&Path)->ParsedFile {
    let work=||->Result<ParsedFile>{
        let(size,mtime)=file_stamp(path)?;
        anyhow::ensure!(size<=128*1024*1024,"Arquivo excede o limite de leitura de 128 MB");
        let original=std::fs::read(path)?;
        let format=path.extension().unwrap_or_default().to_string_lossy().to_uppercase();
        let hash=format!("{:016x}",xxhash_rust::xxh3::xxh3_64(&original));
        let normalized;
        let bytes=if matches!(format.as_str(),"WOFF"|"WOFF2") {normalized=crate::sidecar::normalize_for_indexing(path)?; &normalized[..]}else{&original[..]};
        let mut faces=Vec::new();
        match read_fonts::FileRef::new(bytes).context("Arquivo de fonte inválido")? {
            read_fonts::FileRef::Font(font)=>faces.push(parse_face(font,0)?),
            read_fonts::FileRef::Collection(collection)=>{
                for index in 0..collection.len(){faces.push(parse_face(collection.get(index)?,index as i32)?);}
            }
        }
        anyhow::ensure!(!faces.is_empty(),"Arquivo sem faces");
        // Fonte sem nome legível: usa o nome do arquivo para não virar uma linha em branco.
        let stem=path.file_stem().map(|s|s.to_string_lossy().trim().to_string()).unwrap_or_default();
        for face in &mut faces {
            if face.family.is_empty() { face.family=stem.clone(); }
            if face.full_name.is_empty() { face.full_name=format!("{} {}",face.family,face.subfamily); }
        }
        Ok(ParsedFile{folder_id,path:path.to_string_lossy().into_owned(),size,mtime,hash,format,faces,error:None})
    };
    work().unwrap_or_else(|err|failed_file(folder_id,path,err.to_string()))
}
/// Sobe quando o parser passa a extrair dados novos: força a releitura da biblioteca.
pub(crate) const PARSER_VERSION:&str="2";

/// Classificação pela OS/2 (sFamilyClass) e, na falta dela, pelo PANOSE.
fn classify(font:&read_fonts::FontRef<'_>,os2:Option<&read_fonts::tables::os2::Os2<'_>>)->Option<String>{
    if font.post().map(|p|p.is_fixed_pitch()!=0).unwrap_or(false){return Some("mono".into());}
    let os2=os2?;
    let class=match (os2.s_family_class()>>8) as u8 {
        1..=7=>Some("serif"), 8=>Some("sans"), 10=>Some("script"), 9|12=>Some("display"), _=>None,
    };
    if let Some(c)=class {return Some(c.into());}
    let panose=os2.panose_10();
    let c=match panose.first().copied().unwrap_or(0) {
        3=>"script", 4|5=>"display",
        2=>match panose.get(1).copied().unwrap_or(0){11..=13=>"sans",2..=10=>"serif",_=>return None},
        _=>return None,
    };
    Some(c.into())
}

/// Tem todos os acentos usados em português?
fn supports_pt_br(font:&read_fonts::FontRef<'_>)->bool{
    let Ok(cmap)=font.cmap() else {return false};
    "ÁÀÂÃÉÊÍÓÔÕÚÇáàâãéêíóôõúç".chars().all(|c|cmap.map_codepoint(c).is_some())
}

fn parse_face(font:read_fonts::FontRef<'_>,index:i32)->Result<FontFace>{
    let name=font.name()?;
    let get=|id:NameId|name.name_record().iter().filter(|r|r.name_id()==id).filter_map(|r|r.string(name.string_data()).ok()).map(|s|s.to_string().trim().to_string()).find(|s|!s.is_empty());
    // Nomes vêm com espaços nas pontas em algumas fontes; vazio é tratado pelo chamador.
    let family=get(NameId::TYPOGRAPHIC_FAMILY_NAME).or_else(||get(NameId::FAMILY_NAME)).unwrap_or_default();
    let subfamily=get(NameId::TYPOGRAPHIC_SUBFAMILY_NAME).or_else(||get(NameId::SUBFAMILY_NAME)).unwrap_or_else(||"Regular".into());
    let os2=font.os2().ok();
    let italic=os2.as_ref().map(|o|o.fs_selection().bits()&1!=0).unwrap_or(false);
    let width_class=os2.as_ref().map(|o|o.us_width_class()).unwrap_or(5).clamp(1,9) as usize;
    let classification=classify(&font,os2.as_ref());
    let scripts=if supports_pt_br(&font){r#"["pt-BR"]"#}else{"[]"};
    Ok(FontFace{id:0,file_id:0,face_index:index,full_name:get(NameId::FULL_NAME).unwrap_or_else(||format!("{} {}",family,subfamily)),postscript_name:get(NameId::POSTSCRIPT_NAME).unwrap_or_else(||format!("{}-{}",family,subfamily)),family,subfamily,
        weight:os2.as_ref().map(|o|o.us_weight_class() as i32).unwrap_or(400),width:[0,50,62,75,87,100,112,125,150,200][width_class],italic,classification,
        is_variable:font.fvar().is_ok(),glyph_count:font.maxp()?.num_glyphs() as i32,
        designer:get(NameId::DESIGNER),foundry:get(NameId::MANUFACTURER),version:get(NameId::VERSION_STRING),license:get(NameId::LICENSE_DESCRIPTION),embedding_flags:os2.map(|o|o.fs_type() as i32),scripts:scripts.into(),axes_json:"{}".into(),features_json:"{}".into()})
}
