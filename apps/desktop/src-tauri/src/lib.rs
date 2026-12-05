mod files;
mod shell;
mod folders;
mod logo;
mod history;
mod reveal;
mod playback;
mod soundbanks;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};

// --- Child processes ------------------------------------------------------------------------------
const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW: no console window may flash for ffmpeg / ffprobe
pub(crate) const BELOW_NORMAL: u32 = 0x0000_4000; // BELOW_NORMAL_PRIORITY_CLASS: keeps Windows responsive during encoding

/// Every ffmpeg / ffprobe process is created here: fixed program name, arguments passed as a list (no shell), no console window.
pub(crate) fn tool(name: &'static str) -> Command {
    let mut c = Command::new(name);
    set_priority(&mut c, 0);
    c.stdin(Stdio::null());
    c
}

#[cfg(windows)]
pub(crate) fn set_priority(c: &mut Command, class: u32) { use std::os::windows::process::CommandExt; c.creation_flags(NO_WINDOW | class); }
#[cfg(not(windows))]
pub(crate) fn set_priority(_c: &mut Command, _class: u32) {}

#[derive(Serialize)]
struct FfmpegStatus {
    available: bool,
    version: Option<String>,
}

/// Reports whether a development `ffmpeg` is on PATH. Fixed argument list: no user-controlled
/// arguments or executables are ever passed (spec 9.2 / 3.2).
#[tauri::command(async)]
fn ffmpeg_status() -> FfmpegStatus {
    match tool("ffmpeg").arg("-version").output() {
        Ok(o) if o.status.success() => {
            let first = String::from_utf8_lossy(&o.stdout).lines().next().map(|s| s.to_string());
            FfmpegStatus { available: true, version: first }
        }
        _ => FfmpegStatus { available: false, version: None },
    }
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({ "name": "Musica-Lab", "edition": "desktop", "version": env!("CARGO_PKG_VERSION") })
}

// ---------------------------------------------------------------------------------------------
// Video export. The web UI draws every frame (same code as the live preview) and streams raw RGBA
// frames here; this side only validates numbers, feeds ffmpeg and renames the finished file.
// ffmpeg is started with a fixed argument template: nothing the user types ends up in a command line
// except a sanitised file name that is never used as an argument.
//
// Frame transport: Tauri's raw IPC moves only about 30 MB/s on this class of PC. Frames therefore normally
// travel over a loopback WebSocket. `render_frame` (IPC) remains as an automatic fallback.
// ---------------------------------------------------------------------------------------------

struct Job {
    child: Child,
    stdin: Option<ChildStdin>,
    frame_bytes: usize,
    frames: u64,
    write_ns: u128,
    token: String,
    tmp_video: PathBuf,
    final_path: PathBuf,
    wav: PathBuf,
    /// Everything ffmpeg printed to stderr (capped); a thread drains the pipe so ffmpeg can never block on it.
    stderr: Arc<Mutex<String>>,
    /// Last time a frame arrived. A job whose page vanished (reload, crash) is treated as abandoned after `ABANDONED_AFTER`.
    last_activity: Instant,
}

/// A job that has not received a frame for this long is considered abandoned and may be replaced by a new render.
const ABANDONED_AFTER: std::time::Duration = std::time::Duration::from_secs(45);

/// A job starts as `Begun` after `render_begin` and becomes `Running` once the audio arrives.
enum Pending {
    Begun(BeginInfo),
    Running(Job),
}

struct BeginInfo {
    width: u32,
    height: u32,
    fps: u32,
    crf: u32,
    sample_rate: u32,
    flip: bool,
    preset: &'static str,
    token: String,
    tmp_video: PathBuf,
    final_path: PathBuf,
    wav: PathBuf,
    created: Instant,
    /// the WAV file while the audio arrives in chunks (render_audio_chunk), and how many bytes it has so far
    audio: Option<fs::File>,
    audio_bytes: u64,
}

#[derive(Clone, Default)]
pub(crate) struct RenderState {
    pub(crate) job: Arc<Mutex<Option<Pending>>>,
    /// Port of the loopback receiver once it has been started.
    port: Arc<Mutex<Option<u16>>>,
}

#[derive(Deserialize)]
struct BeginArgs {
    width: u32,
    height: u32,
    fps: u32,
    crf: u32,
    #[serde(rename = "sampleRate")]
    sample_rate: u32,
    name: String,
    /// WebGL read-back is bottom-up; the 3D exporter asks ffmpeg to flip it. Defaults to false (the 2D path is unchanged).
    #[serde(default)]
    flip: bool,
    /// x264 speed preset: "veryfast" (default), "superfast" or "ultrafast". Anything else is rejected.
    #[serde(default)]
    preset: Option<String>,
}

