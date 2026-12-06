//! Ponte com sidecar Python (fontTools) para conversão e geração de fontes

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::Stdio;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use tracing::{error, info};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionJob {
    pub id: String,
    /// (caminho, índice da face dentro de .ttc)
    pub items: Vec<ConversionItem>,
    /// None = ao lado de cada original, na subpasta "Letra Convertidas".
    pub output_dir: Option<PathBuf>,
    pub formats: Vec<String>,
    pub subset: Option<String>,
    pub custom_chars: Option<String>,
    pub web_kit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionItem { pub path: PathBuf, pub index: i64 }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionProgress { pub done: usize, pub total: usize, pub file: String }

/// Conversões em andamento: cancelar = derrubar o processo do sidecar.
static CANCELS: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, tokio::sync::oneshot::Sender<()>>>> =
    std::sync::LazyLock::new(Default::default);

pub fn cancel_conversion(job_id: &str) -> bool {
    CANCELS.lock().unwrap().remove(job_id).map(|tx| tx.send(()).is_ok()).unwrap_or(false)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionResult {
    pub job_id: String,
    pub results: Vec<FileResult>,
    pub errors: Vec<String>,
    #[serde(default)]
    pub kits: Vec<PathBuf>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileResult {
    pub input: PathBuf,
    pub output: PathBuf,
    pub format: String,
    pub size_before: u64,
    pub size_after: u64,
    pub success: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphProjectBuild {
    pub project_id: i64,
    pub source_font_path: PathBuf,
    pub glyph_edits: Vec<GlyphEdit>,
    pub new_family_name: String,
    pub output_path: PathBuf,
    /// Índice da face dentro de .ttc/.otc.
    pub index: i64,
    /// Kerning ajustado no Studio: [{left, right, value}] com o valor final do par.
    #[serde(default)]
    pub kerning: Vec<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphEdit {
    pub glyph_id: String,
    pub unicode: u32,
    pub path_data: String,
    pub advance_width: i32,
    pub lsb: i32,
}

pub struct SidecarManager {
    sidecar_path: PathBuf,
}

impl SidecarManager {
    pub fn new() -> Result<Self> {
        let sidecar_path = std::env::current_exe()?
            .parent()
            .context("Diretório do executável indisponível")?
            .join("letra-tools.exe");
        if sidecar_path.is_file() {
            return Ok(Self { sidecar_path });
        }
        #[cfg(debug_assertions)]
        {
            let dev_path =
                PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../sidecar/dist/letra-tools.exe");
            if dev_path.is_file() {
                return Ok(Self {
                    sidecar_path: dev_path.canonicalize()?,
                });
            }
        }
        anyhow::bail!(
            "Sidecar ausente: {}. Execute sidecar/build.ps1.",
            sidecar_path.display()
        )
    }

    async fn execute(&self, command: &str, payload: String) -> Result<std::process::Output> {
        let mut cmd = Command::new(&self.sidecar_path);
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW sem perder os fluxos JSON.
        cmd.kill_on_drop(true);
        let mut child = cmd
            .arg(command)
            .args(["--input", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("Falha ao iniciar sidecar")?;
        let mut stdin = child
            .stdin
            .take()
            .context("Entrada do sidecar indisponível")?;
        let work = async move {
            stdin.write_all(payload.as_bytes()).await?;
            drop(stdin);
            child.wait_with_output().await
        };
        tokio::time::timeout(std::time::Duration::from_secs(120), work)
            .await
            .context("Tempo limite do sidecar excedido")?
            .context("Falha ao executar sidecar")
    }

    /// Converte em lote. O sidecar escreve "PROGRESS {json}" no stderr a cada arquivo.
    pub async fn convert_fonts(&self, job: ConversionJob, on_progress: impl Fn(ConversionProgress) + Send + 'static) -> Result<ConversionResult> {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
        info!("Conversão job={} arquivos={}", job.id, job.items.len());
        let mut cmd = Command::new(&self.sidecar_path);
        cmd.creation_flags(0x08000000);
        cmd.kill_on_drop(true);
        let mut child = cmd.args(["convert", "--input", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().context("Falha ao iniciar sidecar")?;
        let mut stdin = child.stdin.take().context("Entrada do sidecar indisponível")?;
        stdin.write_all(serde_json::to_string(&job)?.as_bytes()).await?;
        drop(stdin);
        let mut stdout = child.stdout.take().context("Saída do sidecar indisponível")?;
        let stderr = child.stderr.take().context("Erros do sidecar indisponíveis")?;
        // Lê os dois fluxos ao mesmo tempo: um pipe cheio travaria o processo.
        let out_task = tokio::spawn(async move { let mut buf = Vec::new(); stdout.read_to_end(&mut buf).await.map(|_| buf) });
        let err_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut log = String::new();
            while let Ok(Some(line)) = lines.next_line().await {
                match line.strip_prefix("PROGRESS ").and_then(|j| serde_json::from_str::<ConversionProgress>(j).ok()) {
                    Some(p) => on_progress(p),
                    None => { log.push_str(&line); log.push('\n'); }
                }
            }
            log
        });
        let (tx, rx) = tokio::sync::oneshot::channel();
        CANCELS.lock().unwrap().insert(job.id.clone(), tx);
        let status = tokio::select! {
            s = child.wait() => s,
            _ = rx => { let _ = child.kill().await; CANCELS.lock().unwrap().remove(&job.id); anyhow::bail!("Conversão cancelada") }
        };
        CANCELS.lock().unwrap().remove(&job.id);
        let status = status.context("Falha ao executar sidecar")?;
        let stdout = out_task.await??;
        let log = err_task.await.unwrap_or_default();
        if !status.success() {
            error!("Sidecar erro: {}", log);
            anyhow::bail!("Conversão falhou: {}", log.trim());
        }
        serde_json::from_slice(&stdout).context("Falha ao ler o resultado do sidecar")
    }

    pub async fn build_edited_font(&self, build: GlyphProjectBuild) -> Result<PathBuf> {
        info!("Gerando fonte editada project_id={}", build.project_id);

        let input_json = serde_json::to_string(&build)?;

        let output = self.execute("build-font", input_json).await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            error!("Sidecar build-font erro: {}", stderr);
            anyhow::bail!("Geração de fonte falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: serde_json::Value = serde_json::from_str(&stdout)?;

        let output_path = result["output_path"]
            .as_str()
            .context("output_path não encontrado no resultado")?;

        Ok(PathBuf::from(output_path))
    }

    /// Font Info (nomes, métricas, PANOSE, permissão de embutir) de uma face.
    pub async fn font_info(&self, source_font: PathBuf, index: i64) -> Result<serde_json::Value> {
        let output = self.execute("font-info", serde_json::json!({"source_font": source_font, "index": index}).to_string()).await?;
        if !output.status.success() { anyhow::bail!("Leitura da Font Info falhou: {}", String::from_utf8_lossy(&output.stderr)); }
        Ok(serde_json::from_slice(&output.stdout)?)
    }

    /// Salva uma CÓPIA nova com as mudanças; devolve o caminho. O original nunca é tocado.
    pub async fn font_info_save(&self, source_font: PathBuf, index: i64, output_dir: PathBuf, format: String, changes: serde_json::Value, extra: serde_json::Value) -> Result<PathBuf> {
        // extra: glyph_edits, kerning, spacing e composites (todos opcionais).
        let mut payload = serde_json::json!({"source_font": source_font, "index": index, "output_dir": output_dir, "format": format, "changes": changes});
        for key in ["glyph_edits", "kerning", "spacing", "composites"] {
            if let Some(v) = extra.get(key) { if !v.is_null() { payload[key] = v.clone(); } }
        }
        let output = self.execute("font-info-save", payload.to_string()).await?;
        if !output.status.success() { anyhow::bail!("Não deu para salvar a cópia: {}", String::from_utf8_lossy(&output.stderr)); }
        let v: serde_json::Value = serde_json::from_slice(&output.stdout)?;
        Ok(PathBuf::from(v["output"].as_str().context("Caminho da cópia não veio")?))
    }

    /// Kerning e espaçamento lateral de uma fonte (leitura).
    pub async fn font_spacing(&self, source_font: PathBuf, index: i64, characters: String, limit: i64) -> Result<serde_json::Value> {
        let payload = serde_json::json!({"source_font": source_font, "index": index, "characters": characters, "limit": limit});
        let output = self.execute("font-spacing", payload.to_string()).await?;
        if !output.status.success() { anyhow::bail!("Leitura do kerning falhou: {}", String::from_utf8_lossy(&output.stderr)); }
        Ok(serde_json::from_slice(&output.stdout)?)
    }

    /// Comando JSON com progresso ("PROGRESS {json}" no stderr). Usado pelo template do Studio.
    pub async fn run_with_progress(&self, command: &str, payload: serde_json::Value, on_progress: impl Fn(ConversionProgress) + Send + 'static) -> Result<serde_json::Value> {
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
        let mut cmd = Command::new(&self.sidecar_path);
        cmd.creation_flags(0x08000000);
        cmd.kill_on_drop(true);
        let mut child = cmd.args([command, "--input", "-"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
            .spawn().context("Falha ao iniciar sidecar")?;
        let mut stdin = child.stdin.take().context("Entrada do sidecar indisponível")?;
        stdin.write_all(payload.to_string().as_bytes()).await?;
        drop(stdin);
        let mut stdout = child.stdout.take().context("Saída do sidecar indisponível")?;
        let stderr = child.stderr.take().context("Erros do sidecar indisponíveis")?;
        let out_task = tokio::spawn(async move { let mut buf = Vec::new(); stdout.read_to_end(&mut buf).await.map(|_| buf) });
        let err_task = tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut log = String::new();
            while let Ok(Some(line)) = lines.next_line().await {
                match line.strip_prefix("PROGRESS ").and_then(|j| serde_json::from_str::<ConversionProgress>(j).ok()) {
                    Some(p) => on_progress(p),
                    None => { log.push_str(&line); log.push('\n'); }
                }
            }
            log
        });
        let status = tokio::time::timeout(std::time::Duration::from_secs(600), child.wait()).await
            .context("Tempo limite do sidecar excedido")?.context("Falha ao executar sidecar")?;
        let stdout = out_task.await??;
        let log = err_task.await.unwrap_or_default();
        if !status.success() { anyhow::bail!("{}", log.trim().trim_start_matches("[letra-tools ERROR]").trim()); }
        serde_json::from_slice(&stdout).context("Falha ao ler o resultado do sidecar")
    }

    /// Contornos e métricas de todos os glifos (Studio).
    pub async fn dump_glyphs(&self, source_font: PathBuf, index: i64) -> Result<serde_json::Value> {
        let output = self.execute("glyphs", serde_json::json!({"source_font": source_font, "index": index}).to_string()).await?;
        if !output.status.success() { anyhow::bail!("Leitura dos glifos falhou: {}", String::from_utf8_lossy(&output.stderr)); }
        Ok(serde_json::from_slice(&output.stdout)?)
    }
}

impl Default for SidecarManager {
    fn default() -> Self {
        Self::new().expect("Falha ao criar SidecarManager")
    }
}

// Executado somente nos workers de indexação. Nunca escrever no arquivo original.
pub fn normalize_for_indexing(source: &std::path::Path) -> Result<Vec<u8>> {
    use std::os::windows::process::CommandExt;
    let manager = SidecarManager::new()?;
    let temporary = tempfile::tempdir()?;
    let target = temporary.path().join("normalized.sfnt");
    let input = serde_json::json!({"input": source, "output": target}).to_string();
    // Saída em arquivo: um pipe que ninguém lê durante a espera pode encher e travar o processo.
    let log_path = temporary.path().join("stderr.txt");
    let mut child = std::process::Command::new(&manager.sidecar_path)
        .creation_flags(0x08000000).args(["normalize", "--input", &input])
        .stdout(Stdio::null()).stderr(std::fs::File::create(&log_path)?).spawn().context("Falha ao descomprimir fonte web")?;
    let started = std::time::Instant::now();
    while child.try_wait()?.is_none() {
        if started.elapsed() > std::time::Duration::from_secs(30) {
            let _ = child.kill(); let _ = child.wait();
            anyhow::bail!("Tempo limite ao descomprimir fonte web");
        }
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let status = child.wait()?;
    anyhow::ensure!(status.success(), "Falha ao descomprimir fonte web: {}", std::fs::read_to_string(&log_path).unwrap_or_default().trim());
    anyhow::ensure!(std::fs::metadata(&target)?.len() <= 128*1024*1024, "Fonte descomprimida excede 128 MB");
    Ok(std::fs::read(target)?)
}


#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn packaged_json_bridge() -> Result<()> {
        let manager = SidecarManager {
            sidecar_path: PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("../sidecar/dist/letra-tools.exe"),
        };
        let tmp = tempfile::tempdir()?;
        let source = tmp.path().join("fonte própria.ttf");
        std::fs::write(&source, include_bytes!("../../tests/fonts/LetraProbe.ttf"))?;
        let output = tmp.path().join("saída");
        let result = manager
            .convert_fonts(ConversionJob {
                id: "bridge".into(),
                items: vec![ConversionItem { path: source, index: 0 }],
                output_dir: Some(output),
                formats: vec!["woff2".into()],
                subset: None,
                custom_chars: Some("AÇ".repeat(20000)),
                web_kit: true,
            }, |_| {})
            .await?;
        assert!(result.errors.is_empty(), "{:?}", result.errors);
        assert_eq!(result.results.len(), 2); // woff2 + woff do kit web
        assert_eq!(result.kits.len(), 1);
        assert!(result.results[0].success);
        assert!(result.results[0].output.is_file());
        Ok(())
    }
}

