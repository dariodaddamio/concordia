//! Real-screen captures of the inbox. `write_inbox_shots` writes one SVG per scene into the folder
//! named by `CONCORDIA_INBOX_SHOTS`; a headless browser turns them into PNG files.
use super::*;
use crate::inbox::Caller;
use serde_json::json;

fn caller(root: &Path, project: &str, chat: &str) -> Caller {
    let workspace = root.join(project);
    std::fs::create_dir_all(&workspace).unwrap();
    Caller {
        conversation: chat.into(),
        run: format!("run-{chat}"),
        workspace,
    }
}

fn press(s: &mut Shot, code: KeyCode) {
    let (tx, _rx) = mpsc::unbounded_channel();
    handle_key(
        &mut s.app,
        &mut s.hits,
        KeyEvent::new(code, KeyModifiers::NONE),
        &tx,
    );
    s.draw();
}

fn type_text(s: &mut Shot, text: &str) {
    for c in text.chars() {
        press(s, KeyCode::Char(c));
    }
}

fn png(path: &Path, rgb: [u8; 3], accent: [u8; 3]) {
    image::RgbaImage::from_fn(240, 120, |x, y| {
        let band = (x / 40 + y / 40) % 2 == 0;
        let c = if band { rgb } else { accent };
        image::Rgba([c[0], c[1], c[2], 255])
    })
    .save(path)
    .unwrap();
}

fn seed(s: &Shot) -> (PathBuf, PathBuf) {
    let root = s.app.state_root.clone();
    let work = s._dir.path().join("work");
    let chat = s.app.deleg.d.conversation_id().to_owned();
    let a = caller(&work, "concordia", &chat);
    let b = caller(&work, "habena-site", "chat-b");
    let shots = a.workspace.join("shots");
    std::fs::create_dir_all(&shots).unwrap();
    let before = shots.join("before.png");
    let after = shots.join("after.png");
    png(&before, [40, 70, 120], [30, 50, 90]);
    png(&after, [40, 130, 90], [30, 100, 70]);
    std::fs::write(
        a.workspace.join("change.diff"),
        "diff --git a/src/tui/draw.rs b/src/tui/draw.rs\n--- a/src/tui/draw.rs\n+++ b/src/tui/draw.rs\n@@ -41,7 +41,7 @@ fn draw_header(f: &mut Frame)\n     let title = header_title(app);\n-    let width = area.width;\n+    let width = area.width.saturating_sub(2);\n     f.render_widget(title, area);\n",
    )
    .unwrap();
    for args in [
        json!({"title":"Delete the stale worktrees under D:\\dev?","severity":"urgent","kind":"approval","body":"The cleanup job found **6 worktrees** with no open PR. Deleting them frees 14 GB. Nothing in them is unpushed.","options":[{"label":"Delete all six","recommended":true},{"label":"Delete only the three older than a week"},{"label":"Keep them"}]}),
        json!({"title":"Which layout for the review inbox rows?","severity":"blocking","kind":"decision","body":"I cannot finish the list view until you pick.\n\n- **A** one row per item, severity pill first\n- **B** two rows per item, title on top and the asking agent below\n\nA fits 80 columns without cutting titles.","options":[{"label":"A: one row per item","recommended":true},{"label":"B: two rows per item"}],"previews":[{"kind":"image","label":"before","path":"shots/before.png"},{"kind":"image","label":"after","path":"shots/after.png"},{"kind":"diff","label":"change.diff","path":"change.diff"}],"links":[{"label":"PR 236","target":"https://github.com/dariodaddamio/concordia/pull/236"}]}),
        json!({"title":"Round 3 report is ready","severity":"soon","kind":"report","body":"All 12 journeys pass on the new build. Two screenshots changed on purpose."}),
    ] {
        crate::inbox::create(&root, &a, &args).unwrap();
    }
    for args in [
        json!({"title":"Use the staging Supabase project for the demo?","severity":"soon","kind":"question","body":"I am using staging until you say otherwise.","options":[{"label":"Staging is fine","recommended":true},{"label":"Use production"}]}),
        json!({"title":"Footer copy: Sign in or Log in?","severity":"whenever","kind":"question","body":"Taste call. Both work."}),
    ] {
        crate::inbox::create(&root, &b, &args).unwrap();
    }
    (before, after)
}

fn wait_for_image(s: &mut Shot) {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        s.app.raster.poll();
        s.draw();
        if s.term
            .backend()
            .buffer()
            .content
            .iter()
            .any(|cell| cell.symbol() == "▀")
        {
            return;
        }
        assert!(Instant::now() < deadline, "inbox image did not appear");
        std::thread::yield_now();
    }
}

fn mouse(s: &mut Shot, kind: MouseEventKind, column: u16, row: u16) {
    handle_mouse(
        &mut s.app,
        &mut s.hits,
        MouseEvent {
            kind,
            column,
            row,
            modifiers: KeyModifiers::NONE,
        },
    );
    s.draw();
}