#[derive(Serialize)]
struct BeginResult {
    path: String,
    /// 0 when the loopback receiver could not be started (the caller then uses the IPC fallback).
    port: u16,
    token: String,
}

fn output_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match folders::chosen("video") { Some(d) => d, None => app.path().video_dir().map_err(|e| format!("Could not find the Videos folder: {e}"))?.join("Musica-Lab") };
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.display()))?;
    Ok(dir)
}

fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
        .collect::<String>()
        .trim()
        .chars()
        .take(60)
        .collect();
    if cleaned.is_empty() { "musica-lab".to_string() } else { cleaned }
}

/// A path that does not exist yet: "name.mp4", "name-2.mp4", ... Existing files are never overwritten.
fn unique_path(dir: &Path, stem: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.mp4"));
    if !first.exists() { return first; }
    for n in 2..10_000 {
        let p = dir.join(format!("{stem}-{n}.mp4"));
        if !p.exists() { return p; }
    }
    dir.join(format!("{stem}-{}.mp4", std::process::id()))
}

fn cleanup(info_tmp: &Path, wav: &Path) {
    let _ = fs::remove_file(info_tmp);
    let _ = fs::remove_file(wav);
    tidy_partial(info_tmp);
}

/// Removes the `.partial` folder that held `tmp` when it is empty (fails harmlessly while another job still has files there).
fn tidy_partial(tmp: &Path) {
    if let Some(dir) = tmp.parent() { if dir.file_name().map(|n| n == PARTIAL_DIR).unwrap_or(false) { let _ = fs::remove_dir(dir); } }
}

// --- Temporary-file ownership -------------------------------------------------------------------
// Every in-progress file lives in `<Videos>\Musica-Lab\.partial\` and is named
// `musica-lab-<owner pid>-<random hex>.part.mp4` / `.part.wav`. Nothing else is ever created or deleted there.
// A finished video is published to `<Videos>\Musica-Lab\<name>.mp4` and is never touched by cleanup.
// At start-up the sweep removes only files in `.partial` that match that exact name pattern AND whose owner process
// is no longer running (or that are older than 24 h). It never looks outside `.partial`.
const PARTIAL_DIR: &str = ".partial";

fn partial_paths(dir: &Path) -> Result<(PathBuf, PathBuf), String> {
    let part = dir.join(PARTIAL_DIR);
    fs::create_dir_all(&part).map_err(|e| format!("Could not create {}: {e}", part.display()))?;
    let stem = format!("musica-lab-{}-{}", std::process::id(), &random_token()[..16]);
    Ok((part.join(format!("{stem}.part.mp4")), part.join(format!("{stem}.part.wav"))))
}

/// `musica-lab-<pid>-<hex>.part.mp4|wav` -> the owner pid; anything else -> None (not ours, never touched).
fn owner_pid(name: &str) -> Option<u32> {
    let rest = name.strip_prefix("musica-lab-")?;
    let rest = rest.strip_suffix(".part.mp4").or_else(|| rest.strip_suffix(".part.wav"))?;
    let (pid, nonce) = rest.split_once('-')?;
    if nonce.len() != 16 || !nonce.chars().all(|c| c.is_ascii_hexdigit()) { return None; }
    if pid.is_empty() || !pid.chars().all(|c| c.is_ascii_digit()) { return None; }
    pid.parse().ok()
}

#[cfg(windows)]
unsafe extern "system" {
    fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
    fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
    fn WaitForSingleObject(handle: isize, ms: u32) -> u32;
    fn CloseHandle(handle: isize) -> i32;
}

/// Free bytes available to the user on the volume holding `dir` (None if it cannot be determined).
#[cfg(windows)]
fn free_bytes(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let w: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let (mut avail, mut total, mut free) = (0u64, 0u64, 0u64);
    if unsafe { GetDiskFreeSpaceExW(w.as_ptr(), &mut avail, &mut total, &mut free) } != 0 { Some(avail) } else { None }
}
#[cfg(not(windows))]
fn free_bytes(_dir: &Path) -> Option<u64> { None }
pub(crate) fn free_bytes_pub(dir: &Path) -> Option<u64> { free_bytes(dir) }

