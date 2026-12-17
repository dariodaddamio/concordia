use super::{browser_pipe, App};
use crate::attachments::{self, Attachment};
use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{self, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    thread,
    time::{Duration, Instant},
};
use url::{Host, Url};

const CALL_TIMEOUT: Duration = Duration::from_secs(12);
const PICK_TIMEOUT: Duration = Duration::from_secs(300);
const REPLY_LIMIT: usize = 8 * 1024 * 1024;
const SCREENSHOT_REPLY_LIMIT: usize = 64 * 1024 * 1024;
const SCREENSHOT: &str = "Page.captureScreenshot";
const PICKER: &str = include_str!("browser_point.js");
const FEEDBACK_HEADER: &str = "Browser feedback\n";
const NOTE_LABEL: &str = "\n\nNote: ";
const CROP_NAME: &str = "browser-element.png";
const OPEN_NOTICE: &str = "Opening the element picker for this chat";

pub(super) struct Pending {
    conversation: String,
    native_session: Option<String>,
    result: mpsc::Receiver<Result<Option<Feedback>>>,
    cancelled: Arc<AtomicBool>,
}

impl Drop for Pending {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
}

struct Feedback {
    selection: Selection,
    crop: tempfile::TempDir,
}

#[derive(Deserialize)]
struct Selection {
    url: String,
    selector: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    pixel_ratio: f64,
}

pub(super) fn command(app: &mut App, argument: &str) {
    if argument.is_empty() {
        app.push_system("/point http://localhost:PORT/PATH opens the element picker. Put /point on a new last line to keep the draft. /point cancel closes the picker.");
        return;
    }
    if argument.eq_ignore_ascii_case("cancel") {
        let message = if close_pending(app) {
            "Browser selection cancelled"
        } else {
            "There is no browser selection in this chat"
        };
        app.push_system(message);
        return;
    }
    if app.browser_point.is_some() {
        app.push_system(
            "This chat already has a browser selection open. Use /point cancel to close it.",
        );
        return;
    }
    if app.composer_images().count() >= attachments::MAX_IMAGES {
        app.push_system("Remove an attachment before selecting a browser element");
        return;
    }
    let Ok(url) = local_page(argument) else {
        app.push_system(
            "Enter an HTTP or HTTPS loopback URL, such as /point http://localhost:3000",
        );
        return;
    };
    let Some(exe) = browser_pipe::installed_browser() else {
        app.push_system(
            "Browser selection needs an installed browser that supports the DevTools protocol",
        );
        return;
    };
    let (send, result) = mpsc::channel();
    let cancelled = Arc::new(AtomicBool::new(false));
    let worker_cancellation = cancelled.clone();
    app.browser_point = Some(Pending {
        conversation: app.deleg.d.conversation_id().to_owned(),
        native_session: app.native_session_id.clone(),
        cancelled,
        result,
    });
    thread::spawn(move || {
        let outcome = capture(&exe, &url, &worker_cancellation);
        let _ = send.send(outcome);
    });
    app.flash(OPEN_NOTICE);
}

pub(super) fn close_pending(app: &mut App) -> bool {
    let was_open = app.browser_point.take().is_some();
    if was_open
        && app
            .flash
            .as_ref()
            .is_some_and(|(message, _)| message == OPEN_NOTICE)
    {
        app.flash = None;
    }
    was_open
}

pub(super) fn poll(app: &mut App) -> bool {
    let Some(pending) = app.browser_point.as_mut() else {
        return false;
    };
    if pending.conversation != app.deleg.d.conversation_id()
        || (pending.native_session.is_some() && pending.native_session != app.native_session_id)
    {
        close_pending(app);
        app.push_system("Browser selection closed because this chat changed sessions");
        return true;
    }
    if pending.native_session.is_none() {
        pending.native_session.clone_from(&app.native_session_id);
    }
    let outcome = match pending.result.try_recv() {
        Ok(outcome) => outcome,
        Err(mpsc::TryRecvError::Empty) => return false,
        Err(mpsc::TryRecvError::Disconnected) => Err(anyhow!("The browser picker stopped")),
    };
    close_pending(app);
    match outcome {
        Ok(Some(feedback)) => match add_feedback(app, feedback) {
            Ok(()) => app.flash("Browser element added. Add a note or pick another element."),
            Err(error) => app.push_system(error),
        },
        Ok(None) => app.push_system("Browser selection cancelled"),
        Err(error) => app.push_system(format!("Browser selection failed. {error}")),
    }
    true
}

