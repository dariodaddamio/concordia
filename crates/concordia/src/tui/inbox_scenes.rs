use super::*;
use crate::inbox::Caller;
use serde_json::json;

fn caller(root: &Path, project: &str, chat: &str) -> Caller {
    let workspace = root.join(project);
    std::fs::create_dir_all(&workspace).unwrap();
    Caller {
        conversation: chat.into(),
        run: uuid::Uuid::new_v4().to_string(),
        attempt: None,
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

#[test]
fn inbox_claude_blocked_ask_and_native_retry_leave_no_followup() {
    use crate::provider::interaction::{InteractionConnection, InteractionOwner};

    let mut shot = Shot::new(110, 36);
    let session = "synthetic-claude-session";
    let question = "Which of these two colours do you prefer?";
    shot.app.provider = ProviderKind::Claude;
    shot.app.account = "claude".into();
    shot.app.home_path = None;
    shot.app.busy = true;
    shot.app.push_user("Ask which colour I prefer.".into());
    let owner = InteractionOwner {
        conversation_id: shot.app.deleg.d.conversation_id().into(),
        workspace: shot.app.cwd.clone(),
        execution_cwd: shot.app.cwd.clone(),
        run_id: shot.app.continuation.run_id().into(),
        attempt_id: uuid::Uuid::new_v4().to_string(),
        provider: ProviderKind::Claude,
        account: shot.app.account.clone(),
        home: None,
    };
    shot.app.native_owner = Some(owner.clone());
    shot.app
        .apply_progress(TurnProgress::Session(session.into()));
    let input =
        json!({"questions":[{"question":question,"options":[{"label":"Blue"},{"label":"Green"}]}]});
    let card = |id: &str, status| {
        TurnProgress::Card(StreamCard {
            id: id.into(),
            title: "AskUserQuestion".into(),
            detail: Some(input.to_string()),
            status,
        })
    };
    shot.app
        .apply_progress(card("blocked-ask", CardStatus::Running));
    shot.app
        .apply_progress(card("blocked-ask", CardStatus::Error));
    shot.draw();
    let blocked_targets = shot.hits.question_targets.len();
    shot.app
        .apply_progress(card("retry-ask", CardStatus::Running));

    let mut connection = InteractionConnection::new(
        Some(owner),
        Arc::new(std::sync::atomic::AtomicBool::new(false)),
    );
    connection
        .initialized_claude(crate::capacity::claude_capacity::CLI_VERSION)
        .unwrap();
    let (request, mut answer) = connection
        .request(
            session,
            json!("retry-control"),
            "claude/ask_question".into(),
            json!({"sessionId":session,"toolCall":{"toolCallId":"retry-ask"},
            "questions":[{"id":"colour","prompt":question,
                "options":[{"id":"Blue","label":"Blue"},{"id":"Green","label":"Green"}]}]}),
        )
        .unwrap()
        .unwrap();
    shot.app
        .apply_progress(TurnProgress::Interaction(Box::new(request)));
    shot.draw();
    let waiting = shot.svg("Claude question before the answer");
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Enter);
    assert!(shot
        .hits
        .inbox_detail
        .lines
        .iter()
        .any(|line| { line.contains("Full session ID: synthetic-claude-session") }));
    press(&mut shot, KeyCode::Esc);
    press(&mut shot, KeyCode::Esc);
    let click_green = |shot: &mut Shot| {
        let Some(green) = shot
            .hits
            .question_targets
            .iter()
            .find(|(_, i)| *i == 1)
            .map(|(area, _)| *area)
        else {
            return;
        };
        mouse(
            shot,
            MouseEventKind::Down(MouseButton::Left),
            green.x,
            green.y,
        );
        mouse(
            shot,
            MouseEventKind::Up(MouseButton::Left),
            green.x,
            green.y,
        );
    };
    click_green(&mut shot);
    assert_eq!(
        answer
            .try_recv()
            .unwrap()
            .pointer("/outcome/answers/0/selectedOptionIds/0"),
        Some(&json!("Green"))
    );
    let answered_targets = shot.hits.question_targets.len();
    click_green(&mut shot);
    click_green(&mut shot);
    shot.app.apply_progress(card("retry-ask", CardStatus::Done));
    shot.app
        .apply_progress(TurnProgress::Text("You picked green over blue.".into()));
    let (tx, mut sent) = mpsc::unbounded_channel();
    let cards = shot.app.live_cards.clone();
    shot.app.on_turn_done(
        TurnOutcome {
            cards,
            exit_code: Some(0),
            ..Default::default()
        },
        &tx,
    );
    shot.draw();
    let finished = shot.svg("Claude question after the answer");
    assert_eq!(
        (
            blocked_targets,
            waiting.contains("more waiting"),
            answered_targets,
            shot.hits.question_targets.len(),
            shot.app.queue.items.len(),
            !shot.hits.queue_send_targets.is_empty(),
            shot.app.queue.paused
        ),
        (0, false, 0, 0, 0, false, false),
        "a blocked or answered question remained actionable"
    );
    assert!(finished.contains("You picked green over blue."));
    assert!(sent.try_recv().is_err());
    open_inbox(&mut shot);
    assert!(!shot
        .app
        .needs_you
        .items()
        .any(|item| item.kind == crate::needs_you::ItemKind::Question));
}

#[test]
fn inbox_chat_does_not_echo_the_worktree_list_command() {
    let mut shot = Shot::new(110, 36);
    shot.app.editor.set_text("/worktree list");
    press(&mut shot, KeyCode::Enter);
    let deadline = Instant::now() + Duration::from_secs(5);
    while !shot.app.poll_managed_workspaces() {
        assert!(Instant::now() < deadline, "worktree list did not finish");
        std::thread::yield_now();
    }
    shot.draw();
    let screen = shot.svg("Worktree list in the chat");
    assert!(
        screen.contains("No managed workspaces for this chat"),
        "{screen}"
    );
    assert!(
        !screen.contains("/worktree list"),
        "worktree list echoed into the chat"
    );
}

#[test]
fn inbox_review_fast_search_burst_filters_the_list() {
    let mut shot = Shot::new(100, 35);
    seed(&shot);
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Char('/'));
    let (tx, _rx) = mpsc::unbounded_channel();
    input_dispatch::dispatch_key_burst(
        &mut shot.app,
        &mut shot.hits,
        input::KeyBurst {
            keys: Vec::new(),
            text: true,
            text_content: Some("Round 3".into()),
            continues_paste: false,
        },
        &tx,
    );
    assert!(shot
        .app
        .inbox_view
        .as_ref()
        .unwrap()
        .selected_title()
        .unwrap()
        .starts_with("Round 3"));
}

