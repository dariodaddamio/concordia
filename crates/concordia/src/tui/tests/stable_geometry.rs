use super::*;

#[test]
fn stable_geometry_home_loading_and_loaded_keep_controls_anchored() {
    let mut h = Harness::new(100, 24);
    landing::open_loading_for_test(&mut h.app);
    landing::set_accounts_for_test(
        &mut h.app,
        vec![crate::accounts::AccountDef {
            provider: ProviderKind::Codex,
            account: "codex-test".into(),
            home_path: Some(h._dir.path().join("codex-home")),
            label: "Codex test".into(),
            custom: true,
        }],
    );
    h.draw();
    let loading = h.hits.areas;
    let cwd = h.app.cwd.clone();
    landing::apply_home_data_for_test(
        &mut h.app,
        vec![landing_session("fixture", &cwd, "Parser review", 1)],
    );
    h.draw();
    assert_eq!(h.hits.areas.header_home, loading.header_home);
    assert_eq!(h.hits.areas.transcript, loading.transcript);
    assert_eq!(h.hits.areas.input, loading.input);
    assert_eq!(h.hits.areas.footer, loading.footer);
}

#[test]
fn stable_geometry_chat_streaming_keeps_rest_geometry_when_turn_is_busy() {
    let mut h = Harness::new(120, 30);
    h.app.landing = None;
    h.app.push_user("stream this reply".into());
    h.draw();
    let idle = h.hits.areas;
    h.app.busy = true;
    h.draw();
    assert_eq!(
        (
            h.hits.areas.transcript.x,
            h.hits.areas.transcript.y,
            h.hits.areas.transcript.width
        ),
        (idle.transcript.x, idle.transcript.y, idle.transcript.width),
    );
    assert_eq!(h.hits.areas.input, idle.input);
    assert_eq!(h.hits.areas.footer, idle.footer);
}

#[test]
fn stable_geometry_open_picker_keeps_rest_geometry_at_fixed_size() {
    let mut h = Harness::new(120, 30);
    h.app.landing = None;
    h.app.push_user("keep the transcript anchored".into());
    h.draw();
    let idle = h.hits.areas;
    h.app.handle_slash("/open");
    h.draw();
    let name = h.app.cwd.file_name().unwrap().to_string_lossy();
    let screen = h.screen();
    assert!(screen.contains(&format!("Open · {name}")));
    assert!(!screen.contains(h.app.cwd.to_string_lossy().as_ref()));
    assert_eq!(
        (
            h.hits.areas.transcript.x,
            h.hits.areas.transcript.y,
            h.hits.areas.transcript.width
        ),
        (idle.transcript.x, idle.transcript.y, idle.transcript.width),
    );
}
