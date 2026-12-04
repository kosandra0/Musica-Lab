//! Shows a file in Windows File Explorer with the file selected.
//!
//! Explorer splits its own command line at commas, so the argument must be `/select,"<path>"` with ONLY the path quoted. Passing
//! `/select,<path>` as one ordinary argument (Rust quotes the whole thing when the path has a space) made Explorer fail to parse a path
//! such as `D:\downloads\Trae, all programming\...` and open Documents instead (v2.0.0 bug, reproduced 2026-12-04). No shell is involved:
//! explorer.exe is started directly and the path cannot contain a quote character on Windows.
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// The exact command-line tail given to explorer.exe for `path`.
pub fn select_arg(path: &Path) -> String { format!("/select,\"{}\"", path.display()) }

/// Strips the `\?\` prefix that `canonicalize` adds, which Explorer does not understand.
pub fn plain(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\?\UNC\") { return PathBuf::from(format!(r"\{rest}")); }
    if let Some(rest) = s.strip_prefix(r"\?\") { return PathBuf::from(rest); }
    path.to_path_buf()
}

/// Opens Explorer on the folder of an existing file, with the file selected. Errors (never a fallback folder) if the file is gone.
pub fn reveal_file(path: &Path) -> Result<(), String> {
    if !path.is_file() { return Err(format!("The file is no longer at {}. It may have been moved, renamed or deleted.", path.display())); }
    let p = plain(&path.canonicalize().map_err(|e| format!("Could not find {}: {e}", path.display()))?);
    #[cfg(windows)]
    {
        if shell_select(&p) { return Ok(()); }
        // fallback: explorer.exe /select (quoting only the path, see the module comment)
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe").raw_arg(select_arg(&p)).spawn().map_err(|e| format!("File Explorer could not be started: {e}"))?;
    }
    Ok(())
}

/// Windows' own "open the folder and select this item" (SHOpenFolderAndSelectItems), the call Explorer uses itself. Runs on a short-lived
/// thread with its own COM apartment. Returns false if the shell refused, so the caller can fall back. The path never passes through a
/// command line.
#[cfg(windows)]
fn shell_select(path: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    std::thread::spawn(move || unsafe {
        use windows_sys::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
        use windows_sys::Win32::UI::Shell::{ILFree, SHOpenFolderAndSelectItems, SHParseDisplayName};
        let init = CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32);
        let mut pidl = std::ptr::null_mut();
        let ok = SHParseDisplayName(wide.as_ptr(), std::ptr::null_mut(), &mut pidl, 0, std::ptr::null_mut()) >= 0
            && !pidl.is_null()
            && SHOpenFolderAndSelectItems(pidl, 0, std::ptr::null(), 0) >= 0;
        if !pidl.is_null() { ILFree(pidl); }
        if init >= 0 { CoUninitialize(); }
        ok
    }).join().unwrap_or(false)
}

/// Videos this run of the app has finished rendering. "Show in folder" accepts exactly these, wherever they were saved, so a job's
/// button keeps working after the save folder is changed or another job finishes elsewhere.
fn finished() -> &'static Mutex<HashSet<PathBuf>> { static S: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new(); S.get_or_init(|| Mutex::new(HashSet::new())) }
pub fn remember_export(path: &Path) { if let Ok(c) = path.canonicalize() { finished().lock().unwrap_or_else(|e| e.into_inner()).insert(plain(&c)); } }
pub fn is_finished_export(path: &Path) -> bool {
    match path.canonicalize() { Ok(c) => finished().lock().unwrap_or_else(|e| e.into_inner()).contains(&plain(&c)), Err(_) => false }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotes_only_the_path() {
        let p = Path::new(r"D:\downloads\Trae, all programming\my creations\Projects (major)\Music-Lab\Musical Projects\Videos\test.mp4");
        assert_eq!(select_arg(p), r#"/select,"D:\downloads\Trae, all programming\my creations\Projects (major)\Music-Lab\Musical Projects\Videos\test.mp4""#);
        assert_eq!(select_arg(Path::new(r"C:\Müsik\ピアノ\a.b.c.mp4")), r#"/select,"C:\Müsik\ピアノ\a.b.c.mp4""#);
    }
    #[test]
    fn strips_verbatim_prefix() {
        assert_eq!(plain(Path::new(r"\?\D:\a, b\c.mp4")), PathBuf::from(r"D:\a, b\c.mp4"));
        assert_eq!(plain(Path::new(r"\?\UNC\server\share\x.mp4")), PathBuf::from(r"\server\share\x.mp4"));
        assert_eq!(plain(Path::new(r"D:\x.mp4")), PathBuf::from(r"D:\x.mp4"));
    }
    #[test]
    fn remembers_jobs_independently_and_reports_missing_files() {
        let base = std::env::temp_dir().join("mlab-reveal-test, (x) ü");
        let (a, b) = (base.join("one").join("deep").join("a.v1.mp4"), base.join("two").join("b.mp4"));
        for f in [&a, &b] { std::fs::create_dir_all(f.parent().unwrap()).unwrap(); std::fs::write(f, b"x").unwrap(); }
        remember_export(&a);
        assert!(is_finished_export(&a));
        assert!(!is_finished_export(&b)); // a later, different job does not replace or widen the first one
        remember_export(&b);
        assert!(is_finished_export(&a) && is_finished_export(&b));
        std::fs::remove_file(&a).unwrap();
        let err = reveal_file(&a).unwrap_err();
        assert!(err.contains("no longer"), "{err}");
        assert!(!is_finished_export(&a));
        let _ = std::fs::remove_dir_all(&base);
    }
}
