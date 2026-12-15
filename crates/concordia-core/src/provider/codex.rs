use crate::provider::stream_cards::{
    parse_codex_stream_chunk, upsert_card, StreamCard, StreamPart,
};
use crate::store::TrustMode;
use anyhow::Result;
use std::path::{Path, PathBuf};

const NETWORK_ACCESS_KEY: &str = "sandbox_workspace_write.network_access";
pub(super) const ENABLE_NETWORK: &str = "sandbox_workspace_write.network_access=true";

fn network_disabled(path: &Path) -> bool {
    crate::fs_safe::read_text_bounded(path, 1024 * 1024)
        .and_then(|text| text.parse::<toml::Table>().ok())
        .and_then(|config| {
            config
                .get("sandbox_workspace_write")?
                .get("network_access")?
                .as_bool()
        })
        == Some(false)
}

fn workspace_network_override(req: &TurnRequest<'_>) -> String {
    let default_home = || {
        std::env::var_os("CODEX_HOME")
            .filter(|path| !path.is_empty())
            .map(PathBuf::from)
            .or_else(|| dirs::home_dir().map(|home| home.join(".codex")))
    };
    let home = req.codex_home.map(Path::to_path_buf).or_else(default_home);
    let cwd = req
        .cwd
        .canonicalize()
        .unwrap_or_else(|_| req.cwd.to_path_buf());
    let disabled = home.is_some_and(|home| network_disabled(&home.join("config.toml")))
        || cwd
            .ancestors()
            .any(|dir| network_disabled(&dir.join(".codex/config.toml")));
    if disabled {
        format!("{NETWORK_ACCESS_KEY}=false")
    } else {
        ENABLE_NETWORK.into()
    }
}

#[derive(Debug, Clone)]
pub struct TurnRequest<'a> {
    pub prompt: &'a str,
    pub cwd: &'a Path,
    pub codex_home: Option<&'a Path>,
    pub options: super::turn_options::TurnOptions<'a>,
    pub native_session_id: Option<&'a str>,
    pub trust: TrustMode,
    pub standing_context: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct TurnPlan {
    pub command: String,
    pub argv: Vec<String>,
    pub cwd: String,
}

#[derive(Debug, Default, Clone)]
pub struct StreamOutcome {
    pub text: String,
    pub session_id: Option<String>,
    pub cards: Vec<StreamCard>,
    pub errors: Vec<String>,
}

pub fn find_codex_bin() -> Result<String, String> {
    super::locate_real(super::ProviderKind::Codex)
        .map(|p| p.path.to_string_lossy().into_owned())
        .map_err(|e| crate::doctor::format_not_found_turn_error(super::ProviderKind::Codex, &e))
}

pub fn plan_turn_argv(req: &TurnRequest<'_>) -> Result<TurnPlan> {
    plan_turn_argv_with(
        req,
        &super::LocateEnv::from_process(super::ProviderKind::Codex),
    )
}

pub fn plan_turn_argv_with(req: &TurnRequest<'_>, env: &super::LocateEnv) -> Result<TurnPlan> {
    let mut argv = vec!["exec".into(), "--json".into()];
    argv.extend(super::turn_options::cli_args(
        super::ProviderKind::Codex,
        &req.options,
    )?);
    match req.trust {
        TrustMode::Plan | TrustMode::Ask => {
            argv.push("--skip-git-repo-check".into());
            argv.push("-s".into());
            argv.push("read-only".into());
        }
        TrustMode::Edit => {
            argv.push("--skip-git-repo-check".into());
            argv.push("--approve-for-me".into());
            argv.push("-c".into());
            argv.push(workspace_network_override(req));
        }
        TrustMode::Full => {
            argv.push("--skip-git-repo-check".into());
            argv.push("--dangerously-bypass-approvals-and-sandbox".into());
        }
    }
    if let Some(context) = req.standing_context.filter(|text| !text.is_empty()) {
        argv.push("-c".into());
        argv.push(format!(
            "developer_instructions={}",
            serde_json::to_string(context)?
        ));
    }
    if let Some(sid) = req
        .native_session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        argv.push("resume".into());
        argv.push(sid.to_string());
    }
    argv.push(req.prompt.to_string());
    Ok(TurnPlan {
        command: super::locate(super::ProviderKind::Codex, env)
            .map(|p| p.path.to_string_lossy().into_owned())
            .map_err(|e| crate::doctor::format_not_found_turn_error(super::ProviderKind::Codex, &e))
            .map_err(anyhow::Error::msg)?,
        argv,
        cwd: req.cwd.to_string_lossy().into_owned(),
    })
}

pub fn assert_safe_argv(argv: &[String]) -> Result<()> {
    if argv.iter().any(|a| a == "--last" || a == "--continue") {
        anyhow::bail!("refusing --last/--continue; bind an explicit native session id");
    }
    Ok(())
}

pub fn extract_stream_chunk(chunk: &str) -> StreamOutcome {
    let mut out = StreamOutcome::default();
    apply_stream_parts(parse_codex_stream_chunk(chunk), &mut out);
    out
}

pub fn apply_stream_parts(parts: Vec<StreamPart>, out: &mut StreamOutcome) {
    for part in parts {
        match part {
            StreamPart::Session(id) => out.session_id = Some(id),
            StreamPart::Text(text) => {
                out.text.push_str(&text);
                if !text.ends_with('\n') {
                    out.text.push('\n');
                }
            }
            StreamPart::TextDelta(text) => out.text.push_str(&text),
            StreamPart::Card(card) => upsert_card(&mut out.cards, card),
            StreamPart::Thinking(_) | StreamPart::ThinkingDelta(_) | StreamPart::Usage(_) => {}
            StreamPart::Error(msg) => out.errors.push(msg),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::provider::LocateEnv;

    #[test]
    fn workspace_write_enables_network_unless_explicitly_disabled() {
        let dir = tempfile::tempdir().unwrap();
        let cwd = dir.path().join("workspace");
        let home = dir.path().join("account");
        std::fs::create_dir_all(cwd.join(".codex")).unwrap();
        std::fs::create_dir(&home).unwrap();
        let env = LocateEnv {
            override_path: Some(std::env::current_exe().unwrap().display().to_string()),
            ..Default::default()
        };
        let mut req = TurnRequest {
            prompt: "test",
            cwd: &cwd,
            codex_home: Some(&home),
            options: Default::default(),
            native_session_id: None,
            trust: TrustMode::Edit,
            standing_context: None,
        };
        let network_enabled = |req: &TurnRequest<'_>| {
            let plan = plan_turn_argv_with(req, &env).unwrap();
            plan.argv
                .windows(2)
                .any(|pair| pair == ["-c", "sandbox_workspace_write.network_access=true"])
        };
        assert!(network_enabled(&req));

        for config in [home.join("config.toml"), cwd.join(".codex/config.toml")] {
            std::fs::write(
                &config,
                "[sandbox_workspace_write]\nnetwork_access = false\n",
            )
            .unwrap();
            assert!(!network_enabled(&req));
            std::fs::remove_file(config).unwrap();
        }

        for trust in [TrustMode::Plan, TrustMode::Ask] {
            req.trust = trust;
            let plan = plan_turn_argv_with(&req, &env).unwrap();
            assert!(plan.argv.windows(2).any(|pair| pair == ["-s", "read-only"]));
            assert!(!network_enabled(&req));
        }
    }
}
