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
    let a = caller(&work, "concordia", "chat-a");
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
