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
    pub input_files: Vec<PathBuf>,
    pub output_dir: PathBuf,
    pub formats: Vec<String>,
    pub subset: Option<String>,
    pub custom_chars: Option<String>,
    pub web_kit: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConversionResult {
    pub job_id: String,
    pub results: Vec<FileResult>,
    pub errors: Vec<String>,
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
pub struct DaFontImportResult { pub imported: Vec<String>, pub ignored: Vec<serde_json::Value>, pub failed: Vec<serde_json::Value>, pub license: Option<String> }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphProjectBuild {
    pub project_id: i64,
    pub source_font_path: PathBuf,
    pub glyph_edits: Vec<GlyphEdit>,
    pub new_family_name: String,
    pub output_path: PathBuf,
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

    pub async fn convert_fonts(&self, job: ConversionJob) -> Result<ConversionResult> {
        info!(
            "Iniciando conversão job={} arquivos={}",
            job.id,
            job.input_files.len()
        );

        let input_json = serde_json::to_string(&job)?;

        let output = self.execute("convert", input_json).await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            error!("Sidecar erro: {}", stderr);
            anyhow::bail!("Conversão falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: ConversionResult =
            serde_json::from_str(&stdout).context("Falha ao parsear resultado do sidecar")?;

        Ok(result)
    }

    pub async fn import_dafont_zip(&self, zip_path: PathBuf, output_dir: PathBuf) -> Result<DaFontImportResult> {
        let output = self.execute("import-dafont", serde_json::json!({"zip_path": zip_path, "output_dir": output_dir}).to_string()).await?;
        if !output.status.success() { anyhow::bail!("Importação DaFont falhou: {}", String::from_utf8_lossy(&output.stderr)); }
        Ok(serde_json::from_slice(&output.stdout)?)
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

    pub async fn export_svg_font(
        &self,
        project_id: i64,
        source_font: PathBuf,
        glyphs: Vec<GlyphEdit>,
        output_dir: PathBuf,
    ) -> Result<()> {
        info!("Exportando SVG font project_id={}", project_id);

        let input = serde_json::json!({
            "project_id": project_id,
            "source_font": source_font,
            "glyphs": glyphs,
            "output_dir": output_dir,
        });

        let output = self
            .execute("export-svg", serde_json::to_string(&input)?)
            .await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            anyhow::bail!("Export SVG falhou: {}", stderr);
        }

        Ok(())
    }

    pub async fn import_svg_font(
        &self,
        project_id: i64,
        input_dir: PathBuf,
        source_font: PathBuf,
    ) -> Result<Vec<GlyphEdit>> {
        info!("Importando SVG font project_id={}", project_id);

        let input = serde_json::json!({
            "project_id": project_id,
            "input_dir": input_dir,
            "source_font": source_font,
        });

        let output = self
            .execute("import-svg", serde_json::to_string(&input)?)
            .await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            anyhow::bail!("Import SVG falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: Vec<GlyphEdit> = serde_json::from_str(&stdout)?;

        Ok(result)
    }

    pub async fn generate_web_kit(
        &self,
        fonts: Vec<PathBuf>,
        output_dir: PathBuf,
        subset: Option<String>,
    ) -> Result<()> {
        info!("Gerando web kit para {} fontes", fonts.len());

        let input = serde_json::json!({
            "fonts": fonts,
            "output_dir": output_dir,
            "subset": subset,
        });

        let output = self
            .execute("web-kit", serde_json::to_string(&input)?)
            .await?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            anyhow::bail!("Web kit falhou: {}", stderr);
        }

        Ok(())
    }
}

impl Default for SidecarManager {
    fn default() -> Self {
        Self::new().expect("Falha ao criar SidecarManager")
    }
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
                input_files: vec![source],
                output_dir: output,
                formats: vec!["woff2".into()],
                subset: None,
                custom_chars: Some("AÇ".repeat(20000)),
                web_kit: true,
            })
            .await?;
        assert!(result.errors.is_empty(), "{:?}", result.errors);
        assert_eq!(result.results.len(), 1);
        assert!(result.results[0].success);
        assert!(result.results[0].output.is_file());
        Ok(())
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