/// True while a process with this id exists. Unknown -> true (so nothing is deleted on doubt).
#[cfg(windows)]
fn pid_alive(pid: u32) -> bool {
    const SYNCHRONIZE: u32 = 0x0010_0000;
    let h = unsafe { OpenProcess(SYNCHRONIZE, 0, pid) };
    if h == 0 { return std::io::Error::last_os_error().raw_os_error() != Some(87); } // 87 = invalid parameter: no such process
    let alive = unsafe { WaitForSingleObject(h, 0) } == 258; // WAIT_TIMEOUT: still running
    unsafe { CloseHandle(h) };
    alive
}
#[cfg(not(windows))]
fn pid_alive(_pid: u32) -> bool { true }

/// Removes stale Musica-Lab-owned temporary files from `<out>\.partial`. Returns how many files were removed.
fn sweep_stale(out: &Path) -> u32 {
    let part = out.join(PARTIAL_DIR);
    let Ok(entries) = fs::read_dir(&part) else { return 0 };
    let mut removed = 0;
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(pid) = owner_pid(&name) else { continue };
        if !e.file_type().map(|t| t.is_file()).unwrap_or(false) { continue; }
        let age = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).map(|d| d.as_secs()).unwrap_or(0);
        let own = pid == std::process::id();
        let stale = if own { age > 3600 } else { !pid_alive(pid) || age > 86_400 };
        if stale && fs::remove_file(e.path()).is_ok() { removed += 1; }
    }
    let _ = fs::remove_dir(&part); // only succeeds when empty
    removed
}

/// Stops ffmpeg and removes the job's temporary files. Safe to call with a job in any state.
fn abort_job(p: Pending) {
    match p {
        Pending::Running(mut j) => { drop(j.stdin.take()); let _ = j.child.kill(); let _ = j.child.wait(); cleanup(&j.tmp_video, &j.wav); }
        Pending::Begun(mut i) => { i.audio = None; cleanup(&i.tmp_video, &i.wav); }
    }
}

/// What ffmpeg said before it stopped (last few lines), for error messages.
fn ffmpeg_tail(j: &Job) -> String {
    let s = j.stderr.lock().map(|g| g.clone()).unwrap_or_default();
    let s = s.trim();
    let tail: String = s.chars().rev().take(500).collect::<Vec<_>>().into_iter().rev().collect();
    if tail.is_empty() { String::new() } else { format!(" ffmpeg said: {tail}") }
}

/// 256 bits from the OS-seeded hasher keys: unguessable by other processes and web pages.
fn random_token() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    (0..4u64)
        .map(|i| {
            let mut h = RandomState::new().build_hasher();
            h.write_u64(i);
            h.write_u128(nanos);
            h.write_u32(std::process::id());
            format!("{:016x}", h.finish())
        })
        .collect()
}

/// Starts the loopback receiver once and returns its port.
fn ensure_receiver(state: &RenderState) -> Result<u16, String> {
    let mut port = state.port.lock().map_err(|_| "Receiver state is unavailable".to_string())?;
    if let Some(p) = *port { return Ok(p); }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not open the local frame receiver: {e}"))?;
    let p = listener.local_addr().map_err(|e| e.to_string())?.port();
    let job = state.job.clone();
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let job = job.clone();
            std::thread::spawn(move || handle_connection(conn, job));
        }
    });
    *port = Some(p);
    Ok(p)
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let mut msg = data.to_vec();
    let bit_len = (data.len() as u64) * 8;
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 80];
        for i in 0..16 { w[i] = u32::from_be_bytes([chunk[4 * i], chunk[4 * i + 1], chunk[4 * i + 2], chunk[4 * i + 3]]); }
        for i in 16..80 { w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1); }
        let (mut a, mut b, mut c, mut d, mut e) = (h[0], h[1], h[2], h[3], h[4]);
        for (i, wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let t = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(*wi);
            e = d; d = c; c = b.rotate_left(30); b = a; a = t;
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b); h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d); h[4] = h[4].wrapping_add(e);
    }
    let mut out = [0u8; 20];
    for (i, v) in h.iter().enumerate() { out[4 * i..4 * i + 4].copy_from_slice(&v.to_be_bytes()); }
    out
}

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}

/// A short unmasked server-to-client text frame ("ok <n>" acknowledgements and "err <message>").
fn ws_text(out: &mut TcpStream, text: &str) -> bool {
    let b = text.as_bytes();
    let mut end = b.len().min(1000);
    while end > 0 && !text.is_char_boundary(end) { end -= 1; }
    let b = &b[..end];
    let mut f = vec![0x81u8];
    if b.len() < 126 { f.push(b.len() as u8); } else { f.push(126); f.extend_from_slice(&(b.len() as u16).to_be_bytes()); }
    f.extend_from_slice(b);
    out.write_all(&f).is_ok()
}

