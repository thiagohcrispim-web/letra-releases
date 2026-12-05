//! Fontes online pelas APIs oficiais (Google Fonts e Fontsource).
//! O catálogo fica em cache em disco por 7 dias; baixar = salvar atômico, indexar e ativar.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use crate::db::Database;

const CATALOG_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 3600);
pub const LICENSE_FREE: &str = "Livre comercial";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogItem {
    /// Google: nome da família. Fontsource: id do pacote.
    pub id: String,
    pub family: String,
    pub category: String,
    pub variants: Vec<String>,
    /// URL de um arquivo para a prévia (sem baixar para a biblioteca).
    pub preview_url: Option<String>,
}

pub fn data_dir() -> Result<PathBuf> {
    Ok(directories::ProjectDirs::from("com", "crispypixel", "letra").context("Pasta de dados indisponível")?.data_dir().to_path_buf())
}

/// Pasta das fontes baixadas de uma origem (Google, Fontsource, DaFont).
pub fn downloads_dir(source: &str) -> Result<PathBuf> {
    Ok(data_dir()?.join("Baixadas").join(source))
}

pub fn safe_name(s: &str) -> String {
    s.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == ' ' { c } else { '_' }).collect::<String>().trim().to_string()
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent)?; }
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

pub fn google_key() -> Result<String> {
    if let Ok(key) = std::env::var("GOOGLE_FONTS_API_KEY") { if !key.trim().is_empty() { return Ok(key.trim().into()); } }
    // Só em desenvolvimento: lê da pasta Chaves/ (fora do git). Nunca embutida no binário.
    #[cfg(debug_assertions)]
    {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../Chaves/GOOGLE DEV API KEY.txt");
        if let Ok(key) = std::fs::read_to_string(path) { if !key.trim().is_empty() { return Ok(key.trim().into()); } }
    }
    anyhow::bail!("Defina a variável GOOGLE_FONTS_API_KEY para usar o Google Fonts")
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().user_agent("Letra").timeout(Duration::from_secs(60)).build().unwrap_or_default()
}

async fn get_json(url: &str, query: &[(&str, &str)]) -> Result<serde_json::Value> {
    Ok(client().get(url).query(query).send().await?.error_for_status()?.json().await?)
}

/// Resposta bruta da API, com cache em disco. `force` ignora o cache.
async fn raw_catalog(source: &str, force: bool) -> Result<serde_json::Value> {
    let cache = data_dir()?.join("catalogos").join(format!("{source}.json"));
    let fresh = std::fs::metadata(&cache).and_then(|m| m.modified()).ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok()).is_some_and(|age| age < CATALOG_MAX_AGE);
    if fresh && !force {
        if let Ok(v) = std::fs::read(&cache).map_err(anyhow::Error::from).and_then(|b| Ok(serde_json::from_slice(&b)?)) { return Ok(v); }
    }
    let fetched = match source {
        "google" => get_json("https://www.googleapis.com/webfonts/v1/webfonts", &[("key", &google_key()?), ("sort", "popularity")]).await,
        _ => get_json("https://api.fontsource.org/v1/fonts", &[]).await,
    };
    match fetched {
        Ok(v) => { let _ = write_atomic(&cache, &serde_json::to_vec(&v)?); Ok(v) }
        // Sem internet: usa o cache velho se houver.
        Err(e) => std::fs::read(&cache).ok().and_then(|b| serde_json::from_slice(&b).ok()).ok_or(e),
    }
}

pub async fn catalog(source: &str, force: bool) -> Result<Vec<CatalogItem>> {
    let raw = raw_catalog(source, force).await?;
    let s = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
    let items = if source == "google" {
        raw["items"].as_array().into_iter().flatten().map(|it| CatalogItem {
            id: s(&it["family"]), family: s(&it["family"]), category: s(&it["category"]),
            variants: it["variants"].as_array().into_iter().flatten().map(s).collect(),
            preview_url: it["files"]["regular"].as_str().or_else(|| it["files"].as_object().and_then(|f| f.values().next()).and_then(|v| v.as_str()))
                .map(|u| u.replace("http://", "https://")),
        }).collect()
    } else {
        raw.as_array().into_iter().flatten().map(|it| {
            let id = s(&it["id"]);
            let subset = it["defSubset"].as_str().unwrap_or("latin");
            let weight = it["weights"].as_array().and_then(|w| w.iter().find(|x| x.as_i64() == Some(400)).or(w.first())).and_then(|w| w.as_i64()).unwrap_or(400);
            CatalogItem {
                preview_url: Some(format!("https://cdn.jsdelivr.net/fontsource/fonts/{id}@latest/{subset}-{weight}-normal.woff2")),
                family: s(&it["family"]), category: s(&it["category"]),
                variants: it["weights"].as_array().into_iter().flatten().map(|w| w.to_string()).collect(),
                id,
            }
        }).collect()
    };
    Ok(items)
}