/// Drags over `needle` in the item column, the way the owner would.
fn select_text(s: &mut Shot, needle: &str) {
    let area = s.hits.inbox_detail.area;
    let scroll = s.hits.inbox_detail.scroll;
    let (line, col) = s
        .hits
        .inbox_detail
        .lines
        .iter()
        .enumerate()
        .find_map(|(n, text)| text.find(needle).map(|at| (n, text[..at].chars().count())))
        .unwrap_or_else(|| panic!("no column line contains {needle:?}"));
    let y = area.y + (line - scroll) as u16;
    let x = area.x + col as u16;
    let end = x + needle.chars().count() as u16 - 1;
    mouse(s, MouseEventKind::Down(MouseButton::Left), x, y);
    mouse(s, MouseEventKind::Drag(MouseButton::Left), end, y);
    mouse(s, MouseEventKind::Up(MouseButton::Left), end, y);
}

fn wait_for_frame(s: &mut Shot, page: u32) {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        s.app.raster.poll();
        s.draw();
        if s.app.inline_page().is_some_and(|(shown, _)| shown == page) && !s.app.inline_decoding() {
            return;
        }
        assert!(Instant::now() < deadline, "frame {page} did not appear");
        std::thread::yield_now();
    }
}

/// An item that carries a GIF, a video and two stills, the way an agent would attach them.
fn media_item(s: &Shot) {
    use image::codecs::gif::GifEncoder;
    use image::{Delay, Frame, Rgba, RgbaImage};
    let chat = s.app.deleg.d.conversation_id().to_owned();
    let who = caller(&s._dir.path().join("work"), "concordia", &chat);
    let shots = who.workspace.join("shots");
    std::fs::create_dir_all(&shots).unwrap();
    png(&shots.join("before.png"), [40, 70, 120], [30, 50, 90]);
    png(&shots.join("after.png"), [40, 130, 90], [30, 100, 70]);
    let file = std::fs::File::create(shots.join("demo.gif")).unwrap();
    let mut encoder = GifEncoder::new(file);
    for (n, color) in [[200, 60, 60], [220, 170, 40], [60, 170, 90], [70, 110, 210]]
        .into_iter()
        .enumerate()
    {
        let frame = RgbaImage::from_fn(240, 120, |x, y| {
            let bar = x / 8 == (n as u32 * 12) + 6 && y > 20;
            if bar {
                Rgba([255, 255, 255, 255])
            } else {
                Rgba([color[0], color[1], color[2], 255])
            }
        });
        encoder
            .encode_frame(Frame::from_parts(
                frame,
                0,
                0,
                Delay::from_numer_denom_ms(200, 1),
            ))
            .unwrap();
    }
    drop(encoder);
    std::fs::write(shots.join("demo.mp4"), vec![0u8; 3_400_000]).unwrap();
    crate::inbox::create(
        &s.app.state_root,
        &who,
        &json!({"title":"Screen recording: the header after the fix","severity":"soon","kind":"review","body":"The recording shows the header resizing. **Frame 3** is the one that used to break.","previews":[
            {"kind":"image","label":"recording (GIF)","path":"shots/demo.gif"},
            {"kind":"video","label":"full recording","path":"shots/demo.mp4"},
            {"kind":"image","label":"before","path":"shots/before.png"},
            {"kind":"image","label":"after","path":"shots/after.png"}]}),
    )
    .unwrap();
}

fn open_inbox(s: &mut Shot) {
    let (tx, _rx) = mpsc::unbounded_channel();
    handle_key(
        &mut s.app,
        &mut s.hits,
        KeyEvent::new(KeyCode::Char('n'), KeyModifiers::CONTROL),
        &tx,
    );
    s.draw();
}

fn move_to_title(s: &mut Shot, needle: &str) {
    press(s, KeyCode::Home);
    for _ in 0..8 {
        if s.app
            .inbox_view
            .as_ref()
            .and_then(|v| v.selected_title())
            .is_some_and(|t| t.contains(needle))
        {
            return;
        }
        press(s, KeyCode::Down);
    }
    panic!("no inbox row contains {needle:?}");
}

