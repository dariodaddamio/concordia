use super::{browser_pipe, App};
use crate::attachments::{self, Attachment, Image};
use anyhow::{anyhow, bail, Context, Result};
use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::Write,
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
const PICKER: &str = include_str!("browser_point.js");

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
    image: Image,
}

#[derive(Deserialize)]
struct Selection {
    url: String,
    selector: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

pub(super) fn command(app: &mut App, argument: &str) {
    if argument.is_empty() {
        app.push_system("/point http://localhost:PORT/PATH opens the element picker for this chat. /point cancel closes it.");
        return;
    }
    if argument == "cancel" {
        let message = if app.browser_point.take().is_some() {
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
    if app.images.count() >= attachments::MAX_IMAGES {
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
    let root = app.state_root.clone();
    let cancelled = Arc::new(AtomicBool::new(false));
    let worker_cancellation = cancelled.clone();
    app.browser_point = Some(Pending {
        conversation: app.deleg.d.conversation_id().to_owned(),
        native_session: app.native_session_id.clone(),
        cancelled,
        result,
    });
    thread::spawn(move || {
        let outcome = capture(&exe, &root, &url, &worker_cancellation);
        let _ = send.send(outcome);
    });
    app.flash("Opening the element picker for this chat");
}

pub(super) fn poll(app: &mut App) -> bool {
    let Some(pending) = app.browser_point.as_ref() else {
        return false;
    };
    if pending.conversation != app.deleg.d.conversation_id()
        || pending.native_session != app.native_session_id
    {
        app.browser_point = None;
        app.push_system("Browser selection closed because this chat changed sessions");
        return true;
    }
    let outcome = match pending.result.try_recv() {
        Ok(outcome) => outcome,
        Err(mpsc::TryRecvError::Empty) => return false,
        Err(mpsc::TryRecvError::Disconnected) => Err(anyhow!("The browser picker stopped")),
    };
    app.browser_point = None;
    match outcome {
        Ok(Some(Feedback { selection, image })) => {
            let note = app.editor.text();
            match app.add_draft_attachment(Attachment::Image(image)) {
                Ok(()) => {
                    app.editor.set_text(&format!(
                        "Browser feedback\nPage: {}\nSelector: {}\n\nNote: {}",
                        selection.url,
                        json!(selection.selector),
                        note,
                    ));
                    app.clear_selections();
                    app.persist_draft_now();
                    app.flash("Browser element added. Write a note, then send.");
                }
                Err(error) => app.push_system(error),
            }
        }
        Ok(None) => app.push_system("Browser selection cancelled"),
        Err(error) => app.push_system(format!("Browser selection failed. {error}")),
    }
    true
}

fn local_page(text: &str) -> Result<Url> {
    if text.len() > 2048 || text.chars().any(char::is_whitespace) {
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
    navigated: bool,
    cancelled: &'a AtomicBool,
}

impl DevTools<'_> {
    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if self.cancelled.load(Ordering::Relaxed) {
            bail!("Selection cancelled");
        }
        self.next_id += 1;
        let id = self.next_id;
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
                let message: Value = serde_json::from_slice(&self.buffer[..end])?;
                self.buffer.drain(..=end);
                searched = 0;
                if message["method"] == "Page.frameNavigated"
                    && message["params"]["frame"]["parentId"].is_null()
                {
                    self.navigated = true;
                }
                if message["id"] == id {
                    if !message["error"].is_null() {
                        bail!("The browser could not complete {method}");
                    }
                    return Ok(message["result"].clone());
                }
                continue;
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
            if self.buffer.len() > attachments::MAX_BYTES * 2 {
                bail!("The browser returned an oversized capture");
            }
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

fn capture(exe: &Path, root: &Path, url: &Url, cancelled: &AtomicBool) -> Result<Option<Feedback>> {
    let profile = tempfile::Builder::new()
        .prefix("concordia-browser-")
        .tempdir()?;
    let mut browser = DevTools {
        pipe: browser_pipe::BrowserPipe::start(exe, profile.path())
            .map_err(|e| anyhow!("Could not open the browser: {e}"))?,
        buffer: Vec::new(),
        next_id: 0,
        session: None,
        navigated: false,
        cancelled,
    };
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
    let navigation = browser.call("Page.navigate", json!({ "url": url.as_str() }))?;
    if navigation["errorText"].is_string() || navigation["isDownload"] == true {
        bail!("The page could not load. Check that the local server is running.");
    }
    let origin = url.origin().ascii_serialization();
    let initial = Instant::now() + CALL_TIMEOUT;
    let (world, expression) = loop {
        let tree = browser.call("Page.getFrameTree", json!({}))?;
        let frame = &tree["frameTree"]["frame"];
        let frame_url = frame["url"].as_str().unwrap_or_default();
        if frame_url != "about:blank" {
            let loaded = local_page(frame_url)
                .ok()
                .is_some_and(|page| page.origin() == url.origin());
            if !loaded {
                bail!("The page opened outside the requested local origin");
            }
            let world = browser.call(
                "Page.createIsolatedWorld",
                json!({ "frameId": frame["id"] }),
            )?["executionContextId"]
                .as_u64()
                .context("Browser picker unavailable")?;
            let expression = format!("{PICKER}({})", json!(origin));
            break (world, expression);
        }
        if Instant::now() >= initial {
            bail!("The local page did not load");
        }
        thread::sleep(Duration::from_millis(80));
    };
    browser.navigated = false;
    while browser.evaluate(world, &expression)? != true {
        if browser.navigated || Instant::now() >= initial {
            bail!("The page was not ready for selection");
        }
        thread::sleep(Duration::from_millis(80));
    }
    let deadline = Instant::now() + PICK_TIMEOUT;
    let selection = loop {
        let result = browser.evaluate(world, "globalThis.concordiaPoint")?;
        if browser.navigated {
            bail!("The page navigated. Open the picker for its new URL.");
        }
        if result["cancelled"] == true {
            return Ok(None);
        }
        if result.is_object() {
            break serde_json::from_value::<Selection>(result)?;
        }
        if Instant::now() >= deadline {
            bail!("Selection timed out");
        }
        thread::sleep(Duration::from_millis(80));
    };
    if local_page(&selection.url)?.origin() != url.origin() || selection.selector.len() > 2048 {
        bail!("The selected element belongs to a different page");
    }
    let scale = (1200.0 / selection.width.max(selection.height)).min(1.0);
    let screenshot = browser.call("Page.captureScreenshot", json!({
        "format": "png", "captureBeyondViewport": true,
        "clip": { "x": selection.x, "y": selection.y, "width": selection.width, "height": selection.height, "scale": scale }
    }))?;
    if browser.navigated {
        bail!("The page navigated during capture");
    }
    let png = base64::engine::general_purpose::STANDARD.decode(
        screenshot["data"]
            .as_str()
            .context("The browser returned no screenshot")?,
    )?;
    drop(browser);
    if cancelled.load(Ordering::Relaxed) {
        return Ok(None);
    }
    let file = profile.path().join("browser-element.png");
    std::fs::write(&file, png)?;
    let image = attachments::import(root, &file).map_err(|error| anyhow!("{error}"))?;
    Ok(Some(Feedback { selection, image }))
}
