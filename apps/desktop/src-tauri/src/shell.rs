//! App icon choice and "open this project" support.
//! The icon id is checked against a fixed list compiled into the program; nothing from the web view reaches a command line or a path.
use std::os::windows::process::CommandExt;
use std::process::Command;
use tauri::{AppHandle, Manager};

#[link(name = "user32")]
extern "system" {
    fn LoadImageW(instance: *mut core::ffi::c_void, name: *const u16, kind: u32, cx: i32, cy: i32, flags: u32) -> *mut core::ffi::c_void;
    fn SendMessageW(hwnd: *mut core::ffi::c_void, msg: u32, wparam: usize, lparam: isize) -> isize;
}
/// The window toolkit sets only the small (title bar) icon; the taskbar and Alt+Tab use the BIG one, so it is set here from the same file.
fn set_big_icon(hwnd: *mut core::ffi::c_void, file: &std::path::Path) {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = file.as_os_str().encode_wide().chain(Some(0)).collect();
    const IMAGE_ICON: u32 = 1; const LR_LOADFROMFILE: u32 = 0x10; const WM_SETICON: u32 = 0x80; const ICON_BIG: usize = 1;
    unsafe { let h = LoadImageW(std::ptr::null_mut(), wide.as_ptr(), IMAGE_ICON, 256, 256, LR_LOADFROMFILE); if !h.is_null() { SendMessageW(hwnd, WM_SETICON, ICON_BIG, h as isize); } }
}

fn icon(id: &str) -> Option<(&'static [u8], &'static [u8])> {
    match id {
        "equalizer-5" => Some((include_bytes!("../icons/app/equalizer-5.png"), include_bytes!("../icons/app/equalizer-5.ico"))),
        "icon-1" => Some((include_bytes!("../icons/app/icon-1.png"), include_bytes!("../icons/app/icon-1.ico"))),
        "icon-3" => Some((include_bytes!("../icons/app/icon-3.png"), include_bytes!("../icons/app/icon-3.ico"))),
        "icon-4" => Some((include_bytes!("../icons/app/icon-4.png"), include_bytes!("../icons/app/icon-4.ico"))),
        "icon-6" => Some((include_bytes!("../icons/app/icon-6.png"), include_bytes!("../icons/app/icon-6.ico"))),
        "icon-7" => Some((include_bytes!("../icons/app/icon-7.png"), include_bytes!("../icons/app/icon-7.ico"))),
        "icon-8" => Some((include_bytes!("../icons/app/icon-8.png"), include_bytes!("../icons/app/icon-8.ico"))),
        "icon-9" => Some((include_bytes!("../icons/app/icon-9.png"), include_bytes!("../icons/app/icon-9.ico"))),
        "icon-10" => Some((include_bytes!("../icons/app/icon-10.png"), include_bytes!("../icons/app/icon-10.ico"))),
        "icon-11" => Some((include_bytes!("../icons/app/icon-11.png"), include_bytes!("../icons/app/icon-11.ico"))),
        "icon-12" => Some((include_bytes!("../icons/app/icon-12.png"), include_bytes!("../icons/app/icon-12.ico"))),
        "icon-13" => Some((include_bytes!("../icons/app/icon-13.png"), include_bytes!("../icons/app/icon-13.ico"))),
        "icon-14" => Some((include_bytes!("../icons/app/icon-14.png"), include_bytes!("../icons/app/icon-14.ico"))),
        "icon-15" => Some((include_bytes!("../icons/app/icon-15.png"), include_bytes!("../icons/app/icon-15.ico"))),
        _ => None,
    }
}

