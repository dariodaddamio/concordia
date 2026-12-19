use super::*;

fn cursor_shown(h: &mut Harness) -> Option<ratatui::layout::Position> {
    let backend = h.term.backend_mut();
    ratatui::backend::Backend::get_cursor_position(backend).ok()
}

fn sign_in_codex(base: &std::path::Path) {
    let home = base.join(".codex");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::write(home.join("auth.json"), "{}").unwrap();
}

#[test]
fn the_account_chip_opens_a_dropdown_under_the_header_not_the_bottom_panel() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(140, 30);
    let chip = h.hits.areas.header_provider.expect("account chip is drawn");
    h.click(chip.x, chip.y);
    assert_eq!(
        h.app.picker.as_ref().map(|picker| picker.kind),
        Some(PickerKind::Provider)
    );
    let dropdown = h.hits.areas.header_dropdown.expect("anchored dropdown");
    assert_eq!(dropdown.y, chip.y + 1, "drops down from the chip");
    assert!(dropdown.x <= chip.x + chip.width);
    h.click(chip.x, chip.y);
    assert!(h.app.picker.is_none(), "a second click closes it");
}

#[test]
fn header_provider_picker_switches_accounts_after_the_running_turn() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(140, 30);
    select_account(&h.app.state_root, "codex").unwrap();
    h.app.refresh_binding();
    h.send("first turn");
    assert!(h.app.busy);
    h.app.native_session_id = Some("running-codex-session".into());
    let chip = h.hits.areas.header_provider.unwrap();
    h.click(chip.x, chip.y);
    assert!(
        footer_row(&h).contains("switches after this turn"),
        "{}",
        h.screen()
    );
    let target = h
        .picker_ids()
        .iter()
        .position(|id| id == "provider:claude")
        .unwrap();
    for _ in 0..target {
        h.key_down();
    }
    h.enter();
    assert!(h.app.busy);
    assert_eq!(h.app.account, "codex");
    assert_eq!(
        h.app.native_session_id.as_deref(),
        Some("running-codex-session")
    );
    assert!(
        footer_row(&h).contains("switches after this turn"),
        "{}",
        h.screen()
    );

    let (tx, _) = mpsc::unbounded_channel();
    h.app.on_turn_done(
        TurnOutcome {
            text: "first reply".into(),
            exit_code: Some(0),
            session_id: Some("finished-codex-session".into()),
            ..Default::default()
        },
        &tx,
    );
    assert_eq!(h.app.account, "claude");
    assert_eq!(h.app.provider, ProviderKind::Claude);
    assert!(h.app.native_session_id.is_none());
    assert_eq!(
        get_use_selection(&h.app.state_root).unwrap().account,
        "claude"
    );
    assert!(h.transcript_text().contains("first reply"));
}

#[test]
fn an_empty_extra_slot_is_not_listed_once_the_provider_has_an_account() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(140, 30);
    h.app.open_provider_picker();
    let ids = h.picker_ids();
    assert!(ids.iter().any(|id| id == "provider:codex"), "{ids:?}");
    assert!(!ids.iter().any(|id| id == "provider:codex-2"), "{ids:?}");
    let claude_rows = ids
        .iter()
        .filter(|id| id.starts_with("provider:claude"))
        .count();
    assert_eq!(
        claude_rows, 1,
        "one connect row per unconnected provider: {ids:?}"
    );
}

#[test]
fn account_rows_are_coloured_by_state() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(140, 30);
    h.app.open_provider_picker();
    assert_eq!(
        h.app.picker_tones.get("provider:claude"),
        Some(&UsageTone::Mute),
        "not connected reads as inactive"
    );
    assert_ne!(
        h.app.picker_tones.get("provider:codex"),
        Some(&UsageTone::Mute)
    );
}

#[test]
fn a_paused_composer_still_shows_a_caret() {
    let mut h = Harness::new(100, 24);
    h.app.open_model_picker();
    h.draw();
    assert!(
        h.screen().contains("message \u{b7} paused"),
        "{}",
        h.screen()
    );
    let caret = cursor_shown(&mut h).expect("cursor position");
    let row = h
        .screen()
        .lines()
        .nth(usize::from(caret.y))
        .unwrap_or("")
        .to_string();
    assert!(
        row.contains("paused") || row.contains("filters") || row.contains("Typing"),
        "caret sits in the paused composer: {caret:?} {row:?}"
    );
}

