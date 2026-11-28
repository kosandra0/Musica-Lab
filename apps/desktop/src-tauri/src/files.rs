//! Native file dialogs for opening and saving user files (MIDI files, projects, appearance files).
//!
//! The web view's own file pickers refuse some folders ("can't open files in this folder because it contains system files") and look like a
//! browser. In the desktop app every open/save goes through the normal Windows dialogs instead. The page never supplies a path: it only gets an
//! opaque token for a file the user picked, and can read from or write to exactly that file.

use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use tauri::ipc::Response;

const MAX_READ: u64 = 512 * 1024 * 1024;
const MAX_WRITE: usize = 256 * 1024 * 1024;

fn tokens() -> &'static Mutex<HashMap<String, PathBuf>> { static T: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new(); T.get_or_init(|| Mutex::new(HashMap::new())) }
fn new_token() -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    format!("{:016x}", nanos.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ ((std::process::id() as u64) << 32) ^ N.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
}
fn filter(kind: &str) -> (&'static str, &'static [&'static str]) {
    match kind { "midi" => ("MIDI file", &["mid", "midi"]), "mlab" => ("Musica-Lab project", &["mlab"]), "json" => ("Appearance file", &["json"]), _ => ("File", &["*"]) }
}
pub(crate) fn entry(path: PathBuf) -> Value {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    let token = new_token();
    tokens().lock().unwrap().insert(token.clone(), path);
    serde_json::json!({ "token": token, "name": name })
}

/// Opens the Windows "Open" dialog for one kind of file. `null` = cancelled.
#[tauri::command]
pub async fn file_pick_open(kind: String) -> Result<Option<Value>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || { let (label, exts) = filter(&kind); let mut d = rfd::FileDialog::new().set_title("Open"); if let Some(dir) = crate::folders::chosen(&kind) { d = d.set_directory(dir); } if exts != ["*"] { d = d.add_filter(label, exts); } d.pick_file() }).await.map_err(|e| e.to_string())?;
    Ok(picked.map(entry))
}

/// Opens the Windows "Save As" dialog (overwrite is confirmed by the dialog). `null` = cancelled.
#[tauri::command]
pub async fn file_pick_save(suggested: String, kind: String) -> Result<Option<Value>, String> {
    let kind2 = kind.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || { let (label, exts) = filter(&kind2); let mut d = rfd::FileDialog::new().set_title("Save As").set_file_name(&suggested).add_filter(label, exts); if let Some(dir) = crate::folders::chosen(&kind2) { d = d.set_directory(dir); } d.save_file() }).await.map_err(|e| e.to_string())?;
    Ok(picked.map(|mut p| { if p.extension().is_none() { let (_, exts) = filter(&kind); if let Some(e) = exts.first() { p.set_extension(e); } } entry(p) }))
}

/// Reads the whole file behind a token as raw bytes.
#[tauri::command]
pub fn file_read(token: String) -> Result<Response, String> {
    let path = tokens().lock().unwrap().get(&token).cloned().ok_or("That file was not chosen in this session.")?;
    let size = fs::metadata(&path).map_err(|e| format!("The file could not be read: {e}"))?.len();
    if size > MAX_READ { return Err(format!("The file is {} MB, which is more than Musica-Lab opens.", size / 1_048_576)); }
    fs::read(&path).map(Response::new).map_err(|e| format!("The file could not be read: {e}"))
}

/// Writes text to the file behind a token. The old file is replaced only after the new one was written completely.
#[tauri::command]
pub fn file_write(token: String, text: String) -> Result<(), String> {
    if text.len() > MAX_WRITE { return Err("The file would be too large.".into()); }
    let path = tokens().lock().unwrap().get(&token).cloned().ok_or("That file was not chosen in this session.")?;
    let tmp = path.with_extension(format!("{}.tmp-{}", path.extension().and_then(|e| e.to_str()).unwrap_or("dat"), new_token()));
    let res = (|| -> std::io::Result<()> { let mut f = fs::File::create(&tmp)?; f.write_all(text.as_bytes())?; f.sync_all()?; fs::rename(&tmp, &path) })();
    if let Err(e) = res { let _ = fs::remove_file(&tmp); return Err(format!("The file could not be saved: {e}")); }
    crate::history::record(&path, None);
    Ok(())
}

/// Writes raw bytes (a .mid file) to the file behind a token, replacing the old file only after the new one was written completely.
#[tauri::command]
pub fn file_write_bytes(token: String, data: Vec<u8>) -> Result<(), String> {
    if data.len() > MAX_WRITE { return Err("The file would be too large.".into()); }
    let path = tokens().lock().unwrap().get(&token).cloned().ok_or("That file was not chosen in this session.")?;
    let tmp = path.with_extension(format!("{}.tmp-{}", path.extension().and_then(|e| e.to_str()).unwrap_or("dat"), new_token()));
    let res = (|| -> std::io::Result<()> { let mut f = fs::File::create(&tmp)?; f.write_all(&data)?; f.sync_all()?; fs::rename(&tmp, &path) })();
    if let Err(e) = res { let _ = fs::remove_file(&tmp); return Err(format!("The file could not be saved: {e}")); }
    crate::history::record(&path, None);
    Ok(())
}
