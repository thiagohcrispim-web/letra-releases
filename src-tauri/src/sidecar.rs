//! Ponte com sidecar Python (fontTools) para conversão e geração de fontes

use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::Arc;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;
use tracing::{info, warn, error};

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
    running_jobs: Arc<Mutex<std::collections::HashMap<String, tokio::process::Child>>>,
}

impl SidecarManager {
    pub fn new() -> Result<Self> {
        // O sidecar é empacotado junto com o app (externalBin no tauri.conf.json)
        let sidecar_path = std::env::current_exe()?
            .parent()
            .unwrap()
            .join("letra-tools.exe");

        if !sidecar_path.exists() {
            // Em desenvolvimento, pode estar em ../sidecar/
            let dev_path = std::env::current_exe()?
                .parent()
                .unwrap()
                .join("../sidecar/letra-tools.exe");
            if dev_path.exists() {
                return Ok(Self {
                    sidecar_path: dev_path.canonicalize()?,
                    running_jobs: Arc::new(Mutex::new(std::collections::HashMap::new())),
                });
            }
        }

        Ok(Self {
            sidecar_path,
            running_jobs: Arc::new(Mutex::new(std::collections::HashMap::new())),
        })
    }

    pub async fn convert_fonts(&self, job: ConversionJob) -> Result<ConversionResult> {
        info!("Iniciando conversão job={} arquivos={}", job.id, job.input_files.len());

        let input_json = serde_json::to_string(&job)?;

        let mut cmd = Command::new(&self.sidecar_path);
        cmd.arg("convert")
            .arg("--input")
            .arg(input_json)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd.output().context("Falha ao executar sidecar")?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            error!("Sidecar erro: {}", stderr);
            anyhow::bail!("Conversão falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: ConversionResult = serde_json::from_str(&stdout)
            .context("Falha ao parsear resultado do sidecar")?;

        Ok(result)
    }

    pub async fn build_edited_font(&self, build: GlyphProjectBuild) -> Result<PathBuf> {
        info!("Gerando fonte editada project_id={}", build.project_id);

        let input_json = serde_json::to_string(&build)?;

        let mut cmd = Command::new(&self.sidecar_path);
        cmd.arg("build-font")
            .arg("--input")
            .arg(input_json)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd.output().context("Falha ao executar sidecar")?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            error!("Sidecar build-font erro: {}", stderr);
            anyhow::bail!("Geração de fonte falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: serde_json::Value = serde_json::from_str(&stdout)?;

        let output_path = result["output_path"].as_str()
            .context("output_path não encontrado no resultado")?;

        Ok(PathBuf::from(output_path))
    }

    pub async fn export_svg_font(&self, project_id: i64, source_font: PathBuf, glyphs: Vec<GlyphEdit>, output_dir: PathBuf) -> Result<()> {
        info!("Exportando SVG font project_id={}", project_id);

        let input = serde_json::json!({
            "project_id": project_id,
            "source_font": source_font,
            "glyphs": glyphs,
            "output_dir": output_dir,
        });

        let mut cmd = Command::new(&self.sidecar_path);
        cmd.arg("export-svg")
            .arg("--input")
            .arg(serde_json::to_string(&input)?)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd.output().context("Falha ao executar sidecar")?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            anyhow::bail!("Export SVG falhou: {}", stderr);
        }

        Ok(())
    }

    pub async fn import_svg_font(&self, project_id: i64, input_dir: PathBuf, source_font: PathBuf) -> Result<Vec<GlyphEdit>> {
        info!("Importando SVG font project_id={}", project_id);

        let input = serde_json::json!({
            "project_id": project_id,
            "input_dir": input_dir,
            "source_font": source_font,
        });

        let mut cmd = Command::new(&self.sidecar_path);
        cmd.arg("import-svg")
            .arg("--input")
            .arg(serde_json::to_string(&input)?)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd.output().context("Falha ao executar sidecar")?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            anyhow::bail!("Import SVG falhou: {}", stderr);
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let result: Vec<GlyphEdit> = serde_json::from_str(&stdout)?;

        Ok(result)
    }

    pub async fn generate_web_kit(&self, fonts: Vec<PathBuf>, output_dir: PathBuf, subset: Option<String>) -> Result<()> {
        info!("Gerando web kit para {} fontes", fonts.len());

        let input = serde_json::json!({
            "fonts": fonts,
            "output_dir": output_dir,
            "subset": subset,
        });

        let mut cmd = Command::new(&self.sidecar_path);
        cmd.arg("web-kit")
            .arg("--input")
            .arg(serde_json::to_string(&input)?)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd.output().context("Falha ao executar sidecar")?;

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