#[test]
fn inbox_review_altgr_characters_are_kept_in_the_reply() {
    let mut shot = Shot::new(100, 35);
    seed(&shot);
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Enter);
    press(&mut shot, KeyCode::Char('r'));
    let (tx, _rx) = mpsc::unbounded_channel();
    for ch in ['@', '#', '[', ']'] {
        handle_key(
            &mut shot.app,
            &mut shot.hits,
            KeyEvent::new(KeyCode::Char(ch), KeyModifiers::CONTROL | KeyModifiers::ALT),
            &tx,
        );
    }
    handle_key(
        &mut shot.app,
        &mut shot.hits,
        KeyEvent::new(KeyCode::Enter, KeyModifiers::CONTROL),
        &tx,
    );
    let item = crate::inbox::list_all(&shot.app.state_root).remove(0);
    assert_eq!(item.answer.unwrap().text, "@#[]");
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
    let mut a = caller(&work, "concordia", &chat);
    a.run = s.app.continuation.run_id().into();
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
        s.app.on_tick(false);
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

#[test]
fn stable_geometry_inbox_preview_survives_app_ticks_without_a_composer_image() {
    let mut shot = Shot::new(110, 42);
    let (before, _) = seed(&shot);
    open_inbox(&mut shot);
    move_to_title(&mut shot, "layout for the review inbox");
    press(&mut shot, KeyCode::Enter);
    let loading = shot.hits.inbox_detail.clone();
    let deadline = Instant::now() + Duration::from_secs(5);
    while shot.app.inline_page().is_none() && Instant::now() < deadline {
        shot.app.on_tick(false);
        std::thread::sleep(Duration::from_millis(5));
    }
    assert_eq!(shot.app.inline_page(), Some((0, 1)), "{}", before.display());
    shot.app.on_tick(false);
    assert_eq!(shot.app.inline_page(), Some((0, 1)));
    shot.draw();
    assert_eq!(shot.hits.inbox_detail.area, loading.area);
    assert_eq!(shot.hits.inbox_detail.max_scroll, loading.max_scroll);
    assert_eq!(shot.hits.inbox_detail.options, loading.options);
}