#[test]
fn settings_tabs_have_no_caret_marker_and_values_line_up() {
    let mut h = Harness::new(140, 30);
    settings::open(&mut h.app);
    h.draw();
    let s = h.screen();
    assert!(!s.contains(">General"), "{s}");
    assert!(s.contains(" General "), "{s}");
    assert!(
        s.contains("Help"),
        "a help pane explains the selected setting: {s}"
    );
    let columns: Vec<usize> = s
        .lines()
        .filter(|line| line.contains("[ "))
        .map(|line| line[..line.find("[ ").unwrap()].chars().count())
        .collect();
    assert!(columns.len() >= 2, "{s}");
    assert!(
        columns.windows(2).all(|pair| pair[0] == pair[1]),
        "values share one column: {columns:?}\n{s}"
    );
}

#[test]
fn settings_permissions_opens_under_its_row_not_in_the_footer() {
    let mut h = Harness::new(140, 30);
    settings::open(&mut h.app);
    h.draw();
    let row = h
        .hits
        .areas
        .trust_anchor
        .expect("permissions row is selected first");
    h.key(KeyCode::Enter, KeyModifiers::NONE);
    assert_eq!(
        h.app.picker.as_ref().map(|picker| picker.kind),
        Some(PickerKind::Trust)
    );
    let popup = h.hits.areas.permissions_popup;
    assert_eq!(popup.x, row.x);
    assert!(
        popup.y == row.bottom() || popup.bottom() == row.y,
        "popup {popup:?} touches row {row:?}"
    );
    assert!(h.screen().contains("all providers"), "{}", h.screen());
    assert!(
        !h.screen().contains("Help"),
        "the Help pane hides while the permissions menu covers it: {}",
        h.screen()
    );
}

