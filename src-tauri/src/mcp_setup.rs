//! Aba MCP: ligar/desligar, conectar clientes de IA (Claude Desktop, Claude Code, Codex, Gemini CLI)
//! e ler o registro. Configs de outros programas são gravadas de forma atômica e com cópia .bak.

use anyhow::{Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Onde fica o letra-mcp.exe (ao lado do letra.exe, também em desenvolvimento).
pub fn mcp_exe() -> Result<PathBuf> {
    Ok(std::env::current_exe()?.parent().context("Pasta do executável")?.join("letra-mcp.exe"))
}

fn home() -> Result<PathBuf> { Ok(PathBuf::from(std::env::var_os("USERPROFILE").context("USERPROFILE ausente")?)) }

#[derive(Debug, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Client { ClaudeDesktop, ClaudeCode, Codex, Gemini }

impl Client {
    pub fn parse(s: &str) -> Option<Self> {
        Some(match s { "claude-desktop" => Self::ClaudeDesktop, "claude-code" => Self::ClaudeCode, "codex" => Self::Codex, "gemini" => Self::Gemini, _ => return None })
    }
    fn id(self) -> &'static str {
        match self { Self::ClaudeDesktop => "claude-desktop", Self::ClaudeCode => "claude-code", Self::Codex => "codex", Self::Gemini => "gemini" }
    }
    /// Arquivo de configuração que o botão grava (Claude Code usa o próprio comando `claude mcp add`).
    pub fn config_path(self) -> Result<Option<PathBuf>> {
        Ok(match self {
            Self::ClaudeDesktop => Some(PathBuf::from(std::env::var_os("APPDATA").context("APPDATA ausente")?).join("Claude").join("claude_desktop_config.json")),
            Self::ClaudeCode => None,
            Self::Codex => Some(home()?.join(".codex").join("config.toml")),
            Self::Gemini => Some(home()?.join(".gemini").join("settings.json")),
        })
    }
}

/// Junta o Letra em `mcpServers` de um JSON (Claude Desktop, Gemini) sem mexer no resto.
pub fn merge_json(existing: &str, exe: &str, client: &str) -> Result<String> {
    let mut v: Value = if existing.trim().is_empty() { json!({}) } else { serde_json::from_str(existing).context("O arquivo de configuração não é um JSON válido; não vou mexer nele")? };
    let obj = v.as_object_mut().context("Configuração inesperada (não é um objeto)")?;
    let servers = obj.entry("mcpServers").or_insert_with(|| json!({}));
    let servers = servers.as_object_mut().context("mcpServers inesperado")?;
    servers.insert("letra".into(), json!({"command": exe, "args": ["--client", client]}));
    Ok(serde_json::to_string_pretty(&v)?)
}

/// Bloco do Codex (config.toml). Substitui um bloco [mcp_servers.letra] antigo, mantém o resto.
pub fn merge_toml(existing: &str, exe: &str) -> String {
    let mut out = String::new();
    let mut skipping = false;
    for line in existing.lines() {
        let t = line.trim();
        if t.starts_with('[') { skipping = t == "[mcp_servers.letra]"; }
        if !skipping { out.push_str(line); out.push('\n'); }
    }
    let exe_toml = exe.replace('\\', "\\\\");
    if !out.is_empty() && !out.ends_with("\n\n") { out.push('\n'); }
    out.push_str(&format!("[mcp_servers.letra]\ncommand = \"{exe_toml}\"\nargs = [\"--client\", \"codex\"]\n"));
    out
}

fn write_atomic_with_backup(path: &Path, content: &str) -> Result<()> {
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir)?; }
    if path.exists() { std::fs::copy(path, path.with_extension(format!("{}.bak", path.extension().and_then(|e| e.to_str()).unwrap_or("cfg"))))?; }
    let tmp = path.with_extension("letra.tmp");
    std::fs::write(&tmp, content)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