/// Sends an error message and lets the page finish what it is still sending before the connection closes. Closing straight away
/// would reset the TCP connection and the browser could then drop the message, so the page would only see "connection closed".
fn ws_fail(out: &mut TcpStream, reader: &mut BufReader<TcpStream>, text: &str) {
    let _ = ws_text(out, text);
    let _ = out.set_read_timeout(Some(std::time::Duration::from_millis(1500)));
    let mut sink = [0u8; 65536];
    let mut total = 0usize;
    while let Ok(n) = reader.read(&mut sink) { if n == 0 { break; } total += n; if total > (64 << 20) { break; } }
}

/// One WebSocket connection from the webview. Handshake requires `GET /frames/<token>`; every binary message must be
/// exactly one frame (`frame_bytes`) and is streamed (unmasked in place) into ffmpeg's input in chunks, never held whole.
/// After each frame the server sends "ok <frames>"; any problem is reported as "err <message>" and the connection ends.
/// Why WebSocket: in WebView2, many large `fetch` bodies are retained until memory pressure (about 8 MB per 1080p frame);
/// WebSocket sends are not, and they are also faster than Tauri IPC.
fn handle_connection(conn: TcpStream, job: Arc<Mutex<Option<Pending>>>) {
    let _ = conn.set_nodelay(true);
    let Ok(read_half) = conn.try_clone() else { return };
    let mut reader = BufReader::with_capacity(1 << 18, read_half);
    let mut out = conn;

    // --- handshake ---
    let mut line = String::new();
    match reader.read_line(&mut line) { Ok(0) | Err(_) => return, Ok(_) => {} }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let mut key = String::new();
    for _ in 0..64 {
        let mut h = String::new();
        match reader.read_line(&mut h) { Ok(0) | Err(_) => return, Ok(_) => {} }
        if h == "\r\n" || h == "\n" { break; }
        if h.len() > 8192 { return; }
        let lower = h.to_ascii_lowercase();
        if let Some(v) = lower.strip_prefix("sec-websocket-key:") { key = h[18..].trim().to_string(); let _ = v; }
    }
    let token = match (method.as_str(), path.strip_prefix("/frames/")) {
        ("GET", Some(t)) if !key.is_empty() => t.to_string(),
        _ => { let _ = out.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n"); return; }
    };
    let accept = base64(&sha1(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes()));
    let resp = format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n");
    if out.write_all(resp.as_bytes()).is_err() { return; }

    // --- frames ---
    let mut chunk = vec![0u8; 1 << 18];
    let mut msg_active = false;
    let mut msg_len = 0usize;
    loop {
        let mut hdr = [0u8; 2];
        if reader.read_exact(&mut hdr).is_err() { return; }
        let fin = hdr[0] & 0x80 != 0;
        let op = hdr[0] & 0x0f;
        let masked = hdr[1] & 0x80 != 0;
        let mut len = (hdr[1] & 0x7f) as u64;
        if len == 126 { let mut b = [0u8; 2]; if reader.read_exact(&mut b).is_err() { return; } len = u16::from_be_bytes(b) as u64; }
        else if len == 127 { let mut b = [0u8; 8]; if reader.read_exact(&mut b).is_err() { return; } len = u64::from_be_bytes(b); }
        let mut mask = [0u8; 4];
        if masked { if reader.read_exact(&mut mask).is_err() { return; } } else { ws_fail(&mut out, &mut reader, "err client frames must be masked"); return; }
        match op {
            8 => { let _ = out.write_all(&[0x88, 0x00]); return; }
            9 => { // ping: answer with the same payload (control frames are at most 125 bytes)
                let mut p = vec![0u8; (len as usize).min(125)];
                if reader.read_exact(&mut p).is_err() { return; }
                for (i, b) in p.iter_mut().enumerate() { *b ^= mask[i % 4]; }
                let mut f = vec![0x8Au8, p.len() as u8]; f.extend_from_slice(&p);
                if out.write_all(&f).is_err() { return; }
            }
            0 | 2 => {
                // A frame is one binary message; Chromium splits large messages into fragments (opcode 2, then 0 ...).
                if (op == 2) == msg_active { ws_fail(&mut out, &mut reader, "err unexpected message fragment"); return; }
                msg_active = true;
                let mut guard = match job.lock() { Ok(g) => g, Err(_) => { ws_fail(&mut out, &mut reader, "err render state unavailable"); return; } };
                let j = match guard.as_mut() {
                    Some(Pending::Running(j)) if j.token == token => j,
                    _ => { drop(guard); ws_fail(&mut out, &mut reader, "err no matching render"); return; }
                };
                if msg_len + len as usize > j.frame_bytes {
                    let m = format!("err frame is larger than the expected {} bytes", j.frame_bytes);
                    drop(guard); ws_fail(&mut out, &mut reader, &m); return;
                }
                let Some(stdin) = j.stdin.as_mut() else { drop(guard); ws_fail(&mut out, &mut reader, "err ffmpeg input is closed"); return; };
                let mut remaining = len as usize;
                let mut pos = 0usize;
                let mut write_ns: u128 = 0;
                let mut failure: Option<String> = None;
                while remaining > 0 {
                    let want = remaining.min(chunk.len());
                    let n = match reader.read(&mut chunk[..want]) { Ok(0) => { failure = Some("connection closed mid-frame".into()); break; } Ok(n) => n, Err(e) => { failure = Some(format!("read failed: {e}")); break; } };
                    for (i, b) in chunk[..n].iter_mut().enumerate() { *b ^= mask[(pos + i) % 4]; }
                    let t = Instant::now();
                    if let Err(e) = stdin.write_all(&chunk[..n]) { failure = Some(format!("ffmpeg stopped accepting frames: {e}")); break; }
                    write_ns += t.elapsed().as_nanos();
                    remaining -= n;
                    pos += n;
                }
                j.write_ns += write_ns;
                if let Some(m) = failure { let m = format!("{m}.{}", ffmpeg_tail(j)); drop(guard); ws_fail(&mut out, &mut reader, &format!("err {m}")); return; }
                j.last_activity = Instant::now();
                msg_len += len as usize;
                if fin {
                    if msg_len != j.frame_bytes {
                        let m = format!("err frame has {msg_len} bytes, expected {}", j.frame_bytes);
                        drop(guard); ws_fail(&mut out, &mut reader, &m); return;
                    }
                    j.frames += 1;
                    let ack = format!("ok {}", j.frames);
                    drop(guard);
                    msg_active = false; msg_len = 0;
                    if !ws_text(&mut out, &ack) { return; }
                }
            }
            _ => { // pong, text, continuation: ignore their payload
                let mut sink = std::io::sink();
                if std::io::copy(&mut (&mut reader).take(len), &mut sink).is_err() { return; }
            }
        }
    }
}

/// Step 1: validate the numbers and reserve a non-existing output path; start the frame receiver.
#[tauri::command]
fn render_begin(app: AppHandle, state: State<RenderState>, args: BeginArgs) -> Result<BeginResult, String> {
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    // A previous job that is clearly dead (ffmpeg exited, or no frame for 45 s, or never started its audio step) is cleaned up
    // so a failed render never blocks the next one. A genuinely running job still blocks a second render.
    let stale = match guard.as_mut() {
        None => false,
        Some(Pending::Running(j)) => j.child.try_wait().map(|s| s.is_some()).unwrap_or(false) || j.last_activity.elapsed() > ABANDONED_AFTER,
        Some(Pending::Begun(i)) => i.created.elapsed() > std::time::Duration::from_secs(300),
    };
    if stale { if let Some(old) = guard.take() { abort_job(old); } }
    if guard.is_some() { return Err("A render is already running. Cancel it or wait for it to finish.".into()); }
    if playback::copy_running() { return Err("A playback copy is being made. Wait for it or cancel it before rendering (one heavy video job at a time).".into()); }
    check_video_format(args.fps, args.width, args.height)?;
    if !(12..=30).contains(&args.crf) { return Err("Quality setting is out of range.".into()); }
    if !matches!(args.sample_rate, 44100 | 48000) { return Err("Sample rate must be 44100 or 48000.".into()); }
    let preset: &'static str = match args.preset.as_deref() {
        None | Some("veryfast") => "veryfast",
        Some("superfast") => "superfast",
        Some("ultrafast") => "ultrafast",
        Some(_) => return Err("Encoder speed must be veryfast, superfast or ultrafast.".into()),
    };
    let dir = output_dir(&app)?;
    // Refuse early instead of failing in the middle of a long render.
    if let Some(free) = free_bytes(&dir) {
        if free < 300 * 1024 * 1024 { return Err(format!("Not enough free disk space in {} ({} MB free; at least 300 MB are needed).", dir.display(), free / 1048576)); }
    }
    let final_path = unique_path(&dir, &sanitize(&args.name));
    let (tmp_video, wav) = partial_paths(&dir)?;
    let token = random_token();
    // If the receiver cannot start, the caller falls back to IPC (port 0).
    let port = ensure_receiver(&state).unwrap_or(0);
    let info = BeginInfo { width: args.width, height: args.height, fps: args.fps, crf: args.crf, sample_rate: args.sample_rate, flip: args.flip, preset, token: token.clone(), tmp_video, final_path: final_path.clone(), wav, created: Instant::now(), audio: None, audio_bytes: 0 };
    *guard = Some(Pending::Begun(info));
    Ok(BeginResult { path: final_path.to_string_lossy().into_owned(), port, token })
}