/// Lista (nome do arquivo, URL) de todos os estilos estáticos de uma família.
async fn files_to_download(source: &str, id: &str) -> Result<Vec<(String, String)>> {
    if source == "google" {
        let raw = raw_catalog("google", false).await?;
        let item = raw["items"].as_array().into_iter().flatten().find(|it| it["family"].as_str() == Some(id)).context("Família não encontrada no Google Fonts")?;
        let files = item["files"].as_object().context("Família sem arquivos")?;
        Ok(files.iter().filter_map(|(variant, url)| Some((format!("{}-{}.ttf", safe_name(id), variant), url.as_str()?.replace("http://", "https://")))).collect())
    } else {
        let item = get_json(&format!("https://api.fontsource.org/v1/fonts/{id}"), &[]).await?;
        let subset = item["defSubset"].as_str().unwrap_or("latin").to_string();
        let mut out = Vec::new();
        for (weight, styles) in item["variants"].as_object().context("Pacote sem variantes")? {
            for (style, subsets) in styles.as_object().into_iter().flatten() {
                let urls = &subsets[&subset]["url"];
                if let Some(url) = urls["ttf"].as_str() { out.push((format!("{}-{}-{}.ttf", safe_name(id), weight, style), url.to_string())); }
            }
        }
        anyhow::ensure!(!out.is_empty(), "Nenhum TTF disponível nesse pacote");
        Ok(out)
    }
}

/// Indexa arquivos já salvos e devolve (face_id, caminho) de todas as faces legíveis.
pub async fn import_files(db: &Database, folder: &Path, files: Vec<PathBuf>, source: &str, license: &str) -> Result<Vec<(i64, String)>> {
    let folder_text = folder.to_string_lossy().into_owned();
    let folder_id: i64 = db.with_connection(move |conn| {
        conn.execute("INSERT INTO folders(path, watch) VALUES (?, 1) ON CONFLICT(path) DO NOTHING", [&folder_text])?;
        Ok(conn.query_row("SELECT id FROM folders WHERE path = ?", [&folder_text], |r| r.get(0))?)
    }).await?;
    for f in &files { db.set_font_origin(f.to_string_lossy().into_owned(), source.into(), license.into()).await?; }
    let parsed = tokio::task::spawn_blocking(move || files.iter().map(|p| crate::indexer::parse_file(folder_id, p)).collect::<Vec<_>>()).await?;
    let paths: Vec<String> = parsed.iter().filter(|p| p.error.is_none()).map(|p| p.path.clone()).collect();
    let ignored = (parsed.len() - paths.len()) as i64;
    crate::indexer::persist_files(db, parsed).await?;
    // Histórico de importações (aba Online / DaFont).
    db.audit_import(source.to_string(), Some(folder.to_string_lossy().into_owned()), paths.len() as i64, ignored).await?;
    db.with_connection(move |conn| {
        let mut out = Vec::new();
        let mut stmt = conn.prepare("SELECT fa.id FROM faces fa JOIN files f ON f.id = fa.file_id WHERE f.path = ?")?;
        for p in paths { for id in stmt.query_map([&p], |r| r.get::<_, i64>(0))? { out.push((id?, p.clone())); } }
        Ok(out)
    }).await
}

/// Baixa todos os estilos de uma família (Google ou Fontsource) e devolve as faces prontas para ativar.
pub async fn download_family(db: &Database, source: &str, id: &str, on_progress: impl Fn(usize, usize)) -> Result<Vec<(i64, String)>> {
    let label = if source == "google" { "Google" } else { "Fontsource" };
    let folder = downloads_dir(label)?;
    let target = folder.join(safe_name(id));
    let list = files_to_download(source, id).await?;
    let total = list.len();
    let mut saved = Vec::new();
    for (i, (name, url)) in list.into_iter().enumerate() {
        on_progress(i, total);
        let path = target.join(name);
        if !path.exists() {
            let bytes = client().get(&url).send().await?.error_for_status()?.bytes().await?;
            let p = path.clone();
            tokio::task::spawn_blocking(move || write_atomic(&p, &bytes)).await??;
        }
        saved.push(path);
    }
    on_progress(total, total);
    import_files(db, &folder, saved, label, LICENSE_FREE).await
}

