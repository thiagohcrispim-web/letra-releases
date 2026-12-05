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

// ---------- Área de transferência (Studio) ----------

use windows::Win32::System::DataExchange::{
    CloseClipboard, EnumClipboardFormats, GetClipboardData, GetClipboardFormatNameW, OpenClipboard,
};
use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
use windows::Win32::Foundation::{HANDLE, HGLOBAL};

const CF_UNICODETEXT: u32 = 13;

/// Abre o clipboard, roda `f` e fecha sempre.
fn with_clipboard<T>(f: impl FnOnce() -> T) -> Result<T, String> {
    unsafe {
        // Outro app pode estar segurando o clipboard: tenta algumas vezes.
        let mut opened = false;
        for _ in 0..10 {
            if OpenClipboard(None).is_ok() { opened = true; break; }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        if !opened { return Err("Área de transferência ocupada por outro app".into()); }
        let out = f();
        let _ = CloseClipboard();
        Ok(out)
    }
}

fn format_name(format: u32) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClipboardFormatNameW(format, &mut buf) };
    if len > 0 { return String::from_utf16_lossy(&buf[..len as usize]); }
    match format {
        1 => "CF_TEXT".into(), 2 => "CF_BITMAP".into(), 3 => "CF_METAFILEPICT".into(), 7 => "CF_OEMTEXT".into(),
        8 => "CF_DIB".into(), 13 => "CF_UNICODETEXT".into(), 14 => "CF_ENHMETAFILE".into(), 15 => "CF_HDROP".into(),
        16 => "CF_LOCALE".into(), 17 => "CF_DIBV5".into(), n => format!("#{n}"),
    }
}

fn read_bytes(format: u32) -> Option<Vec<u8>> {
    unsafe {
        let handle: HANDLE = GetClipboardData(format).ok()?;
        let global = HGLOBAL(handle.0);
        let ptr = GlobalLock(global) as *const u8;
        if ptr.is_null() { return None; }
        let size = GlobalSize(global).min(32 * 1024 * 1024);
        let bytes = std::slice::from_raw_parts(ptr, size).to_vec();
        let _ = GlobalUnlock(global);
        Some(bytes)
    }
}

fn all_formats() -> Vec<u32> {
    let mut out = Vec::new();
    let mut f = 0u32;
    loop {
        f = unsafe { EnumClipboardFormats(f) };
        if f == 0 { break; }
        out.push(f);
    }
    out
}

pub fn clipboard_formats() -> Result<Vec<String>, String> {
    with_clipboard(|| all_formats().into_iter().map(|f| format!("{} ({f})", format_name(f))).collect())
}

pub fn clipboard_svg() -> Result<Option<String>, String> {
    with_clipboard(|| {
        let formats = all_formats();
        // 1) Texto que contenha <svg (Illustrator: "Copiar como código SVG", ou editores de texto).
        if formats.contains(&CF_UNICODETEXT) {
            if let Some(b) = read_bytes(CF_UNICODETEXT) {
                let units: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).take_while(|&u| u != 0).collect();
                let text = String::from_utf16_lossy(&units);
                if text.contains("<svg") { return Some(text); }
            }
        }
        // 2) Formatos registrados com SVG no nome (image/svg+xml, SVG, …).
        for f in formats {
            if format_name(f).to_lowercase().contains("svg") {
                if let Some(b) = read_bytes(f) {
                    let text = String::from_utf8_lossy(&b).trim_end_matches('\0').to_string();
                    if text.contains("<svg") { return Some(text); }
                }
            }
        }
        None
    })
}