#[test]
fn stable_geometry_inbox_option_selection_and_paste_stay_in_the_reply() {
    let mut shot = Shot::new(80, 24);
    let caller = caller(
        shot._dir.path(),
        "project",
        shot.app.deleg.d.conversation_id(),
    );
    let prefix = "shared prefix ".repeat(9);
    let item = crate::inbox::create(
        &shot.app.state_root,
        &caller,
        &json!({
            "title":"Choose", "severity":"blocking",
            "options":[{"label":format!("{prefix}first")},{"label":format!("{prefix}second")}],
            "links":[{"label":"Review","target":"https://example.invalid/review"}]
        }),
    )
    .unwrap();
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Enter);
    assert!(shot
        .hits
        .inbox_detail
        .lines
        .iter()
        .any(|line| line.ends_with("second")));
    let unselected = shot.hits.inbox_detail.clone();
    let (tx, _) = mpsc::unbounded_channel();
    let key = |shot: &mut Shot, code, mods| {
        handle_key(
            &mut shot.app,
            &mut shot.hits,
            KeyEvent::new(code, mods),
            &tx,
        );
    };
    key(&mut shot, KeyCode::Char('o'), KeyModifiers::CONTROL);
    assert!(shot
        .app
        .flash
        .as_ref()
        .is_none_or(|(text, _)| !text.contains("opened")));
    press(&mut shot, KeyCode::Char('2'));
    assert_eq!(shot.hits.inbox_detail.options, unselected.options);
    assert_eq!(shot.hits.inbox_detail.max_scroll, unselected.max_scroll);
    assert_eq!(
        crate::inbox::read(&shot.app.state_root, &item.id)
            .unwrap()
            .status,
        crate::inbox::Status::Open
    );
    press(&mut shot, KeyCode::Char('r'));
    super::input_dispatch::dispatch_key_burst(
        &mut shot.app,
        &mut shot.hits,
        input::KeyBurst {
            keys: Vec::new(),
            text: true,
            text_content: Some("This is the reply".into()),
            continues_paste: false,
        },
        &tx,
    );
    assert!(shot.app.editor.text().is_empty());
    key(&mut shot, KeyCode::Enter, KeyModifiers::CONTROL);
    let answer = crate::inbox::read(&shot.app.state_root, &item.id)
        .unwrap()
        .answer
        .unwrap();
    assert_eq!(answer.option, Some(2));
    assert_eq!(answer.text, "This is the reply");
}

