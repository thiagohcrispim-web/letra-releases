//! Leitura de detalhes de uma face para as ferramentas de designer:
//! caracteres do cmap, eixos variáveis, instâncias nomeadas e recursos OpenType.

use read_fonts::tables::cmap::CmapSubtable;
use read_fonts::types::NameId;
use read_fonts::{FontRef, TableProvider};
use serde::Serialize;
use std::collections::BTreeSet;

#[derive(Debug, Serialize)]
pub struct Axis {
    pub tag: String,
    pub name: String,
    pub min: f32,
    pub default: f32,
    pub max: f32,
}

#[derive(Debug, Serialize)]
pub struct Instance {
    pub name: String,
    pub coords: Vec<f32>,
}

#[derive(Debug, Serialize)]
pub struct FontDetails {
    /// Códigos Unicode mapeados, em ordem.
    pub codepoints: Vec<u32>,
    pub axes: Vec<Axis>,
    pub instances: Vec<Instance>,
    /// Tags de recursos GSUB/GPOS (liga, smcp, onum, ss01…), sem repetição.
    pub features: Vec<String>,
    /// Textos da tabela name para o painel "+ Info".
    pub names: FontNames,
    /// fsType da OS/2 (permissão de embutir); None se a fonte não tem OS/2.
    pub embedding: Option<u16>,
}

/// Textos de identidade e licença guardados dentro da fonte (tabela name).
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontNames {
    pub copyright: Option<String>,
    pub version: Option<String>,
    pub trademark: Option<String>,
    pub manufacturer: Option<String>,
    pub designer: Option<String>,
    pub description: Option<String>,
    pub vendor_url: Option<String>,
    pub designer_url: Option<String>,
    pub license: Option<String>,
    pub license_url: Option<String>,
}

fn name_of(font: &FontRef<'_>, id: NameId) -> Option<String> {
    let name = font.name().ok()?;
    name.name_record()
        .iter()
        .filter(|r| r.name_id() == id)
        .filter_map(|r| r.string(name.string_data()).ok())
        .map(|s| s.to_string())
        .find(|s| !s.is_empty())
}

fn codepoints(font: &FontRef<'_>) -> Vec<u32> {
    let mut set = BTreeSet::new();
    let Ok(cmap) = font.cmap() else { return Vec::new() };
    let data = cmap.offset_data();
    for record in cmap.encoding_records() {
        match record.subtable(data) {
            Ok(CmapSubtable::Format4(t)) => set.extend(t.iter().filter(|(_, g)| g.to_u16() != 0).map(|(c, _)| c)),
            Ok(CmapSubtable::Format12(t)) => set.extend(t.iter().filter(|(_, g)| g.to_u16() != 0).map(|(c, _)| c)),
            _ => {}
        }
    }
    // Controles e não-caracteres não interessam no mapa de glifos.
    set.into_iter().filter(|&c| c >= 0x20 && !(0x7F..0xA0).contains(&c) && c != 0xFFFF).collect()
}

/// Lê os detalhes da face `index` dentro do arquivo. Nunca entra em pânico com fonte ruim.
pub fn font_details(bytes: &[u8], index: u32) -> Result<FontDetails, String> {
    let font = FontRef::from_index(bytes, index).map_err(|e| format!("Fonte ilegível: {e}"))?;

    let mut axes = Vec::new();
    let mut instances = Vec::new();
    if let Ok(fvar) = font.fvar() {
        if let Ok(records) = fvar.axes() {
            for a in records {
                let tag = a.axis_tag().to_string();
                axes.push(Axis {
                    name: name_of(&font, a.axis_name_id()).unwrap_or_else(|| tag.clone()),
                    tag,
                    min: a.min_value().to_f64() as f32,
                    default: a.default_value().to_f64() as f32,
                    max: a.max_value().to_f64() as f32,
                });
            }
        }
        if let Ok(list) = fvar.instances() {
            for inst in list.iter().flatten() {
                instances.push(Instance {
                    name: name_of(&font, inst.subfamily_name_id).unwrap_or_else(|| "Instância".into()),
                    coords: inst.coordinates.iter().map(|c| c.get().to_f64() as f32).collect(),
                });
            }
        }
    }

    let mut features = BTreeSet::new();
    if let Ok(list) = font.gsub().and_then(|t| t.feature_list()) {
        features.extend(list.feature_records().iter().map(|r| r.feature_tag().to_string()));
    }
    if let Ok(list) = font.gpos().and_then(|t| t.feature_list()) {
        features.extend(list.feature_records().iter().map(|r| r.feature_tag().to_string()));
    }

    let n = |id: NameId| name_of(&font, id).map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
    let names = FontNames {
        copyright: n(NameId::COPYRIGHT_NOTICE),
        version: n(NameId::VERSION_STRING),
        trademark: n(NameId::TRADEMARK),
        manufacturer: n(NameId::MANUFACTURER),
        designer: n(NameId::DESIGNER),
        description: n(NameId::DESCRIPTION),
        vendor_url: n(NameId::VENDOR_URL),
        designer_url: n(NameId::DESIGNER_URL),
        license: n(NameId::LICENSE_DESCRIPTION),
        license_url: n(NameId::LICENSE_URL),
    };
    let embedding = font.os2().ok().map(|o| o.fs_type());
    Ok(FontDetails { codepoints: codepoints(&font), axes, instances, features: features.into_iter().collect(), names, embedding })
}

/// A face tem todos os caracteres do texto? (espaços e quebras não contam)
pub fn supports_text(bytes: &[u8], index: u32, text: &str) -> bool {
    let Ok(font) = FontRef::from_index(bytes, index) else { return false };
    let Ok(cmap) = font.cmap() else { return false };
    text.chars().filter(|c| !c.is_whitespace()).all(|c| cmap.map_codepoint(c).is_some())
}
