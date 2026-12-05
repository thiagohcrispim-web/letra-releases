//! Tags automáticas: pelo nome das pastas numeradas e pelo conteúdo da fonte.
//!
//! Só lê os arquivos; nunca escreve neles. As marcações ficam no banco com `auto = 1`,
//! para poderem ser removidas de uma vez sem tocar nas tags manuais.

use std::collections::BTreeMap;
use std::path::Path;

use anyhow::Result;
use rayon::prelude::*;
use read_fonts::{FileRef, TableProvider};

use crate::db::Database;

/// Prévia: quantas faces cada tag receberia.
#[derive(serde::Serialize)]
pub struct AutoTagPreview {
    pub name: String,
    pub count: usize,
    /// "pasta" ou "conteúdo".
    pub origin: &'static str,
}

/// Limpa o nome de uma pasta de categoria, ou None se ela não for numerada.
///
/// "04. 2. Brush Script (pincel riscado)" → "Brush Script"
/// "03. Sans Serif (Arredondada)"         → "Sans Serif Arredondada"
/// "00. Fonts Mais Usadas"                → "Mais Usadas"
/// "Montserrat" (sem número)              → None (pasta de família, não de categoria)
pub fn folder_tag(component: &str) -> Option<String> {
    let mut rest = component.trim();
    let mut numbered = false;
    // Prefixos "04." "1." "051." repetidos.
    loop {
        let digits = rest.chars().take_while(|c| c.is_ascii_digit()).count();
        if digits == 0 || !rest[digits..].starts_with('.') { break; }
        rest = rest[digits + 1..].trim_start();
        numbered = true;
    }
    if !numbered { return None; }

    // Parênteses com inicial minúscula explicam ("com Serifa"): saem.
    // Com inicial maiúscula distinguem ("Arredondada"): o texto fica.
    let mut out = String::new();
    let mut chars = rest.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '(' {
            let inner: String = chars.by_ref().take_while(|&c| c != ')').collect();
            if inner.trim().chars().next().is_some_and(|c| c.is_uppercase()) {
                out.push(' ');
                out.push_str(inner.trim());
                out.push(' ');
            }
        } else {
            out.push(c);
        }
    }
    let mut name = out.split_whitespace().collect::<Vec<_>>().join(" ");
    for prefix in ["Fonts ", "Fontes ", "fonts ", "fontes "] {
        if let Some(stripped) = name.strip_prefix(prefix) { name = stripped.to_string(); }
    }
    for prefix in ["de ", "da ", "do ", "das ", "dos "] {
        if let Some(stripped) = name.strip_prefix(prefix) { name = stripped.to_string(); }
    }
    let mut chars = name.chars();
    let name = chars.next()?.to_uppercase().collect::<String>() + chars.as_str();
    (name.chars().count() >= 2).then_some(name)
}