#[test]
fn stable_geometry_inbox_delivery_status_keeps_the_answer_anchored() {
    for width in [56, 110] {
        let mut shot = Shot::new(width, 24);
        let asker = caller(shot._dir.path(), "project", "closed-chat");
        let body = (0..20)
            .map(|line| format!("Review line {line}\n\n"))
            .collect::<String>();
        let item = crate::inbox::create(
            &shot.app.state_root,
            &asker,
            &json!({
                "title":"Delivery status", "body":body, "severity":"blocking",
                "options":[{"label":"Proceed"}],
                "previews":[{"kind":"diff","label":"Export diff","text":"+mode: compact"}],
            }),
        )
        .unwrap();
        crate::inbox::answer(&shot.app.state_root, &item.id, "Ready", Some(1), vec![]).unwrap();
        open_inbox(&mut shot);
        press(&mut shot, KeyCode::Enter);
        press(&mut shot, KeyCode::End);
        let waiting = shot.hits.inbox_detail.clone();
        assert!(waiting
            .lines
            .iter()
            .any(|line| line.contains("Asking chat is closed")));
        assert!(waiting.scroll > 0);
        assert!(!waiting.options.is_empty());
        crate::inbox::mark_delivered(&shot.app.state_root, &item.id).unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            shot.app.on_tick(false);
            shot.draw();
            if shot
                .hits
                .inbox_detail
                .lines
                .iter()
                .any(|line| line.contains("Answer accepted"))
            {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "delivered item was not refreshed"
            );
            std::thread::sleep(Duration::from_millis(30));
        }
        assert_eq!(shot.hits.inbox_detail.area, waiting.area);
        assert_eq!(shot.hits.inbox_detail.max_scroll, waiting.max_scroll);
        assert_eq!(shot.hits.inbox_detail.scroll, waiting.scroll);
        assert_eq!(shot.hits.inbox_detail.options, waiting.options);

        crate::inbox::update(
            &shot.app.state_root,
            &asker,
            &item.id,
            &json!({"previews":[{"kind":"diff","label":"Export diff","text":"+mode: full"}]}),
        )
        .unwrap();
        let deadline = Instant::now() + Duration::from_secs(4);
        loop {
            shot.app.on_tick(false);
            shot.draw();
            if shot
                .hits
                .inbox_detail
                .lines
                .iter()
                .any(|line| line.contains("The action changed."))
            {
                break;
            }
            assert!(
                Instant::now() < deadline,
                "superseded item was not refreshed"
            );
            std::thread::sleep(Duration::from_millis(30));
        }
        assert_eq!(shot.hits.inbox_detail.area, waiting.area);
        assert_eq!(shot.hits.inbox_detail.max_scroll, waiting.max_scroll);
        assert_eq!(shot.hits.inbox_detail.scroll, waiting.scroll);
        assert_eq!(shot.hits.inbox_detail.options, waiting.options);
        assert!(shot.app.footer_left.contains("The action changed."));
        for text in ["Ready", "+mode: compact"] {
            let row = |lines: &[String]| lines.iter().position(|line| line.trim() == text);
            assert_eq!(
                row(&shot.hits.inbox_detail.lines),
                Some(row(&waiting.lines).unwrap())
            );
        }
    }
}

#[test]
fn inbox_review_gif_ticks_respect_frame_delays_and_the_canvas_work_budget() {
    use image::codecs::gif::GifEncoder;
    use image::{Delay, Frame, Rgba, RgbaImage};
    let mut shot = Shot::new(105, 42);
    let asker = caller(
        shot._dir.path(),
        "project",
        shot.app.deleg.d.conversation_id(),
    );
    let mut encoder =
        GifEncoder::new(std::fs::File::create(asker.workspace.join("frames.gif")).unwrap());
    for index in 0..65 {
        let duration = if index == 0 { 600 } else { 10 };
        encoder
            .encode_frame(Frame::from_parts(
                RgbaImage::from_pixel(1024, 256, Rgba([index, 40, 80, 255])),
                0,
                0,
                Delay::from_numer_denom_ms(duration, 1),
            ))
            .unwrap();
    }
    drop(encoder);
    crate::inbox::create(
        &shot.app.state_root,
        &asker,
        &json!({
            "title":"Animated preview", "severity":"blocking",
            "previews":[{"kind":"image","path":"frames.gif"}]
        }),
    )
    .unwrap();
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Enter);
    wait_for_image(&mut shot);
    assert_eq!(shot.app.inline_page(), Some((0, 61)));
    assert_eq!(shot.app.inline_frame_pixels(), Some((512, 128)));
    assert_eq!(
        shot.app.inline_frame_delay(),
        Some(Duration::from_millis(600))
    );
    std::thread::sleep(Duration::from_millis(230));
    shot.app.on_tick(false);
    assert_eq!(shot.app.inline_page(), Some((0, 61)));
    let deadline = Instant::now() + Duration::from_secs(2);
    while shot.app.inline_page() == Some((0, 61)) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(5));
        shot.app.on_tick(false);
    }
    assert_eq!(shot.app.inline_page(), Some((1, 61)));
    assert_eq!(shot.app.inline_frame_pixels(), Some((512, 128)));
    assert_eq!(
        shot.app.inline_frame_delay(),
        Some(Duration::from_millis(100))
    );
    shot.draw();
    let painted = shot.hits.inbox_detail.image.unwrap().0;
    let start = (painted.x, painted.y);
    let end = (painted.x + 1, painted.y + 1);
    mouse(
        &mut shot,
        MouseEventKind::Down(MouseButton::Left),
        start.0,
        start.1,
    );
    mouse(
        &mut shot,
        MouseEventKind::Drag(MouseButton::Left),
        end.0,
        end.1,
    );
    mouse(
        &mut shot,
        MouseEventKind::Up(MouseButton::Left),
        end.0,
        end.1,
    );
    press(&mut shot, KeyCode::Char('q'));
    type_text(&mut shot, "Use this frame");
    let (tx, _rx) = mpsc::unbounded_channel();
    handle_key(
        &mut shot.app,
        &mut shot.hits,
        KeyEvent::new(KeyCode::Enter, KeyModifiers::CONTROL),
        &tx,
    );
    let item = crate::inbox::list_all(&shot.app.state_root).remove(0);
    let answer = item.answer.unwrap();
    assert!(answer.quotes[0].text.contains("frame 2 of 61"));
}