/// Comando para colar no terminal (Claude Code), ou o trecho de configuração de cada cliente.
pub fn snippet(client: Client, exe: &str) -> String {
    match client {
        Client::ClaudeCode => format!("claude mcp add letra --scope user -- \"{exe}\" --client claude-code"),
        Client::Codex => merge_toml("", exe).trim().to_string(),
        _ => merge_json("", exe, client.id()).unwrap_or_default(),
    }
}

/// Grava a configuração do cliente. Claude Code roda `claude mcp add`.
pub fn connect(client: Client) -> Result<String> {
    let exe = mcp_exe()?;
    if !exe.is_file() { anyhow::bail!("letra-mcp.exe não encontrado em {}", exe.display()); }
    let exe = exe.to_string_lossy().into_owned();
    match client {
        Client::ClaudeCode => {
            use std::os::windows::process::CommandExt;
            let _ = std::process::Command::new("cmd").args(["/C", "claude", "mcp", "remove", "letra", "--scope", "user"]).creation_flags(0x08000000).output();
            let out = std::process::Command::new("cmd").args(["/C", "claude", "mcp", "add", "letra", "--scope", "user", "--", &exe, "--client", "claude-code"])
                .creation_flags(0x08000000).output().context("Não achei o Claude Code (comando claude) neste computador")?;
            if !out.status.success() { anyhow::bail!("O Claude Code respondeu: {}", String::from_utf8_lossy(&out.stderr).trim()); }
            Ok("Claude Code conectado. Abra uma conversa nova para ver as ferramentas do Letra.".into())
        }
        Client::Codex => {
            let path = client.config_path()?.unwrap();
            let current = std::fs::read_to_string(&path).unwrap_or_default();
            write_atomic_with_backup(&path, &merge_toml(&current, &exe))?;
            Ok(format!("Codex conectado ({}). Reinicie o Codex.", path.display()))
        }
        Client::ClaudeDesktop => {
            let paths = claude_desktop_paths();
            if paths.is_empty() { anyhow::bail!("Pasta do Claude Desktop não encontrada. O Claude Desktop está instalado?"); }
            for path in &paths {
                let current = std::fs::read_to_string(path).unwrap_or_default();
                write_atomic_with_backup(path, &merge_json(&current, &exe, client.id())?)?;
            }
            Ok(format!("Código inserido em {}. Agora feche o Claude Desktop pela bandeja e abra de novo.", paths[0].display()))
        }
        _ => {
            let path = client.config_path()?.unwrap();
            let current = std::fs::read_to_string(&path).unwrap_or_default();
            write_atomic_with_backup(&path, &merge_json(&current, &exe, client.id())?)?;
            let who = if client == Client::Gemini { "Gemini CLI" } else { "Claude Desktop" };
            Ok(format!("{who} conectado ({}). Feche e abra o {who} de novo.", path.display()))
        }
    }
}

/// O cliente já tem o Letra configurado?
pub fn is_connected(client: Client) -> bool {
    match client {
        Client::ClaudeCode => home().ok().and_then(|h| std::fs::read_to_string(h.join(".claude.json")).ok())
            .and_then(|s| serde_json::from_str::<Value>(&s).ok()).map(|v| v["mcpServers"]["letra"].is_object()).unwrap_or(false),
        Client::Codex => client.config_path().ok().flatten().and_then(|p| std::fs::read_to_string(p).ok()).map(|s| s.contains("[mcp_servers.letra]")).unwrap_or(false),
        _ => client.config_path().ok().flatten().and_then(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str::<Value>(&s).ok()).map(|v| v["mcpServers"]["letra"].is_object()).unwrap_or(false),
    }
}

/// Todos os lugares onde o Claude Desktop pode ler a configuração (instalador normal e Microsoft Store).
pub fn claude_desktop_paths() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(a) = std::env::var_os("APPDATA") { out.push(PathBuf::from(a).join("Claude").join("claude_desktop_config.json")); }
    if let Some(l) = std::env::var_os("LOCALAPPDATA") {
        if let Ok(rd) = std::fs::read_dir(PathBuf::from(l).join("Packages")) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().to_lowercase();
                if name.starts_with("claude_") || name.starts_with("anthropic") {
                    let dir = e.path().join("LocalCache").join("Roaming").join("Claude");
                    if dir.is_dir() { out.push(dir.join("claude_desktop_config.json")); }
                }
            }
        }
    }
    out
}