pub(super) fn scenes() -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    {
        let mut media = Shot::new(W, H);
        seed(&media);
        media_item(&media);
        open_inbox(&mut media);
        move_to_title(&mut media, "Screen recording");
        press(&mut media, KeyCode::Enter);
        press(&mut media, KeyCode::Char(' '));
        wait_for_frame(&mut media, 0);
        let first = media.svg("concordia \u{2014} GIF in the item, frame 1");
        out.push(("inbox-media-gif-frame1", first.clone()));
        press(&mut media, KeyCode::Char('.'));
        wait_for_frame(&mut media, 1);
        press(&mut media, KeyCode::Char('.'));
        wait_for_frame(&mut media, 2);
        let third = media.svg("concordia \u{2014} GIF in the item, frame 3");
        assert_ne!(first, third, "stepping changed the picture");
        out.push(("inbox-media-gif-frame3", third));
        for _ in 0..2 {
            press(&mut media, KeyCode::PageDown);
        }
        out.push((
            "inbox-media-video-card",
            media.svg("concordia \u{2014} video card in the item"),
        ));
        press(&mut media, KeyCode::Home);
        press(&mut media, KeyCode::Char(']'));
        wait_for_image(&mut media);
        out.push((
            "inbox-media-strip",
            media.svg("concordia \u{2014} second image of three"),
        ));
    }
    {
        // What a chat is waiting on shows in the same list as stored items.
        let mut live = Shot::new(W, H);
        seed(&live);
        live.app.queue.items.push("run the release check".into());
        live.app.queue.paused = true;
        open_inbox(&mut live);
        out.push((
            "inbox-with-needs-you",
            live.svg("concordia \u{2014} inbox with what chats wait on"),
        ));
        move_to_title(&mut live, "resume paused prompt queue");
        press(&mut live, KeyCode::Enter);
        out.push((
            "inbox-item-live",
            live.svg("concordia \u{2014} a waiting chat as an inbox item"),
        ));
        press(&mut live, KeyCode::Enter);
        assert!(live.app.inbox_view.is_none(), "Enter goes to the chat");
        assert!(live.app.queue.focused, "the paused queue is focused");
    }
    {
        let mut narrow = Shot::new(80, 24);
        seed(&narrow);
        open_inbox(&mut narrow);
        out.push((
            "inbox-list-80",
            narrow.svg("concordia \u{2014} inbox 80x24"),
        ));
    }
    let mut s = Shot::new(W, H);
    seed(&s);
    open_inbox(&mut s);
    assert!(s.app.inbox_view.is_some(), "the inbox did not open");
    out.push(("inbox-list", s.svg("concordia \u{2014} inbox")));

    type_text(&mut s, "f");
    out.push((
        "inbox-list-filtered",
        s.svg("concordia \u{2014} inbox, kind filter"),
    ));
    for _ in 0..7 {
        press(&mut s, KeyCode::Char('f'));
    }

    move_to_title(&mut s, "layout for the review inbox");
    press(&mut s, KeyCode::Enter);
    wait_for_image(&mut s);
    out.push((
        "inbox-item-image",
        s.svg("concordia \u{2014} inbox item with image"),
    ));
    for _ in 0..6 {
        press(&mut s, KeyCode::PageDown);
    }
    out.push((
        "inbox-item-diff",
        s.svg("concordia \u{2014} inbox item, diff and options"),
    ));
    press(&mut s, KeyCode::Esc);
    move_to_title(&mut s, "Delete the stale");
    press(&mut s, KeyCode::Enter);
    out.push((
        "inbox-item-decision",
        s.svg("concordia \u{2014} inbox item, decision"),
    ));
    press(&mut s, KeyCode::Esc);
    move_to_title(&mut s, "layout for the review inbox");
    press(&mut s, KeyCode::Enter);
    select_text(&mut s, "A fits 80 columns");
    out.push((
        "inbox-item-selected",
        s.svg("concordia \u{2014} inbox item, text selected"),
    ));
    press(&mut s, KeyCode::Char('q'));
    type_text(&mut s, "Yes, B. The asking agent line helps.");
    out.push((
        "inbox-reply",
        s.svg("concordia \u{2014} inbox reply with a quote"),
    ));
    press(&mut s, KeyCode::Esc);
    press(&mut s, KeyCode::Char('2'));
    press(&mut s, KeyCode::Char('r'));
    let (tx, _rx) = mpsc::unbounded_channel();
    handle_key(
        &mut s.app,
        &mut s.hits,
        KeyEvent::new(KeyCode::Char('s'), KeyModifiers::CONTROL),
        &tx,
    );
    s.draw();
    assert!(
        s.app.inbox_view.as_ref().is_some_and(|v| v.is_listing()),
        "sending returns to the list"
    );
    out.push((
        "inbox-after-send",
        s.svg("concordia \u{2014} inbox after sending"),
    ));
    // Delivery: the asking chat takes the answer into its queue and the item is marked delivered.
    s.app.inbox_polled = None;
    inbox_ui::deliver(&mut s.app);
    let queued = s
        .app
        .queue
        .items
        .first()
        .cloned()
        .expect("the answer was queued");
    for needle in [
        "Re: inbox item \"Which layout for the review inbox rows?\"",
        "> [line",
        "A fits 80 columns",
        "Chosen option 2: B: two rows per item",
        "Yes, B.",
    ] {
        assert!(queued.contains(needle), "{needle:?} missing from {queued}");
    }
    assert!(crate::inbox::list_all(&s.app.state_root)
        .iter()
        .any(
            |i| i.title.starts_with("Which layout") && i.status == crate::inbox::Status::Delivered
        ));
    press(&mut s, KeyCode::Esc);
    out.push((
        "inbox-answer-queued",
        s.svg("concordia \u{2014} answer queued for the asking chat"),
    ));
    out
}

#[test]
#[ignore]
fn write_inbox_shots() {
    let dir = std::path::PathBuf::from(
        std::env::var_os("CONCORDIA_INBOX_SHOTS").expect("set CONCORDIA_INBOX_SHOTS"),
    );
    std::fs::create_dir_all(&dir).unwrap();
    for (name, svg) in scenes() {
        std::fs::write(dir.join(format!("{name}.svg")), svg).unwrap();
    }
}
