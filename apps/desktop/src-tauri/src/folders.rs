//! The user's chosen save folders. A folder can only be set through the native Windows folder dialog opened here; the page names a kind
//! ("mlab", "midi" or "video") and receives the paths for display, but never supplies a path.
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::OnceLock;

const KINDS: [&str; 3] = ["mlab", "midi", "video"];

fn store() -> Option<&'static PathBuf> { FILE.get() }
static FILE: OnceLock<PathBuf> = OnceLock::new();
/// Called once at start-up with the app's data folder.
pub fn init(dir: PathBuf) { let _ = FILE.set(dir.join("folders.json")); }

fn load() -> BTreeMap<String, String> {
    store().and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save(m: &BTreeMap<String, String>) -> Result<(), String> {
    let f = store().ok_or("Settings folder is not available.")?;
    if let Some(d) = f.parent() { std::fs::create_dir_all(d).map_err(|e| e.to_string())?; }
    std::fs::write(f, serde_json::to_vec_pretty(m).map_err(|e| e.to_string())?).map_err(|e| e.to_string())
}
/// The chosen folder for a kind, only while it still exists.
pub fn chosen(kind: &str) -> Option<PathBuf> { load().get(kind).map(PathBuf::from).filter(|p| p.is_dir()) }

fn check(kind: &str) -> Result<(), String> { if KINDS.contains(&kind) { Ok(()) } else { Err("Unknown folder kind.".into()) } }

#[tauri::command]
pub fn folders_get() -> BTreeMap<String, String> { load() }

#[tauri::command]
pub async fn folder_pick(kind: String) -> Result<BTreeMap<String, String>, String> {
    check(&kind)?;
    let picked = tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().set_title("Choose a folder").pick_folder()).await.map_err(|e| e.to_string())?;
    let mut m = load();
    if let Some(p) = picked { m.insert(kind, p.to_string_lossy().into_owned()); save(&m)?; }
    Ok(m)
}

/// Opens a save folder in File Explorer: the chosen one, or for videos the default Videos\Musica-Lab folder.
#[tauri::command]
pub fn folder_open(app: tauri::AppHandle, kind: String) -> Result<BTreeMap<String, String>, String> {
    use std::os::windows::process::CommandExt;
    use tauri::Manager;
    check(&kind)?;
    let m = load();
    let dir = match (chosen(&kind), m.contains_key(&kind), kind.as_str()) {
        (Some(d), _, _) => d,
        (None, true, _) => return Err("The chosen folder no longer exists. Choose it again.".into()),
        (None, false, "video") => {
            let d = app.path().video_dir().map_err(|e| format!("Could not find the Videos folder: {e}"))?.join("Musica-Lab");
            std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
            d
        }
        _ => return Err("No folder is chosen yet.".into()),
    };
    // quoted as one argument: Explorer would otherwise split a path that contains commas
    std::process::Command::new("explorer.exe").raw_arg(format!("\"{}\"", dir.display())).spawn().map_err(|e| e.to_string())?;
    Ok(m)
}

#[tauri::command]
pub fn folder_reset(kind: String) -> Result<BTreeMap<String, String>, String> {
    check(&kind)?;
    let mut m = load(); m.remove(&kind); save(&m)?; Ok(m)
}