/// Abre a configuração do Claude Desktop no Bloco de Notas (cria o arquivo vazio "{}" se não existir).
pub fn open_claude_config() -> Result<String> {
    let path = claude_desktop_paths().into_iter().next().context("Pasta do Claude Desktop não encontrada")?;
    if !path.exists() { write_atomic_with_backup(&path, "{}\n")?; }
    use std::os::windows::process::CommandExt;
    std::process::Command::new("notepad.exe").arg(&path).creation_flags(0x08000000).spawn().context("Não deu para abrir o Bloco de Notas")?;
    Ok(path.to_string_lossy().into_owned())
}

/// Um passo do teste, com o que fazer se falhou.
#[derive(Debug, Serialize)]
pub struct Check { pub label: String, pub ok: bool, pub detail: String }

fn check(label: &str, ok: bool, detail: impl Into<String>) -> Check { Check { label: label.into(), ok, detail: detail.into() } }

/// Conversa com o letra-mcp.exe como se fosse uma IA: inicia, lista as ferramentas e pede o resumo.
pub fn handshake(exe: &Path) -> Result<(usize, String)> {
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::process::CommandExt;
    let mut child = std::process::Command::new(exe).args(["--client", "teste"]).creation_flags(0x08000000)
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let msgs = [
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"letra-teste","version":"1"}}}),
        json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"library_summary","arguments":{}}}),
    ];
    for m in msgs { writeln!(stdin, "{m}")?; }
    let (tx, rx) = std::sync::mpsc::channel();
    let stdout = child.stdout.take().unwrap();
    std::thread::spawn(move || {
        let (mut tools, mut answer) = (0usize, None::<String>);
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            if v["id"] == 2 { tools = v["result"]["tools"].as_array().map(|a| a.len()).unwrap_or(0); }
            if v["id"] == 3 { answer = Some(v["result"]["content"][0]["text"].as_str().unwrap_or("").to_string()); break; }
        }
        let _ = tx.send((tools, answer));
    });
    let res = rx.recv_timeout(std::time::Duration::from_secs(15));
    drop(stdin);
    let _ = child.kill();
    match res {
        Ok((tools, Some(answer))) => Ok((tools, answer)),
        Ok((_, None)) => anyhow::bail!("O servidor fechou sem responder"),
        Err(_) => anyhow::bail!("O servidor não respondeu em 15 segundos"),
    }
}

