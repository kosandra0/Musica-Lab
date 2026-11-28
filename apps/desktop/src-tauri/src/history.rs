//! "My Files": every project, MIDI file and video Musica-Lab saved, plus what is found in the save folders (so files made before this list
//! existed appear too). Nothing is uploaded and no file is moved or deleted. The page can only act on a path this module listed itself.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};
use std::time::UNIX_EPOCH;
use tauri::{AppHandle, Manager};

const MAX_RECORDS: usize = 20_000;
const MAX_PER_FOLDER: usize = 5_000;

#[derive(Serialize, Deserialize, Clone)]
struct Record { path: String, kind: String, saved: u64 }
#[derive(Serialize, Deserialize, Default)]
struct Store { #[serde(default)] items: Vec<Record>, #[serde(default)] folders: Vec<String> }

#[derive(Serialize)]
pub struct Item { path: String, name: String, folder: String, kind: String, time: u64, size: u64, exists: bool }
#[derive(Serialize)]
pub struct Listing { items: Vec<Item>, folders: Vec<String> }

static FILE: OnceLock<PathBuf> = OnceLock::new();
pub fn init(dir: PathBuf) { let _ = FILE.set(dir.join("history.json")); }
fn lock() -> std::sync::MutexGuard<'static, ()> { static L: Mutex<()> = Mutex::new(()); L.lock().unwrap_or_else(|e| e.into_inner()) }
fn listed() -> &'static Mutex<HashSet<String>> { static S: OnceLock<Mutex<HashSet<String>>> = OnceLock::new(); S.get_or_init(Default::default) }

/// A missing list is empty; an unreadable one is an error, so that it is never overwritten with an empty one.
fn load() -> Result<Store, String> {
    let Some(f) = FILE.get() else { return Err("The file list is not available.".into()) };
    match std::fs::read(f) {
        Ok(b) => serde_json::from_slice(&b).map_err(|e| format!("The file list is damaged ({e}).")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Store::default()),
        Err(e) => Err(format!("The file list could not be read: {e}")),
    }
}
fn store(s: &Store) -> Result<(), String> {
    let f = FILE.get().ok_or("The file list is not available.")?;
    if let Some(d) = f.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    let tmp = f.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).and_then(|_| std::fs::rename(&tmp, f)).map_err(|e| e.to_string())
}
fn millis(t: std::io::Result<std::time::SystemTime>) -> u64 { t.ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0) }
fn extension(p: &Path) -> String { p.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase() }
/// The kind a file has when nothing was recorded about it; None for files this list does not show.
fn kind_of(p: &Path) -> Option<&'static str> { match extension(p).as_str() { "mlab" => Some("mlab"), "mid" | "midi" => Some("midi"), "mp4" => Some("video"), _ => None } }

/// Remembers a file Musica-Lab has just written. `kind` None = decided by the extension. A failure never fails the save itself.
pub fn record(path: &Path, kind: Option<&str>) {
    let Some(kind) = kind.map(str::to_string).or_else(|| kind_of(path).map(str::to_string)) else { return };
    let _g = lock();
    let Ok(mut s) = load() else { return };
    let p = path.to_string_lossy().into_owned();
    s.items.retain(|r| r.path != p);
    s.items.push(Record { path: p, kind, saved: millis(Ok(std::time::SystemTime::now())) });
    if s.items.len() > MAX_RECORDS { let n = s.items.len() - MAX_RECORDS; s.items.drain(..n); }
    let _ = store(&s);
}

fn item(path: &Path, kind: &str, recorded: u64) -> Item {
    let meta = std::fs::metadata(path).ok().filter(|m| m.is_file());
    let text = |p: Option<&std::ffi::OsStr>| p.map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    Item {
        path: path.to_string_lossy().into_owned(), name: text(path.file_name()), folder: text(path.parent().map(Path::as_os_str)), kind: kind.into(),
        time: meta.as_ref().map(|m| millis(m.modified())).filter(|t| *t > 0).unwrap_or(recorded), size: meta.as_ref().map(|m| m.len()).unwrap_or(0), exists: meta.is_some(),
    }
}

