#[path = "support/provider_env.rs"]
mod provider_env;
use concordia::context::should_attempt_native_resume;
use concordia::mcp::registered_tool_names;
use concordia::provider::claude::{assert_safe_claude_argv, ClaudeTurnRequest};
use concordia::provider::codex::{assert_safe_argv, extract_stream_chunk, TurnRequest};
use concordia::provider::cursor::{assert_safe_cursor_argv, CursorTurnRequest};
use concordia::provider::standing_context::{render, State as StandingContextState};
use concordia::provider::turn::ProviderTurnRequest;
use concordia::store::{ProviderKind, TrustMode};
use concordia::usage::read_codex_usage;
use std::path::PathBuf;

fn plan_turn_argv(req: &TurnRequest<'_>) -> anyhow::Result<concordia::provider::codex::TurnPlan> {
    let _env = provider_env::ProviderEnv::new();
    concordia::provider::codex::plan_turn_argv(req)
}

fn plan_claude_turn(
    req: &ClaudeTurnRequest<'_>,
) -> anyhow::Result<concordia::provider::claude::ClaudePlan> {
    let _env = provider_env::ProviderEnv::new();
    concordia::provider::claude::plan_claude_turn(req)
}

fn plan_cursor_turn(
    req: &CursorTurnRequest<'_>,
) -> anyhow::Result<concordia::provider::cursor::CursorPlan> {
    let _env = provider_env::ProviderEnv::new();
    concordia::provider::cursor::plan_cursor_turn(req)
}

fn plan_provider_turn(
    req: &ProviderTurnRequest<'_>,
) -> anyhow::Result<concordia::provider::turn::PlannedTurn> {
    let _env = provider_env::ProviderEnv::new();
    concordia::provider::turn::plan_provider_turn(req)
}

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join("fixtures")
        .join("control-plane")
        .join(name)
}

#[test]
fn codex_workspace_argv_is_stable() {
    let cwd = PathBuf::from("C:\\proj");
    let home = PathBuf::from("C:\\homes\\a");
    let plan = plan_turn_argv(&TurnRequest {
        prompt: "hello world",
        cwd: &cwd,
        codex_home: Some(&home),
        options: concordia::provider::turn_options::TurnOptions {
            model: Some("gpt-5.6-sol"),
            effort: None,
            fast: false,
        },
        native_session_id: Some("sess-1"),
        trust: TrustMode::Edit,
        standing_context: None,
    })
    .unwrap();
    assert_eq!(
        plan.argv,
        vec![
            "exec",
            "--json",
            "-m",
            "gpt-5.6-sol",
            "--skip-git-repo-check",
            "--approve-for-me",
            "-c",
            "sandbox_workspace_write.network_access=true",
            "resume",
            "sess-1",
            "hello world",
        ]
    );
    assert!(!plan.argv.iter().any(|a| a == "-s"));
    assert!(!plan.argv.iter().any(|a| a == "-a"));
    assert!(!plan
        .argv
        .iter()
        .any(|a| a == "--dangerously-bypass-approvals-and-sandbox"));
}

#[test]
fn codex_full_and_ask_trust_flags() {
    let cwd = PathBuf::from(".");
    let full = plan_turn_argv(&TurnRequest {
        prompt: "hi",
        cwd: &cwd,
        codex_home: None,
        options: concordia::provider::turn_options::TurnOptions {
            model: None,
            effort: None,
            fast: false,
        },
        native_session_id: None,
        trust: TrustMode::Full,
        standing_context: None,
    })
    .unwrap();
    assert!(full
        .argv
        .iter()
        .any(|a| a == "--dangerously-bypass-approvals-and-sandbox"));

    let ask = plan_turn_argv(&TurnRequest {
        prompt: "hi",
        cwd: &cwd,
        codex_home: None,
        options: concordia::provider::turn_options::TurnOptions {
            model: None,
            effort: None,
            fast: false,
        },
        native_session_id: None,
        trust: TrustMode::Ask,
        standing_context: None,
    })
    .unwrap();
    assert!(ask
        .argv
        .windows(2)
        .any(|w| w[0] == "-s" && w[1] == "read-only"));
}