fn raw_body<'a>(request: &'a Request<'a>) -> Result<&'a Vec<u8>, String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        _ => Err("Expected raw bytes".into()),
    }
}

/// Step 2: receive the rendered WAV (raw bytes), write it, then start ffmpeg reading frames from stdin.
#[tauri::command]
fn render_audio(state: State<RenderState>, request: Request) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    let info = match guard.take() {
        Some(Pending::Begun(i)) => i,
        other => { *guard = other; return Err("Call render_begin first.".into()); }
    };
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" { return Err("Audio data is not a WAV file.".into()); }
    fs::write(&info.wav, bytes).map_err(|e| format!("Could not write the audio file: {e}"))?;
    *guard = Some(Pending::Running(start_ffmpeg(info)?));
    Ok(())
}

/// Starts ffmpeg for a job whose audio file is complete on disk; frames then arrive on its stdin.
fn start_ffmpeg(info: BeginInfo) -> Result<Job, String> {
    let size = format!("{}x{}", info.width, info.height);
    let mut cmd = tool("ffmpeg");
    set_priority(&mut cmd, BELOW_NORMAL);
    cmd.args(["-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", &size, "-framerate", &info.fps.to_string(), "-i", "pipe:0", "-i"])
        .arg(&info.wav);
    if info.flip { cmd.args(["-vf", "vflip"]); }
    cmd.args(["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", info.preset, "-crf", &info.crf.to_string(), "-r", &info.fps.to_string(), "-fps_mode", "cfr",
              "-c:a", "aac", "-b:a", "192k", "-ar", &info.sample_rate.to_string(), "-map", "0:v:0", "-map", "1:a:0", "-movflags", "+faststart", "-f", "mp4"])
        .arg(&info.tmp_video)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let mut child = cmd
        .spawn()
        .map_err(|e| { cleanup(&info.tmp_video, &info.wav); format!("Could not start ffmpeg ({e}). Is FFmpeg installed and on PATH?") })?;
    let stdin = child.stdin.take();
    let stderr_buf = Arc::new(Mutex::new(String::new()));
    if let Some(mut err) = child.stderr.take() {
        let buf = stderr_buf.clone();
        std::thread::spawn(move || {
            let mut chunk = [0u8; 4096];
            while let Ok(n) = err.read(&mut chunk) {
                if n == 0 { break; }
                if let Ok(mut g) = buf.lock() { if g.len() < 8192 { g.push_str(&String::from_utf8_lossy(&chunk[..n])); } }
            }
        });
    }
    Ok(Job { child, stdin, frame_bytes: (info.width * info.height * 4) as usize, frames: 0, write_ns: 0, token: info.token, tmp_video: info.tmp_video, final_path: info.final_path, wav: info.wav, stderr: stderr_buf, last_activity: Instant::now() })
}