fn add_feedback(app: &mut App, feedback: Feedback) -> Result<(), String> {
    if app.hist_pos.take().is_some() {
        let draft = std::mem::take(&mut app.hist_draft);
        app.restore_composer(&draft);
    }
    let draft = app.editor.text();
    let (previous, note) = draft
        .strip_prefix(FEEDBACK_HEADER)
        .and_then(|text| text.split_once(NOTE_LABEL))
        .map_or((None, draft.as_str()), |(previous, note)| {
            (Some(previous), note)
        });
    if app.composer_images().count() >= attachments::MAX_IMAGES {
        return Err("At most four attachments; original draft retained".into());
    }
    let mut image = attachments::import(&app.state_root, &feedback.crop.path().join(CROP_NAME))?;
    let images = app.composer_images_mut();
    let screenshot = if let Some(existing) = images.draft.iter().find(|a| a.hash() == image.sha256)
    {
        existing.name().to_owned()
    } else {
        let mut index = 1;
        while images.draft.iter().any(|a| a.name() == image.name)
            || previous.is_some_and(|text| {
                text.lines()
                    .any(|line| line.strip_prefix("Screenshot: ") == Some(&image.name))
            })
        {
            index += 1;
            image.name = format!("browser-element-{index}.png");
        }
        let name = image.name.clone();
        images.add_attachment(Attachment::Image(image))?;
        name
    };
    let mut text = String::from(FEEDBACK_HEADER);
    if let Some(previous) = previous {
        text.push_str(previous);
        text.push_str("\n\n");
    }
    let Selection { url, selector, .. } = feedback.selection;
    text.push_str(&format!(
        "Page: {url}\nSelector: {}\nScreenshot: {screenshot}{NOTE_LABEL}{note}",
        json!(selector)
    ));
    app.editor.set_text(&text);
    app.clear_selections();
    app.persist_draft_now();
    Ok(())
}

fn local_page(text: &str) -> Result<Url> {
    if text.len() > 2048 || text.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        bail!("Invalid page URL");
    }
    let url = Url::parse(text)?;
    let loopback = match url.host() {
        Some(Host::Domain(host)) => host.eq_ignore_ascii_case("localhost"),
        Some(Host::Ipv4(address)) => address.is_loopback(),
        Some(Host::Ipv6(address)) => address.is_loopback(),
        None => false,
    };
    if !matches!(url.scheme(), "http" | "https")
        || !loopback
        || url.port_or_known_default().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        bail!("Use a loopback page URL without credentials");
    }
    Ok(url)
}

struct DevTools<'a> {
    pipe: browser_pipe::BrowserPipe,
    buffer: Vec<u8>,
    next_id: u64,
    session: Option<String>,
    frame_loader: Option<String>,
    cancelled: &'a AtomicBool,
}