#[test]
fn standing_context_uses_native_claude_and_codex_channels_once() {
    let cwd = PathBuf::from(".");
    let context = "You are running inside Concordia. Use agents.";
    let claude = plan_claude_turn(&ClaudeTurnRequest {
        prompt: "hello",
        cwd: &cwd,
        config_dir: None,
        options: concordia::provider::turn_options::TurnOptions {
            model: None,
            effort: None,
            fast: false,
        },
        native_session_id: None,
        trust: TrustMode::Edit,
        standing_context: Some(context),
    })
    .unwrap();
    assert_eq!(claude.argv.iter().filter(|arg| *arg == context).count(), 1);
    assert!(claude
        .argv
        .windows(2)
        .any(|w| w == ["--append-system-prompt", context]));

    let codex = plan_turn_argv(&TurnRequest {
        prompt: "hello",
        cwd: &cwd,
        codex_home: None,
        options: concordia::provider::turn_options::TurnOptions {
            model: None,
            effort: None,
            fast: false,
        },
        native_session_id: None,
        trust: TrustMode::Edit,
        standing_context: Some(context),
    })
    .unwrap();
    assert_eq!(codex.argv.iter().filter(|arg| *arg == context).count(), 0);
    assert!(codex
        .argv
        .iter()
        .any(|arg| arg
            == r#"developer_instructions="You are running inside Concordia. Use agents.""#));
}

#[test]
fn every_provider_context_names_the_registered_tools_within_budget() {
    let tools = registered_tool_names();
    for provider in [
        ProviderKind::Claude,
        ProviderKind::Codex,
        ProviderKind::GrokBuild,
        ProviderKind::Opencode,
    ] {
        let context = render(&StandingContextState {
            provider,
            account: "account-a",
            role: "worker",
            tools: &tools,
            handoff_map: None,
        });
        assert!(context.contains("inside Concordia"), "{provider:?}");
        for tool in &tools {
            assert!(context.contains(tool), "{provider:?} omitted {tool}");
        }
        assert!(context.split_whitespace().count() < 150, "{provider:?}");
    }
}

#[test]
fn refuses_last_and_continue() {
    assert!(assert_safe_argv(&["exec".into(), "--last".into()]).is_err());
    assert!(assert_safe_argv(&["exec".into(), "--continue".into()]).is_err());
    assert!(assert_safe_argv(&["exec".into(), "--json".into()]).is_ok());
}

#[test]
fn extracts_session_and_text_from_jsonl_fixture() {
    let raw = std::fs::read_to_string(fixture("codex-stream.jsonl")).expect("fixture");
    let out = extract_stream_chunk(&raw);
    assert_eq!(
        out.session_id.as_deref(),
        Some("11111111-2222-3333-4444-555555555555")
    );
    assert!(out.text.contains("parity hello"));
    assert!(
        out.cards
            .iter()
            .any(|c| { c.title == "shell" || c.detail.as_deref().unwrap_or("").contains("npm") }),
        "expected command card, got {:?}",
        out.cards
    );
    assert!(
        out.cards
            .iter()
            .any(|c| c.status == concordia::provider::CardStatus::Done),
        "expected completed card"
    );
}

#[test]
fn usage_reads_rate_limits_fixture() {
    let tmp = tempfile_dir();
    let codex_home = tmp.path().to_path_buf();
    let tmp_dir = codex_home.join("tmp");
    std::fs::create_dir_all(&tmp_dir).unwrap();
    std::fs::copy(fixture("rate_limits.json"), tmp_dir.join("rate.json")).unwrap();
    let snap = read_codex_usage(&codex_home);
    assert!(snap.summary.contains("5h 26% left"), "got {}", snap.summary);
    assert!(snap.summary.contains("7d 70% left"), "got {}", snap.summary);
}

#[test]
fn usage_reads_session_jsonl_when_tmp_empty() {
    let tmp = tempfile_dir();
    let codex_home = tmp.path().to_path_buf();
    let sess_dir = codex_home
        .join("sessions")
        .join("2026")
        .join("10")
        .join("15");
    std::fs::create_dir_all(&sess_dir).unwrap();
    std::fs::create_dir_all(codex_home.join("tmp")).unwrap();
    std::fs::copy(
        fixture("session-rate-limits.jsonl"),
        sess_dir.join("rollout-test.jsonl"),
    )
    .unwrap();
    let snap = read_codex_usage(&codex_home);
    assert!(snap.summary.contains("5h 76% left"), "got {}", snap.summary);
    assert!(snap.summary.contains("7d 44% left"), "got {}", snap.summary);
    assert_eq!(snap.primary_pct, Some(24.0));
}

fn tempfile_dir() -> tempfile::TempDir {
    tempfile::tempdir().expect("tempdir")
}

#[test]
fn claude_workspace_argv_and_resume() {
    let cwd = PathBuf::from(".");
    let home = PathBuf::from(r"C:\homes\claude");
    let plan = plan_claude_turn(&ClaudeTurnRequest {
        prompt: "hi",
        cwd: &cwd,
        config_dir: Some(&home),
        options: concordia::provider::turn_options::TurnOptions {
            model: Some("sonnet"),
            effort: None,
            fast: false,
        },
        native_session_id: Some("sess-claude"),
        trust: TrustMode::Edit,
        standing_context: None,
    })
    .unwrap();
    assert!(plan
        .argv
        .windows(2)
        .any(|w| w[0] == "--permission-mode" && w[1] == "acceptEdits"));
    assert!(plan
        .argv
        .windows(2)
        .any(|w| w[0] == "--resume" && w[1] == "sess-claude"));
    assert!(plan
        .env
        .iter()
        .any(|(k, v)| k == "CLAUDE_CONFIG_DIR" && v.contains("claude")));
    assert!(assert_safe_claude_argv(&["-p".into(), "--continue".into()], false).is_err());
}

#[test]
fn cursor_print_argv_requires_explicit_resume() {
    let cwd = PathBuf::from(".");
    let plan = plan_cursor_turn(&CursorTurnRequest {
        prompt: "hi",
        cwd: &cwd,
        home_path: None,
        options: concordia::provider::turn_options::TurnOptions {
            model: None,
            effort: None,
            fast: false,
        },
        native_session_id: Some("chat-1"),
        trust: TrustMode::Edit,
    })
    .unwrap();
    assert!(plan.argv.contains(&"--print".into()));
    assert!(plan
        .argv
        .windows(2)
        .any(|w| w[0] == "--resume" && w[1] == "chat-1"));
    assert!(assert_safe_cursor_argv(&["--print".into(), "--continue".into()], false).is_err());
    assert!(assert_safe_cursor_argv(&["resume".into()], false).is_err());
}

#[test]
fn cursor_trust_modes_have_explicit_safe_argv() {
    let cwd = PathBuf::from(".");
    let plan = |trust| {
        plan_cursor_turn(&CursorTurnRequest {
            prompt: "hi",
            cwd: &cwd,
            home_path: None,
            options: concordia::provider::turn_options::TurnOptions {
                model: None,
                effort: None,
                fast: false,
            },
            native_session_id: Some("chat-1"),
            trust,
        })
        .unwrap()
        .argv
    };
    let common = vec![
        "--print",
        "--output-format",
        "stream-json",
        "--stream-partial-output",
    ];
    let mut expected = common.clone();
    expected.extend(["--mode", "plan", "--resume", "chat-1", "hi"]);
    assert_eq!(
        plan(TrustMode::Plan),
        expected.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
    let mut ask = common.clone();
    ask.extend(["--resume", "chat-1", "hi"]);
    assert_eq!(
        plan(TrustMode::Ask),
        ask.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
    assert_eq!(
        plan(TrustMode::Edit),
        ask.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
    let mut full = common;
    full.extend(["--force", "--resume", "chat-1", "hi"]);
    assert_eq!(
        plan(TrustMode::Full),
        full.iter().map(|s| s.to_string()).collect::<Vec<_>>()
    );
    assert!(!plan(TrustMode::Edit).contains(&"disabled".to_string()));
}

#[test]
fn unified_planner_never_emits_last() {
    let cwd = PathBuf::from(".");
    for provider in [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
    ] {
        let plan = plan_provider_turn(&ProviderTurnRequest {
            images: &[],
            provider,
            prompt: "x",
            cwd: &cwd,
            home_path: None,
            model: None,
            effort: None,
            fast: false,
            native_session_id: Some("id-1"),
            trust: TrustMode::Edit,
            context_prefix: None,
            local_time: None,
            compaction: Default::default(),
        })
        .unwrap();
        assert!(!plan.argv.iter().any(|a| a == "--last" || a == "--continue"));
    }
}

#[test]
fn selected_model_effort_and_fast_reach_each_provider_before_the_prompt() {
    use concordia::provider::turn_options::{cli_args, supports_fast, TurnOptions};
    let cwd = PathBuf::from(".");
    for provider in [
        ProviderKind::Codex,
        ProviderKind::Claude,
        ProviderKind::GrokBuild,
    ] {
        for bits in 0..8u8 {
            let options = TurnOptions {
                model: (bits & 1 != 0).then_some("m1"),
                effort: (bits & 2 != 0).then_some("high"),
                fast: bits & 4 != 0,
            };
            let planned = plan_provider_turn(&ProviderTurnRequest {
                images: &[],
                provider,
                prompt: "x",
                cwd: &cwd,
                home_path: None,
                model: options.model,
                effort: options.effort,
                fast: options.fast,
                native_session_id: Some("id-1"),
                trust: TrustMode::Edit,
                context_prefix: None,
                local_time: None,
                compaction: Default::default(),
            });
            if options.fast && !supports_fast(provider) {
                assert!(planned.is_err(), "{provider:?} accepted fast mode");
                continue;
            }
            let plan = planned.unwrap();
            assert_eq!(
                plan.argv.last(),
                Some(&plan.prompt),
                "{provider:?} {options:?}"
            );
            let flags = cli_args(provider, &options).unwrap();
            let before_prompt = &plan.argv[..plan.argv.len() - 1];
            assert!(
                flags.is_empty()
                    || before_prompt
                        .windows(flags.len())
                        .any(|w| w == flags.as_slice()),
                "{provider:?} {options:?}: {:?}",
                plan.argv
            );
            concordia::provider::launch::prepare(&plan).unwrap();
        }
    }
}

#[test]
fn cross_account_continuity_policy() {
    assert!(!should_attempt_native_resume(
        ProviderKind::Codex,
        ProviderKind::Codex,
        Some(r"C:\a\.codex"),
        Some(r"C:\a\.codex-2"),
        Some("sess"),
    ));
    assert!(should_attempt_native_resume(
        ProviderKind::Codex,
        ProviderKind::Codex,
        Some(r"C:\a\.codex"),
        Some(r"C:\a\.codex"),
        Some("sess"),
    ));
}

#[tokio::test]
async fn cancel_kills_mock_child() {
    let ok = concordia::provider::spawn_and_cancel_mock()
        .await
        .expect("cancel mock");
    assert!(ok);
}

#[test]
fn claude_first_turn_names_a_session_and_later_turns_resume_it() {
    let cwd = PathBuf::from(".");
    let mk = |sid: Option<&str>| {
        plan_claude_turn(&ClaudeTurnRequest {
            prompt: "hi",
            cwd: &cwd,
            config_dir: None,
            options: concordia::provider::turn_options::TurnOptions {
                model: None,
                effort: None,
                fast: false,
            },
            native_session_id: sid,
            trust: TrustMode::Edit,
            standing_context: None,
        })
        .unwrap()
    };
    let first = mk(None);
    let id = first
        .new_session_id
        .clone()
        .expect("first turn names a session");
    assert!(first
        .argv
        .windows(2)
        .any(|w| w[0] == "--session-id" && w[1] == id));
    assert!(!first.argv.iter().any(|a| a == "--resume"));
    assert_ne!(mk(None).new_session_id.unwrap(), id);

    let later = mk(Some(&id));
    assert!(later.new_session_id.is_none());
    assert!(later
        .argv
        .windows(2)
        .any(|w| w[0] == "--resume" && w[1] == id));
    assert!(!later.argv.iter().any(|a| a == "--session-id"));
}
