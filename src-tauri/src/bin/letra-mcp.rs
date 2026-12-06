//! letra-mcp: servidor MCP (stdio) para Claude, Codex, Gemini e outros agentes.
//!
//! Fase M1: só leitura. Lê o banco do Letra e os arquivos de fonte; nunca altera, move ou apaga nada.
//! Só responde com o interruptor da aba MCP ligado, e cada pedido fica no registro da aba.

#[path = "../mcp_core.rs"]
mod mcp_core;
#[path = "../glyphs.rs"]
#[allow(dead_code)]
mod glyphs;

use rmcp::{
    handler::server::{tool::ToolRouter, wrapper::Parameters},
    model::{Implementation, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Clone)]
struct Letra {
    client: String,
    #[allow(dead_code)]
    tool_router: ToolRouter<Self>,
}

#[derive(Deserialize, schemars::JsonSchema, Default)]
struct SearchArgs {
    /// Texto para buscar no nome da família, nome PostScript, designer ou fabricante. Vazio lista tudo.
    #[serde(default)]
    query: String,
    /// Filtra pelo tipo: serif, sans, script, display, mono ou handwriting.
    #[serde(default)]
    classification: Option<String>,
    /// Só as fontes ativas (instaladas agora no Windows pelo Letra).
    #[serde(default)]
    active_only: bool,
    /// Máximo de resultados (1 a 200, padrão 50).
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct FaceArgs {
    /// face_id vindo de library_search.
    face_id: i64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct GlyphArgs {
    /// face_id vindo de library_search.
    face_id: i64,
    /// Caracteres cujos glifos você quer (ex.: "aãç"). Máximo 40.
    #[serde(default)]
    characters: String,
    /// Nomes de glifo (ex.: ["a.alt", "f_i"]) para glifos sem caractere.
    #[serde(default)]
    glyph_names: Vec<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct TextArgs {
    /// Texto que precisa aparecer completo (ex.: "Promoção de verão").
    text: String,
    /// Onde procurar: faces específicas. Vazio = as 300 primeiras da biblioteca.
    #[serde(default)]
    face_ids: Vec<i64>,
}

fn pretty(v: &impl serde::Serialize) -> String { serde_json::to_string_pretty(v).unwrap_or_default() }

impl Letra {
    /// Abre o banco, confere o interruptor, roda e registra. Erros voltam como texto para a IA.
    fn run(&self, tool: &str, args: Value, f: impl FnOnce(&rusqlite::Connection) -> anyhow::Result<(String, String)>) -> String {
        let conn = match mcp_core::open_db() { Ok(c) => c, Err(e) => return format!("Erro: {e}") };
        if let Err(e) = mcp_core::ensure_enabled(&conn) { return format!("Erro: {e}"); }
        match f(&conn) {
            Ok((out, summary)) => { mcp_core::log(&conn, &self.client, tool, &args.to_string(), true, &summary); out }
            Err(e) => { mcp_core::log(&conn, &self.client, tool, &args.to_string(), false, &e.to_string()); format!("Erro: {e}") }
        }
    }

    fn sidecar(command: &str, payload: Value) -> anyhow::Result<Value> {
        use std::io::Write;
        use std::os::windows::process::CommandExt;
        let mut child = std::process::Command::new(mcp_core::sidecar_exe()?)
            .args([command, "--input", "-"]).creation_flags(0x08000000)
            .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped())
            .spawn()?;
        child.stdin.take().unwrap().write_all(payload.to_string().as_bytes())?;
        let out = child.wait_with_output()?;
        if !out.status.success() { anyhow::bail!("{}", String::from_utf8_lossy(&out.stderr).trim()); }
        Ok(serde_json::from_slice(&out.stdout)?)
    }
}

#[tool_router]
impl Letra {
    fn new(client: String) -> Self { Self { client, tool_router: Self::tool_router() } }

    #[tool(description = "Resumo da biblioteca de fontes do usuário no Letra: quantas fontes e famílias, quantas ativas, pastas, coleções, tags e tipos. Comece por aqui.")]
    fn library_summary(&self) -> String {
        self.run("library_summary", json!({}), |c| {
            let s = mcp_core::library_summary(c)?;
            Ok((pretty(&s), format!("{} fontes", s.faces)))
        })
    }

    #[tool(description = "Busca fontes na biblioteca do usuário. Devolve face_id, família, estilo, peso, tipo, se tem acentos do português, se está ativa e o caminho do arquivo. Use o face_id nas outras ferramentas.")]
    fn library_search(&self, Parameters(a): Parameters<SearchArgs>) -> String {
        let args = json!({"query": a.query, "classification": a.classification, "active_only": a.active_only});
        self.run("library_search", args, |c| {
            let (rows, total) = mcp_core::search_faces(c, &a.query, a.classification.as_deref(), a.active_only, a.limit.unwrap_or(50))?;
            Ok((pretty(&json!({"total": total, "shown": rows.len(), "faces": rows})), format!("{} de {} fontes", rows.len(), total)))
        })
    }

    #[tool(description = "Font Info de uma fonte: nomes (família, estilo, PostScript, versão, designer, fabricante, licença, copyright), métricas (UPM, ascendente, descendente, altura-x, maiúsculas, entrelinha, peso, largura, ângulo), PANOSE e permissão de embutir.")]
    fn font_info(&self, Parameters(a): Parameters<FaceArgs>) -> String {
        self.run("font_info", json!({"face_id": a.face_id}), |c| {
            let (path, index, name) = mcp_core::face_file(c, a.face_id)?;
            let info = Self::sidecar("font-info", json!({"source_font": path, "index": index}))?;
            Ok((pretty(&info), name))
        })
    }

    #[tool(description = "Caracteres de uma fonte: quantos por bloco Unicode (latim, acentos, grego, moedas, setas…), quais acentos do português faltam, recursos OpenType (ligaduras, versaletes, conjuntos estilísticos) e eixos variáveis.")]
    fn font_characters(&self, Parameters(a): Parameters<FaceArgs>) -> String {
        self.run("font_characters", json!({"face_id": a.face_id}), |c| {
            let (path, index, name) = mcp_core::face_file(c, a.face_id)?;
            let bytes = std::fs::read(&path)?;
            let d = glyphs::font_details(&bytes, index).map_err(anyhow::Error::msg)?;
            let cov: Vec<Value> = mcp_core::coverage(&d.codepoints).into_iter()
                .map(|(n, r, have, size)| json!({"block": n, "range": r, "characters": have, "block_size": size})).collect();
            let missing = mcp_core::missing_pt(&d.codepoints);
            let out = json!({
                "font": name, "mapped_characters": d.codepoints.len(), "blocks": cov,
                "missing_portuguese": if missing.is_empty() { Value::Null } else { Value::String(missing) },
                "opentype_features": d.features,
                "variable_axes": d.axes.iter().map(|x| json!({"tag": x.tag, "name": x.name, "min": x.min, "default": x.default, "max": x.max})).collect::<Vec<_>>(),
            });
            Ok((pretty(&out), name))
        })
    }

    #[tool(description = "Contornos de glifos em SVG path (unidades da fonte, y para cima), com largura (advance) e lsb, mais as métricas da fonte. Útil para analisar o desenho ou planejar edições.")]
    fn glyph_outlines(&self, Parameters(a): Parameters<GlyphArgs>) -> String {
        let args = json!({"face_id": a.face_id, "characters": a.characters, "glyph_names": a.glyph_names});
        self.run("glyph_outlines", args, |c| {
            let chars: Vec<u32> = a.characters.chars().take(40).map(|ch| ch as u32).collect();
            if chars.is_empty() && a.glyph_names.is_empty() { anyhow::bail!("Informe characters ou glyph_names"); }
            let (path, index, name) = mcp_core::face_file(c, a.face_id)?;
            let names: Vec<String> = a.glyph_names.into_iter().take(40).collect();
            let out = Self::sidecar("glyphs", json!({"source_font": path, "index": index, "unicodes": chars, "names": names}))?;
            let n = out["glyphs"].as_array().map(|v| v.len()).unwrap_or(0);
            Ok((pretty(&out), format!("{n} glifos de {name}")))
        })
    }

    #[tool(description = "Quais fontes têm todos os caracteres de um texto (acentos, símbolos). Bom para escolher fontes para um título em português.")]
    fn fonts_supporting_text(&self, Parameters(a): Parameters<TextArgs>) -> String {
        let args = json!({"text": a.text, "face_ids": a.face_ids});
        self.run("fonts_supporting_text", args, |c| {
            let ids: Vec<i64> = if a.face_ids.is_empty() {
                mcp_core::search_faces(c, "", None, false, 200)?.0.into_iter().map(|f| f.face_id).collect()
            } else { a.face_ids.clone() };
            let mut ok = Vec::new();
            for id in ids.iter().take(300) {
                let Ok((path, index, name)) = mcp_core::face_file(c, *id) else { continue };
                let Ok(bytes) = std::fs::read(&path) else { continue };
                if glyphs::supports_text(&bytes, index, &a.text) { ok.push(json!({"face_id": id, "name": name})); }
            }
            Ok((pretty(&json!({"checked": ids.len().min(300), "supporting": ok})), format!("{} fontes servem", ok.len())))
        })
    }

    #[tool(description = "Saúde da biblioteca: cópias duplicadas, arquivos com erro, arquivos que sumiram e conflitos de nome PostScript (mesmo nome, arquivos diferentes).")]
    fn library_health(&self) -> String {
        self.run("library_health", json!({}), |c| {
            let h = mcp_core::health_summary(c)?;
            Ok((pretty(&h), format!("{} duplicadas, {} com erro", h.duplicates, h.corrupt.len())))
        })
    }
}

#[tool_handler]
impl ServerHandler for Letra {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("letra", env!("CARGO_PKG_VERSION")))
            .with_instructions("Letra: biblioteca de fontes do usuário no Windows. Nesta versão as ferramentas só leem. Comece por library_summary ou library_search para achar o face_id. Nunca diga que alterou uma fonte.")
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Quem está conectando (só para o registro): --client claude-code, codex, gemini…
    let args: Vec<String> = std::env::args().collect();
    let client = args.iter().position(|a| a == "--client").and_then(|i| args.get(i + 1)).cloned().unwrap_or_else(|| "ia".into());
    let service = Letra::new(client).serve(rmcp::transport::stdio()).await?;
    service.waiting().await?;
    Ok(())
}
