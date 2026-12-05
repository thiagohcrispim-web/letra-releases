//! Integração com o Windows fora da ativação: processos abertos.

use windows::Win32::Foundation::CloseHandle;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};

/// Apps da Adobe que só enxergam fontes novas depois de reabrir (ou têm cache próprio).
const ADOBE_APPS: [(&str, &str); 3] = [
    ("photoshop.exe", "Photoshop"),
    ("illustrator.exe", "Illustrator"),
    ("indesign.exe", "InDesign"),
];

/// Nomes dos apps Adobe abertos agora. Falhas viram lista vazia: é só uma dica.
pub fn adobe_apps_running() -> Vec<&'static str> {
    let mut found = Vec::new();
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return found;
        };
        let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut ok = Process32FirstW(snapshot, &mut entry).is_ok();
        while ok {
            let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
            let exe = String::from_utf16_lossy(&entry.szExeFile[..len]).to_ascii_lowercase();
            for (file, name) in ADOBE_APPS {
                if exe == file && !found.contains(&name) {
                    found.push(name);
                }
            }
            ok = Process32NextW(snapshot, &mut entry).is_ok();
        }
        let _ = CloseHandle(snapshot);
    }
    found
}
