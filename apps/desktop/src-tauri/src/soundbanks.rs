//! Imported SoundFont library (desktop only).
//!
//! The user picks a .sf2/.sf3 with the native file dialog; this side validates the file header, checks free space, and COPIES it into the
//! app's own data folder (`<app data>/soundfonts/<id>.sf2|sf3`). The original file is never touched. Library metadata lives in
//! `library.json` next to the copies (written atomically). Nothing in this folder is removed by an update; the installer's uninstaller keeps
//! it unless the user explicitly asks it to delete application data.
//!
//! The web UI only ever sees ids (16 hex digits), never paths, and can only read, list, register and remove files inside that folder.

use serde_json::Value;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

/// Largest bank accepted. The whole file has to be held in memory while it is parsed (twice for a short moment), which an 8 GB PC can do
/// for banks of this size; larger files are refused with a clear message instead of freezing the machine.
const MAX_BYTES: u64 = 600 * 1024 * 1024;
const MIN_BYTES: u64 = 1024;
const COPY_BLOCK: usize = 4 * 1024 * 1024;
const ORPHAN_AGE_SECS: u64 = 3600;

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app.path().app_data_dir().map_err(|e| format!("The application data folder is not available: {e}"))?.join("soundfonts");
    fs::create_dir_all(&d).map_err(|e| format!("The soundfont folder could not be created: {e}"))?;
    Ok(d)
}
fn valid_id(id: &str) -> bool { id.len() == 16 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) }
fn new_id() -> String {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{:016x}", nanos.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ ((std::process::id() as u64) << 32) ^ n)
}
fn file_for(d: &Path, id: &str) -> Option<PathBuf> {
    for ext in ["sf2", "sf3"] { let p = d.join(format!("{id}.{ext}")); if p.is_file() { return Some(p); } }
    None
}
fn lib_path(d: &Path) -> PathBuf { d.join("library.json") }
fn read_lib(d: &Path) -> Vec<Value> {
    match fs::read(lib_path(d)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()) {
        Some(Value::Array(a)) => a,
        _ => {
            // a damaged library file is kept aside (never overwritten silently) and the library starts empty
            if lib_path(d).is_file() { let _ = fs::rename(lib_path(d), d.join(format!("library.damaged-{}.json", new_id()))); }
            Vec::new()
        }
    }
}
fn write_lib(d: &Path, entries: &[Value]) -> Result<(), String> {
    let tmp = d.join("library.json.tmp");
    let text = serde_json::to_vec_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(&tmp, text).map_err(|e| format!("The soundfont library could not be saved: {e}"))?;
    fs::rename(&tmp, lib_path(d)).map_err(|e| format!("The soundfont library could not be saved: {e}"))
}

/// Header check shared with the JS side's wording: RIFF....sfbk
fn check_header(head: &[u8], size: u64) -> Result<(), String> {
    if size < MIN_BYTES { return Err("The file is too small to be a SoundFont.".into()); }
    if size > MAX_BYTES { return Err(format!("The file is {} MB. Musica-Lab Desktop accepts SoundFont banks up to {} MB because the whole bank is held in memory while it is used.", size / 1_048_576, MAX_BYTES / 1_048_576)); }
    if head.len() < 12 { return Err("The file could not be read.".into()); }
    if &head[0..4] == b"RIFF" && &head[8..12] == b"DLS " { return Err("This is a DLS bank. Only SoundFont 2 and 3 (.sf2, .sf3) files can be imported.".into()); }
    if &head[0..4] != b"RIFF" || &head[8..12] != b"sfbk" { return Err("This is not a SoundFont 2/3 file (it does not start with the RIFF \"sfbk\" header).".into()); }
    Ok(())
}

/// Opens the native file dialog, validates the chosen file's header and size, and copies it into the library folder.
/// Returns `null` when the dialog is cancelled, or `{ id, name, ext, size }` for the staged copy (not yet registered: the web side lists
/// its presets, then calls `soundfont_register`; if the bank turns out unusable it calls `soundfont_remove`).
#[tauri::command]
pub async fn soundfont_pick(app: AppHandle) -> Result<Option<Value>, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| {
        rfd::FileDialog::new().set_title("Import a SoundFont").add_filter("SoundFont (.sf2, .sf3)", &["sf2", "sf3"]).pick_file()
    }).await.map_err(|e| e.to_string())?;
    let Some(src) = picked else { return Ok(None) };
    let d = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Option<Value>, String> {
        let ext = match src.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()) {
            Some(e) if e == "sf2" || e == "sf3" => e,
            _ => return Err("Choose a .sf2 or .sf3 file.".into()),
        };
        let meta = fs::metadata(&src).map_err(|e| format!("The file could not be read: {e}"))?;
        let size = meta.len();
        let mut input = fs::File::open(&src).map_err(|e| format!("The file could not be opened: {e}"))?;
        let mut head = [0u8; 12]; let n = input.read(&mut head).map_err(|e| format!("The file could not be read: {e}"))?;
        check_header(&head[..n], size)?;
        // a RIFF size that disagrees with the file length means it is truncated or damaged
        let riff = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as u64 + 8;
        if riff > size { return Err(format!("The file is damaged or incomplete (its header announces {} bytes but only {} are present).", riff, size)); }
        if let Some(free) = crate::free_bytes_pub(&d) { if free < size + 200 * 1024 * 1024 { return Err(format!("There is not enough free disk space to import this bank ({} MB needed).", (size + 200 * 1024 * 1024) / 1_048_576)); } }
        let id = new_id();
        let part = d.join(format!("{id}.{ext}.partial"));
        let dst = d.join(format!("{id}.{ext}"));
        input.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        let mut out = fs::File::create(&part).map_err(|e| format!("The library file could not be created: {e}"))?;
        let mut buf = vec![0u8; COPY_BLOCK];
        let copy = (|| -> std::io::Result<()> { loop { let k = input.read(&mut buf)?; if k == 0 { break; } out.write_all(&buf[..k])?; } out.sync_all() })();
        drop(out);
        if let Err(e) = copy { let _ = fs::remove_file(&part); return Err(format!("The file could not be copied: {e}")); }
        if fs::metadata(&part).map(|m| m.len()).unwrap_or(0) != size { let _ = fs::remove_file(&part); return Err("The copy is not the same size as the original; the import was stopped.".into()); }
        fs::rename(&part, &dst).map_err(|e| { let _ = fs::remove_file(&part); format!("The library file could not be finished: {e}") })?;
        let name = src.file_stem().and_then(|s| s.to_str()).unwrap_or("SoundFont").to_string();
        Ok(Some(serde_json::json!({ "id": id, "name": name, "ext": ext, "size": size })))
    }).await.map_err(|e| e.to_string())?
}

