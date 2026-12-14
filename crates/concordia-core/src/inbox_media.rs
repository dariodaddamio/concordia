use super::{Item, PreviewKind};
use std::fs::File;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const VIDEO_BYTES: u64 = 64 * 1024 * 1024;
const TEXT_BYTES: u64 = 256 * 1024;
const IMAGE_BYTES: u64 = crate::attachments::MAX_BYTES as u64;

pub fn web_target(target: &str) -> bool {
    target.len() <= 2000
        && target
            .strip_prefix("https://")
            .or_else(|| target.strip_prefix("http://"))
            .and_then(|rest| rest.split(['/', '?', '#']).next())
            .is_some_and(|host| !host.is_empty())
        && !target
            .chars()
            .any(|ch| ch.is_control() || ch.is_whitespace() || ch == '\\')
}

fn limit(kind: PreviewKind) -> u64 {
    match kind {
        PreviewKind::Image => IMAGE_BYTES,
        PreviewKind::Video => VIDEO_BYTES,
        _ => TEXT_BYTES,
    }
}

#[cfg(windows)]
fn opened_path(file: &File, _: &Path) -> std::io::Result<PathBuf> {
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut buffer = vec![0; 32_768];
    let n = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle(),
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            0,
        )
    } as usize;
    if n == 0 || n >= buffer.len() {
        return Err(std::io::Error::last_os_error());
    }
    Ok(std::ffi::OsString::from_wide(&buffer[..n]).into())
}

#[cfg(target_os = "linux")]
fn opened_path(file: &File, _: &Path) -> std::io::Result<PathBuf> {
    use std::os::fd::AsRawFd;
    std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))
}

#[cfg(all(unix, not(target_os = "linux")))]
fn opened_path(file: &File, path: &Path) -> std::io::Result<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let handle = file.metadata()?;
    let resolved = path.canonicalize()?;
    let current = resolved.metadata()?;
    if (handle.dev(), handle.ino()) != (current.dev(), current.ino()) {
        return Err(std::io::Error::other("preview changed while opening"));
    }
    Ok(resolved)
}

pub(super) fn open_attachment(
    workspace: &Path,
    path: &Path,
    kind: PreviewKind,
) -> Result<(PathBuf, File), String> {
    if crate::workspace_paths::sensitive(path)
        || crate::workspace_paths::reserved_device_name(path)
        || workspace.canonicalize().ok().as_deref() != Some(workspace)
    {
        return Err("preview path is unavailable".into());
    }
    let full = crate::workspace_paths::contained_file(workspace, path)?;
    if crate::workspace_paths::sensitive(&full) || !full.starts_with(workspace) {
        return Err("preview path is unavailable".into());
    }
    let mut file = File::open(&full).map_err(|e| e.to_string())?;
    if opened_path(&file, &full).ok().as_deref() != Some(full.as_path()) {
        return Err("preview path changed while opening".into());
    }
    let metadata = file.metadata().map_err(|e| e.to_string())?;
    if !metadata.is_file() || metadata.len() > limit(kind) {
        return Err(format!(
            "preview requires a regular file up to {} bytes",
            limit(kind)
        ));
    }
    if matches!(kind, PreviewKind::Image | PreviewKind::Video) {
        let mut header = Vec::new();
        (&mut file)
            .take(64)
            .read_to_end(&mut header)
            .map_err(|e| e.to_string())?;
        file.rewind().map_err(|e| e.to_string())?;
        match kind {
            PreviewKind::Image
                if !matches!(
                    image::guess_format(&header),
                    Ok(image::ImageFormat::Png
                        | image::ImageFormat::Jpeg
                        | image::ImageFormat::WebP
                        | image::ImageFormat::Gif)
                ) =>
            {
                return Err("image preview requires PNG, JPEG, WebP or GIF content".into());
            }
            PreviewKind::Video if !super::is_video_file(&full) || !video_header(&full, &header) => {
                return Err(
                    "video preview requires MP4, WebM, MOV, M4V, MKV or AVI content".into(),
                );
            }
            _ => {}
        }
    }
    Ok((full, file))
}

fn video_header(path: &Path, header: &[u8]) -> bool {
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("mp4" | "mov" | "m4v") => matches!(
            header.get(4..8),
            Some(b"ftyp" | b"moov" | b"mdat" | b"wide")
        ),
        Some("mkv" | "webm") => header.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]),
        Some("avi") => header.starts_with(b"RIFF") && header.get(8..12) == Some(b"AVI "),
        _ => false,
    }
}

fn attachment(item: &Item, index: usize) -> Result<(PathBuf, File), String> {
    let preview = item.previews.get(index).ok_or("unknown preview")?;
    let workspace = item
        .workspace
        .as_deref()
        .ok_or("preview has no saved workspace")?;
    let path = preview.path.as_deref().ok_or("preview has no file")?;
    let (resolved, file) = open_attachment(workspace, path, preview.kind)?;
    if resolved != path {
        return Err("preview path changed since filing".into());
    }
    Ok((resolved, file))
}