#[test]
fn home_omits_doctor_failures_and_reports_a_stale_chat_on_open() {
    let _iso = Isolated::new();
    let mut h = Harness::new(140, 40);
    let home = h._dir.path().join("fixture-home");
    std::fs::create_dir_all(home.join("sessions")).unwrap();
    crate::store::upsert_stored_account(
        &h.app.state_root,
        crate::store::StoredAccount {
            id: "fixture".into(),
            provider: ProviderKind::Codex,
            home_path: Some(home.to_string_lossy().into()),
            label: "Fixture".into(),
            created_at: "0".into(),
        },
    )
    .unwrap();
    let cwd = h.app.cwd.to_string_lossy().into_owned();
    for (id, title) in [
        ("healthy", "Healthy session"),
        ("broken", "Broken handoff session"),
    ] {
        let native = [
            serde_json::json!({"type": "session_meta", "payload": {"id": id, "cwd": cwd}}),
            serde_json::json!({"type": "response_item", "payload": {
                "type": "message", "role": "user", "content": [{"text": title}]
            }}),
        ];
        std::fs::write(
            home.join(format!("sessions/rollout-{id}.jsonl")),
            format!("{}\n{}\n", native[0], native[1]),
        )
        .unwrap();
    }
    crate::store::record_task_session(
        &h.app.state_root,
        "broken-task",
        "Broken handoff session",
        &cwd,
        ProviderKind::Codex,
        "fixture",
        "broken",
        Some(crate::store::TaskMapPointer {
            version: 1,
            thread_id: "missing-map".into(),
        }),
    )
    .unwrap();
    let failures = crate::sessions::unopenable_tasks(&h.app.state_root);
    assert!(failures
        .iter()
        .any(|chat| chat.native_session_id == "broken"
            && chat.failure_detail().contains("missing-map")));
    assert!(crate::sessions::list_recent_sessions(&h.app.state_root, 40)
        .iter()
        .any(|chat| chat.session_id == "broken"));
    landing::open(&mut h.app);
    h.draw();
    assert!(h.screen().contains("Loading chats…"), "{}", h.screen());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(60);
    while !h.screen().contains("Healthy session") && std::time::Instant::now() < deadline {
        landing::poll(&mut h.app);
        h.draw();
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    h.draw();
    let screen = h.screen();
    assert!(screen.contains("Healthy session"), "{screen}");
    assert!(!screen.contains("Broken handoff session"), "{screen}");
    crate::store::hide_account(&h.app.state_root, "fixture").unwrap();
    h.key(KeyCode::Down, KeyModifiers::NONE);
    h.enter();
    assert!(
        h.screen().contains("chat account is no longer registered"),
        "{}",
        h.screen()
    );
    assert!(h.screen().contains("Healthy session"), "{}", h.screen());
    assert!(h.app.session_ui.resume_request.is_none());
}

fn show_home_usage(h: &mut Harness, provider: ProviderKind, snapshot: crate::usage::UsageSnapshot) {
    let here = h.app.cwd.clone();
    landing::open_with(
        &mut h.app,
        vec![landing_session("fixture", &here, "chat", 1)],
        None,
    );
    h.app.landing.as_mut().unwrap().meters = vec![landing::LandingMeter {
        provider,
        account: "fixture".into(),
        snapshot,
    }];
    h.draw();
}

#[test]
fn home_and_account_usage_show_the_same_resets() {
    crate::usage::with_test_clock(11, 25, 8, 0, || {
        let snapshot = crate::usage::parse_claude_usage(concat!(
            "Current session: 46% used · resets Nov 25, 9:35am (local)\n",
            "Current week (all models): 20% used · resets Nov 26, 8am (local)\n",
        ))
        .unwrap();
        for width in [82, 160] {
            let mut h = Harness::new(width, 40);
            show_home_usage(&mut h, ProviderKind::Claude, snapshot.clone());
            let home = h.screen();
            landing::close(&mut h.app);
            let row = picker_row("fixture", ProviderKind::Claude, &snapshot);
            h.app.show_picker(
                PickerKind::Use,
                "accounts".into(),
                vec![PickerRow {
                    id: row.id,
                    label: row.label,
                    detail: row.detail,
                }],
                false,
            );
            h.draw();
            let accounts = h.screen();
            for phrase in ["resets in 1h 35m", "resets Nov 26, 8am"] {
                assert!(home.contains(phrase), "{home}");
                assert!(accounts.contains(phrase), "{accounts}");
                assert!(snapshot.detail.contains(phrase), "{}", snapshot.detail);
            }
        }
    });
}

#[test]
fn whats_new_shows_complete_concordia_notes() {
    let sections = crate::update::changelog_sections(include_str!("../../../../../NEWS.md"));
    let bullets = &sections.first().expect("newest NEWS section").bullets;
    assert!(!bullets.is_empty());
    for width in [80, 220] {
        let mut h = Harness::new(width, 40);
        landing::open_with(&mut h.app, Vec::new(), None);
        h.draw();
        let screen = h.screen();
        let intro_rows: Vec<_> = screen.lines().take(9).collect();
        let title = "What's new";
        let notes_column = intro_rows
            .iter()
            .find_map(|row| row.find(title).map(|index| row[..index].chars().count()))
            .expect("What's new heading");
        let notes = intro_rows
            .iter()
            .map(|row| row.chars().skip(notes_column).collect::<String>())
            .collect::<Vec<_>>()
            .join(" ");
        let notes = notes.split_whitespace().collect::<Vec<_>>().join(" ");
        for bullet in bullets.iter().take(3) {
            assert!(
                notes.contains(bullet),
                "Missing NEWS bullet {bullet:?} in {notes}"
            );
        }
        let intro = intro_rows.join(" ");
        assert!(!intro.contains('…'), "{intro}");
        assert!(!intro.contains("Documentation"), "{intro}");
        assert!(!intro.contains("F1  Shortcuts"), "{intro}");
    }
}

#[test]
fn hidden_accounts_are_omitted_from_switching_and_removal() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(140, 30);
    let account = h.hits.areas.header_provider.unwrap();
    h.click(account.x, account.y);
    assert!(h.picker_ids().contains(&"provider:codex".into()));
    h.key(KeyCode::Esc, KeyModifiers::NONE);
    h.type_str("/use remove codex");
    h.enter();
    assert!(
        h.picker_ids().iter().any(|id| id == "rm:hide:codex"),
        "{:?}",
        h.picker_ids()
    );
    assert_eq!(
        h.app.picker.as_ref().unwrap().state.selected(),
        h.picker_ids().iter().position(|id| id == "rm:cancel")
    );
    h.key(KeyCode::Up, KeyModifiers::NONE);
    h.enter();
    h.click(account.x, account.y);
    assert!(!h.picker_ids().contains(&"provider:codex".into()));
    assert!(!crate::connect::removable(&h.app.state_root)
        .iter()
        .any(|account| account.id == "codex"));
}

#[test]
fn header_chips_keep_the_hand_cursor_with_open_pickers() {
    let mut h = Harness::new(140, 40);
    h.app.model = "gpt-5.6-luna".into();
    h.app.effort = Some("low".into());
    h.draw();
    let account = h.hits.areas.header_provider.unwrap();
    h.click(account.x, account.y);
    assert!(h.hits.areas.header_dropdown.is_some());
    for bottom_picker in [false, true] {
        if bottom_picker {
            h.app.open_model_picker();
            h.draw();
        }
        let chips = [
            h.hits.areas.header_provider,
            h.hits.areas.header_model,
            h.hits.areas.header_effort,
        ];
        for chip in chips {
            let chip = chip.expect("chip is rendered");
            assert_eq!(pointer::shape(&h.app, &h.hits, chip.x, chip.y), "pointer");
        }
    }
}