#[test]
fn inbox_video_cards_open_the_selected_file_and_recheck_it_at_launch() {
    let mut shot = Shot::new(100, 35);
    let asker = caller(
        shot._dir.path(),
        "project",
        shot.app.deleg.d.conversation_id(),
    );
    for name in ["first.mp4", "second.mp4"] {
        std::fs::write(asker.workspace.join(name), b"\0\0\0\x0cftypisom").unwrap();
    }
    crate::inbox::create(
        &shot.app.state_root,
        &asker,
        &json!({
            "title":"Two recordings", "severity":"blocking",
            "previews":[{"kind":"video","path":"first.mp4"},{"kind":"video","path":"second.mp4"}]
        }),
    )
    .unwrap();
    open_inbox(&mut shot);
    press(&mut shot, KeyCode::Enter);
    let (tx, _rx) = mpsc::unbounded_channel();
    handle_key(
        &mut shot.app,
        &mut shot.hits,
        KeyEvent::new(KeyCode::Char('v'), KeyModifiers::CONTROL),
        &tx,
    );
    assert!(shot.app.flash.is_none());
    let area = shot
        .hits
        .inbox_detail
        .videos
        .iter()
        .find(|(_, index)| *index == 1)
        .unwrap()
        .0;
    mouse(
        &mut shot,
        MouseEventKind::Down(MouseButton::Left),
        area.x,
        area.y,
    );
    let (opened, _) = shot.app.flash.as_ref().unwrap();
    assert!(opened.starts_with("opened video "));
    assert!(opened.ends_with("second.mp4"));
    let second = asker.workspace.join("second.mp4");
    std::fs::remove_file(&second).unwrap();
    std::fs::create_dir(&second).unwrap();
    mouse(
        &mut shot,
        MouseEventKind::Down(MouseButton::Left),
        area.x,
        area.y,
    );
    assert!(shot
        .app
        .flash
        .as_ref()
        .unwrap()
        .0
        .starts_with("Could not open video"));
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
        s.app.on_tick(false);
        s.draw();
        if s.app.inline_page().is_some_and(|(shown, _)| shown == page) && !s.app.inline_decoding() {
            return;
        }
        assert!(Instant::now() < deadline, "frame {page} did not appear");
        std::thread::yield_now();
    }
}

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
    let mut video = vec![0u8; 3_400_000];
    video[..12].copy_from_slice(b"\0\0\0\x0cftypisom");
    std::fs::write(shots.join("demo.mp4"), video).unwrap();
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
    let deadline = Instant::now() + Duration::from_secs(10);
    while !s.app.inbox_index.snapshot().is_ready() {
        assert!(Instant::now() < deadline, "inbox index never loaded");
        std::thread::sleep(Duration::from_millis(5));
    }
    inbox_ui::sync(&mut s.app);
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
    let session = uuid::Uuid::new_v4().to_string();
    s.app.native_owner = Some(crate::provider::interaction::InteractionOwner {
        conversation_id: s.app.deleg.d.conversation_id().into(),
        workspace: s.app.cwd.clone(),
        execution_cwd: s.app.cwd.clone(),
        run_id: s.app.continuation.run_id().into(),
        attempt_id: uuid::Uuid::new_v4().to_string(),
        provider: s.app.provider,
        account: s.app.account.clone(),
        home: s.app.home_path.clone(),
    });
    s.app.apply_progress(TurnProgress::Session(session));
    s.app.inbox_chat_owned = true;
    let deadline = Instant::now() + Duration::from_secs(10);
    while s.app.queue.items.is_empty() {
        s.app.inbox_polled = None;
        s.app.on_tick(false);
        assert!(Instant::now() < deadline, "answer never reached the queue");
        std::thread::sleep(Duration::from_millis(5));
    }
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
