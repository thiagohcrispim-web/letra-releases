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

#[derive(Deserialize, schemars::JsonSchema)]
struct GlyphEdit {
    /// Caractere do glifo (ex.: "ç"). Use isto ou glyph_name.
    #[serde(default)]
    character: Option<String>,
    /// Nome do glifo (ex.: "a.alt") para glifos sem caractere.
    #[serde(default)]
    glyph_name: Option<String>,
    /// Novo contorno em SVG path, unidades da fonte, y para cima (mesmo formato de glyph_outlines).
    path: String,
    /// Nova largura (advance) do glifo, em unidades da fonte.
    advance: f64,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct CopyArgs {
    /// face_id da fonte de origem (de library_search). O original nunca é alterado.
    face_id: i64,
    /// Explique em uma ou duas frases, em português, o que a cópia muda e por quê. A pessoa lê isto para aprovar.
    summary: String,
    /// Nomes novos: family, style, fullName, postscript, version, description, designer, designerUrl,
    /// manufacturer, manufacturerUrl, license, licenseUrl, copyright, trademark. Mude a família (ex.: "Inter Livro")
    /// para a cópia não brigar com a original.
    #[serde(default)]
    names: serde_json::Map<String, Value>,
    /// Métricas novas: upm, ascent, descent, capHeight, xHeight, lineGap, weight, width (1–9), italicAngle,
    /// underlinePosition, underlineThickness, strikeoutPosition, strikeoutSize.
    #[serde(default)]
    metrics: serde_json::Map<String, Value>,
    /// Glifos com desenho novo (no máximo 60).
    #[serde(default)]
    glyph_edits: Vec<GlyphEdit>,
    /// Formato da cópia: "original" (OTF/TTF, padrão), "woff2" ou "woff".
    #[serde(default)]
    format: Option<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ConvertArgs {
    /// face_id da fonte (de library_search).
    face_id: i64,
    /// Formatos: "woff2", "woff" e/ou "original".
    formats: Vec<String>,
}

#[derive(Deserialize, schemars::JsonSchema)]
struct ProposalArgs {
    /// Número devolvido por propose_font_copy ou convert_font.
    proposal_id: i64,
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
    #[tool(description = "Propõe uma CÓPIA nova de uma fonte com nomes, métricas e/ou glifos mudados. Nada é gravado agora: a pessoa vê a proposta no Letra (aba MCP) e aprova ou recusa. Depois use proposal_status. Exige o nível \"Ver e propor fontes\".")]
    fn propose_font_copy(&self, Parameters(a): Parameters<CopyArgs>) -> String {
        let args = json!({"face_id": a.face_id, "names": a.names, "metrics": a.metrics, "glyphs": a.glyph_edits.len()});
        self.run("propose_font_copy", args, |c| {
            mcp_core::ensure_can_propose(c)?;
            if a.summary.trim().is_empty() { anyhow::bail!("Escreva um summary explicando a mudança"); }
            if a.names.is_empty() && a.metrics.is_empty() && a.glyph_edits.is_empty() { anyhow::bail!("Nada para mudar: informe names, metrics ou glyph_edits"); }
            if a.glyph_edits.len() > 60 { anyhow::bail!("No máximo 60 glifos por proposta"); }
            let format = a.format.clone().unwrap_or_else(|| "original".into());
            if !matches!(format.as_str(), "original" | "woff" | "woff2") { anyhow::bail!("format deve ser original, woff ou woff2"); }
            let mut edits = Vec::new();
            for g in &a.glyph_edits {
                let unicode = g.character.as_deref().and_then(|ch| ch.chars().next()).map(|ch| ch as u32);
                if unicode.is_none() && g.glyph_name.is_none() { anyhow::bail!("Cada glyph_edit precisa de character ou glyph_name"); }
                if g.path.len() > 50_000 { anyhow::bail!("Contorno grande demais"); }
                edits.push(json!({"unicode": unicode, "glyph_id": g.glyph_name.clone().unwrap_or_default(), "path_data": g.path, "advance_width": g.advance}));
            }
            let payload = json!({"summary": a.summary, "format": format, "changes": {"names": a.names, "metrics": a.metrics}, "glyph_edits": edits});
            let title = a.names.get("family").and_then(|v| v.as_str()).map(String::from)
                .unwrap_or_else(|| mcp_core::face_file(c, a.face_id).map(|f| format!("Cópia de {}", f.2)).unwrap_or_default());
            let id = mcp_core::create_proposal(c, &self.client, "copy", a.face_id, &title, &payload)?;
            Ok((format!("Proposta {id} criada: \"{title}\". Aguarde a pessoa aprovar no Letra (aba MCP) e consulte proposal_status com proposal_id {id}."), format!("proposta {id}: {title}")))
        })
    }

    #[tool(description = "Propõe converter uma fonte para WOFF2/WOFF (sites) ou OTF/TTF. Gera arquivos novos só depois que a pessoa aprova no Letra. Exige o nível \"Ver e propor fontes\".")]
    fn convert_font(&self, Parameters(a): Parameters<ConvertArgs>) -> String {
        let args = json!({"face_id": a.face_id, "formats": a.formats});
        self.run("convert_font", args, |c| {
            mcp_core::ensure_can_propose(c)?;
            let formats: Vec<String> = a.formats.iter().map(|f| f.to_lowercase()).filter(|f| matches!(f.as_str(), "original" | "woff" | "woff2")).collect();
            if formats.is_empty() { anyhow::bail!("formats deve ter woff2, woff ou original"); }
            let (_, _, name) = mcp_core::face_file(c, a.face_id)?;
            let title = format!("{name} em {}", formats.join(", ").to_uppercase());
            let id = mcp_core::create_proposal(c, &self.client, "convert", a.face_id, &title, &json!({"formats": formats}))?;
            Ok((format!("Proposta {id} criada: {title}. Aguarde a aprovação e use proposal_status."), format!("proposta {id}: {title}")))
        })
    }

    #[tool(description = "Situação de uma proposta: pending (esperando a pessoa), approved (com os arquivos gerados e o face_id novo), rejected, expired ou failed.")]
    fn proposal_status(&self, Parameters(a): Parameters<ProposalArgs>) -> String {
        self.run("proposal_status", json!({"proposal_id": a.proposal_id}), |c| {
            let p = mcp_core::get_proposal(c, a.proposal_id)?;
            let result: Value = serde_json::from_str(&p.result).unwrap_or(Value::String(p.result.clone()));
            Ok((pretty(&json!({"proposal_id": p.id, "title": p.title, "status": p.status, "result": result})), format!("proposta {}: {}", p.id, p.status)))
        })
    }

}

#[tool_handler]
impl ServerHandler for Letra {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new("letra", env!("CARGO_PKG_VERSION")))
            .with_instructions("Letra: biblioteca de fontes do usuário no Windows. Comece por library_summary ou library_search para achar o face_id. Para criar fontes use propose_font_copy ou convert_font: a pessoa aprova no Letra e só então a cópia é gerada (o original nunca muda). Antes de editar glifos, leia o desenho atual com glyph_outlines. Nunca diga que a fonte foi criada antes de proposal_status dizer approved.")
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