/// Points the Start menu, Desktop and pinned taskbar shortcuts that open THIS program at the chosen icon. Values travel in environment
/// variables to a fixed script. Shortcuts that open anything else are not touched; no shortcut is created or removed.
const SHORTCUTS: &str = r#"$ErrorActionPreference='SilentlyContinue'
$sh = New-Object -ComObject WScript.Shell
$dirs = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'), (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'), (Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\StartMenu'))
$changed = 0
foreach ($d in $dirs) { if (Test-Path -LiteralPath $d) { Get-ChildItem -LiteralPath $d -Filter *.lnk -Recurse | ForEach-Object { $l = $sh.CreateShortcut($_.FullName); if ($l.TargetPath -ieq $env:ML_EXE -and $l.IconLocation -ne ($env:ML_ICO + ',0')) { $l.IconLocation = $env:ML_ICO + ',0'; $l.Save(); $changed++ } } } }
if ($changed -gt 0) { & "$env:SystemRoot\System32\ie4uinit.exe" -show }
"#;

#[tauri::command]
pub async fn set_app_icon(app: AppHandle, id: String) -> Result<(), String> {
    let (png, ico) = icon(&id).ok_or("Unknown icon.")?;
    if let Some(w) = app.get_webview_window("main") {
        w.set_icon(tauri::image::Image::from_bytes(png).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("icons");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{id}.ico"));
    std::fs::write(&file, ico).map_err(|e| e.to_string())?;
    if let Some(w) = app.get_webview_window("main") { if let Ok(h) = w.hwnd() { set_big_icon(h.0 as *mut core::ffi::c_void, &file); } }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    Command::new(format!("{root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"))
        .args(["-NoProfile", "-NonInteractive", "-Command", SHORTCUTS])
        .env("ML_EXE", exe).env("ML_ICO", file)
        .creation_flags(0x0800_0000)
        .spawn().map_err(|e| e.to_string())?;
    Ok(())
}

/// The project file Windows started the app with (double-click on a .mlab file), handed to the page once as a file token.
#[tauri::command]
pub fn launch_project() -> Option<serde_json::Value> {
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst) { return None; }
    let p = std::path::PathBuf::from(std::env::args_os().nth(1)?);
    let is_project = p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("mlab")).unwrap_or(false);
    (is_project && p.is_file()).then(|| crate::files::entry(p))
}

// ---------------- closing with unsaved work ----------------
pub static UNSAVED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ASKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
#[tauri::command]
pub fn set_unsaved(unsaved: bool) { UNSAVED.store(unsaved, std::sync::atomic::Ordering::SeqCst); }

/// Closing the window (title bar, Alt+F4, taskbar) while there are unsaved changes keeps it open and asks the page to show its own
/// Yes / No dialog. If the page never answers (it is stuck), a second close request is let through so the window can always be closed.
#[tauri::command]
pub fn close_prompt_shown() { ASKING.store(false, std::sync::atomic::Ordering::SeqCst); }
#[tauri::command]
pub fn close_now(window: tauri::WebviewWindow) { UNSAVED.store(false, std::sync::atomic::Ordering::SeqCst); let _ = window.destroy(); }

pub fn on_close(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    use std::sync::atomic::Ordering::SeqCst;
    if !UNSAVED.load(SeqCst) { return; }
    if ASKING.swap(true, SeqCst) { return; } // the last question was never shown: do not trap the user
    let asked = window.app_handle().get_webview_window(window.label()).map(|w| w.unminimize().and_then(|_| w.set_focus()).and_then(|_| w.eval("window.dispatchEvent(new Event('musica-close-request'))")).is_ok()).unwrap_or(false);
    if asked { api.prevent_close(); }
}

// ---------------- .mlab files: icon and double-click ----------------
#[link(name = "shell32")]
extern "system" { fn SHChangeNotify(event: i32, flags: u32, a: *const core::ffi::c_void, b: *const core::ffi::c_void); }
const MLAB_ICON: &[u8] = include_bytes!("../icons/mlab.ico");

/// Registers, for the current user only, that .mlab files belong to this program and show the project icon. Written at start-up so it also
/// works without the installer; only keys named for this app and the .mlab extension are touched.
pub fn register_project_files(data_dir: std::path::PathBuf) {
    std::thread::spawn(move || {
        if cfg!(debug_assertions) { return; } // development builds must not claim the file type
        let icon = data_dir.join("mlab.ico");
        if std::fs::create_dir_all(&data_dir).is_err() || std::fs::write(&icon, MLAB_ICON).is_err() { return; }
        let Ok(exe) = std::env::current_exe() else { return };
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let reg = format!("{root}\\System32\\reg.exe");
        let add = |key: &str, value: &str| { let _ = Command::new(&reg).args(["add", key, "/ve", "/t", "REG_SZ", "/d", value, "/f"]).creation_flags(0x0800_0000).output(); };
        add("HKCU\\Software\\Classes\\.mlab", "MusicaLab.Project");
        add("HKCU\\Software\\Classes\\MusicaLab.Project", "Musica-Lab project");
        add("HKCU\\Software\\Classes\\MusicaLab.Project\\DefaultIcon", &format!("{},0", icon.display()));
        add("HKCU\\Software\\Classes\\MusicaLab.Project\\shell\\open\\command", &format!("\"{}\" \"%1\"", exe.display()));
        unsafe { SHChangeNotify(0x0800_0000, 0, std::ptr::null(), std::ptr::null()) }; // SHCNE_ASSOCCHANGED: Explorer redraws
    });
}
