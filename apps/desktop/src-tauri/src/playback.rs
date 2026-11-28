//! Playing finished videos inside Musica-Lab, and making a separate, lighter "playback copy" of one.
//!
//! The page never supplies a path to be read or written: it picks a file in the Windows dialog (or names a finished export inside
//! Videos\Musica-Lab) and gets a token. A playback copy is always a NEW file next to the original; the original is only read.

use crate::{publish_without_overwrite, tool, BELOW_NORMAL};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Manager};

#[derive(Serialize, Clone, Debug)]
pub struct VideoInfo { pub token: String, pub name: String, pub path: String, pub width: u32, pub height: u32, pub fps: f64, pub duration_sec: f64, pub codec: String, pub level: i64, pub bytes: u64 }

#[derive(Serialize, Clone, Default)]
pub struct CopyStatus { pub state: &'static str, pub percent: f64, pub path: Option<String>, pub message: Option<String> }

#[derive(Default)]
struct CopyJob { status: CopyStatus, child: Option<Child>, partial: Option<PathBuf>, cancel: bool }

fn files() -> &'static Mutex<HashMap<String, PathBuf>> { static F: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new(); F.get_or_init(Default::default) }
fn job() -> &'static Arc<Mutex<CopyJob>> { static J: OnceLock<Arc<Mutex<CopyJob>>> = OnceLock::new(); J.get_or_init(Default::default) }

/// (max width, max height, max frames per second, H.264 level)
fn preset(id: &str) -> Option<(u32, u32, u32, &'static str)> {
    match id { "1080p60" => Some((1920, 1080, 60, "4.2")), "1080p30" => Some((1920, 1080, 30, "4.0")), "720p30" => Some((1280, 720, 30, "3.1")), _ => None }
}

fn parse_rate(s: &str) -> f64 { let mut p = s.split('/'); let n: f64 = p.next().and_then(|v| v.parse().ok()).unwrap_or(0.0); let d: f64 = p.next().and_then(|v| v.parse().ok()).unwrap_or(1.0); if d > 0.0 { n / d } else { 0.0 } }

fn probe(path: &Path) -> Result<VideoInfo, String> {
    let out = tool("ffprobe").args(["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,avg_frame_rate,level:format=duration", "-of", "json"]).arg(path)
        .output().map_err(|e| format!("Could not start ffprobe ({e}). Is FFmpeg installed and on PATH?"))?;
    if !out.status.success() { return Err(format!("This file could not be read as a video. {}", String::from_utf8_lossy(&out.stderr).trim())); }
    let v: serde_json::Value = serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())?;
    let s = v["streams"].get(0).ok_or("This file has no video stream.")?;
    Ok(VideoInfo {
        token: String::new(), name: path.file_name().and_then(|n| n.to_str()).unwrap_or("video.mp4").to_string(), path: path.to_string_lossy().into_owned(),
        width: s["width"].as_u64().unwrap_or(0) as u32, height: s["height"].as_u64().unwrap_or(0) as u32, fps: parse_rate(s["avg_frame_rate"].as_str().unwrap_or("0/1")),
        duration_sec: v["format"]["duration"].as_str().and_then(|d| d.parse().ok()).unwrap_or(0.0), codec: s["codec_name"].as_str().unwrap_or("").to_string(), level: s["level"].as_i64().unwrap_or(0),
        bytes: fs::metadata(path).map(|m| m.len()).unwrap_or(0),
    })
}

/// Probes the file, lets the web view stream exactly this file, and hands out a token for it.
fn register(app: &AppHandle, path: PathBuf) -> Result<VideoInfo, String> {
    let mut info = probe(&path)?;
    app.asset_protocol_scope().allow_file(&path).map_err(|e| format!("The video could not be opened for playback: {e}"))?;
    info.token = crate::random_token()[..24].to_string();
    files().lock().unwrap().insert(info.token.clone(), path);
    Ok(info)
}

#[tauri::command]
pub async fn video_pick(app: AppHandle) -> Result<Option<VideoInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || match rfd::FileDialog::new().set_title("Open a video").add_filter("MP4 video", &["mp4"]).pick_file() { Some(p) => register(&app, p).map(Some), None => Ok(None) })
        .await.map_err(|e| e.to_string())?
}