/// Step 2 (chunked, for long audio): the WAV arrives in pieces so it is never held in memory as one block (a 20-minute stereo WAV is 230 MB).
#[tauri::command]
fn render_audio_chunk(state: State<RenderState>, request: Request) -> Result<(), String> {
    let bytes = raw_body(&request)?;
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    let info = match guard.as_mut() { Some(Pending::Begun(i)) => i, _ => return Err("Call render_begin first.".into()) };
    if info.audio.is_none() {
        if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" { return Err("Audio data is not a WAV file.".into()); }
        info.audio = Some(fs::File::create(&info.wav).map_err(|e| format!("Could not write the audio file: {e}"))?);
    }
    if info.audio_bytes + bytes.len() as u64 > (2u64 << 30) { return Err("The audio is larger than 2 GB.".into()); }
    info.audio.as_mut().unwrap().write_all(bytes).map_err(|e| format!("Could not write the audio file: {e}"))?;
    info.audio_bytes += bytes.len() as u64;
    info.created = Instant::now();
    Ok(())
}

/// Step 2 (chunked, last call): closes the audio file and starts ffmpeg.
#[tauri::command]
fn render_audio_finish(state: State<RenderState>) -> Result<(), String> {
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    let mut info = match guard.take() {
        Some(Pending::Begun(i)) => i,
        other => { *guard = other; return Err("Call render_begin first.".into()); }
    };
    info.audio = None; // closes the file
    if info.audio_bytes < 44 { cleanup(&info.tmp_video, &info.wav); return Err("No audio was received.".into()); }
    *guard = Some(Pending::Running(start_ffmpeg(info)?));
    Ok(())
}