impl DevTools<'_> {
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if self.cancelled.load(Ordering::Relaxed) {
            bail!("Selection cancelled");
        }
        self.next_id += 1;
        let id = self.next_id;
        let reply_limit = if method == SCREENSHOT {
            SCREENSHOT_REPLY_LIMIT
        } else {
            REPLY_LIMIT
        };
        let mut request = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = &self.session {
            request["sessionId"] = json!(session);
        }
        let mut bytes = serde_json::to_vec(&request)?;
        bytes.push(0);
        self.pipe
            .input
            .write_all(&bytes)
            .context("The browser closed or its DevTools pipe is unavailable")?;
        let deadline = Instant::now() + CALL_TIMEOUT;
        let mut chunk = [0u8; 8192];
        let mut searched = 0;
        while Instant::now() < deadline {
            if self.cancelled.load(Ordering::Relaxed) {
                bail!("Selection cancelled");
            }
            if let Some(relative_end) = self.buffer[searched..].iter().position(|b| *b == 0) {
                let end = searched + relative_end;
                if end > reply_limit {
                    bail!("The browser returned an oversized response to {method}");
                }
                let mut message: Value = serde_json::from_slice(&self.buffer[..end])?;
                self.buffer.drain(..=end);
                searched = 0;
                if let Some(session) = self.session.as_deref() {
                    if (message["method"] == "Target.detachedFromTarget"
                        && message["params"]["sessionId"].as_str() == Some(session))
                        || (message["method"] == "Inspector.detached"
                            && message["sessionId"].as_str() == Some(session))
                    {
                        return Err(io::Error::from(io::ErrorKind::BrokenPipe).into());
                    }
                }
                if message["sessionId"].as_str() == self.session.as_deref()
                    && message["method"] == "Page.frameNavigated"
                    && message["params"]["frame"]["parentId"].is_null()
                {
                    self.frame_loader = message["params"]["frame"]["loaderId"]
                        .as_str()
                        .map(str::to_owned);
                }
                if message["id"] == id {
                    if !message["error"].is_null() {
                        let reason = message["error"]["message"].as_str().unwrap_or_default();
                        if matches!(reason, "Session with given id not found." | "Target closed") {
                            return Err(io::Error::from(io::ErrorKind::BrokenPipe).into());
                        }
                        if matches!(
                            reason,
                            "Cannot find context with specified id"
                                | "Execution context was destroyed."
                                | "No frame for given id found"
                                | "Inspected target navigated or closed"
                        ) {
                            return Err(anyhow::Error::msg(DocumentReplaced));
                        }
                        bail!("The browser could not complete {method}");
                    }
                    return Ok(message["result"].take());
                }
                continue;
            }
            if self.buffer.len() > reply_limit {
                bail!("The browser returned an oversized response to {method}");
            }
            let count = self
                .pipe
                .read_available(&mut chunk)
                .context("The browser window closed")?;
            if count == 0 {
                thread::sleep(Duration::from_millis(20));
            }
            searched = self.buffer.len();
            self.buffer.extend_from_slice(&chunk[..count]);
        }
        bail!("The browser did not respond to {method}");
    }

    fn evaluate(&mut self, context: u64, expression: &str) -> Result<Value> {
        let result = self.call(
            "Runtime.evaluate",
            json!({
                "contextId": context, "expression": expression, "returnByValue": true
            }),
        )?;
        if !result["exceptionDetails"].is_null() {
            bail!("The page changed while the picker was open");
        }
        Ok(result["result"]["value"].clone())
    }
}

#[derive(Debug)]
struct DocumentReplaced;

impl std::fmt::Display for DocumentReplaced {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("The browser document was replaced")
    }
}

fn browser_closed(error: &anyhow::Error) -> bool {
    error.downcast_ref::<io::Error>().is_some_and(|error| {
        matches!(
            error.kind(),
            io::ErrorKind::BrokenPipe | io::ErrorKind::UnexpectedEof
        )
    })
}

impl DevTools<'_> {
    fn install_picker(&mut self, url: &Url, expression: &str) -> Result<Option<(u64, String)>> {
        let tree = self.call("Page.getFrameTree", json!({}))?;
        let frame = &tree["frameTree"]["frame"];
        let frame_url = frame["url"].as_str().context("Browser page unavailable")?;
        if frame_url == "about:blank" {
            return Ok(None);
        }
        if !local_page(frame_url).is_ok_and(|page| page.origin() == url.origin()) {
            bail!("The page opened outside the requested local origin");
        }
        let loader = frame["loaderId"]
            .as_str()
            .context("Browser document unavailable")?;
        self.frame_loader = Some(loader.to_owned());
        let world = self.call(
            "Page.createIsolatedWorld",
            json!({ "frameId": frame["id"], "worldName": "Concordia element picker" }),
        )?["executionContextId"]
            .as_u64()
            .context("Browser picker unavailable")?;
        if self.frame_loader.as_deref() == Some(loader)
            && self.evaluate(world, expression)? == true
            && self.frame_loader.as_deref() == Some(loader)
        {
            return Ok(Some((world, loader.to_owned())));
        }
        Ok(None)
    }

    fn pick(&mut self, url: &Url) -> Result<Option<(Selection, String)>> {
        let expression = format!("{PICKER}({})", json!(url.origin().ascii_serialization()));
        let deadline = Instant::now() + PICK_TIMEOUT;
        let mut ready_by = Instant::now() + CALL_TIMEOUT;
        let mut document = None;
        while Instant::now() < deadline {
            if let Some((world, loader)) = &document {
                let result = self.evaluate(*world, "globalThis.concordiaPoint");
                if self.frame_loader.as_ref() != Some(loader)
                    || result
                        .as_ref()
                        .is_err_and(|error| error.is::<DocumentReplaced>())
                {
                    document = None;
                    ready_by = Instant::now() + CALL_TIMEOUT;
                } else {
                    let result = result?;
                    if result["cancelled"] == true {
                        return Ok(None);
                    }
                    if result.is_object() {
                        return Ok(Some((serde_json::from_value(result)?, loader.clone())));
                    }
                }
            } else {
                match self.install_picker(url, &expression) {
                    Ok(installed) => document = installed,
                    Err(error) if error.is::<DocumentReplaced>() => {}
                    Err(error) => return Err(error),
                }
                if document.is_none() && Instant::now() >= ready_by {
                    bail!("The page was not ready for selection");
                }
            }
            thread::sleep(Duration::from_millis(80));
        }
        bail!("Selection timed out");
    }
}