/// Tags de pasta: cada pasta numerada entre a raiz da biblioteca e o arquivo.
pub fn folder_tags(root: &str, file: &str) -> Vec<String> {
    // Os arquivos ficam com o prefixo longo do Windows (\\?\G:\...); a raiz, não.
    // Compara sem o prefixo, sem diferenciar maiúsculas, e corta pelo número de caracteres.
    let strip = |p: &str| p.strip_prefix(r"\\?\").unwrap_or(p).replace('/', "\\");
    let root_clean = strip(root).trim_end_matches('\\').to_string() + "\\";
    let file_clean = strip(file);
    let root_chars = root_clean.chars().count();
    let head: String = file_clean.chars().take(root_chars).collect();
    if head.to_lowercase() != root_clean.to_lowercase() { return Vec::new(); }
    let rest: String = file_clean.chars().skip(root_chars).collect();
    let relative = Path::new(&rest);
    let Some(parent) = relative.parent() else { return Vec::new() };
    let mut tags: Vec<String> = Vec::new();
    for c in parent.components() {
        if let Some(tag) = folder_tag(&c.as_os_str().to_string_lossy()) {
            if !tags.contains(&tag) { tags.push(tag); }
        }
    }
    tags
}

const CLASS_LABELS: [(&str, &str); 5] = [("serif", "Serif"), ("sans", "Sans"), ("script", "Script"), ("display", "Display"), ("mono", "Monoespaçada")];

/// Tags de conteúdo: tipo, variável, símbolos e alfabetos além do latino.
fn content_tags(bytes: &[u8], index: u32, classification: Option<&str>, variable: bool) -> Vec<String> {
    let mut tags = Vec::new();
    if let Some(label) = classification.and_then(|c| CLASS_LABELS.iter().find(|(k, _)| *k == c)).map(|(_, l)| *l) {
        tags.push(label.to_string());
    }
    if variable { tags.push("Variável".into()); }
    let font = match FileRef::new(bytes) {
        Ok(FileRef::Font(f)) => Some(f),
        Ok(FileRef::Collection(c)) => c.get(index).ok(),
        Err(_) => None,
    };
    if let Some(cmap) = font.and_then(|f| f.cmap().ok()) {
        let has = |c: char| cmap.map_codepoint(c).is_some();
        let latin = "AaEeOo".chars().all(has);
        if !latin { tags.push("Símbolos e ícones".into()); }
        if has('Ж') && has('я') { tags.push("Cirílico".into()); }
        if has('Ω') && has('λ') { tags.push("Grego".into()); }
        if has('ب') { tags.push("Árabe".into()); }
        if has('א') { tags.push("Hebraico".into()); }
    }
    tags
}

/// Calcula (face, tag) para toda a biblioteca, em paralelo e fora da thread async.
/// (face, índice no arquivo, classificação, variável, pasta raiz).
type FaceSource = (i64, i64, Option<String>, bool, String);

pub async fn compute(db: &Database) -> Result<Vec<(i64, String, &'static str)>> {
    let sources = db.auto_tag_sources().await?;
    let pairs = tokio::task::spawn_blocking(move || {
        // Agrupa por arquivo: cada arquivo é lido uma vez.
        let mut by_file: BTreeMap<String, Vec<FaceSource>> = BTreeMap::new();
        for (id, index, class, variable, path, root) in sources {
            by_file.entry(path).or_default().push((id, index, class, variable, root));
        }
        by_file
            .into_par_iter()
            .flat_map_iter(|(path, faces)| {
                // Arquivo ilegível: só as tags de pasta (nunca derrubar a passada).
                let bytes = std::fs::read(&path).ok();
                let mut out = Vec::new();
                for (id, index, class, variable, root) in faces {
                    for tag in folder_tags(&root, &path) { out.push((id, tag, "pasta")); }
                    let content = bytes.as_deref().map(|b| content_tags(b, index as u32, class.as_deref(), variable)).unwrap_or_default();
                    for tag in content { out.push((id, tag, "conteúdo")); }
                }
                out
            })
            .collect::<Vec<_>>()
    })
    .await?;
    Ok(pairs)
}

/// Uma linha por nome de tag: "Serif" da pasta e do conteúdo é a mesma tag no banco.
/// Conta cada face uma vez; a origem é "pasta" quando alguma marcação veio de pasta.
pub fn summarize(pairs: &[(i64, String, &'static str)]) -> Vec<AutoTagPreview> {
    let mut map: BTreeMap<&str, (std::collections::HashSet<i64>, &'static str)> = BTreeMap::new();
    for (id, name, origin) in pairs {
        let entry = map.entry(name.as_str()).or_insert_with(|| (Default::default(), origin));
        entry.0.insert(*id);
        if *origin == "pasta" { entry.1 = "pasta"; }
    }
    let mut list: Vec<_> = map.into_iter().map(|(name, (faces, origin))| AutoTagPreview { name: name.to_string(), count: faces.len(), origin }).collect();
    list.sort_by(|a, b| b.count.cmp(&a.count).then(a.name.cmp(&b.name)));
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limpa_nomes_de_pasta() {
        assert_eq!(folder_tag("04. 2. Brush Script (pincel riscado)").as_deref(), Some("Brush Script"));
        assert_eq!(folder_tag("03. Sans Serif (Arredondada)").as_deref(), Some("Sans Serif Arredondada"));
        assert_eq!(folder_tag("00. Fonts Mais Usadas").as_deref(), Some("Mais Usadas"));
        assert_eq!(folder_tag("00. Fonts de Marcas").as_deref(), Some("Marcas"));
        assert_eq!(folder_tag("02. Slab Serif (com Serifa) (sem arredondado)").as_deref(), Some("Slab Serif"));
        assert_eq!(folder_tag("052. Icones e Swashs (Ornamentos)").as_deref(), Some("Icones e Swashs Ornamentos"));
        assert_eq!(folder_tag("04. 1. Script (pincel) Fina").as_deref(), Some("Script Fina"));
        assert_eq!(folder_tag("Montserrat"), None);
        assert_eq!(folder_tag("#. ORGANIZAR"), None);
        assert_eq!(folder_tag("2024 Projetos"), None);
    }

    #[test]
    fn tags_do_caminho() {
        let root = r"G:\Fontes";
        let file = r"G:\Fontes\01. Serif (com Serifa)\01. Serif Modern\Bodoni\Bodoni-Bold.otf";
        assert_eq!(folder_tags(root, file), vec!["Serif".to_string(), "Serif Modern".to_string()]);
        assert!(folder_tags(root, r"G:\Fontes\Arial.ttf").is_empty());
        // Caminho canônico (prefixo longo) e raiz com barra no fim / maiúsculas diferentes.
        let long = r"\\?\G:\Fontes\04. 3. Brush\Alley Cat.ttf";
        assert_eq!(folder_tags(r"g:\fontes\", long), vec!["Brush".to_string()]);
        // Nome com emoji na raiz (como a pasta do Google Drive).
        let drive = r"\\?\G:\Meu Drive\PROJECT ENDGAME 🔥\FONTS\01. Serif (com Serifa)\x.otf";
        assert_eq!(folder_tags(r"G:\Meu Drive\PROJECT ENDGAME 🔥\FONTS", drive), vec!["Serif".to_string()]);
    }

    #[test]
    fn conteudo_da_fonte_de_teste() {
        let bytes = include_bytes!("../../tests/fonts/LetraProbe.ttf");
        let tags = content_tags(bytes, 0, Some("sans"), false);
        assert!(tags.contains(&"Sans".to_string()));
        // Fonte inválida não derruba: só a classificação.
        assert_eq!(content_tags(b"lixo", 0, None, true), vec!["Variável".to_string()]);
    }

    #[test]
    fn resumo_junta_origens() {
        let pares = vec![(1, "Serif".to_string(), "pasta"), (1, "Serif".to_string(), "conteúdo"), (2, "Serif".to_string(), "conteúdo"), (3, "Sans".to_string(), "conteúdo")];
        let r = summarize(&pares);
        assert_eq!(r.len(), 2);
        assert_eq!((r[0].name.as_str(), r[0].count, r[0].origin), ("Serif", 2, "pasta"));
    }
}
