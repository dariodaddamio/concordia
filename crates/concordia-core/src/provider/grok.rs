use super::{LocateEnv, Located, NotFound};
use crate::store::ProviderKind;
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Cli {
    CursorAgent,
    Grok,
}

pub(crate) fn locate_cli(
    env: &LocateEnv,
    required: Option<Cli>,
) -> Result<(Located, Cli), NotFound> {
    let mut searched = Vec::new();
    for cli in [Cli::CursorAgent, Cli::Grok] {
        if required.is_some_and(|required| required != cli) {
            continue;
        }
        let (name, override_path, fallback) = match cli {
            Cli::CursorAgent => {
                let mut fallback = Vec::new();
                if let Some(local) = &env.localappdata {
                    fallback.extend([
                        local.join("cursor-agent/cursor-agent.cmd"),
                        local.join("cursor-agent/cursor-agent.exe"),
                    ]);
                }
                if let Some(home) = &env.userprofile {
                    fallback.push(home.join(".local/bin/cursor-agent"));
                }
                ("cursor-agent", env.override_path.as_deref(), fallback)
            }
            Cli::Grok => {
                let fallback = env
                    .userprofile
                    .iter()
                    .flat_map(|home| [home.join(".grok/bin/grok.exe"), home.join(".grok/bin/grok")])
                    .collect();
                ("grok", env.grok_override_path.as_deref(), fallback)
            }
        };
        match super::locate_named(name, override_path, fallback, env) {
            Ok(located) => return Ok((located, cli)),
            Err(missing) => searched.extend(missing.searched),
        }
    }
    Err(NotFound { searched })
}

pub(crate) fn home_key(home: &Path) -> &'static str {
    if uses_grok_home(home) {
        "grok"
    } else {
        "cursor"
    }
}

pub fn uses_grok_home(home: &Path) -> bool {
    let configured = std::env::var_os("AO_GROK_HOME");
    is_grok_home(home, configured.as_deref().map(Path::new))
}

fn is_grok_home(home: &Path, configured: Option<&Path>) -> bool {
    home.join("config.toml").is_file() && home.join("auth.json").is_file()
        || home
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| {
                let lowercase;
                let name = if cfg!(windows) {
                    lowercase = name.to_ascii_lowercase();
                    lowercase.as_str()
                } else {
                    name
                };
                name == ".grok"
                    || name.strip_prefix("grok-").is_some_and(|slot| {
                        !slot.is_empty() && slot.bytes().all(|byte| byte.is_ascii_digit())
                    })
            })
        || configured.is_some_and(|configured| {
            configured == home
                || matches!((configured.canonicalize(), home.canonicalize()),
                (Ok(configured), Ok(home)) if crate::workspaces::same_key(
                    &crate::workspaces::path_key(&configured),
                    &crate::workspaces::path_key(&home),
                ))
        })
}

pub fn locate_for_home(home: Option<&Path>) -> Result<(Located, Cli), String> {
    let required = home.map(|home| {
        if uses_grok_home(home) {
            Cli::Grok
        } else {
            Cli::CursorAgent
        }
    });
    locate_cli(&LocateEnv::from_process(ProviderKind::GrokBuild), required).map_err(|error| {
        let unavailable =
            crate::doctor::format_not_found_turn_error(ProviderKind::GrokBuild, &error);
        match required {
            Some(Cli::CursorAgent) => {
                format!("{unavailable}. The selected account needs cursor-agent")
            }
            Some(Cli::Grok) => format!("{unavailable}. The selected account needs grok"),
            None => unavailable,
        }
    })
}

pub fn auth(home: Option<&Path>) -> super::cursor::AccountAuth {
    super::cursor::AccountAuth {
        env: home
            .into_iter()
            .map(|home| ("GROK_HOME".into(), home.to_string_lossy().into_owned()))
            .collect(),
        env_remove: vec!["XAI_API_KEY".into()],
    }
}

pub(super) fn uses_stdio(argv: &[String]) -> bool {
    matches!(argv, [agent, stdio, ..] if agent == "agent" && stdio == "stdio")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn configured_grok_home_keeps_its_key_after_normalization() {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("custom-grok-home");
        std::fs::create_dir(&home).unwrap();
        let alternate = home.join("..").join("custom-grok-home");
        assert!(is_grok_home(&home, Some(&alternate)));
        assert!(!is_grok_home(root.path(), Some(&alternate)));
        #[cfg(windows)]
        assert!(is_grok_home(&root.path().join("GROK-4"), None));
    }
}