fn build(app: &AppHandle) -> Result<Listing, String> {
    let s = { let _g = lock(); load()? };
    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for r in s.items.iter().rev() { if seen.insert(r.path.to_lowercase()) { items.push(item(Path::new(&r.path), &r.kind, r.saved)); } }
    // (folder, the only kind wanted there)
    let mut scan: Vec<(PathBuf, Option<&str>)> = Vec::new();
    if let Ok(v) = app.path().video_dir() { scan.push((v.join("Musica-Lab"), Some("video"))); }
    for k in ["video", "mlab", "midi"] { if let Some(d) = crate::folders::chosen(k) { scan.push((d, Some(k))); } }
    for f in &s.folders { scan.push((PathBuf::from(f), None)); }
    for (dir, only) in scan {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten().take(MAX_PER_FOLDER) {
            let p = e.path();
            let Some(kind) = kind_of(&p) else { continue };
            let name = e.file_name().to_string_lossy().to_lowercase();
            if only.is_some_and(|o| o != kind) || name.starts_with('.') || name.contains(".partial") || name.contains(".tmp") || !p.is_file() { continue; }
            if seen.insert(p.to_string_lossy().to_lowercase()) { items.push(item(&p, kind, 0)); }
        }
    }
    items.sort_by(|a, b| b.time.cmp(&a.time));
    *listed().lock().unwrap_or_else(|e| e.into_inner()) = items.iter().map(|i| i.path.clone()).collect();
    Ok(Listing { items, folders: s.folders })
}

#[tauri::command]
pub async fn history_list(app: AppHandle) -> Result<Listing, String> { tauri::async_runtime::spawn_blocking(move || build(&app)).await.map_err(|e| e.to_string())? }

/// Adds a folder to look in, chosen in the Windows folder dialog.
#[tauri::command]
pub async fn history_add_folder(app: AppHandle) -> Result<Listing, String> {
    let picked = tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().set_title("Choose a folder with your music or video files").pick_folder()).await.map_err(|e| e.to_string())?;
    if let Some(p) = picked {
        let _g = lock(); let mut s = load()?; let p = p.to_string_lossy().into_owned();
        if !s.folders.contains(&p) { s.folders.push(p); store(&s)?; }
    }
    history_list(app).await
}
/// Stops looking in a folder. The folder and its files are not touched.
#[tauri::command]
pub async fn history_remove_folder(app: AppHandle, folder: String) -> Result<Listing, String> {
    { let _g = lock(); let mut s = load()?; s.folders.retain(|f| *f != folder); store(&s)?; }
    history_list(app).await
}

fn known(path: &str) -> Result<PathBuf, String> {
    if !listed().lock().unwrap_or_else(|e| e.into_inner()).contains(path) { return Err("That file is not in your list.".into()); }
    let p = PathBuf::from(path);
    if !p.is_file() { return Err("That file has been moved or deleted.".into()); }
    Ok(p)
}
#[tauri::command]
pub fn history_reveal(path: String) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let p = known(&path)?;
    Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", p.display())).spawn().map_err(|e| e.to_string())?;
    Ok(())
}
/// Plays a listed video in the default video player.
#[tauri::command]
pub fn history_play(path: String) -> Result<(), String> {
    let p = known(&path)?;
    if extension(&p) != "mp4" { return Err("Only videos can be played this way.".into()); }
    Command::new("explorer.exe").arg(&p).spawn().map_err(|e| e.to_string())?;
    Ok(())
}
/// Hands a listed project or MIDI file to the page, to be opened like one picked in the Open dialog.
#[tauri::command]
pub fn history_pick(path: String) -> Result<serde_json::Value, String> {
    let p = known(&path)?;
    if !matches!(kind_of(&p), Some("mlab" | "midi")) { return Err("Only projects and MIDI files can be opened in Musica-Lab.".into()); }
    Ok(crate::files::entry(p))
}