/// Teste completo da conexão com o Claude Desktop, passo a passo.
pub fn self_test(enabled: bool) -> Vec<Check> {
    let mut out = Vec::new();
    let exe = mcp_exe().ok();
    let exe_ok = exe.as_ref().is_some_and(|e| e.is_file());
    out.push(check("Servidor do Letra (letra-mcp.exe)", exe_ok,
        if exe_ok { exe.as_ref().unwrap().to_string_lossy().into_owned() } else { "Não encontrado: reinstale o Letra".into() }));
    out.push(check("Acesso das IAs ligado", enabled, if enabled { "Ligado" } else { "Ligue o passo 1" }));

    let paths = claude_desktop_paths();
    let with_letra: Vec<String> = paths.iter()
        .filter(|p| std::fs::read_to_string(p).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok()).is_some_and(|v| v["mcpServers"]["letra"].is_object()))
        .map(|p| p.to_string_lossy().into_owned()).collect();
    let cfg_detail = if !with_letra.is_empty() { format!("Encontrado em {}", with_letra.join(" e ")) }
        else if paths.iter().any(|p| p.exists()) { "O arquivo existe, mas sem o Letra: use o passo 3".into() }
        else { "Arquivo não existe ainda: use o passo 3".into() };
    out.push(check("Letra no claude_desktop_config.json", !with_letra.is_empty(), cfg_detail));

    // O caminho gravado aponta para o exe atual?
    if let (Some(exe), Some(p)) = (exe.as_ref(), with_letra.first()) {
        let cmd = std::fs::read_to_string(p).ok().and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .and_then(|v| v["mcpServers"]["letra"]["command"].as_str().map(String::from)).unwrap_or_default();
        let same = Path::new(&cmd) == exe.as_path();
        out.push(check("Caminho do servidor na configuração", same, if same { "Certo".to_string() } else { format!("A configuração aponta para {cmd}: use o passo 3 de novo") }));
    }

    if exe_ok {
        match handshake(exe.as_ref().unwrap()) {
            Ok((tools, answer)) => {
                let refused = answer.starts_with("Erro:");
                out.push(check("Servidor responde como para uma IA", tools > 0, format!("{tools} ferramentas disponíveis")));
                out.push(check("Pergunta de teste (resumo da biblioteca)", !refused,
                    if refused { answer.trim_start_matches("Erro: ").to_string() } else { answer.chars().take(160).collect::<String>() }));
            }
            Err(e) => out.push(check("Servidor responde como para uma IA", false, e.to_string())),
        }
    }

    // O Claude Desktop já tentou abrir o servidor? (log do próprio Claude)
    let logs: Vec<PathBuf> = paths.iter().filter_map(|p| p.parent().map(|d| d.join("logs").join("mcp-server-letra.log"))).filter(|p| p.exists()).collect();
    match logs.first() {
        Some(log) => {
            let text = std::fs::read_to_string(log).unwrap_or_default();
            let tail: String = text.lines().rev().take(40).collect::<Vec<_>>().join("\n");
            let failed = tail.contains("rror") && !tail.contains("tools/list");
            out.push(check("Claude Desktop abriu o Letra", !failed,
                if failed { format!("O Claude tentou e falhou. Veja {}", log.display()) } else { "Sim, o Claude já conversou com o Letra".into() }));
        }
        None => out.push(check("Claude Desktop abriu o Letra", false,
            "Ainda não. Feche o Claude Desktop pela bandeja (ícone perto do relógio → Sair) e abra de novo")),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Roda o teste completo neste PC (lê as configs reais, não grava nada). cargo test -- --ignored teste_real
    #[test]
    #[ignore]
    fn teste_real() {
        let exe = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target/debug/letra-mcp.exe");
        println!("handshake: {:?}", handshake(&exe).map(|(n, a)| (n, a.chars().take(120).collect::<String>())));
        for c in self_test(false) { println!("{} {}: {}", if c.ok { "OK " } else { "XX " }, c.label, c.detail); }
    }

    #[test]
    fn json_mantem_o_resto() {
        let out = merge_json(r#"{"theme":"dark","mcpServers":{"outro":{"command":"x"}}}"#, "C:\\L\\letra-mcp.exe", "gemini").unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["theme"], "dark");
        assert_eq!(v["mcpServers"]["outro"]["command"], "x");
        assert_eq!(v["mcpServers"]["letra"]["command"], "C:\\L\\letra-mcp.exe");
        assert!(merge_json("{quebrado", "x", "gemini").is_err());
    }

    #[test]
    fn toml_troca_so_o_bloco_do_letra() {
        let before = "model = \"o3\"\n\n[mcp_servers.letra]\ncommand = \"velho\"\n\n[mcp_servers.outro]\ncommand = \"y\"\n";
        let out = merge_toml(before, "C:\\L\\letra-mcp.exe");
        assert!(out.contains("model = \"o3\""));
        assert!(out.contains("[mcp_servers.outro]"));
        assert!(!out.contains("velho"));
        assert_eq!(out.matches("[mcp_servers.letra]").count(), 1);
        assert!(out.contains("command = \"C:\\\\L\\\\letra-mcp.exe\""));
    }
}