fn capture(exe: &Path, url: &Url, cancelled: &AtomicBool) -> Result<Option<Feedback>> {
    if cancelled.load(Ordering::Relaxed) {
        return Ok(None);
    }
    let profile = tempfile::Builder::new()
        .prefix("concordia-browser-")
        .tempdir()?;
    let mut browser = DevTools {
        pipe: browser_pipe::BrowserPipe::start(exe, profile.path())
            .map_err(|e| anyhow!("Could not open the browser: {e}"))?,
        buffer: Vec::new(),
        next_id: 0,
        session: None,
        frame_loader: None,
        cancelled,
    };
    let (selection, png) = match select_and_capture(&mut browser, url) {
        Ok(Some(selection)) if !cancelled.load(Ordering::Relaxed) => selection,
        Ok(_) => return Ok(None),
        Err(error) if browser_closed(&error) => {
            if let Some(code) = browser.pipe.failure_exit_code() {
                bail!("The browser exited with error 0x{code:08X}");
            }
            if browser.session.is_some() {
                return Ok(None);
            }
            return Err(error);
        }
        Err(error) => return Err(error),
    };
    drop(browser);
    let crop = tempfile::Builder::new()
        .prefix("concordia-point-")
        .tempdir()?;
    let file = crop.path().join(CROP_NAME);
    save_crop(&selection, &png, &file)?;
    Ok(Some(Feedback { selection, crop }))
}

fn select_and_capture(
    browser: &mut DevTools<'_>,
    url: &Url,
) -> Result<Option<(Selection, Vec<u8>)>> {
    let initial = Instant::now() + CALL_TIMEOUT;
    let target_id = loop {
        let targets = browser.call("Target.getTargets", json!({}))?;
        let pages = targets["targetInfos"]
            .as_array()
            .context("Browser pages unavailable")?;
        let mut blank = pages
            .iter()
            .filter(|page| page["type"] == "page" && page["url"] == "about:blank");
        if let Some(page) = blank.next() {
            if blank.next().is_some() {
                bail!("The temporary browser opened more than one blank tab");
            }
            break page["targetId"]
                .as_str()
                .context("Browser tab unavailable")?
                .to_owned();
        }
        if Instant::now() >= initial {
            bail!("The temporary browser did not open the picker tab");
        }
        thread::sleep(Duration::from_millis(80));
    };
    let attached = browser.call(
        "Target.attachToTarget",
        json!({
            "targetId": target_id, "flatten": true
        }),
    )?;
    browser.session = Some(
        attached["sessionId"]
            .as_str()
            .context("Browser tab unavailable")?
            .to_owned(),
    );
    browser.call("Page.enable", json!({}))?;
    browser.call("Page.bringToFront", json!({}))?;
    browser.pipe.request_attention();
    let navigation = browser.call("Page.navigate", json!({ "url": url.as_str() }))?;
    if let Some(error) = navigation["errorText"].as_str() {
        if error.starts_with("net::ERR_CERT_") {
            bail!("The browser could not verify this page's HTTPS certificate. Use a trusted local certificate or an HTTP loopback URL.");
        }
        bail!("The page could not load. Check that the local server is running.");
    }
    if navigation["isDownload"] == true {
        bail!("The URL started a download. Use the URL of the page to inspect.");
    }
    let Some((selection, loader)) = browser.pick(url)? else {
        return Ok(None);
    };
    if local_page(&selection.url)?.origin() != url.origin() {
        bail!("The selected element belongs to a different page");
    }
    if selection.selector.is_empty() || selection.selector.len() > 2048 {
        bail!("The selected element has an invalid selector");
    }
    let screenshot = browser.call(
        SCREENSHOT,
        json!({
            "format": "png", "captureBeyondViewport": false
        }),
    )?;
    let tree = browser.call("Page.getFrameTree", json!({}))?;
    let frame = &tree["frameTree"]["frame"];
    let page = frame["url"].as_str().unwrap_or_default();
    let fragment = frame["urlFragment"].as_str().unwrap_or_default();
    if frame["loaderId"].as_str() != Some(loader.as_str())
        || selection.url != format!("{page}{fragment}")
    {
        bail!("The page navigated during capture");
    }
    let png = base64::engine::general_purpose::STANDARD.decode(
        screenshot["data"]
            .as_str()
            .context("The browser returned no screenshot")?,
    )?;
    Ok(Some((selection, png)))
}

