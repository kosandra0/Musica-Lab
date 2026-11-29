//! Turns a video logo the page cannot play (AVI, WMV, FLV, GIF ...) into WebM with transparency, using the same FFmpeg as video export.
//! The page sends the file's bytes and receives bytes back; it never names a path. Work happens in a private temporary folder that is
//! removed afterwards.
use tauri::ipc::{InvokeBody, Request, Response};

const MAX_BYTES: usize = 10 * 1024 * 1024;

#[tauri::command]
pub async fn logo_convert(request: Request<'_>) -> Result<Response, String> {
    let bytes = match request.body() {
        InvokeBody::Raw(b) => b.clone(),
        _ => return Err("Expected raw bytes".into()),
    };
    tauri::async_runtime::spawn_blocking(move || convert(&bytes)).await.map_err(|e| e.to_string())?.map(Response::new)
}

/// Files that list other files (playlists) are not videos and are refused, so a chosen file can never make FFmpeg read something else.
fn check(bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() || bytes.len() >= MAX_BYTES { return Err("The video must be smaller than 10 MB.".into()); }
    let head = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    if head.starts_with(b"#EXTM3U") || head.starts_with(b"ffconcat") || head.starts_with(b"<?xml") || head.starts_with(b"[playlist]") { return Err("This is a playlist, not a video.".into()); }
    Ok(())
}

fn convert(bytes: &[u8]) -> Result<Vec<u8>, String> {
    check(bytes)?;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("musica-lab-logo-{}-{nanos}", std::process::id()));
    std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let result = (|| {
        let (input, output) = (dir.join("input.bin"), dir.join("logo.webm"));
        std::fs::write(&input, bytes).map_err(|e| e.to_string())?;
        let mut c = crate::tool("ffmpeg");
        crate::set_priority(&mut c, crate::BELOW_NORMAL);
        c.args(["-hide_banner", "-loglevel", "error", "-y", "-protocol_whitelist", "file", "-i"]).arg(&input)
            .args(["-t", "60", "-an", "-sn", "-dn", "-vf", "scale=trunc(min(640\\,iw)/2)*2:-2,fps=30", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32", "-deadline", "realtime", "-cpu-used", "5", "-f", "webm"])
            .arg(&output);
        let out = c.output().map_err(|e| format!("FFmpeg could not be started: {e}"))?;
        if !out.status.success() {
            let text = String::from_utf8_lossy(&out.stderr);
            return Err(text.lines().last().unwrap_or("FFmpeg could not read this file.").to_string());
        }
        std::fs::read(&output).map_err(|e| e.to_string())
    })();
    let _ = std::fs::remove_dir_all(&dir);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_empty_large_and_playlists() {
        assert!(check(&[]).is_err());
        assert!(check(&vec![0u8; MAX_BYTES]).is_err());
        assert!(check(b"#EXTM3U\nfile.ts").is_err());
        assert!(check(b"ffconcat version 1.0").is_err());
        assert!(check(&[0, 0, 0, 24, b'f', b't', b'y', b'p']).is_ok());
    }

    /// Needs FFmpeg on PATH: converts a real GIF and checks that a WebM comes back.
    #[test]
    fn converts_a_gif_to_webm() {
        // a 2x2, two-frame GIF
        let gif: &[u8] = &[
            0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2, 0, 2, 0, 0x80, 0, 0, 0xff, 0, 0, 0, 0, 0xff,
            0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 3, 0x04, 0x10, 0x05, 0,
            0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0, 2, 3, 0x4c, 0x12, 0x05, 0,
            0x3b,
        ];
        let webm = convert(gif).expect("conversion");
        assert!(webm.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]), "not a WebM file");
    }
}