/// Step 3 (fallback transport): one raw RGBA frame over Tauri IPC. The size must match exactly.
#[tauri::command]
fn render_frame(state: State<RenderState>, request: Request) -> Result<u64, String> {
    let bytes = raw_body(&request)?;
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    let job = match guard.as_mut() {
        Some(Pending::Running(j)) => j,
        _ => return Err("No render is running.".into()),
    };
    if bytes.len() != job.frame_bytes { return Err(format!("Frame has {} bytes, expected {}.", bytes.len(), job.frame_bytes)); }
    let stdin = job.stdin.as_mut().ok_or("ffmpeg input is closed.")?;
    let started = Instant::now();
    if let Err(e) = stdin.write_all(bytes) { return Err(format!("ffmpeg stopped accepting frames: {e}.{}", ffmpeg_tail(job))); }
    job.write_ns += started.elapsed().as_nanos();
    job.last_activity = Instant::now();
    job.frames += 1;
    Ok(job.frames)
}

/// Moves the finished temporary file to its final name without ever replacing an existing file: the target is created as a
/// hard link (which fails if the name exists), then the temporary name is removed. If the name was taken meanwhile, the next
/// free "-N" name is used. On a volume without hard links, a check-then-rename fallback is used.
fn publish_without_overwrite(tmp: &Path, wanted: &Path) -> Result<PathBuf, String> {
    let dir = wanted.parent().ok_or("no folder")?.to_path_buf();
    let stem = wanted.file_stem().and_then(|s| s.to_str()).unwrap_or("musica-lab").to_string();
    let mut target = wanted.to_path_buf();
    for n in 1..10_000u32 {
        if n > 1 { target = dir.join(format!("{stem}-{n}.mp4")); }
        match fs::hard_link(tmp, &target) {
            Ok(()) => { let _ = fs::remove_file(tmp); return Ok(target); }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                if target.exists() { continue; }
                return fs::rename(tmp, &target).map(|_| target.clone()).map_err(|e| e.to_string());
            }
        }
    }
    Err("no free file name".into())
}

#[derive(Serialize)]
struct Finished { path: String, frames: u64, write_ms: u64 }

/// Step 4: close the input, wait for ffmpeg, then publish the file with an atomic rename.
#[tauri::command(async)]
fn render_finish(state: State<RenderState>, mode: Option<String>) -> Result<Finished, String> {
    let mut job = {
        let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
        match guard.take() {
            Some(Pending::Running(j)) => j,
            other => { *guard = other; return Err("No render is running.".into()); }
        }
    };
    drop(job.stdin.take());
    let frames = job.frames;
    let write_ms = (job.write_ns / 1_000_000) as u64;
    let status = job.child.wait().map_err(|e| { cleanup(&job.tmp_video, &job.wav); format!("ffmpeg did not finish: {e}") })?;
    std::thread::sleep(std::time::Duration::from_millis(30)); // let the stderr reader drain the last bytes
    let _ = fs::remove_file(&job.wav);
    if !status.success() {
        let _ = fs::remove_file(&job.tmp_video);
        tidy_partial(&job.tmp_video);
        return Err(format!("ffmpeg failed.{}", ffmpeg_tail(&job)));
    }
    let published = publish_without_overwrite(&job.tmp_video, &job.final_path).map_err(|e| { let _ = fs::remove_file(&job.tmp_video); tidy_partial(&job.tmp_video); format!("Could not save the video: {e}") })?;
    tidy_partial(&job.tmp_video);
    history::record(&published, Some(match mode.as_deref() { Some("2d") => "video2d", Some("3d") => "video3d", _ => "video" }));
    reveal::remember_export(&published);
    Ok(Finished { path: published.to_string_lossy().into_owned(), frames, write_ms })
}

/// Stop the render and remove its temporary files. Safe to call at any time.
#[tauri::command(async)]
fn render_cancel(state: State<RenderState>) -> Result<(), String> {
    let mut guard = state.job.lock().map_err(|_| "Render state is unavailable".to_string())?;
    if let Some(p) = guard.take() { abort_job(p); }
    Ok(())
}

#[tauri::command]
fn open_sound_settings() -> Result<(), String> {
    // Fixed program and argument: opens the Windows page where an output device can be chosen per app. Nothing from the web view is passed in.
    Command::new("explorer.exe").arg("ms-settings:apps-volume").spawn().map_err(|e| e.to_string())?;
    Ok(())
}