/// Opens a finished export (only files inside Videos\Musica-Lab are accepted by path).
#[tauri::command(async)]
pub fn video_open_export(app: AppHandle, path: String) -> Result<VideoInfo, String> {
    let dir = crate::output_dir(&app)?.canonicalize().map_err(|e| e.to_string())?;
    let given = PathBuf::from(&path);
    let canon = given.canonicalize().map_err(|_| "That file no longer exists.".to_string())?;
    let own_copy = job().lock().unwrap().status.path.as_deref() == Some(path.as_str()); // the copy this app just made, wherever its original is
    if !own_copy && (!canon.starts_with(&dir) || canon.extension().and_then(|e| e.to_str()) != Some("mp4")) { return Err("Only exported videos can be opened this way.".into()); }
    register(&app, given)
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop { let n = f.read(&mut buf).map_err(|e| e.to_string())?; if n == 0 { break; } h.update(&buf[..n]); }
    Ok(h.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// (the new copy's final name, its unfinished name) — both next to the original, neither equal to it.
fn copy_target(master: &Path, id: &str) -> Result<(PathBuf, PathBuf), String> {
    let dir = master.parent().ok_or("The video has no folder.")?;
    let stem = master.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
    Ok((dir.join(format!("{stem} (playback copy {id}).mp4")), dir.join(format!("musica-lab-copy-{}-{}.part.mp4", std::process::id(), &crate::random_token()[..12]))))
}

fn copy_args(id: &str, src: &VideoInfo) -> Result<(String, Vec<String>), String> {
    let (w, h, max_fps, level) = preset(id).ok_or("Unknown playback copy format.")?;
    // never upscale, never crop, never raise the frame rate
    let fps = if src.fps > 0.0 { (max_fps as f64).min(src.fps) } else { max_fps as f64 };
    let vf = format!("scale=w='min({w},iw)':h='min({h},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=bicubic,fps={fps}");
    let gop = ((fps * 2.0).round() as u32).max(1).to_string();
    let args = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-profile:v", "high", "-level:v", level, "-refs", "2", "-bf", "2", "-g", gop.as_str(), "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart"]
        .iter().map(|s| s.to_string()).collect();
    Ok((vf, args))
}

/// True while a playback copy is being encoded (video export refuses to start meanwhile).
pub fn copy_running() -> bool { job().lock().map(|j| j.status.state == "running").unwrap_or(false) }

#[tauri::command(async)]
pub fn playback_copy_start(state: tauri::State<'_, crate::RenderState>, token: String, format: String) -> Result<(), String> {
    if state.job.lock().map(|g| g.is_some()).unwrap_or(true) { return Err("A video export is running. Wait for it to finish before making a playback copy (one heavy video job at a time).".into()); }
    let master = files().lock().unwrap().get(&token).cloned().ok_or("That video was not opened in this session.")?;
    let src = probe(&master)?;
    let (vf, args) = copy_args(&format, &src)?;
    let (wanted, partial) = copy_target(&master, &format)?;
    if let Some(free) = crate::free_bytes_pub(master.parent().ok_or("no folder")?) { if free < src.bytes.saturating_mul(3) + 200_000_000 { return Err("There is not enough free disk space for a playback copy.".into()); } }
    {
        let mut j = job().lock().unwrap();
        if j.status.state == "running" { return Err("A playback copy is already being made.".into()); }
        *j = CopyJob { status: CopyStatus { state: "running", ..Default::default() }, ..Default::default() };
    }
    std::thread::spawn(move || {
        let result = run_copy(&master, &src, &vf, &args, &wanted, &partial);
        if result.is_err() { let _ = fs::remove_file(&partial); }
        let mut j = job().lock().unwrap();
        let cancelled = j.cancel;
        j.child = None;
        j.status = match result {
            Ok(p) => CopyStatus { state: "done", percent: 100.0, path: Some(p.to_string_lossy().into_owned()), message: None },
            Err(_) if cancelled => CopyStatus { state: "cancelled", ..Default::default() },
            Err(e) => CopyStatus { state: "error", message: Some(e), ..Default::default() },
        };
    });
    Ok(())
}

fn run_copy(master: &Path, src: &VideoInfo, vf: &str, args: &[String], wanted: &Path, partial: &Path) -> Result<PathBuf, String> {
    let origin = format!("Musica-Lab playback copy. Master: {} (SHA-256 {})", src.name, sha256_file(master)?);
    let mut cmd = tool("ffmpeg");
    crate::set_priority(&mut cmd, BELOW_NORMAL);
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-progress", "pipe:1", "-i"]).arg(master)
        .args(["-map", "0:v:0", "-map", "0:a?", "-vf", vf]).args(args).arg("-metadata").arg(format!("comment={origin}")).args(["-f", "mp4", "-n"]).arg(partial)
        .stdout(Stdio::piped()).stderr(Stdio::piped());
    let (out, mut err) = {
        let mut j = job().lock().unwrap();
        if j.cancel { return Err("cancelled".into()); }
        let mut child = cmd.spawn().map_err(|e| format!("Could not start ffmpeg ({e})."))?;
        let pipes = (child.stdout.take().ok_or("no progress pipe")?, child.stderr.take().ok_or("no error pipe")?);
        j.child = Some(child);
        j.partial = Some(partial.to_path_buf());
        pipes
    };
    let errors = std::thread::spawn(move || { let mut s = Vec::new(); let _ = (&mut err).take(8192).read_to_end(&mut s); let _ = std::io::copy(&mut err, &mut std::io::sink()); String::from_utf8_lossy(&s).into_owned() });
    for line in BufReader::new(out).lines().map_while(Result::ok) {
        if let Some(us) = line.strip_prefix("out_time_us=").and_then(|v| v.parse::<f64>().ok()) {
            if src.duration_sec > 0.0 { job().lock().unwrap().status.percent = (us / 1e6 / src.duration_sec * 100.0).clamp(0.0, 99.0); }
        }
    }
    let child = job().lock().unwrap().child.take();
    let status = child.ok_or("cancelled")?.wait().map_err(|e| e.to_string())?;
    if !status.success() { return Err(format!("ffmpeg failed. {}", errors.join().unwrap_or_default().trim())); }
    let made = probe(partial)?;
    if (made.duration_sec - src.duration_sec).abs() > 0.2 { return Err(format!("The copy's length ({:.2} s) does not match the original ({:.2} s), so it was not kept.", made.duration_sec, src.duration_sec)); }
    publish_without_overwrite(partial, wanted).map_err(|e| format!("Could not save the copy: {e}"))
}

#[tauri::command]
pub fn playback_copy_status() -> CopyStatus { job().lock().unwrap().status.clone() }

/// Stops the running copy (also called when the window closes) and removes its unfinished file.
#[tauri::command(async)]
pub fn playback_copy_cancel() {
    let (child, partial) = {
        let mut j = job().lock().unwrap();
        if j.status.state != "running" { return; }
        j.cancel = true;
        (j.child.take(), j.partial.clone())
    };
    if let Some(mut c) = child { let _ = c.kill(); let _ = c.wait(); }
    if let Some(p) = partial { let _ = fs::remove_file(p); }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn info(fps: f64) -> VideoInfo { VideoInfo { token: String::new(), name: "a.mp4".into(), path: String::new(), width: 2560, height: 1440, fps, duration_sec: 1.0, codec: "h264".into(), level: 52, bytes: 1 } }

    #[test]
    fn copy_never_raises_frame_rate_or_replaces_the_master() {
        assert!(copy_args("1080p60", &info(90.0)).unwrap().0.ends_with("fps=60"));
        assert!(copy_args("1080p60", &info(30.0)).unwrap().0.ends_with("fps=30"));
        assert!(copy_args("4k", &info(30.0)).is_err());
        let (wanted, partial) = copy_target(Path::new("C:/v/song.mp4"), "720p30").unwrap();
        assert_eq!(wanted.file_name().unwrap(), "song (playback copy 720p30).mp4");
        assert_ne!(partial, wanted);
    }

    /// Real ffmpeg: makes a short 90 FPS clip, copies it twice, and checks the master is unchanged. Run with `--ignored`.
    #[test]
    #[ignore]
    fn real_copy_keeps_master_and_duration() {
        let dir = std::env::temp_dir().join(format!("musica-lab-copy-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let master = dir.join("clip.mp4");
        let ok = tool("ffmpeg").args(["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=2560x1440:rate=90:duration=1", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-shortest"]).arg(&master).status().unwrap();
        assert!(ok.success());
        let before = sha256_file(&master).unwrap();
        let src = probe(&master).unwrap();
        let (vf, args) = copy_args("1080p60", &src).unwrap();
        let (wanted, partial) = copy_target(&master, "1080p60").unwrap();
        let first = run_copy(&master, &src, &vf, &args, &wanted, &partial).unwrap();
        let (_, partial2) = copy_target(&master, "1080p60").unwrap();
        let second = run_copy(&master, &src, &vf, &args, &wanted, &partial2).unwrap();
        assert_ne!(first, second); // an existing copy is never overwritten
        let made = probe(&first).unwrap();
        assert_eq!((made.width, made.height, made.fps.round() as u32), (1920, 1080, 60));
        assert_eq!(sha256_file(&master).unwrap(), before);
        assert!(!partial.exists() && !partial2.exists());
        for f in [&master, &first, &second] { fs::remove_file(f).unwrap(); }
        fs::remove_dir(dir).unwrap();
    }
}