// ---------- DaFont: só downloads que o próprio usuário clicou na janela do site ----------

pub const LICENSE_PERSONAL: &str = "Uso pessoal";
pub const LICENSE_CHECK: &str = "Verificar licença";

/// Classifica a licença pelo texto do readme. Na dúvida, "Verificar licença".
pub fn classify_license(text: &str) -> &'static str {
    let t = text.to_lowercase();
    let personal = ["personal use", "non-commercial", "noncommercial", "non commercial", "uso pessoal", "commercial license", "donation", "demo version", "for commercial use please", "paypal"];
    let free = ["100% free", "free for commercial", "commercial use is allowed", "free for personal and commercial", "public domain", "open font license", "sil ofl", "apache license", "cc0", "dominio publico"];
    if personal.iter().any(|k| t.contains(k)) { LICENSE_PERSONAL }
    else if free.iter().any(|k| t.contains(k)) { LICENSE_FREE }
    else { LICENSE_CHECK }
}

pub struct ZipImport { pub folder: PathBuf, pub files: Vec<PathBuf>, pub license: &'static str }

/// Extrai só .ttf/.otf do zip (sem subpastas, sem caminhos perigosos) e lê o readme.
pub fn extract_zip(zip_path: &Path) -> Result<ZipImport> {
    use std::io::Read;
    let folder = downloads_dir("DaFont")?;
    let name = zip_path.file_stem().and_then(|s| s.to_str()).map(safe_name).filter(|s| !s.is_empty()).unwrap_or_else(|| "fonte".into());
    let target = folder.join(&name);
    let mut archive = zip::ZipArchive::new(std::fs::File::open(zip_path).context("Não consegui abrir o .zip")?).context(".zip inválido")?;
    let (mut files, mut readme) = (Vec::new(), String::new());
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let Some(inner) = entry.enclosed_name() else { continue };
        if inner.components().any(|c| c.as_os_str() == "__MACOSX") || entry.is_dir() { continue; }
        let Some(file_name) = inner.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
        let ext = Path::new(&file_name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        if entry.size() > 64 * 1024 * 1024 { continue; }
        if matches!(ext.as_str(), "ttf" | "otf") {
            let mut bytes = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut bytes)?;
            let path = target.join(safe_name(&file_name[..file_name.len() - ext.len() - 1]) + "." + &ext);
            write_atomic(&path, &bytes)?;
            files.push(path);
        } else if matches!(ext.as_str(), "txt" | "md" | "rtf" | "nfo") || file_name.to_lowercase().contains("readme") || file_name.to_lowercase().contains("licen") {
            let mut buf = Vec::new();
            entry.by_ref().take(64 * 1024).read_to_end(&mut buf)?;
            readme.push_str(&String::from_utf8_lossy(&buf));
            readme.push('\n');
        }
    }
    anyhow::ensure!(!files.is_empty(), "O .zip não tem arquivos .ttf ou .otf");
    Ok(ZipImport { folder, files, license: classify_license(&readme) })
}

/// Extrai, indexa e devolve (quantas faces, licença). Não ativa nada.
pub async fn import_dafont_zip(db: &Database, zip_path: PathBuf) -> Result<(usize, &'static str)> {
    let z = tokio::task::spawn_blocking(move || extract_zip(&zip_path)).await??;
    let faces = import_files(db, &z.folder, z.files, "DaFont", z.license).await?;
    Ok((faces.len(), z.license))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn licenca_pelo_readme() {
        assert_eq!(classify_license("This font is FREE FOR PERSONAL USE only. For commercial use please contact"), LICENSE_PERSONAL);
        assert_eq!(classify_license("100% Free for commercial use"), LICENSE_FREE);
        assert_eq!(classify_license("Licensed under the SIL Open Font License"), LICENSE_FREE);
        assert_eq!(classify_license("Thanks for downloading!"), LICENSE_CHECK);
    }
}