#[test]
fn home_token_totals_explain_the_time_period_and_incomplete_history() {
    let mut h = Harness::new(140, 40);
    log_turn(&h, "cursor", (1_000, 2_000, 300));
    let mut old = crate::token_log::load(&h.app.state_root).pop().unwrap();
    old.at -= 48 * 60 * 60;
    old.new_input = 5_000;
    old.cached_input = 0;
    old.output = 0;
    let attribution = old.attribution.as_mut().unwrap();
    attribution.run = uuid::Uuid::new_v4().to_string();
    attribution.complete = false;
    crate::token_log::record(&h.app.state_root, &old).unwrap();
    let cwd = h.app.cwd.clone();
    landing::open_with(
        &mut h.app,
        vec![landing_session("fixture", &cwd, "hello", 1)],
        None,
    );
    let deadline = Instant::now() + Duration::from_secs(60);
    while Instant::now() < deadline {
        h.app.on_tick(false);
        h.draw();
        if h.screen().contains("8.3k logged locally (partial)") {
            break;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    let screen = h.screen();
    assert!(
        screen.contains("3.3k tokens in last 24h · 8.3k logged locally (partial)"),
        "{screen}"
    );
}

#[test]
fn cursor_usage_based_api_has_no_quota_bar_or_exhausted_percent() {
    let mut h = Harness::new(140, 40);
    let sample = "Usage • Pro\nIncluded 30% used\nAPI 100% used\nOn-Demand Enabled";
    let metered = crate::usage::parse_cursor_usage(sample).unwrap();
    let capped = crate::usage::parse_cursor_usage(&sample.replace("Enabled", "Disabled")).unwrap();
    assert_eq!(crate::usage::usage_tone(&metered), UsageTone::Ok);
    assert_eq!(crate::usage::usage_tone(&capped), UsageTone::Bad);
    show_home_usage(&mut h, ProviderKind::GrokBuild, metered.clone());
    let screen = h.screen();
    assert!(screen.contains("API usage-based"), "{screen}");
    assert!(!screen.contains("API ["), "{screen}");
    assert!(screen.contains("Included ["), "{screen}");
    let row = picker_row("fixture", ProviderKind::GrokBuild, &metered);
    assert!(row.label.contains("API usage-based"));
    assert!(!row.label.contains("API 0% left"));
    let details = h.app.usage_block_text(&metered);
    assert!(details.contains("API usage-based"));
    assert!(!details.contains("limit reached"));
}

#[test]
fn walkthrough_doctor_shows_checks_as_they_finish_at_160_columns() {
    let _iso = Isolated::new();
    let mut h = Harness::new(160, 45);
    h.send("/doctor");
    assert!(h.screen().contains("Checking…"), "{}", h.screen());
    assert!(footer_row(&h).contains("Esc close"), "{}", h.screen());
    let (sender, receiver) = std::sync::mpsc::channel();
    let load = h.app.doctor_load.as_mut().unwrap();
    load.pending = vec!["Memory", "Provider CLIs"];
    load.rx = receiver;
    h.tick(1);
    h.draw();
    assert!(
        h.screen().contains("Checking… Provider CLIs"),
        "{}",
        h.screen()
    );

    let finish = |group, name| {
        sender
            .send((
                group,
                vec![crate::doctor::Check {
                    level: crate::doctor::Level::Ok,
                    name,
                    detail: format!("{group} finished."),
                    chat_task: None,
                }],
            ))
            .unwrap();
    };
    finish("Memory", "memory");
    h.tick(1);
    h.draw();
    let screen = h.screen();
    assert!(screen.contains("ok    memory"), "{screen}");
    assert!(!screen.contains("Checking… Memory"), "{screen}");
    assert!(screen.contains("Checking… Provider CLIs"), "{screen}");
    if h.app.appearance.ui.motion {
        assert!(
            screen.contains(super::super::draw::spinner(h.app.tick_count)),
            "{screen}"
        );
    }
    // 80 ticks at the live 200 ms tick rate stand in for 16 s with no result:
    // the slow group must stay pending, with no timeout replacing it.
    h.tick(80);
    h.draw();
    assert!(
        h.screen().contains("Checking… Provider CLIs"),
        "{}",
        h.screen()
    );
    finish("Provider CLIs", "codex");
    h.tick(1);
    h.draw();
    let screen = h.screen();
    assert!(screen.contains("ok    memory"), "{screen}");
    assert!(screen.contains("ok    codex"), "{screen}");
    assert!(!screen.contains("Checking…"), "{screen}");
    assert!(h.app.doctor_load.is_none());

    h.send("/doctor");
    h.key(KeyCode::Esc, KeyModifiers::NONE);
    h.tick(1);
    assert!(h.app.picker.is_none());
    assert!(h.app.doctor_load.is_none());
}

#[test]
fn doctor_runs_the_local_checks_to_completion() {
    let _iso = Isolated::new();
    let mut h = Harness::new(160, 45);
    h.send("/doctor");
    assert!(
        h.wait_for(|h| h.app.doctor_load.is_none()),
        "{}",
        h.screen()
    );
    h.draw();
    assert!(!h.screen().contains("Checking…"), "{}", h.screen());
    let checks = &h.app.doctor.as_ref().unwrap().checks;
    assert!(checks.iter().any(|check| check.name == "build"));
    assert!(checks.iter().any(|check| check.name == "codex"));
    assert!(checks.iter().any(|check| check.name == "update"));
}

#[test]
fn walkthrough_permissions_stays_inside_settings_at_80_columns() {
    let mut h = Harness::new(80, 24);
    settings::open(&mut h.app);
    h.draw();
    let anchor = h.hits.areas.trust_anchor.unwrap();
    let original = h.screen();
    let settings_rows = h.hits.settings_row_areas.clone();
    h.key(KeyCode::Enter, KeyModifiers::NONE);
    let popup = h.hits.areas.permissions_popup;
    let screen = h.screen();
    assert_eq!(popup.x, anchor.x);
    assert_eq!(popup.y, anchor.bottom());
    assert!(popup.right() < 80 && popup.bottom() < 23, "{popup:?}");
    for y in popup.y..popup.bottom() {
        let after = screen.lines().nth(y as usize).unwrap();
        assert_eq!(after.chars().nth(79), Some('│'), "{screen}");
        if settings_rows.iter().any(|(rect, _)| rect.y == y) {
            let before = original.lines().nth(y as usize).unwrap();
            assert!(
                before
                    .chars()
                    .take(popup.x as usize)
                    .eq(after.chars().take(popup.x as usize)),
                "{screen}"
            );
        }
    }
    assert_eq!(h.hits.permission_rows.len(), 4);
}

#[test]
fn walkthrough_account_pickers_share_rows_and_wrap_details_at_80_columns() {
    let iso = Isolated::new();
    sign_in_codex(iso.base.path());
    let mut h = Harness::new(80, 24);
    let account_rows = |h: &Harness, prefix| {
        h.app
            .picker
            .as_ref()
            .unwrap()
            .rows
            .iter()
            .filter_map(|row| {
                row.id
                    .strip_prefix(prefix)
                    .map(|id| (id.to_owned(), row.label.clone(), row.detail.clone()))
            })
            .collect::<Vec<_>>()
    };
    h.app.build_use_picker();
    let expected = account_rows(&h, "use:");
    let ids = h.picker_ids();
    assert_eq!(
        &ids[expected.len()..expected.len() + 3],
        ["use-add", "use-remove", "use-handoff"]
    );
    assert_eq!(expected[0].0, "codex");
    assert!(expected.iter().any(|(id, _, _)| id == "antigravity"));
    let detail = "The provider returned a usage report without any account limits. Open the provider usage page for the full report.";
    for header in [false, true] {
        h.app.dismiss_picker();
        h.draw();
        if header {
            let chip = h.hits.areas.header_provider.unwrap();
            h.app
                .toggle_header_dropdown(&mut h.hits, PickerKind::Provider, chip);
            assert_eq!(account_rows(&h, "provider:"), expected);
            assert_eq!(h.picker_ids().len(), expected.len());
        } else {
            h.app.build_use_picker();
        }
        h.app.picker.as_mut().unwrap().rows[0].detail = detail.into();
        h.draw();
        let screen = h.screen();
        assert!(
            screen.contains("The provider returned a usage report"),
            "{screen}"
        );
        assert!(screen.contains("for the full report."), "{screen}");
    }
    h.app.open_add_provider_picker();
    let add = h.app.picker.as_ref().unwrap();
    assert_eq!(add.rows[0].label, "Codex");
    assert!(add.rows[0].detail.starts_with("Connected"));
    assert!(add.rows.iter().any(|row| row.label == "Cursor CLI"));
    assert!(add.rows.iter().any(|row| row.label == "Grok CLI"));
}