/// Reads `len` bytes at `offset` of a library file as raw bytes (the web side assembles a bank from 8 MB pieces).
#[tauri::command]
pub fn soundfont_read(app: AppHandle, id: String, offset: u64, len: u64) -> Result<Response, String> {
    if !valid_id(&id) { return Err("Invalid soundfont id.".into()); }
    let d = dir(&app)?;
    let p = file_for(&d, &id).ok_or("The SoundFont file is missing from the library.")?;
    let mut f = fs::File::open(&p).map_err(|e| format!("The SoundFont file could not be opened: {e}"))?;
    let size = f.metadata().map_err(|e| e.to_string())?.len();
    if offset >= size { return Ok(Response::new(Vec::new())); }
    let n = len.min(size - offset).min(16 * 1024 * 1024) as usize;
    f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; n];
    f.read_exact(&mut buf).map_err(|e| format!("The SoundFont file could not be read: {e}"))?;
    Ok(Response::new(buf))
}

/// Adds or replaces the metadata entry of a staged/imported file (name, presets, original file name, import time ...).
#[tauri::command]
pub fn soundfont_register(app: AppHandle, id: String, meta: Value) -> Result<(), String> {
    if !valid_id(&id) { return Err("Invalid soundfont id.".into()); }
    let d = dir(&app)?;
    let p = file_for(&d, &id).ok_or("The SoundFont file is missing from the library.")?;
    let size = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
    let mut entries = read_lib(&d);
    let mut entry = meta; if !entry.is_object() { return Err("Invalid metadata.".into()); }
    let o = entry.as_object_mut().unwrap();
    o.insert("id".into(), Value::String(id.clone()));
    o.insert("size".into(), Value::from(size));
    o.insert("ext".into(), Value::String(p.extension().and_then(|e| e.to_str()).unwrap_or("sf2").into()));
    entries.retain(|e| e.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
    entries.push(entry);
    write_lib(&d, &entries)
}

/// Lists the library. Each entry gets `missing: true` when its file is gone or has a different size than when it was imported.
/// Staged copies that never got registered (older than an hour) are removed: they are Musica-Lab's own temporary copies.
#[tauri::command]
pub fn soundfont_library(app: AppHandle) -> Result<Vec<Value>, String> {
    let d = dir(&app)?;
    let mut entries = read_lib(&d);
    let known: Vec<String> = entries.iter().filter_map(|e| e.get("id").and_then(|v| v.as_str()).map(String::from)).collect();
    if let Ok(rd) = fs::read_dir(&d) {
        for f in rd.flatten() {
            let name = f.file_name().to_string_lossy().to_string();
            let stem = name.split('.').next().unwrap_or("");
            let ours = valid_id(stem) && (name.ends_with(".sf2") || name.ends_with(".sf3") || name.ends_with(".partial"));
            if !ours || known.iter().any(|k| k == stem) { continue; }
            let age = f.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|e| e.as_secs()).unwrap_or(0);
            if age > ORPHAN_AGE_SECS { let _ = fs::remove_file(f.path()); }
        }
    }
    for e in entries.iter_mut() {
        let id = e.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let want = e.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
        let state = match file_for(&d, &id).and_then(|p| fs::metadata(p).ok()) { None => "missing", Some(m) if m.len() != want => "changed", Some(_) => "ok" };
        if let Some(o) = e.as_object_mut() { o.insert("state".into(), Value::String(state.into())); }
    }
    Ok(entries)
}

/// Removes an imported bank: its library copy and its metadata. The user's original file is never touched.
#[tauri::command]
pub fn soundfont_remove(app: AppHandle, id: String) -> Result<(), String> {
    if !valid_id(&id) { return Err("Invalid soundfont id.".into()); }
    let d = dir(&app)?;
    for ext in ["sf2", "sf3", "sf2.partial", "sf3.partial"] { let p = d.join(format!("{id}.{ext}")); if p.is_file() { fs::remove_file(&p).map_err(|e| format!("The library file could not be removed: {e}"))?; } }
    let mut entries = read_lib(&d);
    let before = entries.len();
    entries.retain(|e| e.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
    if entries.len() != before { write_lib(&d, &entries)?; }
    Ok(())
}