/// Shows a finished export in Explorer with the file selected. Accepts a video this app rendered (wherever it was saved) or one inside the
/// current video folder; a moved or deleted file is reported, never replaced by another folder.
#[tauri::command]
fn reveal_export(app: AppHandle, path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("mp4")) != Some(true) { return Err("Only exported videos can be shown.".into()); }
    if !p.is_file() { return reveal::reveal_file(&p); } // the honest "no longer at ..." message
    let inside_output = match (p.canonicalize(), output_dir(&app).and_then(|d| d.canonicalize().map_err(|e| e.to_string()))) { (Ok(c), Ok(d)) => c.starts_with(d), _ => false };
    if !reveal::is_finished_export(&p) && !inside_output { return Err("Only videos exported by Musica-Lab can be shown.".into()); }
    reveal::reveal_file(&p)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(RenderState::default())
        .setup(|app| {
            if let Ok(d) = app.path().app_data_dir() { folders::init(d.clone()); history::init(d.clone()); shell::register_project_files(d); }
            // Remove stale Musica-Lab-owned temporary files left by a crashed or killed earlier run (never touches finished videos).
            if let Ok(base) = app.path().video_dir() {
                let out = base.join("Musica-Lab");
                std::thread::spawn(move || { let _ = sweep_stale(&out); });
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Unsaved work: ask before closing.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event { shell::on_close(window, api); }
            // Closing the window during a render stops ffmpeg and removes the temporary files.
            if let tauri::WindowEvent::Destroyed = event {
                playback::playback_copy_cancel();
                if let Some(st) = window.app_handle().try_state::<RenderState>() {
                    if let Ok(mut g) = st.job.lock() { if let Some(p) = g.take() { abort_job(p); } }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![ffmpeg_status, app_info, render_begin, render_audio, render_audio_chunk, render_audio_finish, render_frame, render_finish, render_cancel, reveal_export, open_sound_settings, shell::set_app_icon, shell::launch_project, shell::set_unsaved, shell::close_prompt_shown, shell::close_now, folders::folders_get, folders::folder_pick, folders::folder_reset, folders::folder_open, logo::logo_convert, history::history_list, history::history_add_folder, history::history_remove_folder, history::history_reveal, history::history_play, history::history_pick, soundbanks::soundfont_pick, soundbanks::soundfont_read, soundbanks::soundfont_register, soundbanks::soundfont_library, soundbanks::soundfont_remove, files::file_pick_open, files::file_pick_save, files::file_read, files::file_write, files::file_write_bytes, playback::video_pick, playback::video_open_export, playback::playback_copy_start, playback::playback_copy_status, playback::playback_copy_cancel])
        .run(tauri::generate_context!())
        .expect("error while running Musica-Lab");
}


/// Frame rates the exporter accepts (24 film, 30, 48, 60, 90 and 120 FPS).
pub const EXPORT_FPS: [u32; 6] = [24, 30, 48, 60, 90, 120];
/// Largest export frame: 3840x2160 (4K UHD). The app also checks that the graphics card can draw the chosen size before a render starts.
pub const EXPORT_MAX: (u32, u32) = (3840, 2160);

/// Checks a requested export frame rate and size (even numbers for H.264 4:2:0, within 160x90 and 3840x2160).
pub fn check_video_format(fps: u32, width: u32, height: u32) -> Result<(), String> {
    if !EXPORT_FPS.contains(&fps) { return Err("Frame rate must be 24, 30, 48, 60, 90 or 120.".into()); }
    if width < 160 || width > EXPORT_MAX.0 || height < 90 || height > EXPORT_MAX.1 || width % 2 != 0 || height % 2 != 0 {
        return Err("Width and height must be even numbers within 160x90 and 3840x2160.".into());
    }
    Ok(())
}

#[cfg(test)]
mod video_format_tests {
    use super::check_video_format;
    #[test]
    fn accepts_every_offered_frame_rate_and_rejects_others() {
        for fps in [24, 30, 48, 60, 90, 120] { assert!(check_video_format(fps, 1280, 720).is_ok(), "{fps}"); }
        for fps in [0, 25, 29, 50, 59, 100, 144, 240] { assert!(check_video_format(fps, 1280, 720).is_err(), "{fps}"); }
    }
    #[test]
    fn sizes_up_to_4k_even_only() {
        assert!(check_video_format(30, 3840, 2160).is_ok());
        assert!(check_video_format(30, 2560, 1440).is_ok());
        assert!(check_video_format(30, 160, 90).is_ok());
        assert!(check_video_format(30, 3842, 2160).is_err());
        assert!(check_video_format(30, 3840, 2162).is_err());
        assert!(check_video_format(30, 1281, 720).is_err());
        assert!(check_video_format(30, 158, 90).is_err());
    }
}