fn save_crop(selection: &Selection, png: &[u8], file: &Path) -> Result<()> {
    let ratio = selection.pixel_ratio;
    if !ratio.is_finite() || ratio <= 0.0 {
        bail!("The browser returned an invalid pixel scale");
    }
    let viewport = image::load_from_memory_with_format(png, image::ImageFormat::Png)?;
    let x = (selection.x * ratio).floor() as u32;
    let y = (selection.y * ratio).floor() as u32;
    let right = (((selection.x + selection.width) * ratio).ceil() as u32).min(viewport.width());
    let bottom = (((selection.y + selection.height) * ratio).ceil() as u32).min(viewport.height());
    if right <= x || bottom <= y {
        bail!("The selected element is outside the visible page");
    }
    let crop = viewport.crop_imm(x, y, right - x, bottom - y);
    if crop.width() > 1200 || crop.height() > 1200 {
        crop.thumbnail(1200, 1200).save(file)?;
    } else {
        crop.save(file)?;
    }
    if file.metadata()?.len() > attachments::MAX_BYTES as u64 {
        crop.thumbnail(1024, 1024).to_rgb8().save(file)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_page_accepts_http_and_https_loopback_without_credentials() {
        for url in [
            "http://localhost:3000/a%20b#save",
            "https://LOCALHOST/",
            "http://127.0.0.2:8080/",
            "https://[::1]:8443/",
        ] {
            assert!(local_page(url).is_ok(), "{url}");
        }
        for url in [
            "http://localhost.example.invalid/",
            "http://127.0.0.1.example.invalid/",
            "http://[::ffff:127.0.0.1]/",
            "file:///localhost/index.html",
            "http://user:pass@localhost/",
            "http://localhost@other.invalid/",
            "http://localhost:70000/",
            "http://localhost/a b",
            "http://localhost/\0bad",
        ] {
            assert!(local_page(url).is_err(), "{url}");
        }
        assert!(local_page(&format!("http://localhost/{}", "a".repeat(2048))).is_err());
    }

    #[test]
    fn crop_rounds_outward_at_scale_and_clamps_to_visible_pixels() {
        let image = image::RgbImage::from_fn(8, 6, |x, y| image::Rgb([x as u8, y as u8, 128]));
        let mut png = io::Cursor::new(Vec::new());
        image.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(CROP_NAME);
        let mut selection = Selection {
            url: "http://localhost/".into(),
            selector: "#target".into(),
            x: -0.75,
            y: 1.25,
            width: 12.0,
            height: 12.0,
            pixel_ratio: 2.0,
        };
        save_crop(&selection, png.get_ref(), &file).unwrap();
        let cropped = image::open(&file).unwrap().to_rgb8();
        assert_eq!(cropped.dimensions(), (8, 4));
        assert_eq!(cropped.get_pixel(0, 0).0, [0, 2, 128]);
        assert_eq!(cropped.get_pixel(7, 3).0, [7, 5, 128]);
        selection.x = 4.0;
        std::fs::remove_file(&file).unwrap();
        assert!(save_crop(&selection, png.get_ref(), &file)
            .unwrap_err()
            .to_string()
            .contains("outside the visible page"));
        assert!(!file.exists());
    }
}