pub fn read_preview(item: &Item, index: usize) -> Result<Vec<u8>, String> {
    let (_, file) = attachment(item, index)?;
    read_bounded(file, limit(item.previews[index].kind))
}

pub fn video_path(item: &Item, index: usize) -> Result<PathBuf, String> {
    video_info(item, index).map(|(path, _)| path)
}

pub fn video_info(item: &Item, index: usize) -> Result<(PathBuf, u64), String> {
    if !item
        .previews
        .get(index)
        .is_some_and(|preview| preview.kind == PreviewKind::Video)
    {
        return Err("preview is not a video".into());
    }
    let (path, file) = attachment(item, index)?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    Ok((path, size))
}

fn read_bounded(file: File, limit: u64) -> Result<Vec<u8>, String> {
    let mut data = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > limit {
        return Err("preview grew past its size limit".into());
    }
    Ok(data)
}

pub fn read_video_gif(root: &Path, item: &Item, index: usize) -> Result<Vec<u8>, String> {
    let name = item
        .video_gifs
        .get(index)
        .and_then(Option::as_deref)
        .ok_or("video has no GIF preview")?;
    let id = uuid::Uuid::parse_str(name).map_err(|_| "invalid video preview identity")?;
    let media = root.join("inbox-media");
    let workspace =
        crate::fs_safe::resolved_directory(&media).ok_or("video preview is unavailable")?;
    let (_, file) = open_attachment(
        &workspace,
        &workspace.join(format!("{id}.gif")),
        PreviewKind::Image,
    )?;
    read_bounded(file, IMAGE_BYTES)
}

pub(super) fn prepare_videos(root: &Path, item: &mut Item) {
    item.video_gifs = vec![None; item.previews.len()];
    item.media_notes.clear();
    let Some(index) = item
        .previews
        .iter()
        .position(|preview| preview.kind == PreviewKind::Video)
    else {
        return;
    };
    let ffmpeg = which::which(if cfg!(windows) {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    });
    let Ok(ffmpeg) = ffmpeg else {
        item.media_notes
            .push("FFmpeg unavailable. Video opens in your player.".into());
        return;
    };
    for index in index..item.previews.len() {
        if item.previews[index].kind != PreviewKind::Video {
            continue;
        }
        match convert(root, item, index, &ffmpeg) {
            Ok(name) => item.video_gifs[index] = Some(name),
            Err(_) => item.media_notes.push(format!(
                "Video {} could not be converted to GIF. Open it in your player.",
                index + 1
            )),
        }
    }
}

fn convert(root: &Path, item: &Item, index: usize, ffmpeg: &Path) -> Result<String, String> {
    let (path, file) = attachment(item, index)?;
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase());
    let demuxer = match extension.as_deref() {
        Some("mp4" | "mov" | "m4v") => "mov",
        Some("mkv" | "webm") => "matroska",
        Some("avi") => "avi",
        _ => return Err("unsupported video container".into()),
    };
    let scratch = tempfile::tempdir().map_err(|e| e.to_string())?;
    let input = scratch.path().join("input");
    let output = scratch.path().join("preview.gif");
    let mut copy = File::create(&input).map_err(|e| e.to_string())?;
    let bytes =
        std::io::copy(&mut file.take(VIDEO_BYTES + 1), &mut copy).map_err(|e| e.to_string())?;
    drop(copy);
    if bytes > VIDEO_BYTES {
        return Err("video grew past its size limit".into());
    }
    let mut command = Command::new(ffmpeg);
    command
        .current_dir(scratch.path())
        .args([
            "-nostdin",
            "-v",
            "error",
            "-protocol_whitelist",
            "file",
            "-threads",
            "1",
            "-max_alloc",
            "67108864",
            "-f",
            demuxer,
            "-i",
            "input",
            "-an",
            "-t",
            "8",
            "-vf",
            "fps=12,scale=480:320:force_original_aspect_ratio=decrease",
            "-fs",
            "4194304",
            "-loop",
            "0",
            "preview.gif",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x08000000);
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(12);
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("FFmpeg could not decode the video".into()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(30)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("FFmpeg preview timed out".into());
            }
        }
    }
    let data = read_bounded(File::open(output).map_err(|e| e.to_string())?, IMAGE_BYTES)?;
    if !matches!(image::guess_format(&data), Ok(image::ImageFormat::Gif)) {
        return Err("FFmpeg did not create a GIF".into());
    }
    let directory = root.join("inbox-media");
    std::fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
    let directory = crate::fs_safe::resolved_directory(&directory)
        .ok_or("video preview directory is linked")?;
    let name = uuid::Uuid::new_v4().to_string();
    crate::state_io::write_atomic(&directory.join(format!("{name}.gif")), &data)
        .map_err(|e| e.to_string())?;
    Ok(name)
}
